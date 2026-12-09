import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { release as kernelRelease, tmpdir, version as osVersion } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { collectFiles, jsonBytes } from '../files.mjs';
import { application } from './config.mjs';
import { identity } from './distributions.mjs';

const execute = promisify(execFile);
const { name } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
const { platform, arch } = process;
const evidence = resolve(process.env.STUDIO_DESKTOP_EVIDENCE ?? '');
const manifest = JSON.parse(await readFile(join(evidence, 'target-manifest.json'), 'utf8'));
assert.deepEqual(manifest.target, { platform, arch });
const directAppImage = process.argv[2] === '--direct-appimage';
const optional = process.argv[2] === '--optional-linux' || directAppImage;
assert.ok(process.argv.length === (optional ? 3 : 2) && (!optional || platform === 'linux'));

async function retry(read, message) {
  const until = performance.now() + 15_000;
  while (performance.now() < until) {
    const value = await read();
    if (value !== undefined) return value;
    await delay(150);
  }
  throw new Error(message);
}

function command(file, args, options = {}) {
  return execute(file, args, { timeout: 45_000, windowsHide: true, ...options });
}

async function installer(file, args) {
  const child = spawn(file, args, { stdio: 'ignore', windowsVerbatimArguments: true });
  try {
    assert.deepEqual(await once(child, 'exit', { signal: AbortSignal.timeout(180_000) }), [0, null], basename(file));
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

const windowsHelper = join(import.meta.dirname, 'smoke-windows.ps1');
const windows = (pid, action, path) => command('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', windowsHelper, String(pid), action,
  ...(path === undefined ? [] : [path]),
], { timeout: 18_000 });

async function absent(file) {
  try { await stat(file); }
  catch (error) { if (error.code === 'ENOENT') return true; throw error; }
  return undefined;
}

async function installed(file, directory, cleanup) {
  if (platform === 'win32') {
    await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'if (Get-ItemProperty HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*,HKLM:/Software/Microsoft/Windows/CurrentVersion/Uninstall/* -ErrorAction SilentlyContinue | Where-Object DisplayName -eq "API Scenario Studio") { exit 1 }']);
    const folder = join(directory, 'installed');
    const executable = join(folder, application.executableName + '.exe');
    cleanup.push(async () => {
      if (await absent(folder)) return;
      const entries = await readdir(folder);
      const uninstaller = entries.find((entry) => /^Uninstall .*\.exe$/iu.test(entry));
      assert.ok(uninstaller, 'Installed application has no registered uninstaller');
      await installer(join(folder, uninstaller), ['/S']);
      await retry(() => absent(executable), 'NSIS uninstaller left the executable installed');
    });
    await installer(file, ['/S', '/D=' + folder]);
    assert.ok(await absent(join(folder, 'd3dcompiler_47.dll')), 'The SDK copy of D3DCompiler was installed');
    assert.ok((await stat(join(process.env.SystemRoot, 'System32', 'd3dcompiler_47.dll'))).isFile(),
      'The supported Windows host did not provide D3DCompiler');
    const shortcut = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', application.productName + '.lnk');
    assert.ok((await stat(shortcut)).isFile(), 'NSIS did not install the per-user Start Menu shortcut');
    return executable;
  }
  if (platform === 'darwin') {
    const mount = join(directory, 'mounted');
    await mkdir(mount);
    await command('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, file]);
    cleanup.push(() => command('hdiutil', ['detach', mount]));
    const relativeBundle = application.productName + '.app';
    const bundle = join(directory, relativeBundle);
    await command('ditto', [join(mount, relativeBundle), bundle]);
    cleanup.push(async () => { await rm(bundle, { recursive: true }); assert.ok(await absent(bundle)); });
    return join(bundle, 'Contents', 'MacOS', application.productName);
  }
  if (file.endsWith('.deb')) {
    const { stdout } = await command('dpkg-deb', ['-f', file, 'Package']);
    assert.equal(stdout.trim(), name, 'Unexpected DEB package name');
    const existing = await command('dpkg-query', ['-W', '-f=${db:Status-Status}', name])
      .then(({ stdout }) => stdout, (error) => { if (error.code !== 1) throw error; });
    assert.ok(existing === undefined || existing === 'not-installed', 'DEB package is already registered');
    const executable = join('/opt', application.productName, application.executableName);
    assert.ok(await absent(executable), 'An application already occupies the DEB install path');
    cleanup.push(async () => {
      await command('sudo', ['dpkg', '--purge', name]);
      assert.ok(await absent(executable), 'DEB purge left the executable installed');
    });
    await command('sudo', ['apt-get', 'install', '-y', file], { timeout: 120_000 });
    const helper = await stat(join(dirname(executable), 'chrome-sandbox'));
    assert.deepEqual([helper.uid, helper.gid], [0, 0], 'APT did not install a root-owned sandbox helper');
    assert.ok([0o755, 0o4755].includes(helper.mode & 0o7777), 'Unexpected installed sandbox helper mode');
    assert.equal(await realpath('/usr/bin/' + application.executableName), executable);
    console.log('DEB sandbox helper installed by APT: root:root ' + (helper.mode & 0o7777).toString(8));
    return executable;
  }
  if (file.endsWith('.rpm')) {
    const os = await readFile('/etc/os-release', 'utf8');
    if (!/^ID=fedora$/mu.test(os)) return undefined;
    const { stdout } = await command('rpm', ['-qp', '--qf', '%{NAME}', file]);
    assert.equal(stdout, name, 'Unexpected RPM package name');
    const executable = join('/opt', application.productName, application.executableName);
    assert.ok(await absent(executable), 'An application already occupies the RPM install path');
    cleanup.push(async () => {
      await command('sudo', ['rpm', '-e', name]);
      assert.ok(await absent(executable), 'RPM removal left the executable installed');
    });
    await command('sudo', ['dnf', 'install', '-y', file], { timeout: 120_000 });
    return executable;
  }
  const image = join(directory, basename(file));
  await copyFile(file, image);
  await chmod(image, 0o700);
  if (directAppImage) return image;
  // FUSE devices are not available on every runner. Use the actual image's extractor.
  await command(image, ['--appimage-extract'], { cwd: directory, maxBuffer: 8 * 1024 ** 2 });
  console.log(basename(file) + ': extraction passed');
  const extracted = join(directory, 'squashfs-root');
  cleanup.push(async () => {
    await rm(extracted, { recursive: true });
    await rm(image);
    assert.ok(await absent(image));
  });
  // Builder's AppRun adds a sandbox-disabling flag when its user namespace probe fails.
  return join(extracted, application.executableName);
}

async function macScript(lines, args = []) {
  return command('osascript', [...lines.flatMap((line) => ['-e', line]), ...args], { timeout: 12_000 });
}

async function nativeAction(pid, action, path) {
  if (platform === 'win32') return windows(pid, action, path);
  if (platform === 'linux') {
    const title = action === 'open' ? 'Choose the folder containing studio.json' : 'API Scenario Studio';
    const owner = action === 'open' ? [] : ['--pid', String(pid)];
    const { stdout } = await command('xdotool', ['search', '--sync', '--onlyvisible', ...owner,
      '--name', '^' + title.replace('.', '\\.') + '$'], { timeout: 12_000 });
    const window = stdout.trim().split('\n').at(-1);
    await command('xdotool', ['windowactivate', '--sync', window]);
    if (action === 'quit') return command('xdotool', ['key', 'alt+F4']);
    const picker = (await command('xdotool', ['getwindowpid', window])).stdout.trim();
    assert.match(picker, /^[1-9]\d*$/u);
    await command('/usr/bin/python3', [join(import.meta.dirname, 'smoke-linux-picker.py'), picker, title, basename(path)],
      { timeout: 30_000 });
    await retry(async () => {
      try { await command('xdotool', ['search', '--onlyvisible', '--pid', picker, '--name', title], { timeout: 2_000 }); }
      catch (error) {
        if (error.code === 1) return true;
        throw error;
      }
    }, 'GTK Select did not close the folder chooser');
    return;
  }
  if (action === 'quit') {
    return macScript([
      'tell application "System Events" to keystroke "q" using command down',
    ]);
  }
  return macScript([
    'on run argv',
    'tell application "System Events"',
    'set frontmost of (first process whose unix id is (item 1 of argv as integer)) to true',
    'keystroke "g" using {command down, shift down}',
    'delay 0.6',
    'keystroke item 2 of argv',
    'key code 36',
    'delay 0.6',
    'keystroke item 3 of argv',
    'key code 36',
    'end tell',
    'end run',
  ], [String(pid), dirname(path), basename(path)]);
}

function refused(error) { return error.cause?.code === 'ECONNREFUSED'; }
const request = (url) => fetch(url, { signal: AbortSignal.timeout(3_000) });

async function backendPid(parent) {
  const { stdout } = platform === 'win32'
    ? await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process -Filter \'ParentProcessId = ' + parent +
      ' AND Name = "node.exe"\' | Select-Object -ExpandProperty ProcessId'])
    : await command('ps', ['-o', 'pid=,ppid=,comm=', '-ax']);
  const candidates = platform === 'win32' ? stdout.trim().split(/\s+/u).filter(Boolean)
    : stdout.split('\n').map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/u))
      .filter((match) => match?.[2] === String(parent) && basename(match[3]) === 'node').map((match) => match[1]);
  assert.equal(candidates.length, 1, 'Expected one backend process after the workspace was opened');
  return Number(candidates[0]);
}

async function openWorkspace(page, child, workspace, openExisting) {
  await page.getByRole('button', { name: openExisting ? 'Open workspace' : 'Copy checkout example' }).click();
  await nativeAction(child.pid, openExisting ? 'open' : 'select', workspace);
  await page.getByRole('heading', { name: 'Checkout recovery' }).waitFor();
  assert.match(page.url(), /^http:\/\/127\.0\.0\.1:[1-9]\d+\/$/u, 'Bootstrap URL was not removed');
  const origin = new URL(page.url()).origin;
  assert.equal((await request(origin + '/api/v1/workspace')).status, 401);
  return origin;
}

async function journey(page, child, workspace, origin) {
  const nav = page.getByRole('navigation');
  const catalog = nav.getByRole('button', { name: 'Catalog' });
  await nav.getByRole('button', { name: 'Scenarios' }).click();
  await page.getByRole('button', { name: /Checkout recovery/u }).click();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await page.getByRole('heading', { name: 'Run result · Passed' }).waitFor();
  const results = page.getByRole('group', { name: 'Step results' }).getByRole('button');
  assert.deepEqual(await results.locator('span:nth-child(2)').allTextContents(), ['200', '503', '200']);
  assert.deepEqual(await results.locator('span:nth-child(3)').allTextContents(), ['1 / 1', '1 / 1', '2 / 2']);
  await catalog.click();
  await page.getByRole('button', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Activate editing' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Activate editing' }).click();
  const body = page.getByRole('textbox', { name: 'Body JSON', exact: true });
  const updated = JSON.stringify({ ...JSON.parse(await body.inputValue()), priceMinor: 1399 });
  await body.fill(updated);
  const save = page.getByRole('button', { name: 'Save', exact: true });
  if (platform === 'win32') {
    await page.evaluate(() => globalThis.studioDesktop.workspace('replay'));
    await nativeAction(child.pid, 'select', join(dirname(workspace), 'Cancelled switch'));
    await windows(child.pid, 'button', 'Keep Editing');
    assert.equal(new URL(page.url()).origin, origin);
    assert.equal(await body.inputValue(), updated);

    const admitted = Promise.withResolvers();
    const release = Promise.withResolvers();
    const savePath = origin + '/api/v1/services/catalog/definition';
    await page.route(savePath, async (route) => {
      if (route.request().method() !== 'PUT') { await route.continue(); return; }
      admitted.resolve();
      await release.promise;
      await route.continue();
    });
    try {
      await save.click();
      await Promise.race([admitted.promise, delay(8_000).then(() => { throw new Error('Save request did not start'); })]);
      await nativeAction(child.pid, 'quit');
      await windows(child.pid, 'button', 'Keep Editing');
      assert.equal(child.exitCode, null, 'Application exited during an in-flight save');
    } finally { release.resolve(); }
    await page.getByText('Save verified.', { exact: true }).waitFor();
    await page.unroute(savePath);
  } else {
    await save.click();
  }
  await page.getByText('Save verified.', { exact: true }).waitFor();
  const path = join(workspace, 'services', 'catalog.json');
  const bytes = await readFile(path);
  assert.equal(JSON.parse(bytes).rules[0].response.body.priceMinor, 1399);
  await catalog.click();
  await page.getByRole('button', { name: 'Start listener' }).click();
  await page.getByText('Running', { exact: true }).waitFor();
  const mock = await page.locator('.listener > code').innerText();
  assert.equal((await (await request(mock + '/products/1')).json()).priceMinor, 1399);
  return { origin, mock, path, bytes };
}

async function smoke(executable, directory, { reopen = false, requireAppArmor = false } = {}) {
  const profile = join(directory, reopen ? 'reopened-profile' : 'profile');
  const workspace = join(directory, 'Checkout copy');
  // Launch the real executable with a fresh profile and no development Node on PATH.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(SystemRoot|WINDIR|TEMP|TMP|TMPDIR|APPDATA|LOCALAPPDATA|USERPROFILE|USERNAME|COMPUTERNAME|SystemDrive|ProgramFiles|HOME|USER|DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|LANG)$/iu.test(key)));
  env.PATH = '/usr/bin:/bin';
  if (platform === 'win32') {
    const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
    assert.ok(systemRoot, 'Windows system directory is unavailable');
    env.PATH = join(systemRoot, 'System32');
  }
  if (platform === 'linux') {
    if (!reopen) await cp(new URL('../../../examples/checkout', import.meta.url), workspace, { recursive: true });
    assert.ok(process.env.XDG_CONFIG_HOME, 'Launch Linux smoke through smoke-linux.sh');
    const gtk = join(process.env.XDG_CONFIG_HOME, 'gtk-3.0');
    await mkdir(gtk, { recursive: true });
    await writeFile(join(gtk, 'bookmarks'), pathToFileURL(directory).href + ' Smoke workspaces\n');
  }
  const child = spawn(executable, ['--user-data-dir=' + profile, '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(120_000) });
  void exited.catch(() => {});
  let browser;
  try {
    const port = await retry(async () => {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Desktop exited during startup');
      const bytes = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch((error) => {
        // Windows can briefly lock the port file while Chromium publishes it.
        if (error.code !== 'ENOENT' && !(platform === 'win32' && error.code === 'EBUSY')) throw error;
      });
      return bytes?.match(/^([1-9]\d{0,4})\r?\n/u)?.[1];
    }, 'Desktop did not expose a loopback test connection');
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 5_000 });
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 10_000 });
    page.setDefaultTimeout(12_000);
    await page.getByRole('heading', { name: 'Open or create a workspace' }).waitFor();
    assert.deepEqual(await page.evaluate(() => [typeof globalThis.require, typeof globalThis.process]), ['undefined', 'undefined']);
    if (platform === 'linux') await verifyLinuxSandbox(child.pid, requireAppArmor);
    if (reopen && platform === 'win32') {
      await nativeAction(child.pid, 'quit');
      assert.deepEqual(await exited, [0, null]);
      return;
    }
    if (platform === 'darwin') {
      const ui = await macScript(['tell application "System Events" to return UI elements enabled']).catch(() => undefined);
      if (ui?.stdout.trim() !== 'true') {
        const quit = await macScript(['tell application id "' + application.appId + '" to quit']).catch(() => undefined);
        if (quit === undefined) {
          return { blocked: 'macOS runner lacks automation permission. Mounted and copied app launcher passed; native workspace selection and normal quit are unverified' };
        }
        assert.deepEqual(await exited, [0, null]);
        return { blocked: 'macOS runner lacks Accessibility permission for the native workspace picker; mounted and copied app launcher and quit passed' };
      }
    }
    const origin = await openWorkspace(page, child, workspace, reopen || platform === 'linux');
    const result = reopen ? { origin } : await journey(page, child, workspace, origin);
    const backend = await backendPid(child.pid);
    await nativeAction(child.pid, 'quit');
    assert.deepEqual(await exited, [0, null]);
    assert.throws(() => process.kill(backend, 0), { code: 'ESRCH' });
    await assert.rejects(request(result.origin), refused);
    if (!reopen) await assert.rejects(request(result.mock), refused);
    return result;
  } finally {
    try { await browser?.close(); }
    finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await exited;
      }
    }
  }
}

async function verifyLinuxSandbox(browser, requireAppArmor) {
  assert.notEqual(process.getuid(), 0, 'Installed application must run as an ordinary user');
  if (requireAppArmor) {
    const restriction = await readFile('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8');
    assert.equal(restriction.trim(), '1', 'Ubuntu AppArmor must restrict unprivileged user namespaces');
    const profile = await readFile('/proc/' + browser + '/attr/current', 'utf8');
    assert.equal(profile.trim(), application.executableName + ' (unconfined)',
      'The installed application did not enter the AppArmor user-namespace profile configured by APT');
    console.log('AppArmor namespace restriction active; installed profile: ' + profile.trim());
  }
  const { stdout } = await command('ps', ['-u', String(process.getuid()), '-o', 'pid=,ppid=,args=']);
  const rows = stdout.split('\n').map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/u)).filter(Boolean);
  const owned = new Set([String(browser)]);
  for (let size = 0; size !== owned.size;) {
    size = owned.size;
    for (const [, pid, parent] of rows) if (owned.has(parent)) owned.add(pid);
  }
  const renderers = rows.filter(([, pid, , args]) => owned.has(pid) && /(?:^|\s)--type=renderer(?:\s|$)/u.test(args));
  assert.ok(renderers.length > 0, 'No installed application renderer found');
  for (const [, pid, , args] of renderers) {
    assert.doesNotMatch(args, /(?:^|\s)--(?:no-sandbox|disable-seccomp-filter-sandbox)(?:\s|$)/u);
    const status = await readFile('/proc/' + pid + '/status', 'utf8');
    assert.match(status, /^NoNewPrivs:\s+1$/mu, 'Renderer can gain new privileges');
    assert.match(status, /^Seccomp:\s+2$/mu, 'Renderer is missing its seccomp filter');
  }
}

const desktop = platform === 'linux' ? spawn('openbox', [], { stdio: 'ignore' }) : undefined;
const desktopExited = desktop === undefined ? undefined : once(desktop, 'exit', { signal: AbortSignal.timeout(420_000) });
void desktopExited?.catch(() => {});
const errors = [];
const passed = [];
try {
  if (platform === 'linux') {
    await retry(async () => {
      const { stdout } = await command('xprop', ['-root', '_NET_SUPPORTING_WM_CHECK']);
      if (/window id # 0x[1-9a-f]/u.test(stdout)) return true;
    }, 'Openbox did not register as the X11 window manager');
  }
  const selected = manifest.artifacts.filter(({ file }) => directAppImage
    ? file.endsWith('.AppImage') : /\.(?:AppImage|rpm)$/u.test(file) === optional);
  assert.ok(selected.length > 0, 'No installers selected for smoke');
  for (const row of selected) {
    const artifact = row.file;
    const file = join(evidence, artifact);
    assert.deepEqual(await identity(file), { bytes: row.bytes, sha256: row.sha256 });
    const requireAppArmor = artifact.endsWith('.deb') && process.env.GITHUB_ACTIONS === 'true';
    const directory = await mkdtemp(join(await realpath(tmpdir()), 'studio-installed-'));
    const cleanup = [];
    try {
      const executable = await installed(file, directory, cleanup);
      const result = executable === undefined ? { blocked: 'RPM needs a native Fedora x64 GUI environment' }
        : await smoke(executable, directory, { requireAppArmor });
      const workspace = join(directory, 'Checkout copy');
      const inventory = 'blocked' in result ? undefined : collectFiles(workspace);
      while (cleanup.length > 0) await cleanup.pop()();
      if ('blocked' in result) {
        console.log(artifact + ': BLOCKED: ' + result.blocked);
        if (!optional) errors.push(new Error(artifact + ': ' + result.blocked));
      }
      else {
        assert.deepEqual(collectFiles(workspace), inventory, 'Removing the installed application changed the selected workspace');
        const reinstall = platform === 'win32' || artifact.endsWith('.deb');
        if (reinstall) {
          const reinstalled = await installed(file, directory, cleanup);
          await smoke(reinstalled, directory, { reopen: true, requireAppArmor });
          while (cleanup.length > 0) await cleanup.pop()();
          assert.deepEqual(collectFiles(workspace), inventory, 'Reinstall or reopen changed the selected workspace');
        }
        passed.push({ file: artifact, sha256: row.sha256, result: 'passed', reinstall,
          launch: artifact.endsWith('.AppImage') ? (directAppImage ? 'direct' : 'extracted') : 'installed',
          ...(requireAppArmor && { appArmor: 'verified' }) });
        console.log(artifact + ': passed ' + passed.at(-1).launch +
          ' startup, native selection, authenticated Studio, Checkout, save, shutdown, and removal' +
          (reinstall ? ', plus reinstall' : ''));
      }
    } catch (error) {
      errors.push(new Error(artifact + ': installed smoke failed', { cause: error }));
    } finally {
      try {
        for (const remove of cleanup.reverse()) await remove();
      } catch (error) { errors.push(error); }
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
} finally {
  if (desktop !== undefined) {
    desktop.kill();
    await desktopExited;
  }
}
if (errors.length > 0) throw new AggregateError(errors, 'Desktop smoke checks failed');
if (!optional) {
  const operatingSystem = platform === 'linux' ? await readFile('/etc/os-release', 'utf8')
    : platform === 'darwin' ? (await command('sw_vers', [])).stdout : osVersion();
  await writeFile(join(evidence, 'installed-smoke.json'),
    jsonBytes({ target: manifest.target, operatingSystem: operatingSystem.trim(), kernel: kernelRelease(), artifacts: passed }),
    { flag: 'wx' });
}

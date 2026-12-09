import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, chmod, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import * as builder from 'electron-builder';
import { runtimeInventory } from '../evidence.mjs';
import { collectFiles, jsonBytes, readJson } from '../files.mjs';
import { run } from '../process.mjs';
import { productionPlan, stageProduction } from '../production.mjs';
import { application, builderConfig, selectedInstallers, targets } from './config.mjs';
import { appImageNotice, collectAppImageNotice, distributions, download, extract, identity, nsis, versions } from './distributions.mjs';
import { assembleRelease, releaseContext, writeDesktopEvidence } from './evidence.mjs';
import { replaceDesktopLibraries, stageFFmpeg, stageRedistribution } from './redistribution.mjs';

const root = join(import.meta.dirname, '..', '..', '..');
const cache = join(root, '.cache', 'desktop');
const project = readJson(join(root, 'package.json'));
const args = process.argv.slice(2);
const target = { platform: process.platform, arch: process.arch };
const release = args[0] === '--release';
const preview = args[0] === '--unsigned-preview';
const directoryOnly = args[0] === '--dir';
const mode = release ? 'signed' : preview ? 'unsigned-preview' : 'qualification';

function git(args) { return run('git', args, { cwd: root }).trim(); }

function sourceIdentity() {
  const commit = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const dirty = git(['status', '--porcelain', '--untracked-files=normal']) !== '';
  if (release || preview || args[0] === '--admit' || args[0] === '--assemble') {
    const { DESKTOP_COMMIT, DESKTOP_TREE, DESKTOP_VERSION, GITHUB_SHA, GITHUB_REF } = process.env;
    assert.match(DESKTOP_COMMIT ?? '', /^[a-f0-9]{40}$/u);
    assert.match(DESKTOP_TREE ?? '', /^[a-f0-9]{40}$/u);
    assert.deepEqual([DESKTOP_COMMIT, DESKTOP_TREE, DESKTOP_VERSION, GITHUB_SHA, GITHUB_REF, dirty],
      [commit, tree, project.version, commit, 'refs/heads/main', false], 'Desktop release source admission failed');
  }
  return { commit, tree, dirty };
}

async function stageDesktop(upstream, staging) {
  const app = join(staging, 'application');
  const backend = join(staging, 'backend');
  const runtime = join(staging, 'runtime');
  const notices = join(staging, 'notices');
  const desktop = join(root, 'apps', 'desktop');
  await Promise.all([app, backend, runtime, notices].map((path) => mkdir(path)));
  const plan = productionPlan(root);
  const graph = stageProduction(root, root, backend, plan);
  await copyFile(join(root, 'NOTICE'), join(backend, 'NOTICE'));
  const thirdParty = join(backend, 'THIRD_PARTY_NOTICES.md');
  const inventory = (await readFile(thirdParty, 'utf8')).replaceAll('\r\n', '\n');
  const internalHeading = '# Proposed release third-party notices\n\n' +
    'This inventory accompanies the restricted internal package and is pending maintainer approval.\n';
  assert.ok(inventory.startsWith(internalHeading), 'Expected the reviewed third-party attribution inventory');
  await writeFile(thirdParty, '# API Scenario Studio desktop third-party notices\n\n' +
    'See the installer notice inventory for additional licenses covering the desktop shell, runtimes and installer.\n' +
    inventory.slice(internalHeading.length));
  await copyFile(join(desktop, 'backend.mjs'), join(backend, 'backend.mjs'));
  await copyFile(join(desktop, 'dist', 'worker.js'), join(backend, 'dist', 'worker.js'));
  for (const file of ['main.js', 'preload.cjs', 'backend.js', 'state.js', 'text.js']) {
    await copyFile(join(desktop, 'dist', file), join(app, file));
  }
  const { name, version, author, homepage, license, description } = project;
  await writeFile(join(app, 'package.json'), jsonBytes({
    name, version, author: author ?? { name: 'API Scenario Studio contributors' }, homepage, license, description,
    private: true, type: 'module', main: 'main.js',
    ...(target.platform === 'linux' && { desktopName: application.appId + '.desktop' }),
  }));
  const [electronArchive, nodeArchive] = await Promise.all([upstream.electron, upstream.node]
    .map((artifact) => download(join(cache, 'upstream'), artifact)));
  extract(electronArchive, notices, ['LICENSE', 'LICENSES.chromium.html']);
  await copyFile(join(notices, 'LICENSE'), join(notices, 'LICENSE.electron.txt'));
  await rm(join(notices, 'LICENSE'));
  extract(nodeArchive, staging, [upstream.nodeRoot + '/' + upstream.nodeBinary, upstream.nodeRoot + '/LICENSE']);
  const binary = join(runtime, target.platform === 'win32' ? 'node.exe' : 'node');
  await copyFile(join(staging, upstream.nodeRoot, upstream.nodeBinary), binary);
  await copyFile(join(staging, upstream.nodeRoot, 'LICENSE'), join(runtime, 'LICENSE.node.txt'));
  if (target.platform !== 'win32') await chmod(binary, 0o755);
  assert.equal(run(binary, ['-p', 'JSON.stringify([process.versions.node,process.platform,process.arch])'],
    { cwd: runtime, env: {} }).trim(), JSON.stringify([versions.node, target.platform, target.arch]));
  const files = collectFiles(backend);
  return { plan, electronArchive, files, inventory: runtimeInventory({ build: root, stage: backend, plan, graph, files }) };
}

async function verifySigning(output, installers) {
  if (target.platform === 'win32') {
    const windows = [
      join(output, installers[0]),
      join(output, 'win-unpacked', 'api-scenario-studio.exe'),
    ];
    for (const file of windows) {
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '$ErrorActionPreference = "Stop"; Import-Module (Join-Path $PSHOME "Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1"); ' +
        '$status = (Get-AuthenticodeSignature -LiteralPath $env:STUDIO_SIGNED_FILE).Status; ' +
        'if ($status -ne $env:STUDIO_SIGNED_STATUS) { throw "Unexpected signature status: $status" }'],
      { cwd: output, env: { ...process.env, STUDIO_SIGNED_FILE: file,
        STUDIO_SIGNED_STATUS: release ? 'Valid' : 'NotSigned' } });
    }
    return { application: release ? 'authenticode' : 'unsigned', installer: release ? 'authenticode' : 'unsigned',
      notarization: 'not-applicable' };
  }
  if (target.platform === 'darwin') {
    const folders = (await readdir(output, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^mac(?:-|$)/u.test(entry.name));
    assert.equal(folders.length, 1, 'Expected exactly one packaged macOS application directory');
    const app = join(output, folders[0].name, 'API Scenario Studio.app');
    const image = join(output, installers[0]);
    run('codesign', ['--verify', '--deep', '--strict', app], { cwd: output });
    const describe = (file) => spawnSync('codesign', ['--display', '--verbose=4', file], {
      cwd: output, timeout: 15_000, encoding: 'utf8',
    });
    const appSignature = describe(app);
    if (appSignature.error) throw appSignature.error;
    assert.equal(appSignature.status, 0, appSignature.stderr);
    const installerSignature = describe(image);
    if (installerSignature.error) throw installerSignature.error;
    if (release) {
      assert.match(appSignature.stderr, /^Authority=Developer ID Application:/mu);
      assert.match(installerSignature.stderr, /^Authority=Developer ID Application:/mu);
      run('codesign', ['--verify', image], { cwd: output });
      run('xcrun', ['stapler', 'validate', app], { cwd: output, timeout: 120_000 });
      return { application: 'developer-id', installer: 'developer-id', notarization: 'stapled' };
    }
    assert.match(appSignature.stderr, /^Signature=adhoc$/mu);
    assert.equal(installerSignature.status, 1, installerSignature.stderr);
    assert.match(installerSignature.stderr, /code object is not signed at all/u);
    return { application: 'ad-hoc', installer: 'unsigned', notarization: 'not-notarized' };
  }
  return { application: 'unsigned', installer: 'unsigned', notarization: 'not-applicable' };
}

async function verifyPackagedBackend(resources, expectedFiles) {
  const backend = join(resources, 'backend');
  assert.deepEqual(collectFiles(backend), expectedFiles, 'The packaged backend differs from its verified inventory');
  const isolated = await mkdtemp(join(await realpath(tmpdir()), 'studio-desktop-runtime-'));
  try {
    await Promise.all(['backend', 'runtime'].map((name) =>
      cp(join(resources, name), join(isolated, name), { recursive: true, errorOnExist: true, force: false })));
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([name]) => /^(?:SystemRoot|WINDIR|TEMP|TMP|TMPDIR)$/iu.test(name)));
    console.log(run(process.execPath, ['--test', 'tests/integration/desktop.integration.test.mjs'], {
      cwd: root, env: { ...env, STUDIO_DESKTOP_STAGING: isolated }, timeout: 60_000,
    }).trim());
  } finally {
    await rm(isolated, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function packageDesktop() {
  const source = sourceIdentity();
  const authorization = mode === 'qualification' ? undefined : releaseContext(process.env, mode);
  if (!release) process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  const upstream = distributions(target.platform, target.arch);
  const builderPackage = readJson(join(root, 'node_modules', 'electron-builder', 'package.json'));
  assert.equal(builderPackage.version, versions.builder);
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(cache, 'build-'));
  const staging = join(work, 'staging');
  const output = join(work, 'package');
  await mkdir(staging);
  try {
    const staged = await stageDesktop(upstream, staging);
    const upstreamDirectory = join(cache, 'upstream');
    const verifiedLibrary = await stageFFmpeg(upstreamDirectory, target.platform, upstream.ffmpeg, join(staging, 'ffmpeg'));
    await stageRedistribution(upstreamDirectory, staging, target.platform);
    if (target.platform === 'win32' && !directoryOnly) {
      const archive = await download(upstreamDirectory, nsis);
      const nsisDirectory = join(staging, 'nsis');
      await mkdir(nsisDirectory);
      extract(archive, nsisDirectory, ['nsis-bundle/LICENSE', 'nsis-bundle/LICENSES']);
      const plugin = 'nsis-bundle/windows/Plugins/x86-unicode/StdUtils.dll';
      extract(archive, nsisDirectory, [plugin]);
      assert.equal((await identity(join(nsisDirectory, plugin))).sha256,
        'b72e9013a6204e9f01076dc38dabbf30870d44dfc66962adbf73619d4331601e',
        'StdUtils binary must match the unmodified upstream Unicode DLL');
      const bundle = join(nsisDirectory, 'nsis-bundle');
      const notice = await Promise.all(collectFiles(bundle, { skip: (path) => path === 'windows' }).map(async ({ path }) =>
        Buffer.concat([Buffer.from('\n----- ' + path + ' -----\n'), await readFile(join(bundle, path))])));
      await writeFile(join(staging, 'notices', 'LICENSE.nsis.txt'), Buffer.concat(notice));
    }
    if (target.platform === 'linux' && !directoryOnly && !preview) {
      const notice = await collectAppImageNotice(join(cache, 'upstream'));
      await writeFile(join(staging, 'notices', appImageNotice.file), notice);
    }
    await builder.build({ projectDir: root, publish: 'never', targets: targets(builder.Platform, builder.Arch, directoryOnly, mode),
      config: {
        ...builderConfig({ staging, output, electronArchive: staged.electronArchive,
          icons: join(root, 'apps', 'desktop', 'assets'), release }),
        afterExtract: ({ appOutDir }) => replaceDesktopLibraries(target.platform, appOutDir, verifiedLibrary),
        afterPack: ({ packager, appOutDir }) => verifyPackagedBackend(packager.getResourcesDir(appOutDir), staged.files),
      },
    });
    if (!directoryOnly) {
      const installers = selectedInstallers(target.platform, target.arch, project.version, mode);
      const signature = await verifySigning(output, installers);
      const artifacts = await writeDesktopEvidence({ output: join(work, 'evidence'), project: output, staging,
        installers, files: staged.files, source,
        target, upstream: { electron: upstream.electron, node: upstream.node, ffmpeg: upstream.ffmpeg }, runtime: staged.inventory,
        lockfileSha256: staged.plan.lockSha256, mode, signature, authorization,
        runner: { os: process.env.RUNNER_OS, arch: process.env.RUNNER_ARCH,
          image: process.env.ImageOS, imageVersion: process.env.ImageVersion },
        toolchain: { node: process.versions.node, npm: '10.9.4' },
      });
      console.log(JSON.stringify({ work, target, signature, artifacts }));
    } else {
      console.log(JSON.stringify({ work, target, output }));
    }
    if (!directoryOnly && process.env.GITHUB_OUTPUT) {
      await writeFile(process.env.GITHUB_OUTPUT, 'evidence=' + join(work, 'evidence') + '\n', { flag: 'a' });
    }
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (args.length === 0 || (args.length === 1 && (directoryOnly || release || preview))) await packageDesktop();
else if (args.length === 1 && args[0] === '--admit') {
  console.log(JSON.stringify({ source: sourceIdentity(), authorization: releaseContext(process.env) }));
}
else if (args.length === 3 && args[0] === '--assemble') {
  await assembleRelease(args[1], args[2], sourceIdentity(), project.version, releaseContext(process.env),
    productionPlan(root).lockSha256);
} else throw new Error('Usage: build.mjs [--dir | --unsigned-preview | --release | --admit | --assemble <target bundles> <output>]');

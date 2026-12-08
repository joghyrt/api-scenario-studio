import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { release, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { verifyActiveToolchain } from '../../../scripts/check-toolchain.mjs';
import { createInternalPackage } from '../../../scripts/package-internal.mjs';
import { pinnedToolchain } from '../../../scripts/release/candidate-admission.mjs';
import { loadCandidateBundle } from '../../../scripts/release/candidate-bundle.mjs';
import { collectFiles, jsonBytes, limits, readBoundedFile, sha256, verifyDigest } from '../../../scripts/release/files.mjs';
import { isolatedEnvironment, npmArgs, processLimits, run } from '../../../scripts/release/process.mjs';
import { assets, schemas } from '../../../scripts/release/production.mjs';
import { verifyInstalledFiles } from './installed-files.mjs';
import { createResourceEvidence, inspectInstallerState, inspectLauncher, observeInstallation, ownedCleanup,
  ownMeasuredLauncher, readInstallerUsage, removePartialPrefix, requireInstallExit } from './installer-diagnostics.mjs';
import { containmentProbe, installerContainment } from './installer-containment.mjs';
import { exerciseInstalledBrowser } from '../../e2e/installed-studio.mjs';
import { openBrowser } from '../../e2e/local-chromium.mjs';
import { exerciseSaveRecovery } from '../../e2e/save-recovery.mjs';
import { measureInstalledResources } from './installed-resources.mjs';
import { assertProcessesExited, trackBrowser } from './browser-processes.mjs';

const packageName = 'api-scenario-studio';
const runtimeMs = 10_000;
const prefixAndCacheBytes = 32 * 1024 ** 2;
const installFlags = ['--offline', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'];
const windows = process.platform === 'win32';
const launcherFiles = windows ? ['studio', 'studio.cmd', 'studio.ps1'] : ['studio'];
const control = '/api/v1';
const replayFingerprint = '486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3';
const resourceQualification = process.env.STUDIO_PACKAGING_RESOURCES === '1';

function bounded(promise, message, ms = runtimeMs) {
  return Promise.race([promise, delay(ms, undefined, { ref: false }).then(() => assert.fail(message))]);
}

function observe(child, timeout, label) {
  let stdout = '';
  let stderr = '';
  let outputBytes = 0;
  let limit;
  const push = (value, chunk) => {
    outputBytes += Buffer.byteLength(chunk);
    if (outputBytes > processLimits.outputBytes) {
      limit ??= 'output cap';
      child.kill('SIGKILL');
      return value;
    }
    return value + chunk;
  };
  child.stdout.setEncoding('utf8').on('data', (data) => { stdout = push(stdout, data); });
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr = push(stderr, data); });
  let closed = false;
  const settlement = new Promise((resolve) => child.once('close', () => {
    closed = true;
    resolve();
  }));
  const result = once(child, 'close').then(([code, signal]) => {
    assert.equal(limit, undefined, label + ' exceeded its ' + limit);
    return { code, signal, stdout, stderr };
  });
  const timer = setTimeout(() => {
    limit ??= 'deadline';
    child.kill('SIGKILL');
  }, timeout).unref();
  result.then(() => clearTimeout(timer), () => clearTimeout(timer));
  return {
    result,
    isSettled: () => closed,
    async finish() {
      try {
        if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      } finally {
        try {
          await bounded(settlement, label + ' did not exit after termination');
        } finally {
          if (!closed) {
            child.stdout.destroy();
            child.stderr.destroy();
            child.channel?.unref();
            child.unref();
          }
        }
      }
      await result;
    },
    async startup() {
      while (!stdout.includes('\n')) {
        const ended = await Promise.race([result, delay(10)]);
        assert.equal(ended, undefined, label + ' exited before listening');
      }
      const url = URL.parse(stdout.split('\n')[0].trim());
      assert.ok(url, label + ' did not announce a valid URL');
      assert.equal(url.hostname, '127.0.0.1');
      assert.equal(url.protocol, 'http:');
      return url;
    },
  };
}

function measure(prefix, cache) {
  function bytes(dir) {
    return readdirSync(dir).reduce((sum, leaf) => {
      const path = join(dir, leaf);
      const stat = lstatSync(path);
      return sum + (stat.isDirectory() ? bytes(path) : stat.size);
    }, 0);
  }
  const measurement = { prefixBytes: bytes(prefix), cacheBytes: bytes(cache) };
  assert.ok(measurement.prefixBytes + measurement.cacheBytes <= prefixAndCacheBytes, 'Install exceeded the isolated byte budget');
  return measurement;
}

function installerPreload(usage, networkEvent, milestone, marker) {
  const source = [
    "import { createHash } from 'node:crypto';",
    "import { subscribe } from 'node:diagnostics_channel';",
    "import { lstatSync, readFileSync, watch, writeFileSync } from 'node:fs';",
    "import process from 'node:process';",
    "if (process.platform !== 'win32') process.umask(0o022);",
    'let networkObserved = false;',
    'for (const channel of ["http.client.request.start", "net.client.socket"]) subscribe(channel, () => {',
    '  if (networkObserved) return;',
    '  networkObserved = true;',
    '  writeFileSync(' + JSON.stringify(networkEvent) + ', channel, { flag: "wx" });',
    '});',
    'process.once("exit", () => writeFileSync(' + JSON.stringify(usage) + ', JSON.stringify(process.resourceUsage())));',
  ];
  if (milestone) source.push(
    'const { prefix, path, size, sha256 } = ' + JSON.stringify(milestone) + ';',
    'const watcher = watch(prefix, { recursive: true, persistent: false }, () => {',
    '  const stat = lstatSync(path, { throwIfNoEntry: false });',
    '  if (!stat?.isFile() || stat.nlink !== 1 || stat.size !== size) return;',
    "  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== sha256) return;",
    '  watcher.close();',
    // Park npm before it can process another continuation. The parent owns
    // termination and verifies the file again after the process has exited.
    '  writeFileSync(' + JSON.stringify(marker) + ', "", { flag: "wx" });',
    '  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ' + runtimeMs + ');',
    '  throw new Error("Installer interruption controller did not terminate the child");',
    '});',
  );
  return 'data:text/javascript,' + encodeURIComponent(source.join('\n'));
}

function installation(input, outside, registry, id, archive, cleanup, report, npmCli) {
  const attempt = join(outside, id);
  mkdirSync(attempt);
  const prefix = join(attempt, 'install');
  const pkg = join(prefix, 'node_modules', packageName);
  mkdirSync(prefix);
  writeFileSync(join(prefix, 'package.json'), '{"private":true}\n', { flag: 'wx', mode: 0o644 });
  const session = join(attempt, 'npm-state');
  const { env, cache } = isolatedEnvironment(session, registry);
  const localArchive = join(session, 'package.tgz');
  if (archive === input.artifact) {
    verifyDigest(archive, input.manifest.artifact.sha256);
    copyFileSync(archive, localArchive);
  }
  const networkEvent = join(session, 'network-event');
  const containment = installerContainment({ prefix, session, outside });
  const args = ['install', '--prefix', prefix, ...installFlags, '--', localArchive];
  const spawnContained = (args, phase, usage) => {
    const observed = observeInstallation(() => {
      const entry = containment.launch(args);
      return spawn(entry.command, entry.args, { cwd: outside, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    }, {
      phase, report, readUsage: () => usage ? readInstallerUsage(usage) : null,
      inspectFailure: () => inspectInstallerState(prefix, cache, packageName, launcherFiles),
    });
    cleanup.push(observed);
    return observed;
  };
  const start = (args, phase, { milestone, marker } = {}) => {
    const usage = join(session, phase + '-usage.json');
    const preload = installerPreload(usage, networkEvent, milestone, marker);
    return spawnContained(npmArgs(args, ['--import', preload], npmCli), phase, usage);
  };
  const assertOffline = () => assert.ok(!existsSync(networkEvent), 'npm emitted a networking event');
  const execute = async (args, phase) => {
    const result = await start(args, phase).result;
    if (result.termination === 'exited' || result.termination === 'missing-archive') assertOffline();
    requireInstallExit(phase, result);
    return result;
  };
  return {
    prefix, pkg, env,
    async preflight() {
      if (windows) return containment.kind;
      const phase = 'containment-preflight';
      const observed = spawnContained(containmentProbe({ prefix, session, outside, registry }), phase);
      requireInstallExit(phase, await observed.result);
      return containment.kind;
    },
    async install(phase) {
      assert.deepEqual(readdirSync(cache), [], 'Installer must start with an empty isolated cache');
      if (archive === input.artifact) verifyDigest(localArchive, input.manifest.artifact.sha256);
      const started = performance.now();
      const { usage } = await execute(args, phase);
      verifyDigest(localArchive, input.manifest.artifact.sha256);
      assert.ok(usage, 'Expected valid installer resource observations');
      return { ...measure(prefix, cache), wallMs: Math.round(performance.now() - started), ...usage };
    },
    async interrupt() {
      assert.deepEqual(readdirSync(cache), []);
      verifyDigest(localArchive, input.manifest.artifact.sha256);
      const file = input.files.find(({ path }) => path === 'LICENSE');
      assert.ok(file && file.size > 0, 'Expected a nonempty application file as an interruption milestone');
      const path = join(pkg, file.path);
      const marker = join(session, 'materialized');
      const observed = start(args, 'controlled-interruption', { marker, milestone: { ...file, path, prefix } });
      let completed = false;
      observed.result.then(() => { completed = true; });
      while (!completed && !existsSync(marker)) await delay(5, undefined, { ref: false });
      if (!observed.interrupt()) {
        requireInstallExit('controlled-interruption', await observed.result);
        assert.fail('npm stopped before the application-file materialization gate');
      }
      const result = await observed.result;
      assert.equal(result.termination, 'controlled-interruption');
      assert.equal(result.exitSignal, 'SIGKILL', 'Expected the interrupted npm process to be terminated');
      assert.ok(result.settled, 'Expected the interrupted npm process to settle');
      assertOffline();
      verifyDigest(path, file.sha256);
      assert.ok(launcherFiles.every((name) => !lstatSync(join(prefix, 'node_modules/.bin', name), { throwIfNoEntry: false })),
        'The interrupted prefix already contains a launcher shim');
      return { ...measure(prefix, cache), materializedFile: { path: file.path, size: file.size, sha256: file.sha256 } };
    },
    removePartial() {
      removePartialPrefix(() => {
        assert.equal(dirname(realpathSync(attempt)), outside, 'Expected an owned sibling installation');
        rmSync(attempt, { recursive: true, maxRetries: 5, retryDelay: 100 });
        assert.ok(!existsSync(attempt));
      }, report);
    },
    async remove(phase) {
      await execute(['uninstall', '--prefix', prefix, ...installFlags, packageName], phase);
      assert.ok(!lstatSync(pkg, { throwIfNoEntry: false }));
      assert.ok(launcherFiles.every((name) => !lstatSync(join(prefix, 'node_modules/.bin', name), { throwIfNoEntry: false })));
      return measure(prefix, cache);
    },
  };
}

function shim(install) {
  const cwd = install.prefix;
  const path = join(cwd, 'node_modules/.bin/studio');
  let output;
  if (windows) {
    output = run(install.env.ComSpec, ['/d', '/c', 'node_modules\\.bin\\studio.cmd', '--help'], { cwd, env: install.env });
  } else {
    assert.equal(realpathSync(path), realpathSync(join(install.pkg, 'bin/studio.mjs')));
    output = run(path, ['--help'], { cwd, env: install.env });
  }
  assert.match(output, /studio run <workspace>/u);
}

function runtimePreload() {
  const source = [
    "import assert from 'node:assert/strict';",
    "import { Socket } from 'node:net';",
    "import process from 'node:process';",
    'const connect = Socket.prototype.connect;',
    'Socket.prototype.connect = function (first, ...rest) {',
    '  const options = Array.isArray(first) ? first[0] : first;',
    "  const host = typeof options === 'object' ? options.host : rest[0];",
    "  assert.equal(host, '127.0.0.1', 'Installed Studio attempted non-loopback networking');",
    '  return connect.call(this, first, ...rest);',
    '};',
    "if (process.send) process.on('message', (message) => {",
    "  if (message === 'SIGINT' || message === 'SIGTERM') { process.disconnect(); process.emit(message); }",
    '});',
  ].join('\n');
  return ['--import', 'data:text/javascript,' + encodeURIComponent(source)];
}

function cliProcess(install, outside, args) {
  return run(process.execPath, [...runtimePreload(), join(install.pkg, 'bin/studio.mjs'), ...args], { cwd: outside, env: install.env });
}

function installedSchemas(install, outside) {
  const script = join(outside, 'schemas.mjs');
  writeFileSync(script, [
    "import assert from 'node:assert/strict';",
    "import { createHash } from 'node:crypto';",
    "import { readFileSync } from 'node:fs';",
    "import process from 'node:process';",
    "import { pathToFileURL } from 'node:url';",
    'const [location, names] = process.argv.slice(2);',
    "const parent = pathToFileURL(location + '/').href;",
    "for (const name of ['control-server', 'mock-runtime', 'model', 'storage', 'validation']) {",
    "  const location = import.meta.resolve('@api-scenario-studio/' + name, parent);",
    "  assert.ok(location.startsWith(parent + 'node_modules/'));",
    '  await import(location);',
    '}',
    "for (const name of JSON.parse(names)) {",
    "  const location = import.meta.resolve('@api-scenario-studio/validation/schemas/v1/' + name, parent);",
    "  assert.ok(location.startsWith(parent + 'node_modules/'));",
    "  console.log(createHash('sha256').update(readFileSync(new URL(location))).digest('hex'));",
    '}',
  ].join('\n'), { flag: 'wx' });
  const output = run(process.execPath, ['--experimental-import-meta-resolve', script, install.pkg, JSON.stringify(schemas)],
    { cwd: outside, env: install.env });
  return output.split(/\r?\n/u);
}

async function request(url, path, status, options) {
  const response = await fetch(new URL(path, url), { ...options, signal: AbortSignal.timeout(runtimeMs) });
  assert.equal(response.status, status, path);
  return response;
}

async function studioJourney(cleanup, install, outside, workspace, expectedFiles) {
  const child = spawn(process.execPath, [...runtimePreload(), join(install.pkg, 'bin/studio.mjs'), 'ui', workspace], {
    cwd: outside, env: install.env, windowsHide: true, stdio: windows ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
  });
  const observed = observe(child, 4 * runtimeMs, 'Installed Studio');
  cleanup.push(observed);
  const url = await bounded(observed.startup(), 'Studio did not announce a listening URL');
  const types = ['text/html', 'text/javascript', 'text/css', 'text/plain'];
  for (const [index, path] of assets.entries()) {
    const route = path === 'index.html' ? '/' : '/' + path;
    const asset = await request(url, route, 200);
    assert.ok(asset.headers.get('content-type').startsWith(types[index]), path);
    assert.match(asset.headers.get('content-security-policy'), /frame-ancestors 'none'/u);
    assert.deepEqual(Buffer.from(await asset.arrayBuffer()), readFileSync(join(install.pkg, 'dist/studio', path)), path);
  }
  await request(url, control + '/health', 401);
  const token = new URLSearchParams(url.hash.slice(1)).get('bootstrap');
  assert.ok(token);
  const bootstrap = { method: 'POST', headers: { origin: url.origin, 'x-studio-bootstrap': token } };
  const { sessionToken, csrfToken } = await (await request(url, control + '/session', 200, bootstrap)).json();
  await request(url, control + '/session', 401, bootstrap);
  const read = { authorization: 'Bearer ' + sessionToken };
  await request(url, control + '/health', 200, { headers: read });
  const change = { method: 'POST', headers: { ...read, origin: url.origin, 'x-studio-csrf': csrfToken } };
  await request(url, control + '/services/catalog/start', 403, { method: 'POST', headers: { ...read, origin: url.origin } });
  const endpoints = [];
  for (const id of ['catalog', 'payments']) {
    const result = await (await request(url, control + '/services/' + id + '/start', 200, change)).json();
    const listener = new URL(result.url);
    assert.equal(listener.hostname, '127.0.0.1');
    assert.equal(listener.protocol, 'http:');
    endpoints.push(listener);
  }
  assert.equal(new Set([url.port, ...endpoints.map((u) => u.port)]).size, 3);
  assert.equal((await (await request(endpoints[0], '/products/1', 200)).json()).priceMinor, 1299);
  await request(endpoints[1], '/payments', 503, { method: 'POST' });
  await request(endpoints[1], '/payments', 200, { method: 'POST' });
  for (const id of ['catalog', 'payments']) await request(url, control + '/services/' + id + '/stop', 200, change);
  if (windows) child.send('SIGTERM');
  else assert.ok(child.kill('SIGTERM'));
  const settled = await bounded(observed.result, 'Installed Studio did not shut down');
  assert.deepEqual({ ...settled, stdout: '' }, { code: 0, signal: null, stdout: '', stderr: '' });
  for (const endpoint of [...endpoints, url]) {
    await assert.rejects(fetch(new URL('/', endpoint), { signal: AbortSignal.timeout(runtimeMs) }),
      (error) => error.cause?.code === 'ECONNREFUSED');
  }
  assert.deepEqual(collectFiles(workspace), expectedFiles);
  return { assetsVerified: types.length, authenticated: true, portsVerifiedClosed: endpoints.length + 1, checkoutUnchanged: true };
}

async function browserJourney(t, cleanup, install, cwd, workspace, label, exercise) {
  // Own the installed Node process directly. Killing cmd.exe does not terminate its children.
  const studio = await launchMeasuredStudio(cleanup, install, cwd, workspace, label, 65_000);
  const runScenario = (args) => JSON.parse(cliProcess(install, cwd, ['run', workspace, ...args]));
  // The registered teardown handles failures without replacing the journey's error.
  const { ports, observations } = await exercise(t, studio.launch, workspace, runScenario);
  const shutdown = await studio.close();
  for (const endpoint of ports) await verifyPortClosed(endpoint);
  t.diagnostic(JSON.stringify({ installedBrowserShutdown: shutdown,
    shutdown: windows ? 'Windows test-triggered SIGINT handler' : 'SIGINT' }));
  return { ...observations, portsVerifiedClosed: ports.length, launcher: shutdown };
}

async function installedRecovery(t, url, workspace) {
  let browserProcesses;
  const { page, unexpected } = await openBrowser(t, url.origin, (browser) => {
    browserProcesses = trackBrowser(browser);
    t.after(() => browserProcesses.close());
  });
  try {
    await exerciseSaveRecovery(page, unexpected, url.origin, url.href, workspace);
    const files = collectFiles(workspace);
    assert.ok(files.every(({ path }) => path !== '.studio-local/writer-v1.lock' && !path.includes('.studio-save-')));
    const observations = { conflictAndLostReceiptRecovered: true, writerMarkerAbsent: true, saveStagesAbsent: true,
      ...await browserProcesses.close() };
    t.diagnostic(JSON.stringify(observations));
    return { ports: [], observations };
  } finally {
    await browserProcesses.close();
  }
}

function verifyPortClosed(endpoint) {
  return assert.rejects(fetch(endpoint, { signal: AbortSignal.timeout(runtimeMs) }),
    (error) => error.cause?.code === 'ECONNREFUSED');
}

async function launchMeasuredStudio(cleanup, install, cwd, workspace, label, deadline = 90_000) {
  const finalReport = join(cwd, label + '-network.json');
  const probe = new URL('./resource-probe.mjs', import.meta.url).href;
  const started = performance.now();
  const child = spawn(process.execPath, [...runtimePreload(), '--import', probe,
    join(install.pkg, 'bin/studio.mjs'), 'ui', workspace], {
    cwd, env: { ...install.env, STUDIO_RESOURCE_PROBE_FINAL: finalReport },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const observed = observe(child, deadline, 'Installed Studio launcher');
  observed.result.catch(() => {});
  const samples = [];
  child.on('message', ({ sample }) => {
    if (sample) samples.push({ ...sample, receivedAt: performance.now() });
  });
  let inspection = 0;
  const inspect = () => inspectLauncher(child, ++inspection);
  const recordSamples = () => {
    const samplesFile = process.env.STUDIO_PACKAGING_RESOURCE_SAMPLES;
    if (resourceQualification && samplesFile) {
      appendFileSync(samplesFile, JSON.stringify({ label, samples: samples.map(({ receivedAt, ...sample }) =>
        ({ ...sample, receivedAfterSpawnMs: receivedAt - started })) }) + '\n');
    }
  };
  let launch;
  const ownership = ownMeasuredLauncher({
    child, observed, inspect, recordSamples,
    async verify(ports) {
      await assertProcessesExited(new Set([child.pid]));
      if (launch) await verifyPortClosed(launch.origin);
      await Promise.all(ports.map((port) => verifyPortClosed('http://127.0.0.1:' + port)));
    },
  });
  cleanup.push(ownership);
  launch = await bounded(observed.startup(), 'Studio did not announce a listening URL');
  return {
    launch, launchMs: performance.now() - started, started, snapshot: () => [...samples], inspect, cleanup: ownership.finish,
    async close() {
      const start = performance.now();
      if (windows) child.send('SIGINT');
      else assert.ok(child.kill('SIGINT'));
      const { code, signal, stderr } = await bounded(observed.result, 'Studio launcher did not shut down');
      const launcherShutdownMs = performance.now() - start;
      assert.equal(code, 0);
      assert.equal(signal, null);
      assert.equal(stderr.length, 0);
      const network = JSON.parse(readFileSync(finalReport, 'utf8'));
      assert.ok(network.listeners.length >= 1);
      assert.ok(network.listeners.every(({ stopped, accepted, closed }) => stopped && accepted === closed));
      assert.equal(network.clients.attempts, network.clients.closed);
      const checking = performance.now();
      await verifyPortClosed(launch.origin);
      const controlPortClosureCheckMs = performance.now() - checking;
      await assertProcessesExited(new Set([child.pid]));
      // The PID and port leave our ownership after verification and can be reused before suite teardown.
      ownership.releaseGracefully();
      recordSamples();
      return { launcherShutdownMs, controlPortClosureCheckMs,
        launcherVerifiedExited: true, listenersClosed: network.listeners.length,
        serverConnectionsAccepted: network.listeners.reduce((count, { accepted }) => count + accepted, 0),
        serverConnectionsClosed: network.listeners.reduce((count, { closed }) => count + closed, 0),
        clientConnections: network.clients };
    },
  };
}

const qualificationName = resourceQualification ? 'verified installed product resource workloads'
  : 'verified internal package installs offline, runs outside the monorepo, and recovers in sibling prefixes';
test(qualificationName, { timeout: resourceQualification ? 720_000 : 480_000 }, async (t) => {
    const root = resolve(import.meta.dirname, '../../..');
    const npmCli = process.env.npm_execpath;
    const qualificationToolchain = verifyActiveToolchain(npmCli);
    assert.deepEqual(qualificationToolchain, pinnedToolchain, 'Unexpected installed qualification toolchain');
    const bundle = process.env.STUDIO_QUALIFICATION_BUNDLE;
    const input = bundle ? loadCandidateBundle(root, bundle, {
      artifactSha256: process.env.STUDIO_QUALIFICATION_ARCHIVE_SHA256,
      manifestSha256: process.env.STUDIO_QUALIFICATION_MANIFEST_SHA256,
    }) : createInternalPackage();
    const cleanup = [];
    let outside;
    let closeRegistry;
    let appendEvidence;
    function report(stage, record) {
      const line = JSON.stringify({ stage, ...record, archiveSha256: input.manifest.artifact.sha256,
        profile: process.platform + '-' + process.arch });
      t.diagnostic(line);
      appendEvidence?.(line);
    }
    const reportInstaller = (record) => report('installer diagnostic', record);
    t.after(() => ownedCleanup({
      processes: cleanup, sentinel: closeRegistry, directories: [outside, input.output], report: reportInstaller,
      remove: (directory) => {
        rmSync(directory, { recursive: true, maxRetries: 5, retryDelay: 100 });
        assert.ok(!existsSync(directory));
      },
    }));
    const requestedEvidence = resourceQualification ? process.env.STUDIO_PACKAGING_RESOURCE_EVIDENCE
      : process.env.STUDIO_PACKAGING_PRODUCT_EVIDENCE;
    if (requestedEvidence) {
      assert.deepEqual(input.manifest.source, {
        commit: process.env.STUDIO_PACKAGING_EXPECTED_COMMIT, tree: process.env.STUDIO_PACKAGING_EXPECTED_TREE,
      });
      appendEvidence = createResourceEvidence(requestedEvidence);
    }
    const parent = realpathSync(process.env.STUDIO_PACKAGING_INSTALL_PARENT ?? tmpdir());
    outside = mkdtempSync(join(parent, 'studio-install-'));
    const fromRepo = relative(root, outside);
    assert.ok(isAbsolute(fromRepo) || fromRepo.split(sep)[0] === '..', 'Place the consumer outside the source checkout');
    const cwd = join(outside, 'cwd');
    mkdirSync(cwd);
    let installerRequests = 0;
    let installerConnections = 0;
    const registry = createServer((_req, reply) => { installerRequests++; reply.writeHead(500).end(); });
    registry.on('connection', () => { installerConnections++; });
    // The test uses an ephemeral unprivileged consumer directory and a local registry sentinel.
    registry.listen(0, '127.0.0.1');
    let registryClosed;
    closeRegistry = () => registryClosed ??= bounded(new Promise((resolve, reject) => {
      registry.close((error) => error ? reject(error) : resolve());
      registry.closeAllConnections();
    }), 'Installer registry sentinel did not close');
    await once(registry, 'listening');
    const registryUrl = 'http://127.0.0.1:' + registry.address().port + '/';
    const sentinel = await fetch(registryUrl, { headers: { connection: 'close' }, signal: AbortSignal.timeout(runtimeMs) });
    assert.equal(sentinel.status, 500);
    await sentinel.arrayBuffer();
    assert.deepEqual({ installerConnections, installerRequests }, { installerConnections: 1, installerRequests: 1 });
    installerConnections = 0;
    installerRequests = 0;
    for (let ancestor = cwd; ; ancestor = dirname(ancestor)) {
      assert.ok(!existsSync(join(ancestor, 'node_modules')), 'An ancestor node_modules is present. Select a clean STUDIO_PACKAGING_INSTALL_PARENT.');
      if (dirname(ancestor) === ancestor) break;
    }
    const archive = input.artifact;
    const setup = (id, file = archive) => installation(input, outside, registryUrl, id, file, cleanup, reportInstaller, npmCli);
    const previous = setup('previous-0.1.0');
    const containment = await previous.preflight();
    const initial = await previous.install('initial-install');
    const { examples: originalExamples, permissions: initialPermissions } = verifyInstalledFiles(input, previous);
    shim(previous);
    const user = join(cwd, 'user workspaces');
    cpSync(join(previous.pkg, 'examples'), user, { recursive: true, errorOnExist: true });
    const checkout = join(user, 'checkout');
    const typed = join(user, 'typed-replay');
    const verifiedSchemas = installedSchemas(previous, cwd);
    assert.deepEqual(verifiedSchemas, input.manifest.schemas.map(({ sha256: digest }) => digest));
    const sbom = JSON.parse(readFileSync(join(input.verified, input.manifest.runtimeSbom.file), 'utf8'));
    const external = input.manifest.installedDependencyPaths.filter(({ kind }) => kind === 'external');
    report('installed archive verified', {
      source: input.manifest.source, buildToolchain: input.manifest.toolchain, qualificationToolchain,
      compressedBytes: input.manifest.artifact.bytes, inflatedBytes: input.manifest.artifact.inflatedBytes,
      files: input.files.length, externalPaths: external.length,
      externalDistributions: new Set(external.map(({ name, version }) => name + '@' + version)).size,
      shims: initialPermissions.shims.length, fileInventorySha256: input.manifest.fileInventory.sha256,
      runtimeSbomSha256: input.manifest.runtimeSbom.sha256, lockfileSha256: input.manifest.lockfileSha256,
      releaseManifestSha256: sha256(readBoundedFile(join(input.verified, 'release-manifest.json'), 256 * 1024)),
      dependencyGraphSha256: sha256(jsonBytes(input.manifest.installedDependencyPaths)),
      checksumsSha256: sha256(readBoundedFile(join(input.verified, 'SHA256SUMS'), 4096)),
      sbomComponents: sbom.components.length,
      sbomEdges: sbom.dependencies.reduce((sum, { dependsOn }) => sum + dependsOn.length, 0),
      verifiedArchiveSbomAndChecksums: true, containment, installerDeadlineMs: processLimits.installMs,
      verifiedSchemas: verifiedSchemas.length, installedExecutableInvoked: true,
    });
    if (resourceQualification) {
      await measureInstalledResources(t, checkout, cwd, input.manifest, qualificationToolchain,
        (workspace, label) => launchMeasuredStudio(cleanup, previous, cwd, workspace, label), report);
      assert.deepEqual(collectFiles(join(previous.pkg, 'examples')), originalExamples);
      await previous.remove('uninstall-previous');
      await closeRegistry();
      assert.deepEqual({ installerConnections, installerRequests }, { installerConnections: 0, installerRequests: 0 });
      assert.deepEqual(collectFiles(user), originalExamples);
      report('integrity and cleanup', { installedExamplesUnchanged: true, userExamplesUnchanged: true,
        installerConnections, installerRequests, installerRemoved: true });
      return;
    }

    const result = JSON.parse(cliProcess(previous, cwd, ['run', checkout, '--scenario', 'checkout-recovery']));
    assert.equal(result.status, 'passed');
    assert.deepEqual([result.formatVersion, result.executionVersion], [1, 1]);
    assert.deepEqual(result.steps.map(({ observedStatus }) => observedStatus), [200, 503, 200]);
    assert.deepEqual(result.steps.flatMap(({ assertions }) => assertions.map(({ status }) => status)), Array(4).fill('passed'));
    report('installed checkout', { status: result.status, formatVersion: result.formatVersion,
      executionVersion: result.executionVersion, steps: result.steps.map(({ observedStatus }) => observedStatus),
      assertions: result.steps.flatMap(({ assertions }) => assertions.map(({ status }) => status)) });
    const replay = JSON.parse(cliProcess(previous, cwd, [
      'run', typed, '--scenario', 'typed-replay', '--seed', '31', '--logical-start', '2026-01-03T04:05:06.000Z',
      '--expected-revision', '34b8f6eaef68253b5ed86f302ac70c6b3f64fd45f22e9f6c718885f1365e0a3c', '--expected-execution-version', '1',
    ]));
    assert.equal(replay.status, 'passed');
    assert.deepEqual([replay.formatVersion, replay.executionVersion], [1, 1]);
    assert.deepEqual(replay.steps.map(({ observedStatus }) => observedStatus), [200, 200, 202, 200]);
    assert.equal(replay.replay.fingerprint, replayFingerprint);
    report('typed replay', { status: replay.status, formatVersion: replay.formatVersion, executionVersion: replay.executionVersion,
      steps: replay.steps.map(({ observedStatus }) => observedStatus), fingerprint: replay.replay.fingerprint });
    const checkoutFiles = originalExamples.filter(({ path }) => path.startsWith('checkout/'))
      .map((file) => ({ ...file, path: file.path.slice('checkout/'.length) }));
    report('installed control', await studioJourney(cleanup, previous, cwd, checkout, checkoutFiles));
    if (process.env.STUDIO_PACKAGING_BROWSER === '1') {
      const browserCheckout = join(cwd, 'browser checkout');
      cpSync(checkout, browserCheckout, { recursive: true, errorOnExist: true });
      // Reproduce the accepted M4.2 replay inputs without changing either maintained example.
      const paymentsPath = join(browserCheckout, 'services/payments.json');
      const payments = JSON.parse(readFileSync(paymentsPath, 'utf8'));
      payments.rules[0].response.delayMs = 900;
      writeFileSync(paymentsPath, JSON.stringify(payments));
      report('installed editor', await browserJourney(t, cleanup, previous, cwd, browserCheckout, 'browser', exerciseInstalledBrowser));
      const recoveryCheckout = join(cwd, 'recovery checkout');
      cpSync(checkout, recoveryCheckout, { recursive: true, errorOnExist: true });
      report('save recovery', await browserJourney(t, cleanup, previous, cwd, recoveryCheckout, 'recovery', installedRecovery));
    }
    assert.deepEqual(collectFiles(join(previous.pkg, 'examples')), originalExamples);

    const fail = setup('failed-sibling', join(cwd, 'missing.tgz'));
    await assert.rejects(() => fail.install('expected-failed-sibling'), { termination: 'missing-archive' });
    shim(previous);
    const interrupted = setup('interrupted-sibling');
    const partial = await interrupted.interrupt();
    shim(previous);
    interrupted.removePartial();
    shim(previous);
    const next = setup('next-0.1.0');
    const sibling = await next.install('new-sibling-install');
    assert.deepEqual(verifyInstalledFiles(input, next).permissions, initialPermissions);
    shim(next);
    shim(previous);
    const removed = await next.remove('uninstall-sibling');
    const reinstall = setup('reinstalled-0.1.0');
    const recovered = await reinstall.install('reinstall');
    assert.deepEqual(verifyInstalledFiles(input, reinstall).permissions, initialPermissions);
    shim(reinstall);
    await previous.remove('uninstall-previous');
    await reinstall.remove('uninstall-reinstall');
    assert.deepEqual(collectFiles(user), originalExamples);
    await closeRegistry();
    assert.equal(installerRequests, 0);
    assert.equal(installerConnections, 0);
    report('installer recovery', { expectedMissingArchive: true, partialPrefixRemoved: true, previousShimWorked: true,
      siblingVerified: true, reinstallVerified: true, uninstalledPrefixes: 3, materializedFile: partial.materializedFile,
      initial, sibling, reinstall: recovered });
    report('integrity and cleanup', { installedExamplesUnchanged: true, userExamplesUnchanged: true,
      installerConnections, installerRequests, installerRemoved: true });
    t.diagnostic(JSON.stringify({
      platform: process.platform, release: release(), arch: process.arch, cwdOutsideCheckout: true,
      source: input.manifest.source, buildToolchain: input.manifest.toolchain, qualificationToolchain,
      runtimeSbom: input.manifest.runtimeSbom.sha256, fileInventory: input.manifest.fileInventory.sha256,
      artifact: input.manifest.artifact, fileCount: input.files.length, externalPaths: 57, externalDistributions: 48,
      runtimeMs, installerMs: processLimits.installMs, installerNodeHeapMiB: processLimits.nodeHeapMiB,
      containment,
      installerOutputBytes: processLimits.outputBytes, prefixAndCacheBytes, archiveLimits: limits,
      initial, permissions: initialPermissions, interrupted: partial, sibling, removed, reinstall: recovered,
      installerConnections, installerRequests,
    }));
  });

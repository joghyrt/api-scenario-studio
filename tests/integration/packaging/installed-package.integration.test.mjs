import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { release, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createInternalPackage } from '../../../scripts/package-internal.mjs';
import { collectFiles, limits, readBoundedFile, verifyDigest } from '../../../scripts/release/files.mjs';
import { isolatedEnvironment, npmArgs, processLimits, run } from '../../../scripts/release/process.mjs';
import { assets, schemas } from '../../../scripts/release/production.mjs';
import { verifyInstalledFiles } from './installed-files.mjs';
import { containmentProbe, installerContainment } from './installer-containment.mjs';
import { exerciseInstalledBrowser } from '../../e2e/installed-studio.mjs';
import { openBrowser } from '../../e2e/local-chromium.mjs';
import { exerciseSaveRecovery } from '../../e2e/save-recovery.mjs';
import { measureInstalledResources } from './installed-resources.mjs';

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
    async finish() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await bounded(result, label + ' did not exit after termination');
    },
    async startup() {
      while (!stdout.includes('\n')) {
        const ended = await Promise.race([result, delay(10)]);
        assert.equal(ended, undefined, label + ' exited before listening');
      }
      const url = new URL(stdout.split('\n')[0].trim());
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

function installation(input, outside, registry, id, archive) {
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
  const usage = join(session, 'usage.json');
  const networkEvent = join(session, 'network-event');
  const containment = installerContainment({ prefix, session, outside });
  const args = ['install', '--prefix', prefix, ...installFlags, '--', localArchive];
  const spawnContained = (args, label) => {
    const entry = containment.launch(args);
    const child = spawn(entry.command, entry.args, { cwd: outside, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return { child, observed: observe(child, processLimits.installMs, label) };
  };
  const start = (args, { milestone, marker } = {}) => {
    const preload = installerPreload(usage, networkEvent, milestone, marker);
    return spawnContained(npmArgs(args, ['--import', preload]), containment.kind + ' npm ' + args[0]);
  };
  const assertOffline = () => assert.ok(!existsSync(networkEvent), 'npm emitted a networking event');
  const execute = async (args) => {
    const { observed } = start(args);
    const { code, stderr } = await observed.result;
    assertOffline();
    if (code === 0) return;
    const logDir = join(cache, '_logs');
    const log = existsSync(logDir) ? readdirSync(logDir).filter((file) => file.endsWith('-debug-0.log')).sort().at(-1) : undefined;
    const detail = log && readBoundedFile(join(logDir, log), processLimits.outputBytes).toString('utf8')
      .split(/\r?\n/u).filter((line) => /(?:ERR_ACCESS_DENIED|permission|resource)/u.test(line)).join('\n');
    throw Object.assign(new Error(detail || stderr || 'npm installer failed'), { status: code, stderr });
  };
  return {
    prefix, pkg, env,
    async preflight() {
      if (windows) return containment.kind;
      const { observed } = spawnContained(containmentProbe({ prefix, session, outside, registry }), containment.kind + ' preflight');
      const { code, stderr } = await observed.result;
      assert.equal(code, 0, containment.kind + ' installer containment unavailable: ' + stderr);
      return containment.kind;
    },
    async install() {
      assert.deepEqual(readdirSync(cache), [], 'Installer must start with an empty isolated cache');
      if (archive === input.artifact) verifyDigest(localArchive, input.manifest.artifact.sha256);
      const started = Date.now();
      await execute(args);
      verifyDigest(localArchive, input.manifest.artifact.sha256);
      const { maxRSS, userCPUTime, systemCPUTime } = JSON.parse(readFileSync(usage, 'utf8'));
      return { ...measure(prefix, cache), wallMs: Date.now() - started, maxRssKiB: maxRSS, cpuMicroseconds: userCPUTime + systemCPUTime };
    },
    async interrupt(cleanup) {
      assert.deepEqual(readdirSync(cache), []);
      verifyDigest(localArchive, input.manifest.artifact.sha256);
      const file = input.files.find(({ path }) => path === 'LICENSE');
      assert.ok(file && file.size > 0, 'Expected a nonempty application file as an interruption milestone');
      const path = join(pkg, file.path);
      const marker = join(session, 'materialized');
      const { child, observed } = start(args, { marker, milestone: { ...file, path, prefix } });
      cleanup.push(observed.finish);
      const started = (async () => {
        while (!existsSync(marker) && child.exitCode === null && child.signalCode === null) await delay(5, undefined, { ref: false });
        assert.ok(existsSync(marker), 'npm did not reach the application-file materialization gate');
        assert.ok(child.kill('SIGKILL'), 'npm completed before it could be interrupted');
        const result = await observed.result;
        assert.equal(result.signal, 'SIGKILL', 'Expected the interrupted npm process to be terminated');
        assertOffline();
        verifyDigest(path, file.sha256);
        assert.ok(launcherFiles.every((name) => !lstatSync(join(prefix, 'node_modules/.bin', name), { throwIfNoEntry: false })),
          'The interrupted prefix already contains a launcher shim');
        return { ...measure(prefix, cache), materializedFile: { path: file.path, size: file.size, sha256: file.sha256 } };
      })();
      return bounded(started, 'npm did not enter the ordinary install phase', processLimits.installMs);
    },
    removePartial() {
      assert.equal(dirname(realpathSync(attempt)), outside, 'Expected an owned sibling installation');
      rmSync(attempt, { recursive: true, maxRetries: 5, retryDelay: 100 });
      assert.ok(!existsSync(attempt));
    },
    async remove() {
      await execute(['uninstall', '--prefix', prefix, ...installFlags, packageName]);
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
    "if (process.send) process.once('message', () => { process.disconnect(); process.emit('SIGTERM'); });",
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
  cleanup.push(observed.finish);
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
  if (windows) child.send('stop');
  else assert.ok(child.kill('SIGTERM'));
  const settled = await bounded(observed.result, 'Installed Studio did not shut down');
  assert.deepEqual({ ...settled, stdout: '' }, { code: 0, signal: null, stdout: '', stderr: '' });
  for (const endpoint of [...endpoints, url]) {
    await assert.rejects(fetch(new URL('/', endpoint), { signal: AbortSignal.timeout(runtimeMs) }),
      (error) => error.cause?.code === 'ECONNREFUSED');
  }
  assert.deepEqual(collectFiles(workspace), expectedFiles);
}

async function browserJourney(t, cleanup, install, cwd, workspace, exercise) {
  const preload = join(cwd, basename(workspace) + '-shutdown.mjs');
  writeFileSync(preload, [
    "import process from 'node:process';",
    "process.stdin.once('data', () => { process.stdin.pause(); process.emit('SIGINT'); });",
  ].join('\n'), { flag: 'wx' });
  const env = {
    ...install.env,
    STUDIO_QUALIFICATION_WORKSPACE: workspace,
    NODE_OPTIONS: '--import=' + pathToFileURL(preload).href,
  };
  const child = windows
    ? spawn(env.ComSpec, ['/d', '/v:off', '/s', '/c', '"node_modules\\.bin\\studio.cmd ui "%STUDIO_QUALIFICATION_WORKSPACE%""'], {
      cwd: install.prefix, env, windowsHide: true, windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'],
    })
    : spawn(join(install.prefix, 'node_modules/.bin/studio'), ['ui', workspace], {
      cwd, env: install.env, stdio: ['ignore', 'pipe', 'pipe'],
    });
  const observed = observe(child, 65_000, 'Installed Studio browser launcher');
  const stop = () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (windows) child.stdin.end('stop');
    else child.kill('SIGINT');
  };
  cleanup.push(async () => {
    stop();
    try { await bounded(observed.result, 'Installed browser launcher did not shut down'); }
    finally { await observed.finish(); }
  });
  const url = await bounded(observed.startup(), 'Studio shim did not announce a listening URL');
  const runScenario = (args) => JSON.parse(cliProcess(install, cwd, ['run', workspace, ...args]));
  const ports = await exercise(t, url, workspace, runScenario);
  const stopped = performance.now();
  stop();
  const { code, signal, stderr } = await bounded(observed.result, 'Installed browser launcher did not shut down');
  assert.equal(code, 0);
  assert.equal(signal, null);
  assert.equal(stderr.length, 0);
  for (const endpoint of [...ports, url.origin]) {
    await assert.rejects(fetch(endpoint, { signal: AbortSignal.timeout(runtimeMs) }), (error) => error.cause?.code === 'ECONNREFUSED');
  }
  t.diagnostic(JSON.stringify({ installedBrowserShutdownMs: Math.round(performance.now() - stopped),
    shutdown: windows ? 'Windows test-triggered SIGINT handler' : 'SIGINT' }));
}

async function installedRecovery(t, url, workspace) {
  const { page, browser, unexpected } = await openBrowser(t, url.origin);
  try {
    await exerciseSaveRecovery(page, unexpected, url.origin, url.href, workspace);
    const files = collectFiles(workspace);
    assert.ok(files.every(({ path }) => path !== '.studio-local/writer-v1.lock' && !path.includes('.studio-save-')));
    t.diagnostic('Installed conflict recovery preserved the draft and external bytes and released writer ownership.');
    return [];
  } finally {
    await browser.close();
  }
}

async function launchMeasuredStudio(cleanup, install, cwd, workspace, label) {
  const samples = join(cwd, label + '.jsonl');
  const preload = join(cwd, label + '-memory.mjs');
  writeFileSync(preload, [
    "import process from 'node:process';",
    "import { appendFileSync } from 'node:fs';",
    'let count = 0;',
    'const measure = () => {',
    '  const { rss, heapUsed } = process.memoryUsage();',
    '  appendFileSync(' + JSON.stringify(samples) + ', JSON.stringify({ rss, heapUsed }) + "\\n");',
    '  if (++count === 180) clearInterval(timer);',
    '};',
    'const timer = setInterval(measure, 500).unref();',
    'measure();',
  ].join('\n'), { flag: 'wx' });
  const started = performance.now();
  const child = spawn(process.execPath, [...runtimePreload(), '--import', pathToFileURL(preload).href,
    join(install.pkg, 'bin/studio.mjs'), 'ui', workspace], {
    cwd, env: install.env, windowsHide: true, stdio: windows ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
  });
  const observed = observe(child, 90_000, 'Installed Studio resource launcher');
  cleanup.push(observed.finish);
  const launch = await bounded(observed.startup(), 'Measured Studio did not announce a listening URL');
  const launchMs = performance.now() - started;
  const snapshot = () => readFileSync(samples, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line));
  return {
    launch, launchMs, started, snapshot,
    async close() {
      const start = performance.now();
      if (windows) child.send('stop');
      else assert.ok(child.kill('SIGINT'));
      const { code, signal, stderr } = await bounded(observed.result, 'Measured Studio launcher did not shut down');
      assert.equal(code, 0);
      assert.equal(signal, null);
      assert.equal(stderr.length, 0);
      await assert.rejects(fetch(launch.origin, { signal: AbortSignal.timeout(runtimeMs) }), (error) => error.cause?.code === 'ECONNREFUSED');
      return performance.now() - start;
    },
  };
}

const qualificationName = resourceQualification ? 'verified installed product resource workloads'
  : 'verified internal package installs offline, runs outside the monorepo, and recovers in sibling prefixes';
test(qualificationName, { timeout: resourceQualification ? 720_000 : 480_000 }, async (t) => {
    const input = createInternalPackage();
    const cleanup = [];
    let outside;
    t.after(async () => {
      const results = await Promise.allSettled(cleanup.map((finish) => finish()));
      const failures = results.filter(({ status }) => status === 'rejected').map(({ reason }) => reason);
      for (const directory of [outside, input.output]) {
        if (!directory) continue;
        try {
          rmSync(directory, { recursive: true, maxRetries: 5, retryDelay: 100 });
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length) throw new AggregateError(failures, 'Packaging test cleanup failed');
    });
    const parent = realpathSync(process.env.STUDIO_PACKAGING_INSTALL_PARENT ?? tmpdir());
    outside = mkdtempSync(join(parent, 'studio-install-'));
    const fromRepo = relative(dirname(dirname(input.output)), outside);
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
    const closeRegistry = () => registryClosed ??= bounded(new Promise((resolve, reject) => {
      registry.close((error) => error ? reject(error) : resolve());
      registry.closeAllConnections();
    }), 'Installer registry sentinel did not close');
    cleanup.push(closeRegistry);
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
    const setup = (id, file = archive) => installation(input, outside, registryUrl, id, file);
    const previous = setup('previous-0.1.0');
    const containment = await previous.preflight();
    const initial = await previous.install();
    const { examples: originalExamples, permissions: initialPermissions } = verifyInstalledFiles(input, previous);
    shim(previous);
    const user = join(cwd, 'user workspaces');
    cpSync(join(previous.pkg, 'examples'), user, { recursive: true, errorOnExist: true });
    const checkout = join(user, 'checkout');
    const typed = join(user, 'typed-replay');
    assert.deepEqual(installedSchemas(previous, cwd), input.manifest.schemas.map(({ sha256 }) => sha256));
    if (resourceQualification) {
      await measureInstalledResources(t, checkout, cwd, input.manifest,
        (workspace, label) => launchMeasuredStudio(cleanup, previous, cwd, workspace, label));
      await previous.remove();
      await closeRegistry();
      assert.deepEqual({ installerConnections, installerRequests }, { installerConnections: 0, installerRequests: 0 });
      assert.deepEqual(collectFiles(user), originalExamples);
      return;
    }

    const result = JSON.parse(cliProcess(previous, cwd, ['run', checkout, '--scenario', 'checkout-recovery']));
    assert.equal(result.status, 'passed');
    assert.deepEqual([result.formatVersion, result.executionVersion], [1, 1]);
    assert.deepEqual(result.steps.map(({ observedStatus }) => observedStatus), [200, 503, 200]);
    assert.deepEqual(result.steps.flatMap(({ assertions }) => assertions.map(({ status }) => status)), Array(4).fill('passed'));
    const replay = JSON.parse(cliProcess(previous, cwd, [
      'run', typed, '--scenario', 'typed-replay', '--seed', '31', '--logical-start', '2026-01-03T04:05:06.000Z',
      '--expected-revision', '34b8f6eaef68253b5ed86f302ac70c6b3f64fd45f22e9f6c718885f1365e0a3c', '--expected-execution-version', '1',
    ]));
    assert.equal(replay.status, 'passed');
    assert.deepEqual([replay.formatVersion, replay.executionVersion], [1, 1]);
    assert.deepEqual(replay.steps.map(({ observedStatus }) => observedStatus), [200, 200, 202, 200]);
    assert.equal(replay.replay.fingerprint, replayFingerprint);
    const checkoutFiles = originalExamples.filter(({ path }) => path.startsWith('checkout/'))
      .map((file) => ({ ...file, path: file.path.slice('checkout/'.length) }));
    await studioJourney(cleanup, previous, cwd, checkout, checkoutFiles);
    if (process.env.STUDIO_PACKAGING_BROWSER === '1') {
      const browserCheckout = join(cwd, 'browser checkout');
      cpSync(checkout, browserCheckout, { recursive: true, errorOnExist: true });
      // Reproduce the accepted M4.2 replay inputs without changing either maintained example.
      const paymentsPath = join(browserCheckout, 'services/payments.json');
      const payments = JSON.parse(readFileSync(paymentsPath, 'utf8'));
      payments.rules[0].response.delayMs = 900;
      writeFileSync(paymentsPath, JSON.stringify(payments));
      await browserJourney(t, cleanup, previous, cwd, browserCheckout, exerciseInstalledBrowser);
      const recoveryCheckout = join(cwd, 'recovery checkout');
      cpSync(checkout, recoveryCheckout, { recursive: true, errorOnExist: true });
      await browserJourney(t, cleanup, previous, cwd, recoveryCheckout, installedRecovery);
      assert.deepEqual(collectFiles(join(previous.pkg, 'examples')), originalExamples);
    }

    const fail = setup('failed-sibling', join(cwd, 'missing.tgz'));
    await assert.rejects(fail.install, (error) => Number.isInteger(error.status) && error.status !== 0 && /ENOENT/u.test(error.stderr));
    shim(previous);
    const interrupted = setup('interrupted-sibling');
    const partial = await interrupted.interrupt(cleanup);
    shim(previous);
    interrupted.removePartial();
    shim(previous);
    const next = setup('next-0.1.0');
    const sibling = await next.install();
    assert.deepEqual(verifyInstalledFiles(input, next).permissions, initialPermissions);
    shim(next);
    shim(previous);
    const removed = await next.remove();
    const reinstall = setup('reinstalled-0.1.0');
    const recovered = await reinstall.install();
    assert.deepEqual(verifyInstalledFiles(input, reinstall).permissions, initialPermissions);
    shim(reinstall);
    await previous.remove();
    await reinstall.remove();
    assert.deepEqual(collectFiles(user), originalExamples);
    await closeRegistry();
    assert.equal(installerRequests, 0);
    assert.equal(installerConnections, 0);
    t.diagnostic(JSON.stringify({
      platform: process.platform, release: release(), arch: process.arch, cwdOutsideCheckout: true,
      source: input.manifest.source, toolchain: input.manifest.toolchain,
      runtimeSbom: input.manifest.runtimeSbom.sha256, fileInventory: input.manifest.fileInventory.sha256,
      artifact: input.manifest.artifact, fileCount: input.files.length, externalPaths: 57, externalDistributions: 48,
      runtimeMs, installerMs: processLimits.installMs, installerNodeHeapMiB: processLimits.nodeHeapMiB,
      containment,
      installerOutputBytes: processLimits.outputBytes, prefixAndCacheBytes, archiveLimits: limits,
      initial, permissions: initialPermissions, interrupted: partial, sibling, removed, reinstall: recovered,
      installerConnections, installerRequests,
    }));
  });

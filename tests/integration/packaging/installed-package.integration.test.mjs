import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { release, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createInternalPackage } from '../../../scripts/package-internal.mjs';
import { collectFiles, limits, verifyDigest } from '../../../scripts/release/files.mjs';
import { isolatedEnvironment, processLimits, run, runNpm, spawnNpm } from '../../../scripts/release/process.mjs';
import { assets, plannedMode, schemas, verifyProductionGraph } from '../../../scripts/release/production.mjs';

const packageName = 'api-scenario-studio';
const runtimeMs = 10_000;
const prefixAndCacheBytes = 32 * 1024 ** 2;
const installFlags = ['--offline', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'];
const windows = process.platform === 'win32';
const control = '/api/v1';
const replayFingerprint = '486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3';

function bounded(promise, message, ms = runtimeMs) {
  return Promise.race([promise, delay(ms, undefined, { ref: false }).then(() => assert.fail(message))]);
}

function observe(child, timeout, label) {
  let stdout = '';
  let stderr = '';
  const push = (value, chunk) => {
    const next = value + chunk;
    if (Buffer.byteLength(next) > processLimits.outputBytes) {
      child.kill('SIGKILL');
      return next.slice(0, processLimits.outputBytes);
    }
    return next;
  };
  child.stdout.setEncoding('utf8').on('data', (data) => { stdout = push(stdout, data); });
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr = push(stderr, data); });
  const result = once(child, 'close').then(([code, signal]) => ({ code, signal, stdout, stderr }));
  const timer = setTimeout(() => child.kill('SIGKILL'), timeout).unref();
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

function installation(input, outside, registry, id, archive) {
  const attempt = join(outside, id);
  mkdirSync(attempt);
  const prefix = join(attempt, 'install');
  const pkg = join(prefix, 'node_modules', packageName);
  mkdirSync(prefix);
  writeFileSync(join(prefix, 'package.json'), '{"private":true}\n', { flag: 'wx' });
  const session = join(attempt, 'npm-state');
  const { env, cache } = isolatedEnvironment(session, registry);
  const localArchive = join(session, 'package.tgz');
  if (archive === input.artifact) {
    verifyDigest(archive, input.manifest.artifact.sha256);
    copyFileSync(archive, localArchive);
  }
  const usage = join(session, 'usage.json');
  const preload = "import { writeFileSync } from 'node:fs'; import process from 'node:process'; "
    + "process.once('exit', () => writeFileSync(" + JSON.stringify(usage) + ', JSON.stringify(process.resourceUsage())));';
  const nodeOptions = ['--permission', '--allow-fs-read=*', '--allow-fs-write=' + prefix, '--allow-fs-write=' + session,
    '--import', 'data:text/javascript,' + encodeURIComponent(preload)];
  const npmOptions = { cwd: outside, env };
  const installer = { ...npmOptions, nodeOptions };
  const args = ['install', '--prefix', prefix, ...installFlags, '--', localArchive];
  return {
    prefix, pkg, env,
    install() {
      assert.deepEqual(readdirSync(cache), [], 'Installer must start with an empty isolated cache');
      if (archive === input.artifact) verifyDigest(localArchive, input.manifest.artifact.sha256);
      const started = Date.now();
      try {
        runNpm(args, installer);
      } catch (error) {
        const logDir = join(cache, '_logs');
        const log = existsSync(logDir) ? readdirSync(logDir).find((file) => file.endsWith('-debug-0.log')) : undefined;
        if (log) {
          const detail = readFileSync(join(logDir, log), 'utf8').split(/\r?\n/u).filter((line) => /(?:ERR_ACCESS_DENIED|permission|resource)/u.test(line));
          if (detail.length > 0) throw new Error(detail.join('\n'), { cause: error });
        }
        throw error;
      }
      verifyDigest(localArchive, input.manifest.artifact.sha256);
      const { maxRSS, userCPUTime, systemCPUTime } = JSON.parse(readFileSync(usage, 'utf8'));
      return { ...measure(prefix, cache), wallMs: Date.now() - started, maxRssKiB: maxRSS, cpuMicroseconds: userCPUTime + systemCPUTime };
    },
    async interrupt(cleanup) {
      assert.deepEqual(readdirSync(cache), []);
      verifyDigest(localArchive, input.manifest.artifact.sha256);
      const child = spawnNpm(args, installer);
      const observed = observe(child, processLimits.installMs, 'Interrupted install');
      cleanup.push(observed.finish);
      const started = (async () => {
        while (!existsSync(pkg) && child.exitCode === null && child.signalCode === null) await delay(2, undefined, { ref: false });
        assert.ok(existsSync(pkg), 'npm did not start materializing the owned package directory');
        assert.ok(child.kill('SIGKILL'), 'npm completed before it could be interrupted');
        const result = await observed.result;
        assert.notEqual(result.code, 0, 'Interrupted install reported success');
        return measure(prefix, cache);
      })();
      return bounded(started, 'npm did not enter the ordinary install phase', processLimits.installMs);
    },
    remove() {
      runNpm(['uninstall', '--prefix', prefix, ...installFlags, packageName], installer);
      assert.ok(!existsSync(pkg) && !existsSync(join(prefix, 'node_modules/.bin', windows ? 'studio.cmd' : 'studio')));
    },
  };
}

function shim(install) {
  const cwd = install.prefix;
  const path = join(cwd, 'node_modules/.bin/studio');
  assert.ok(existsSync(path));
  let output;
  if (windows) {
    assert.ok(lstatSync(path + '.cmd').isFile() && lstatSync(path + '.ps1').isFile());
    output = run(install.env.ComSpec, ['/d', '/c', 'node_modules\\.bin\\studio.cmd', '--help'], { cwd, env: install.env });
  } else {
    assert.equal(realpathSync(path), realpathSync(join(install.pkg, 'bin/studio.mjs')));
    output = run(path, ['--help'], { cwd, env: install.env });
  }
  assert.match(output, /studio run <workspace>/u);
}

function verifyInstalledFiles(input, install) {
  const expected = new Set([packageName, '.bin', '.package-lock.json']);
  assert.ok(readdirSync(join(install.prefix, 'node_modules')).every((folder) => expected.has(folder)),
    'npm installed dependencies outside the bundled application tree');
  assert.deepEqual(verifyProductionGraph(install.pkg, input.plan), input.graph);
  const files = collectFiles(install.pkg, {
    skip: (path) => /(?:^|\/)node_modules\/\.bin$/.test(path),
    mode: (path) => plannedMode(path),
  });
  assert.deepEqual(files, input.files, 'Installed application bytes differ from the verified archive');
  const workspace = join(install.pkg, 'examples');
  return collectFiles(workspace);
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

test('verified internal package installs offline, runs outside the monorepo, and recovers in sibling prefixes',
  { timeout: 480_000 }, async (t) => {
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
    const registry = createServer((_req, reply) => { installerRequests++; reply.writeHead(500).end(); });
    // The test uses an ephemeral unprivileged consumer directory and a local registry sentinel.
    registry.listen(0, '127.0.0.1');
    cleanup.push(() => new Promise((resolve, reject) => {
      registry.close((error) => error ? reject(error) : resolve());
      registry.closeAllConnections();
    }));
    await once(registry, 'listening');
    const registryUrl = 'http://127.0.0.1:' + registry.address().port + '/';
    for (let ancestor = cwd; ; ancestor = dirname(ancestor)) {
      assert.ok(!existsSync(join(ancestor, 'node_modules')), 'An ancestor node_modules is present. Select a clean STUDIO_PACKAGING_INSTALL_PARENT.');
      if (dirname(ancestor) === ancestor) break;
    }
    const archive = input.artifact;
    const setup = (id, file = archive) => installation(input, outside, registryUrl, id, file);
    const previous = setup('previous-0.1.0');
    const initial = previous.install();
    shim(previous);
    const originalExamples = verifyInstalledFiles(input, previous);
    const user = join(cwd, 'user workspaces');
    cpSync(join(previous.pkg, 'examples'), user, { recursive: true, errorOnExist: true });
    const checkout = join(user, 'checkout');
    const typed = join(user, 'typed-replay');
    assert.deepEqual(installedSchemas(previous, cwd), input.manifest.schemas.map(({ sha256 }) => sha256));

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

    const fail = setup('failed-upgrade', join(cwd, 'missing.tgz'));
    assert.throws(fail.install, (error) => Number.isInteger(error.status) && error.status !== 0 && /ENOENT/u.test(error.stderr));
    shim(previous);
    const interrupted = setup('interrupted-upgrade');
    const partial = await interrupted.interrupt(cleanup);
    shim(previous);
    const next = setup('next-0.1.0');
    const upgrade = next.install();
    shim(next);
    verifyInstalledFiles(input, next);
    shim(previous);
    next.remove();
    const reinstall = setup('reinstalled-0.1.0');
    const recovered = reinstall.install();
    shim(reinstall);
    verifyInstalledFiles(input, reinstall);
    previous.remove();
    reinstall.remove();
    assert.deepEqual(collectFiles(user), originalExamples);
    assert.equal(installerRequests, 0);
    t.diagnostic(JSON.stringify({
      platform: process.platform, release: release(), arch: process.arch, cwdOutsideCheckout: true,
      source: input.manifest.source, toolchain: input.manifest.toolchain,
      runtimeSbom: input.manifest.runtimeSbom.sha256, fileInventory: input.manifest.fileInventory.sha256,
      artifact: input.manifest.artifact, fileCount: input.files.length, externalPaths: 57, externalDistributions: 48,
      runtimeMs, installerMs: processLimits.installMs, installerNodeHeapMiB: processLimits.nodeHeapMiB,
      installerOutputBytes: processLimits.outputBytes, prefixAndCacheBytes, archiveLimits: limits,
      initial, interrupted: partial, upgrade, reinstall: recovered, installerRequests,
    }));
  });

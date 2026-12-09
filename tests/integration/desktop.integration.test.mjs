import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { ownBackends, startBackend, superviseBackend } from '../../apps/desktop/dist/backend.js';
import { readState, saveState } from '../../apps/desktop/dist/state.js';

const root = join(import.meta.dirname, '..', '..');

async function setup(t) {
  const cache = join(root, '.cache');
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(await realpath(cache), 'studio-desktop-test-'));
  const children = [];
  t.after(async () => {
    try {
      assert.ok(!(await Promise.all(children.map((child) => child.stop()))).includes('unresolved'));
    }
    finally { await rm(directory, { recursive: true, force: true, maxRetries: 5 }); }
  });
  const stage = process.env.STUDIO_DESKTOP_STAGING;
  const backend = join(stage ?? directory, 'backend');
  const runtime = stage === undefined ? process.execPath : join(stage, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
  if (stage === undefined) {
    await mkdir(join(backend, 'dist'), { recursive: true });
    await Promise.all([
      cp(join(root, 'apps', 'cli', 'bin'), join(backend, 'bin'), { recursive: true }),
      cp(join(root, 'apps', 'cli', 'dist', 'studio'), join(backend, 'dist', 'studio'), { recursive: true }),
      cp(join(root, 'examples', 'checkout'), join(backend, 'examples', 'checkout'), { recursive: true }),
    ]);
    await copyFile(join(root, 'apps', 'desktop', 'backend.mjs'), join(backend, 'backend.mjs'));
    await copyFile(join(root, 'apps', 'desktop', 'dist', 'worker.js'), join(backend, 'dist', 'worker.js'));
  }
  return { directory, start(action, path) {
    const child = startBackend(runtime, backend, action, path);
    children.push(child);
    return child;
  } };
}

function request(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(3_000) });
}

function refused(error) { return error.cause?.code === 'ECONNREFUSED'; }

async function session({ launchUrl, origin }) {
  const url = new URL(launchUrl);
  const token = new URLSearchParams(url.hash.slice(1)).get('bootstrap');
  const base = origin + '/api/v1';
  const exchange = () => request(base + '/session', {
    method: 'POST', headers: { origin, 'x-studio-bootstrap': token },
  });
  assert.equal((await request(base + '/workspace')).status, 401);
  const boot = await exchange();
  assert.equal(boot.status, 200);
  const { sessionToken, csrfToken } = await boot.json();
  assert.equal((await exchange()).status, 401);
  return (path, method = 'GET', headers = {}, body) => request(base + path, {
    method, headers: { authorization: 'Bearer ' + sessionToken, origin, 'x-studio-csrf': csrfToken, ...headers }, body,
  });
}

test('desktop creates a real Workspace v1, reopens it, and refuses to replace an existing destination', { timeout: 25_000 }, async (t) => {
  const { directory, start } = await setup(t);
  const path = join(directory, 'Desktop space');
  const started = start('create', path);
  const ready = await started.ready;
  assert.equal(ready.name, 'Desktop space');
  const manifest = join(path, 'studio.json');
  const bytes = await readFile(manifest, 'utf8');
  const created = JSON.parse(bytes);
  assert.deepEqual([created.schemaVersion, created.name, created.services, created.scenarios], [1, 'Desktop space', [], []]);
  const send = await session(ready);
  assert.equal((await (await send('/workspace')).json()).manifest.id, created.id);
  assert.equal(await started.stop(), 'graceful');
  assert.deepEqual(await started.exited, { code: 0, signal: null });
  await assert.rejects(request(ready.origin), refused);

  const duplicate = start('create', path);
  await assert.rejects(duplicate.ready, /does not already exist/u);
  assert.equal(await readFile(manifest, 'utf8'), bytes);
  const reopened = start('open', path);
  assert.equal((await reopened.ready).name, created.name);
  assert.equal(await reopened.stop(), 'graceful');
  assert.deepEqual(await reopened.exited, { code: 0, signal: null });
});

test('desktop checkout copy uses authenticated Studio, the real runner and owned listener shutdown', { timeout: 30_000 }, async (t) => {
  const { directory, start } = await setup(t);
  const path = join(directory, 'Checkout copy');
  const started = start('checkout', path);
  const ready = await started.ready;
  assert.equal(ready.name, 'Checkout recovery');
  assert.match(await (await request(ready.origin)).text(), /<title>API Scenario Studio<\/title>/u);
  const send = await session(ready);
  const overview = await (await send('/workspace')).json();
  const catalog = '/services/catalog';
  const listening = await send(catalog + '/start', 'POST');
  assert.equal(listening.status, 200);
  const { url } = await listening.json();
  assert.equal((await (await request(url + '/products/1')).json()).name, 'Synthetic notebook');
  assert.equal((await send(catalog + '/stop', 'POST')).status, 200);
  await assert.rejects(request(url), refused);

  const bytes = await readFile(join(path, 'studio.json'));
  assert.deepEqual(bytes, await readFile(join(root, 'examples', 'checkout', 'studio.json')));
  const admitted = await send('/runs', 'POST', {
    'content-type': 'application/json', 'x-studio-run-request': randomUUID().replaceAll('-', ''),
  }, JSON.stringify({ scenarioId: 'checkout-recovery', revision: overview.revision }));
  assert.equal(admitted.status, 202);
  const { id } = await admitted.json();
  let detail;
  const until = performance.now() + 8_000;
  do {
    await delay(20);
    const response = await send('/runs/' + id);
    assert.equal(response.status, 200);
    detail = await response.json();
  } while (detail.phase !== 'settled' && performance.now() < until);
  assert.equal(detail.phase, 'settled');
  assert.equal(detail.outcome.status, 'passed');
  const restarted = await (await send(catalog + '/start', 'POST')).json();
  assert.equal(await started.stop(), 'graceful');
  assert.deepEqual(await started.exited, { code: 0, signal: null });
  await assert.rejects(request(restarted.url), refused);
  await assert.rejects(request(ready.origin), refused);
  assert.deepEqual(await readFile(join(path, 'studio.json')), bytes);
});

test('desktop settings persist validated preferences, bounds and native recent selections', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-desktop-settings-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(directory, 'settings.json');
  assert.deepEqual(readState(file), { recent: [], theme: 'system', maximized: false });
  const state = { theme: 'dark', recent: [{ name: 'Checkout', path: directory }],
    bounds: { x: 43, y: 120, width: 900, height: 600 }, maximized: true };
  saveState(file, state);
  assert.deepEqual(readState(file), state);
  saveState(file, { ...state, recent: [{ name: 'Invalid', path: 'relative/path' }], theme: 'light' });
  assert.deepEqual(readState(file), { ...state, recent: [], theme: 'light' });
});

test('quit waits for starting, active, failed and retiring backends', { timeout: 5_000 }, async () => {
  const exits = new Map();
  const owned = ownBackends((_runtime, _backend, _action, path) => {
    const child = new EventEmitter();
    child.pid = 1;
    child.connected = true;
    child.disconnect = () => { child.connected = false; };
    child.kill = () => false;
    const lifecycle = superviseBackend(child);
    exits.set(path, (code) => child.emit('exit', code, null));
    const ready = path === 'failed' ? Promise.reject(new Error('Preparation failed')) : new Promise(() => {});
    return { ready, exited: lifecycle.exited, stop: lifecycle.stop };
  });
  const retiringStop = owned.start('', '', 'open', 'retiring').stop();
  owned.start('', '', 'open', 'active');
  owned.start('', '', 'open', 'starting');
  const failed = owned.start('', '', 'open', 'failed');
  await assert.rejects(failed.ready, /Preparation failed/u);
  void failed.stop();
  let settled = false;
  const quitting = owned.stopAll().then((outcomes) => { settled = true; return outcomes; });
  assert.throws(() => owned.start('', '', 'open', 'late'));
  exits.get('active')(0);
  exits.get('starting')(0);
  exits.get('failed')(1);
  await delay(20);
  assert.equal(settled, false, 'Quit still owns the retiring backend');
  exits.get('retiring')(0);
  assert.equal(await retiringStop, 'graceful');
  assert.deepEqual(await quitting, ['graceful', 'graceful', 'graceful', 'failed']);
  assert.deepEqual(await owned.stopAll(), []);
});

test('a stalled backend is classified as forced only after its real exit', { timeout: 8_000 }, async (t) => {
  const child = spawn(process.execPath, ['-e',
    "process.on('disconnect', () => {}); setInterval(() => {}, 100); process.send('ready');"], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  });
  const lifecycle = superviseBackend(child, 100, 3_000);
  t.after(async () => { if (!lifecycle.confirmed) await lifecycle.stop(); });
  await once(child, 'message', { signal: AbortSignal.timeout(4_000) });
  const stop = lifecycle.stop();
  assert.equal(lifecycle.stop(), stop);
  assert.equal(await stop, 'forced');
  assert.equal(lifecycle.confirmed, true);
  assert.deepEqual(await lifecycle.exited, { code: null, signal: 'SIGKILL' });
});

test('a missing exit stays unresolved after both deadlines and remains tracked until exit', { timeout: 3_000 }, async () => {
  const child = new EventEmitter();
  child.pid = 1;
  child.connected = true;
  let signals = 0;
  child.disconnect = () => { child.connected = false; };
  child.kill = (signal) => { assert.equal(signal, 'SIGKILL'); signals++; return true; };
  const lifecycle = superviseBackend(child, 25, 25);
  const owned = ownBackends(() => lifecycle);
  owned.start('', '', 'open', 'fixture');
  assert.deepEqual(await owned.stopAll(), ['unresolved']);
  assert.deepEqual(await owned.stopAll(), ['unresolved']);
  assert.equal(signals, 1);
  assert.equal(lifecycle.confirmed, false);
  child.emit('exit', null, 'SIGKILL');
  await lifecycle.exited;
  assert.deepEqual(await owned.stopAll(), []);
});

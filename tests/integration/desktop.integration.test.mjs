import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { startBackend } from '../../apps/desktop/dist/backend.js';
import { readState, saveState } from '../../apps/desktop/dist/state.js';

const root = join(import.meta.dirname, '..', '..');

async function setup(t) {
  const cache = join(root, '.cache');
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(await realpath(cache), 'studio-desktop-test-'));
  const children = [];
  t.after(async () => {
    try { await Promise.all(children.map((child) => child.stop())); }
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
  await started.stop();
  assert.equal(await started.exited, 0);
  await assert.rejects(request(ready.origin), refused);

  const duplicate = start('create', path);
  await assert.rejects(duplicate.ready, /does not already exist/u);
  assert.equal(await readFile(manifest, 'utf8'), bytes);
  const reopened = start('open', path);
  assert.equal((await reopened.ready).name, created.name);
  await reopened.stop();
  assert.equal(await reopened.exited, 0);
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
  await started.stop();
  assert.equal(await started.exited, 0);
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

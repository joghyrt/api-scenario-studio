import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openMockContext, startMockListener } from '@api-scenario-studio/mock-runtime';
import { authorizeWorkspaceRoot, loadWorkspace } from '@api-scenario-studio/storage';
import { openOwnedContext } from '../../packages/mock-runtime/dist/context.js';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
const options = { timeout: 20_000 };
const rule = (id, path, status, extra = {}) => ({ id, priority: 0, match: { method: 'GET', path }, response: { status }, ...extra });
const predicate = (pointer, value) => ({ pointer, op: 'eq', value });
const guard = (id, path, state) => rule(id, path, 204, { match: { method: 'GET', path, state } });
const effect = (pointer, value) => ({ op: 'set', pointer, value });
const service = (initialState, rules) => ({ id: 'test', name: 'Synthetic', listen: { port: 0 }, schemaVersion: 1, initialState, rules });

async function load(path) {
  const root = await authorizeWorkspaceRoot(path, () => true);
  assert.equal(root.status, 'authorized');
  const loaded = await loadWorkspace(root.root);
  assert.equal(loaded.status, 'loaded', JSON.stringify(loaded.diagnostics));
  return loaded.snapshot;
}

async function copyWorkspace(t) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-context-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const workspace = join(folder, 'copy');
  await cp(checkout, workspace, { recursive: true });
  return workspace;
}

function call({ url }, path, { method = 'GET', signal = AbortSignal.timeout(6_000) } = {}) {
  return new Promise((resolve, reject) => {
    const client = request(url, { path, method, signal, agent: false }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.once('error', reject);
      response.once('end', () => resolve({ status: response.statusCode, body }));
    });
    client.once('error', reject);
    client.end();
  });
}

async function open(t, snapshot, options) {
  const result = await openMockContext(snapshot, options);
  assert.equal(result.status, 'opened', JSON.stringify(result));
  t.after(() => result.context.close());
  return result.context;
}

async function legacy(t, definition) {
  const listener = await startMockListener(definition);
  t.after(() => listener.close());
  return listener;
}

async function openOwned(t, snapshot, services) {
  const owned = await openOwnedContext(snapshot, services);
  t.after(() => owned.context.close());
  return owned;
}

async function until(check) {
  const signal = AbortSignal.timeout(6_000);
  while (!check()) await delay(5, undefined, { signal });
}

test('the legacy listener evaluates typed state predicates and owns inputs and effect values', options, async (t) => {
  const initial = { nullable: null, value: 'sample', list: [2] };
  const assigned = { status: 'changed' };
  const listener = await legacy(t, service(initial, [
    guard('checks', '/checks', [
      { pointer: '/nullable', op: 'exists' }, predicate('/nullable', null),
      { pointer: '/value', op: 'contains', value: 'amp' },
      { pointer: '/list', op: 'oneOf', value: [['2'], [2]] },
    ]),
    guard('missing', '/missing', [predicate('/missing', null)]),
    rule('set', '/set', 200, { effects: [effect('/new', assigned), effect('/new/status', 'done')] }),
    guard('proof', '/changed', [predicate('/new', { status: 'done' })]),
  ]));
  initial.value = 'mutated';
  assigned.status = 'mutated';
  assert.equal((await call(listener, '/checks')).status, 204);
  assert.equal((await call(listener, '/missing')).status, 404);
  assert.equal(listener.recentRequests().at(-1).noMatchReason, 'STATE_MISMATCH');
  assert.equal((await call(listener, '/set')).status, 200);
  assert.equal((await call(listener, '/changed')).status, 204);
  assert.equal(assigned.status, 'mutated');
  assert.equal(listener.resetSequences(), true);
  assert.equal((await call(listener, '/changed')).status, 204);
});

test('effect and resource failures roll back state, sequence and committed metadata without fallback', options, async (t) => {
  const failures = [
    ['/bad', [{ op: 'increment', pointer: '/missing', value: 1 }], 'STATE_EFFECT_FAILED'],
    ['/oversize', [effect('/large', 'x'.repeat(1_048_576)), { op: 'remove', pointer: '/large' }], 'RESOURCE_LIMIT'],
    ['/work', Array.from({ length: 256 }, () => ({ op: 'increment', pointer: '/n', value: 1 })), 'WORK_LIMIT'],
  ];
  const rules = failures.flatMap(([path, effects]) => [
    {
      id: path.slice(1), priority: 10, match: { method: 'GET', path },
      sequence: { policy: 'exhaust', responses: [{ status: 201 }] },
      effects: effects.length === 256 ? effects : [effect('/n', 7), ...effects],
    },
    rule('fallback' + path, path, 204),
  ]);
  const initial = { n: 0, items: Array.from({ length: 4_500 }, () => 1) };
  const owned = await openOwned(t, undefined, [service(initial, [...rules, guard('proof', '/check', [predicate('/n', 0)])])]);
  const listener = owned.context.getListener('test');
  for (const [path, , code] of failures) {
    for (let repetition = 0; repetition < 2; repetition += 1) {
      const { status, body } = await call(listener, path);
      assert.equal(status, 500);
      assert.equal(JSON.parse(body).code, code);
    }
  }
  const { entries } = owned.recentDecisions();
  assert.equal(entries.length, 6);
  assert.ok(entries.every(({ record, commitOrder }) => record.sequencePosition === undefined && commitOrder === undefined));
  assert.equal((await call(listener, '/missing')).status, 404);
  assert.equal(owned.recentDecisions().entries.at(-1).commitOrder, undefined);
  assert.equal((await call(listener, '/check')).status, 204);
  assert.equal(owned.recentDecisions().entries.at(-1).commitOrder, 1);
});

test('same-context requests commit without lost updates before delayed completion; incomplete requests leave no transition',
  options, async (t) => {
    const inc = { op: 'increment', pointer: '/n', value: 1 };
    const main = service({ n: 0 }, [
      rule('slow', '/slow', 200, { effects: [inc], response: { status: 200, delayMs: 8_000 } }),
      rule('inc', '/inc', 200, { effects: [inc] }),
      guard('first', '/first', [predicate('/n', 1)]),
      guard('proof', '/check', [predicate('/n', 33)]),
    ]);
    const sibling = { ...service({}, [rule('sibling', '/', 200)]), id: 'sibling' };
    const [owned, independent] = await Promise.all([openOwned(t, undefined, [main, sibling]), openOwned(t, undefined, [sibling])]);
    const listener = owned.getListener('test');
    const socket = createConnection({ host: '127.0.0.1', port: listener.port });
    t.after(() => socket.destroy());
    const signal = AbortSignal.timeout(6_000);
    await once(socket, 'connect', { signal });
    socket.write(`GET /inc HTTP/1.1\r\nHost: 127.0.0.1:${listener.port}\r\nContent-Length: 9\r\n\r\nx`);
    await until(() => !listener.idle());
    socket.end();
    socket.resume();
    await until(() => listener.idle());
    assert.equal(owned.recentDecisions().entries.at(-1).commitOrder, undefined);
    const abort = new AbortController();
    t.after(() => abort.abort());
    const slow = assert.rejects(call(listener.view, '/slow', { signal: abort.signal }), { code: 'ABORT_ERR' });
    while ((await call(listener.view, '/first')).status !== 204) await delay(5, undefined, { signal });
    assert.equal(listener.resetSequences(), false);
    assert.equal((await call(owned.context.getListener('sibling'), '/')).status, 200);
    assert.equal((await call(independent.context.getListener('sibling'), '/')).status, 200);
    assert.deepEqual(independent.recentDecisions().entries.map(({ commitOrder }) => commitOrder), [1]);
    const outcomes = await Promise.all(Array.from({ length: 32 }, () => call(listener.view, '/inc')));
    assert.ok(outcomes.every(({ status }) => status === 200));
    assert.equal((await call(listener.view, '/check')).status, 204);
    abort.abort();
    await slow;
    await until(() => listener.idle());
    const { entries: completed } = owned.recentDecisions();
    const orders = completed.flatMap(({ commitOrder }) => commitOrder === undefined ? [] : [commitOrder]);
    assert.deepEqual(orders.slice(0, 2), [2, 3]);
    assert.deepEqual(orders.slice(2, -2).sort((a, b) => a - b), Array.from({ length: 32 }, (_, index) => index + 4));
    assert.deepEqual(orders.slice(-2), [36, 1]);
    assert.equal(completed.find(({ commitOrder }) => commitOrder === 3).record.serviceId, 'sibling');
    assert.equal(completed.at(-1).record.delivery, 'interrupted');
    assert.equal(completed.at(-1).record.status, null);
    assert.ok(owned.context.recentRequests().entries.every((entry) => !('commitOrder' in entry)));
    assert.deepEqual(owned.context.reset(), { status: 'reset' });
    assert.deepEqual(owned.recentDecisions(), { entries: [], dropped: 0 });
    assert.equal((await call(listener.view, '/inc')).status, 200);
    assert.equal(owned.recentDecisions().entries[0].commitOrder, 1);
});

test('contexts expose owned journals, restore state while idle and independently close', options, async (t) => {
  const snapshot = await load(checkout);
  const [left, right] = await Promise.all([open(t, snapshot), open(t, snapshot, { serviceIds: ['payments'] })]);
  assert.equal(left.revision, snapshot.revision);
  assert.equal(right.getListener('catalog'), undefined);
  const pay = (context) => call(context.getListener('payments'), '/payments', { method: 'POST' });
  assert.equal((await pay(left)).status, 503);
  assert.equal((await pay(left)).status, 200);
  assert.equal((await pay(right)).status, 503);
  assert.equal((await pay(left)).status, 404);
  assert.equal((await pay(right)).status, 200);
  assert.equal(left.recentRequests().entries.length, 3);
  assert.deepEqual(left.reset(), { status: 'reset' });
  assert.deepEqual(left.recentRequests(), { entries: [], dropped: 0 });
  assert.deepEqual(left.getListener('payments').recentRequests(), { entries: [], dropped: 0 });
  assert.equal((await pay(left)).status, 503);
  const view = left.getListener('payments');
  const closing = left.close();
  assert.equal(left.close(), closing);
  assert.deepEqual(left.reset(), { status: 'closed' });
  await closing;
  await assert.rejects(call(view, '/payments'), { code: 'ECONNREFUSED' });
  assert.equal((await pay(right)).status, 404);
});

test('listener reservations are shared and partial startup, in-flight cancellation and close restore admission',
  options, async (t) => {
    const workspace = await copyWorkspace(t);
    const file = join(workspace, 'services', 'payments.json');
    const snapshot = await load(checkout);
    const catalog = snapshot.getService('catalog');
    const blocker = await legacy(t, catalog);
    const payments = JSON.parse(await readFile(file, 'utf8'));
    payments.listen.port = Number(new URL(blocker.url).port);
    await writeFile(file, JSON.stringify(payments));
    const conflicting = await load(workspace);
    assert.deepEqual(await openMockContext(conflicting), { status: 'infrastructure_error', code: 'LISTENER_START_FAILED' });
    const abort = new AbortController();
    const opening = openMockContext(snapshot, { signal: abort.signal });
    abort.abort();
    assert.deepEqual(await opening, { status: 'cancelled', code: 'CANCELLED' });
    const active = await Promise.all(Array.from({ length: 17 }, () => legacy(t, catalog)));
    const [context, exhausted] = await Promise.all([open(t, snapshot), openMockContext(snapshot)]);
    assert.deepEqual(exhausted, { status: 'infrastructure_error', code: 'RESOURCE_LIMIT' });
    await context.close();
    await Promise.all(active.map((entry) => entry.close()));
    await blocker.close();
    const empty = await Promise.all(Array.from({ length: 100 }, () => open(t, snapshot, { serviceIds: [] })));
    assert.deepEqual(await openMockContext(snapshot, { serviceIds: [] }),
      { status: 'infrastructure_error', code: 'RESOURCE_LIMIT' });
    await empty[0].close();
    await open(t, snapshot, { serviceIds: [] });
  });

test('a busy context rejects reset and journals retain exact caps with explicit truncation', options, async (t) => {
  const workspace = await copyWorkspace(t);
  const file = join(workspace, 'services', 'catalog.json');
  const catalog = JSON.parse(await readFile(file, 'utf8'));
  catalog.rules.push({ ...rule('slow', '/slow', 200), response: { status: 200, delayMs: 8_000 } });
  await writeFile(file, JSON.stringify(catalog));
  const snapshot = await load(workspace);
  const owned = await openOwned(t, snapshot, [snapshot.getService('catalog')]);
  const { context } = owned;
  const listener = context.getListener('catalog');
  const raw = createConnection({ host: '127.0.0.1', port: Number(new URL(listener.url).port) });
  t.after(() => raw.destroy());
  await once(raw, 'connect', { signal: AbortSignal.timeout(3_000) });
  raw.write(`GET /slow HTTP/1.1\r\nHost: ${new URL(listener.url).host}\r\nContent-Length: 2\r\n\r\nx`);
  await until(() => context.reset().status === 'busy');
  assert.equal(context.reset().status, 'busy');
  raw.destroy();
  await until(() => context.reset().status === 'reset');
  for (let count = 0; count < 1_000; count += 25) {
    const responses = await Promise.all(Array.from({ length: 25 }, () => call(listener, '/products/1')));
    assert.ok(responses.every((response) => response.status === 200));
  }
  assert.equal(context.recentRequests().entries.length, 1_000);
  assert.equal(context.recentRequests().dropped, 0);
  assert.equal(listener.recentRequests().entries.length, 100);
  assert.equal(listener.recentRequests().dropped, 900);
  assert.equal((await call(listener, '/products/1')).status, 200);
  assert.equal(context.recentRequests().entries.length, 1_000);
  assert.equal(context.recentRequests().dropped, 1);
  const { entries, dropped } = owned.recentDecisions();
  assert.equal(dropped, 1);
  assert.equal(entries.length, 1_000);
  assert.deepEqual(entries.map(({ commitOrder }) => commitOrder).sort((a, b) => a - b),
    Array.from({ length: 1_000 }, (_, index) => index + 2));
  assert.deepEqual(entries.map(({ record }) => record), context.recentRequests().entries);
  assert.equal(listener.recentRequests().entries.length, 100);
  assert.equal(listener.recentRequests().dropped, 901);
});

test('combined initial service state fits exactly at one MiB and limit plus one fails admission', options, async (t) => {
  const workspace = await copyWorkspace(t);
  for (const serviceId of ['catalog', 'payments']) {
    const file = join(workspace, 'services', `${serviceId}.json`);
    const item = JSON.parse(await readFile(file, 'utf8'));
    item.initialState = { x: 'x'.repeat(524_288 - 8) };
    await writeFile(file, JSON.stringify(item));
  }
  const context = await open(t, await load(workspace));
  assert.ok(context.getListener('catalog'));
  assert.ok(context.getListener('payments'));
  await context.close();
  const file = join(workspace, 'services', 'catalog.json');
  const item = JSON.parse(await readFile(file, 'utf8'));
  item.initialState.x += 'x';
  await writeFile(file, JSON.stringify(item));
  const snapshot = await load(workspace);
  assert.deepEqual(await openMockContext(snapshot), { status: 'infrastructure_error', code: 'RESOURCE_LIMIT' });
  await open(t, snapshot, { serviceIds: ['catalog'] });
});

test('a pipelined 65th active request receives 503 while the first 64 keep their response plans', options, async (t) => {
  const listener = await legacy(t, service({}, [
    { ...rule('delayed', '/bounded', 204), response: { status: 204, delayMs: 1_000 } },
  ]));
  const endpoint = new URL(listener.url);
  const socket = createConnection({ port: Number(endpoint.port), host: endpoint.hostname });
  t.after(() => socket.destroy());
  const signal = AbortSignal.timeout(6_000);
  await once(socket, 'connect', { signal });
  let text = '';
  socket.setEncoding('ascii').on('data', (chunk) => { text += chunk; });
  const done = once(socket, 'end', { signal });
  socket.write(`GET /bounded HTTP/1.1\r\nHost: ${endpoint.host}\r\n\r\n`.repeat(65));
  await done;
  assert.equal(Array.from(text.matchAll(/HTTP\/1\.1 204 /g)).length, 64);
  assert.equal(Array.from(text.matchAll(/HTTP\/1\.1 503 /g)).length, 1);
  assert.match(text, /LISTENER_BUSY/);
  assert.equal(listener.recentRequests().length, 64);
});

test('a listener keeps 64 incomplete connections and releases the excess socket', options, async (t) => {
  const listener = await legacy(t, service({}, [rule('bounded', '/bounded', 204)]));
  const endpoint = new URL(listener.url);
  const sockets = [];
  t.after(() => sockets.forEach((socket) => socket.destroy()));
  const signal = AbortSignal.timeout(5_000);
  try {
    for (let index = 0; index < 65; index += 1) {
      const socket = createConnection({ port: Number(endpoint.port), host: endpoint.hostname });
      sockets.push(socket);
      await once(socket, 'connect', { signal });
      socket.resume();
      socket.on('error', () => {}); // The excess connection can close with a reset on some platforms.
    }
    await until(() => sockets.some((socket) => socket.destroyed));
    assert.equal(sockets.filter((socket) => !socket.destroyed).length, 64);
    assert.equal(listener.recentRequests().length, 0);
  } finally {
    sockets.forEach((socket) => socket.destroy());
  }
});

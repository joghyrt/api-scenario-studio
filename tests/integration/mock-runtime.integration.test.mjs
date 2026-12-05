import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startMockListener, UnsupportedServiceError } from '@api-scenario-studio/mock-runtime';
import { authorizeWorkspaceRoot, loadWorkspace } from '@api-scenario-studio/storage';

const checkout = new URL('../../examples/checkout/', import.meta.url);
const deadlineMs = 6_000;
const options = { timeout: 20_000 };
const maxBodyBytes = 1_048_576;

const fixed = (id, method, path, status, extra = {}) => ({ id, priority: 0, match: { method, path }, response: { status }, ...extra });
const sequence = (id, policy, responses, match = { method: 'GET', path: '/retry' }) => ({
  id, priority: 10, match, sequence: { policy, responses },
});

async function copyCatalog(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-mock-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'checkout');
  await cp(checkout, workspace, { recursive: true });
  const file = join(workspace, 'services', 'catalog.json');
  const catalog = JSON.parse(await readFile(file, 'utf8'));
  const authorization = await authorizeWorkspaceRoot(workspace, () => true);
  assert.equal(authorization.status, 'authorized');
  return async (rules, port = 0) => {
    await writeFile(file, JSON.stringify({ ...catalog, rules, listen: { port } }));
    const loaded = await loadWorkspace(authorization.root);
    assert.equal(loaded.status, 'loaded', JSON.stringify(loaded.diagnostics));
    const service = loaded.snapshot.getService('catalog');
    assert.ok(service);
    return service;
  };
}

async function listen(t, service) {
  const listener = await startMockListener(service);
  t.after(() => listener.close());
  return listener;
}

function call(listener, path, { method = 'GET', headers, body } = {}) {
  return new Promise((resolve, reject) => {
    const client = request(listener.url, {
      path, method, headers, agent: false, signal: AbortSignal.timeout(deadlineMs),
    }, (reply) => {
      const chunks = [];
      reply.on('data', (chunk) => chunks.push(chunk));
      reply.once('error', reject);
      reply.once('end', () => resolve({
        status: reply.statusCode, headers: reply.headersDistinct, body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    client.once('error', reject);
    client.end(body);
  });
}

test('real routing applies priority, stored ties, disabled rules and exact raw paths', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([
    fixed('low', 'ANY', '/products/{id}', 202),
    fixed('literal', 'get', '/products/%31', 201, { priority: 10 }),
    fixed('tie', 'GET', '/products/{id}', 203, { priority: 10 }),
    fixed('disabled', 'ANY', '/products/{id}', 500, { priority: 20, enabled: false }),
  ]));
  assert.equal((await call(listener, '/products/%31')).status, 201);
  assert.equal((await call(listener, '/products/1')).status, 203);
  assert.equal((await call(listener, '/products/%E2%9C%93', { method: 'POST' })).status, 202);
  assert.equal((await call(listener, '/products/1', { method: 'HEAD' })).status, 202);
  assert.equal((await call(listener, '/products/1/')).status, 404);
  assert.equal((await call(listener, '/Products/1')).status, 404);
  assert.deepEqual(listener.recentRequests().map(({ matchedRuleId }) => matchedRuleId), [
    'literal', 'tie', 'low', 'low', undefined, undefined,
  ]);
});

test('real matching checks repeated headers, query values and typed JSON body pointers', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([
    { ...fixed('predicates', 'POST', '/submit/{id}', 201), match: {
      method: 'POST', path: '/submit/{id}',
      headers: [{ name: 'X-Choice', op: 'eq', value: 'blue' }, { name: 'x-choice', op: 'contains', value: 're' }],
      query: [{ name: 'mode', op: 'oneOf', value: ['a+b', 'full'] }, { name: 'flag', op: 'exists' }],
      body: [
        { pointer: '/items/0', op: 'eq', value: null },
        { pointer: '/items/1', op: 'oneOf', value: [2, false] },
        { pointer: '/items/2', op: 'eq', value: { a: 1, b: [true] } },
      ],
    } },
    { ...fixed('root-null', 'POST', '/root', 202), match: {
      method: 'POST', path: '/root', body: [{ pointer: '', op: 'exists' }, { pointer: '', op: 'eq', value: null }],
    } },
  ]));
  const headers = { 'x-CHOICE': ['red', 'blue'], 'content-type': 'Application/Example+JSON; charset="Utf-8"' };
  const path = '/submit/1?mode=bad&%6Dode=a+b&flag';
  const body = '{"items":[null,false,{"b":[true],"a":1}]}';
  assert.equal((await call(listener, path, { method: 'POST', headers, body })).status, 201);

  const checks = [
    [path, { method: 'GET', headers }, 'METHOD_MISMATCH'],
    [path, { method: 'POST', headers: { 'x-choice': 'red, blue' }, body }, 'HEADER_MISMATCH'],
    ['/submit/1?mode=a%20b&flag', { method: 'POST', headers, body }, 'QUERY_MISMATCH'],
    [path, { method: 'POST', headers, body: '{"items":[null,"2",{"a":1,"b":[true]}]}' }, 'BODY_MISMATCH'],
    [path, { method: 'POST', headers, body: '{"items":[]}' }, 'BODY_MISMATCH'],
    ['/root', { method: 'POST' }, 'BODY_MISMATCH'],
  ];
  for (const [target, init, reason] of checks) {
    const response = await call(listener, target, init);
    assert.equal(response.status, 404);
    assert.equal(JSON.parse(response.body).correlationId, response.headers['x-correlation-id'][0]);
    assert.equal(listener.recentRequests().at(-1).noMatchReason, reason);
  }
  assert.equal((await call(listener, '/root', { method: 'POST', body: 'null' })).status, 202);
});

test('request admission enforces body and target limits and parses JSON only when needed', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([
    fixed('no-json-needed', 'POST', '/plain', 200),
    { ...fixed('json', 'POST', '/parse', 201), match: {
      method: 'POST', path: '/parse', body: [{ pointer: '', op: 'exists' }],
    } },
  ]));
  const callBody = (body, headers) => call(listener, '/parse', { method: 'POST', body, headers });
  for (const body of ['{', '{"a":1,"a":2}', '{"constructor":1}', Buffer.from([0x22, 0xff, 0x22])]) {
    const response = await callBody(body);
    assert.equal(response.status, 400);
    assert.equal(JSON.parse(response.body).code, 'INVALID_JSON_BODY');
  }
  assert.equal((await callBody('null', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await callBody('null', { 'content-type': '\u00a0application/json' })).status, 415);
  assert.equal((await callBody('null', { 'content-encoding': 'gzip' })).status, 415);
  assert.equal((await callBody('['.repeat(65) + '0' + ']'.repeat(65))).status, 413);
  assert.equal((await callBody('null'.padEnd(maxBodyBytes))).status, 201);
  assert.equal((await callBody('null'.padEnd(maxBodyBytes + 1), { 'transfer-encoding': 'chunked' })).status, 413);
  assert.equal((await call(listener, '/plain', { method: 'POST', body: '{' })).status, 200);
  for (const path of ['/parse?=x', '/parse?%63onstructor=x', '/parse?x=y&&z', '/parse?x=%ZZ', '/parse/%2f']) {
    assert.equal((await call(listener, path, { method: 'POST' })).status, 400, path);
  }
});

test('configured responses deliver JSON, text, repeated headers and delay with correct HEAD and empty statuses', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([
    fixed('text', 'ANY', '/text', 202, {
      response: { status: 202, delayMs: 80, headers: { 'Content-Type': ['Text/Plain; charset=UTF-8'], 'X-Mock': ['a', 'b'] }, body: 'café' },
    }),
    fixed('json', 'GET', '/json', 201, {
      response: { status: 201, headers: { 'Content-Type': 'application/example+json' }, body: 'café' },
    }),
    fixed('large', 'GET', '/large', 200, { response: { status: 200, body: 'a'.repeat(maxBodyBytes - 2) } }),
    fixed('no-content', 'GET', '/204', 204),
    fixed('reset-content', 'GET', '/205', 205),
    fixed('not-modified', 'GET', '/304', 304),
  ]));
  const start = performance.now();
  const text = await call(listener, '/text');
  assert.equal(text.status, 202);
  assert.equal(text.body, 'café');
  assert.deepEqual(text.headers['content-type'], ['Text/Plain; charset=UTF-8']);
  assert.deepEqual(text.headers['content-length'], ['5']);
  assert.deepEqual(text.headers['x-mock'], ['a', 'b']);
  assert.ok(performance.now() - start >= 70, 'The configured delay must elapse before delivery');
  const head = await call(listener, '/text', { method: 'HEAD' });
  assert.equal(head.status, 202);
  assert.deepEqual(head.headers['content-length'], ['5']);
  assert.equal(head.body, '');
  const json = await call(listener, '/json');
  assert.equal(json.status, 201);
  assert.equal(json.body, '"café"');
  assert.deepEqual(json.headers['content-type'], ['application/example+json']);
  assert.equal((await call(listener, '/large')).body.length, maxBodyBytes);
  for (const status of [204, 205, 304]) {
    const response = await call(listener, '/' + status);
    assert.equal(response.status, status);
    assert.equal(response.body, '');
    assert.equal(response.headers['transfer-encoding'], undefined);
    assert.deepEqual(response.headers['content-length'], status === 205 ? ['0'] : undefined);
  }
});

test('response headers are admitted with room for generated HTTP fields', options, async (t) => {
  const define = await copyCatalog(t);
  const withHeaders = (headers) => [fixed('headers', 'GET', '/', 200, { response: { status: 200, headers } })];
  const boundary = await listen(t, await define(withHeaders({ 'x-extra': Array(123).fill('x') })));
  assert.equal((await call(boundary, '/')).headers['x-extra'].length, 123);
  for (const headers of [{ 'x-extra': Array(124).fill('x') }, { 'x-extra': 'x'.repeat(16_350) }]) {
    const service = await define(withHeaders(headers));
    await assert.rejects(startMockListener(service), { name: 'UnsupportedServiceError', message: /response header limits/ });
  }
  const reserved = await define(withHeaders({ Connection: 'close' }));
  await assert.rejects(startMockListener(reserved), UnsupportedServiceError);
});

test('real HTTP distinguishes the represented request header limit from the native parser ceiling', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([fixed('headers', 'GET', '/items/{id}', 200)]));
  const host = new URL(listener.url).host;
  const headers = (fill) => ['Host', host, 'Connection', 'close', 'X-Fill', 'x'.repeat(fill)];
  const represented = 16_384 - Buffer.byteLength(`Host: ${host}\r\nConnection: close\r\nX-Fill: \r\n\r\n`);
  assert.equal((await call(listener, '/items/1', { headers: headers(represented) })).status, 200);
  const overflow = await call(listener, '/items/1', { headers: headers(represented + 1) });
  assert.equal(overflow.status, 431);
  assert.equal(JSON.parse(overflow.body).code, 'REQUEST_HEADERS_TOO_LARGE');

  const path = '/items/' + 'a'.repeat(8_192 - '/items/'.length);
  const parserLimit = 16_384 - Buffer.byteLength(path + 'Host' + host + 'ConnectioncloseX-Fill');
  assert.equal((await call(listener, path, { headers: headers(parserLimit - 1) })).status, 200);
  const nativeOverflow = await call(listener, path, { headers: headers(parserLimit) });
  assert.equal(nativeOverflow.status, 431);
  assert.equal(nativeOverflow.headers['x-correlation-id'], undefined);
  assert.equal(listener.recentRequests().length, 3);
});

test('real HTTP delivers the largest admitted keep-alive response below the native parser ceiling', options, async (t) => {
  const define = await copyCatalog(t);
  const status = 431;
  const parserLimit = 16_384 - Buffer.byteLength('Request Header Fields Too Large' +
    'connectionkeep-alivekeep-alivetimeout=5content-length0x-correlation-id' + '0'.repeat(36) +
    'dateThu, 01 Jan 1970 00:00:00 GMTx-fill');
  const rules = (fill) => [fixed('headers', 'GET', '/', status, {
    response: { status, headers: { 'x-fill': 'x'.repeat(fill) } },
  })];
  const listener = await listen(t, await define(rules(parserLimit - 1)));
  const response = await call(listener, '/', { headers: { connection: 'keep-alive' } });
  assert.equal(response.status, status);
  assert.deepEqual(response.headers['keep-alive'], ['timeout=5']);
  assert.equal(response.headers['x-fill'][0].length, parserLimit - 1);
  const overflow = await define(rules(parserLimit));
  await assert.rejects(startMockListener(overflow), { name: 'UnsupportedServiceError', message: /response header limits/ });
});

test('repeatLast demonstration serves 503, 200, 200 over HTTP and restarts on reset', options, async (t) => {
  const define = await copyCatalog(t);
  const service = await define([sequence('retry', 'repeatLast', [
    { status: 503, body: { available: false } }, { status: 200, body: { available: true } },
  ])]);
  const listener = await listen(t, service);
  const other = await listen(t, service);
  const statuses = [];
  for (const status of [503, 200, 200]) {
    const reply = await call(listener, '/retry');
    assert.equal(reply.status, status);
    assert.deepEqual(JSON.parse(reply.body), { available: status === 200 });
    statuses.push(reply.status);
  }
  t.diagnostic('HTTP statuses: ' + statuses.join(' → '));
  assert.deepEqual(listener.recentRequests().map(({ sequencePosition }) => sequencePosition), [1, 2, 2]);
  assert.equal((await call(other, '/retry')).status, 503);
  assert.equal(listener.resetSequences(), true);
  assert.equal((await call(listener, '/retry')).status, 503);
  assert.equal((await call(other, '/retry')).status, 200);
});

test('cycle wraps and exhausted rules fall through with an exhaustion reason when no fallback matches', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([
    sequence('cyclic', 'cycle', [{ status: 201 }, { status: 202 }], { method: 'GET', path: '/cycle' }),
    sequence('limited', 'exhaust', [{ status: 503 }], {
      method: 'POST', path: '/exhaust', body: [{ pointer: '', op: 'exists' }],
    }),
    fixed('fallback', 'POST', '/exhaust', 200, {
      match: { method: 'POST', path: '/exhaust', query: [{ name: 'fallback', op: 'exists' }] },
    }),
  ]));
  for (const status of [201, 202, 201]) assert.equal((await call(listener, '/cycle')).status, status);
  assert.equal((await call(listener, '/exhaust', { method: 'POST', body: 'null' })).status, 503);
  assert.equal((await call(listener, '/exhaust?fallback', { method: 'POST', body: '{' })).status, 200);
  assert.equal((await call(listener, '/exhaust', { method: 'POST' })).status, 404);
  assert.equal(listener.recentRequests().at(-1).noMatchReason, 'SEQUENCE_EXHAUSTED');
});

test('concurrent requests reserve separate sequence entries before delayed delivery', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([sequence('parallel', 'exhaust', [
    { status: 201, delayMs: 150 }, { status: 202, delayMs: 150 }, { status: 203 },
  ])]));
  const replies = await Promise.all(Array.from({ length: 5 }, () => call(listener, '/retry')));
  assert.deepEqual(replies.map(({ status }) => status).sort(), [201, 202, 203, 404, 404]);
  assert.deepEqual(listener.recentRequests().filter(({ matchedRuleId }) => matchedRuleId).map(({ status, sequencePosition }) =>
    [status, sequencePosition]).sort(), [[201, 1], [202, 2], [203, 3]]);
});

test('the per-listener inspector retains bounded summaries without client values', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([fixed('safe', 'ANY', '/safe/{id}', 200)]));
  const first = await call(listener, '/safe/first');
  for (let index = 0; index < 99; index += 1) await call(listener, '/safe/fill');
  const matched = await call(listener, '/safe/private-path?password=private-query', {
    method: 'POST', headers: { authorization: 'Bearer private-auth', cookie: 'token=private-cookie' }, body: 'private-body',
  });
  const missed = await call(listener, '/private-unknown');
  const records = listener.recentRequests();
  assert.equal(records.length, 100);
  assert.ok(!records.some(({ correlationId }) => correlationId === first.headers['x-correlation-id'][0]));
  const [hit, miss] = records.slice(-2);
  assert.deepEqual({ ...hit, durationMs: 0 }, {
    method: 'POST', route: '/safe/{id}', matchedRuleId: 'safe', status: 200, durationMs: 0,
    correlationId: matched.headers['x-correlation-id'][0], delivery: 'completed',
  });
  assert.deepEqual({ ...miss, durationMs: 0 }, {
    method: 'GET', status: 404, noMatchReason: 'PATH_MISMATCH', durationMs: 0,
    correlationId: missed.headers['x-correlation-id'][0], delivery: 'completed',
  });
  assert.ok(Number.isFinite(hit.durationMs) && hit.durationMs >= 0);
  assert.ok(!JSON.stringify(records).includes('private-'));
  assert.ok(Object.isFrozen(hit));
  records.length = 0;
  assert.equal(listener.recentRequests().length, 100);
});

test('running definitions are pinned and stop releases an active sequence delay and its port', options, async (t) => {
  const define = await copyCatalog(t);
  const listener = await listen(t, await define([sequence('pending', 'repeatLast', [
    { status: 503, delayMs: 10_000 }, { status: 200 },
  ])]));
  const interrupted = assert.rejects(call(listener, '/retry'), { code: 'ECONNRESET' });
  const limit = performance.now() + 2_000;
  while (listener.resetSequences()) {
    assert.ok(performance.now() < limit, 'The delayed request did not enter the listener');
    await delay(5);
  }
  const updated = await define([fixed('new', 'GET', '/retry', 202)], Number(new URL(listener.url).port));
  assert.equal((await call(listener, '/retry')).status, 200);
  const start = performance.now();
  const closed = listener.close();
  assert.equal(listener.close(), closed);
  await closed;
  await interrupted;
  assert.ok(performance.now() - start < 5_000, 'Shutdown should release the 10-second delay within the grace period');
  assert.equal(listener.resetSequences(), false);
  const aborted = listener.recentRequests().find(({ sequencePosition }) => sequencePosition === 1);
  assert.equal(aborted?.matchedRuleId, 'pending');
  assert.equal(aborted.status, null);
  const restarted = await listen(t, updated);
  assert.equal(restarted.url, listener.url);
  assert.equal((await call(restarted, '/retry')).status, 202);
});

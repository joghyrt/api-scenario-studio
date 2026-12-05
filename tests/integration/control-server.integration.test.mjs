import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startControlServer } from '@api-scenario-studio/control-server';
import { makeProbeWorkspace, previewSecrets } from '../fixtures/studio-probe.mjs';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
const api = '/api/v1';

async function exchange(server) {
  const token = new URLSearchParams(new URL(server.launchUrl).hash.slice(1)).get('bootstrap');
  const response = await fetch(server.origin + api + '/session', {
    method: 'POST',
    headers: { origin: server.origin, 'x-studio-bootstrap': token },
    signal: AbortSignal.timeout(3_000),
  });
  assert.equal(response.status, 200);
  return response.json();
}

function get(url, headers = {}) {
  return fetch(url, { headers, signal: AbortSignal.timeout(3_000) });
}

function post(url, headers = {}) {
  return fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(3_000) });
}

function wireRequest(server, path, headers, method = 'GET') {
  const endpoint = new URL(path, server.origin);
  const framing = method === 'POST' ? ['Content-Length', '0'] : [];
  return new Promise((resolve, reject) => {
    // Raw pairs keep case and repeated fields intact through the client.
    const client = request(endpoint, {
      method,
      agent: false,
      headers: ['Host', endpoint.host, 'Connection', 'close', ...framing, ...headers],
      signal: AbortSignal.timeout(3_000),
    }, (reply) => {
      let text = '';
      reply.setEncoding('utf8').on('data', (chunk) => { text += chunk; });
      reply.once('error', reject);
      reply.once('end', () => resolve(new Response(text, { status: reply.statusCode, headers: reply.headers })));
    });
    client.once('error', reject);
    client.end();
  });
}

async function expectError(response, status, code) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  const { error } = await response.json();
  assert.equal(error.code, code);
  assert.match(error.correlationId, /^[\da-f-]{36}$/u);
  return error;
}

async function expectPrivateHeaderRejection(response, status, code, secrets) {
  const text = await response.clone().text();
  assert.ok(secrets.every((secret) => !text.includes(secret)), 'The rejection must omit header values and credentials.');
  assert.equal(response.headers.get('set-cookie'), null);
  await expectError(response, status, code);
}

test('real Control API opens checkout, runs Catalog and inspects the shared mock journal', { timeout: 15_000 }, async (t) => {
  const server = await startControlServer(checkout);
  t.after(() => server.close());
  const { sessionToken, csrfToken } = await exchange(server);
  const authorization = `Bearer ${sessionToken}`;
  const read = { authorization };
  const write = { ...read, origin: server.origin, 'x-studio-csrf': csrfToken };
  const base = server.origin + api;

  const response = await get(base + '/workspace', read);
  assert.equal(response.status, 200);
  const overview = await response.json();
  assert.deepEqual(overview.manifest, { id: 'checkout-demo', name: 'Checkout recovery', schemaVersion: 1 });
  assert.match(overview.revision, /^[\da-f]{64}$/u);
  assert.deepEqual(overview.services.map(({ id, ruleCount, listener }) => [id, ruleCount, listener.state]), [['catalog', 1, 'stopped'], ['payments', 2, 'stopped']]);

  const details = await (await get(base + '/services/catalog', read)).json();
  assert.equal(details.definition.rules[0].id, 'product-found');
  assert.equal(details.definition.rules[0].match.path, '/products/1');
  assert.deepEqual(details.probeRuleIds, ['product-found']);
  await expectError(await get(base + '/services/absent', read), 404, 'SERVICE_NOT_FOUND');
  const paymentStart = await post(base + '/services/payments/start', write);
  assert.equal(paymentStart.status, 200);
  const payments = (await paymentStart.json()).url;
  for (const status of [503, 200, 404]) {
    const reply = await post(payments + '/payments');
    assert.equal(reply.status, status);
    await reply.arrayBuffer();
  }
  assert.equal((await post(base + '/services/payments/stop', write)).status, 200);
  await assert.rejects(post(payments + '/payments'), (error) => error.cause?.code === 'ECONNREFUSED');
  const probe = base + '/services/catalog/requests/product-found';
  await expectError(await post(probe, write), 409, 'SERVICE_BUSY');

  const responses = await Promise.all([post(base + '/services/catalog/start', write), post(base + '/services/catalog/start', write)]);
  assert.ok(responses.every((response) => response.ok || response.status === 409));
  const started = responses.find((response) => response.ok);
  assert.ok(started);
  const { url } = await started.json();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/u);
  assert.notEqual(url, server.origin);
  assert.deepEqual(await (await post(base + '/services/catalog/start', write)).json(), { state: 'running', url });
  const literal = await get(url + '/products/1');
  assert.equal(literal.status, 200);
  assert.equal((await literal.json()).name, 'Synthetic notebook');
  const correlationId = literal.headers.get('x-correlation-id');
  const trace = await (await get(base + '/services/catalog/requests', read)).json();
  assert.equal(trace.requests.length, 1);
  assert.deepEqual(
    { ...trace.requests[0], durationMs: 0 },
    { method: 'GET', route: '/products/1', status: 200, matchedRuleId: 'product-found', durationMs: 0, correlationId, delivery: 'completed' },
  );
  assert.ok(trace.requests[0].durationMs >= 0);
  await expectError(await post(probe, { ...read, origin: server.origin }), 403, 'CONTROL_CSRF');
  await expectError(await post(base + '/services/catalog/requests/unknown', write), 422, 'PROBE_UNAVAILABLE');
  const sent = await post(probe, write);
  assert.equal(sent.status, 200);
  const result = await sent.json();
  assert.equal(result.status, 200);
  assert.equal(result.truncated, false);
  assert.equal(JSON.parse(result.body).name, 'Synthetic notebook');
  const observed = (await (await get(base + '/services/catalog/requests', read)).json()).requests.at(-1);
  assert.equal(result.correlationId, observed.correlationId);
  assert.equal(observed.matchedRuleId, 'product-found');
  assert.equal((await get(url + api + '/workspace', read)).status, 404);
  assert.deepEqual(await (await post(base + '/services/catalog/stop', write)).json(), { state: 'stopped' });
  assert.deepEqual(await (await post(base + '/services/catalog/stop', write)).json(), { state: 'stopped' });
  await assert.rejects(get(url + '/products/1'));
  const restarted = await (await post(base + '/services/catalog/start', write)).json();
  await server.close();
  await assert.rejects(get(restarted.url + '/products/1'));
  await assert.rejects(get(base + '/workspace', read));
});

test('Control previews redact synthetic credentials and preserve mock payloads and journal correlation', { timeout: 15_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-probe-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await makeProbeWorkspace(directory);
  const server = await startControlServer(directory);
  t.after(() => server.close());
  const { sessionToken, csrfToken } = await exchange(server);
  const read = { authorization: `Bearer ${sessionToken}` };
  const write = { ...read, origin: server.origin, 'x-studio-csrf': csrfToken };
  const base = server.origin + api + '/services/catalog';
  const { url } = await (await post(base + '/start', write)).json();
  for (const [rule, path, status, secrets] of [
    ['product-found', '/products/1', 200, previewSecrets.slice(0, 2)],
    ['plain-text', '/plain-text', 201, previewSecrets.slice(2, 3)],
    ['large-body', '/large-body', 202, previewSecrets.slice(3)],
  ]) {
    const raw = await get(url + path);
    assert.equal(raw.status, status);
    const rawBody = await raw.text();
    assert.ok(secrets.every((secret) => rawBody.includes(secret)), 'The mock must return its original response.');
    const sent = await post(base + '/requests/' + rule, write);
    assert.equal(sent.status, 200);
    const serialized = await sent.text();
    assert.ok(previewSecrets.every((secret) => !serialized.includes(secret)), 'Control responses must omit raw secrets.');
    const result = JSON.parse(serialized);
    assert.equal(result.status, status);
    assert.equal(result.truncated, rule === 'large-body');
    if (rule === 'product-found') {
      const body = JSON.parse(result.body);
      assert.equal(body.Password, '[REDACTED]');
      assert.deepEqual(body.items, [{ ACCESS_Token: '[REDACTED]' }]);
      assert.equal(body.name, 'Synthetic notebook');
    } else {
      assert.match(result.body, /^\[Preview withheld:/u);
    }
    const { requests } = await (await get(base + '/requests', read)).json();
    const record = requests.at(-1);
    assert.equal(record.correlationId, result.correlationId);
    assert.equal(record.matchedRuleId, rule);
    assert.equal(record.status, status);
  }
});

test('Control API admits only the local Host, browser Origin, one-time bootstrap and CSRF-bound session', { timeout: 12_000 }, async (t) => {
  const server = await startControlServer(checkout, {
    html: '<!doctype html><title>Synthetic Studio test</title>',
    javascript: 'export const value = 2;',
    stylesheet: 'html { color: black; }',
    licenses: 'Synthetic license fixture',
  });
  t.after(() => server.close());
  const base = server.origin + api;
  const token = new URLSearchParams(new URL(server.launchUrl).hash.slice(1)).get('bootstrap');
  const boot = { origin: server.origin, 'x-studio-bootstrap': token };
  const hostRequest = request(base + '/health', { headers: { host: 'different.invalid' }, timeout: 3_000 });
  hostRequest.on('timeout', () => hostRequest.destroy(new Error('Host regression request timed out.')));
  const hostResponse = once(hostRequest, 'response');
  hostRequest.end();
  const [wrongHost] = await hostResponse;
  assert.equal(wrongHost.statusCode, 403);
  wrongHost.resume();

  const root = await get(server.origin);
  assert.equal(root.status, 200);
  assert.match(root.headers.get('content-security-policy'), /frame-ancestors 'none'/u);
  assert.equal(root.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(root.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(root.headers.get('set-cookie'), null);
  assert.equal((await root.text()).includes(token), false);
  assert.equal((await get(server.origin + '/assets/studio.js')).status, 200);
  await expectError(await get(server.origin + '/studio.json'), 404, 'CONTROL_NOT_FOUND');
  await expectError(await get(base + '/health', { 'x-forwarded-host': new URL(server.origin).host }), 401, 'CONTROL_SESSION');
  await expectError(await post(base + '/session', { ...boot, origin: 'http://127.0.0.1:1' }), 403, 'CONTROL_ORIGIN');
  await expectError(await post(base + '/session', { ...boot, 'sec-fetch-site': 'cross-site' }), 403, 'CONTROL_ORIGIN');
  await expectError(await post(base + '/session', { origin: server.origin }), 401, 'CONTROL_BOOTSTRAP');
  const incorrectBootstrap = (token.startsWith('a') ? 'b' : 'a') + token.slice(1);
  await expectError(await post(base + '/session', { ...boot, 'x-studio-bootstrap': incorrectBootstrap }), 401, 'CONTROL_BOOTSTRAP');

  const session = await exchange(server);
  assert.match(session.sessionToken, /^[\w-]{43}$/u);
  assert.match(session.csrfToken, /^[\w-]{43}$/u);
  assert.equal(new Set([token, session.sessionToken, session.csrfToken]).size, 3);
  await expectError(await post(base + '/session', boot), 401, 'CONTROL_BOOTSTRAP');
  await expectError(await get(base + '/workspace'), 401, 'CONTROL_SESSION');
  await expectError(await get(base + '/workspace', { authorization: `Bearer ${token}` }), 401, 'CONTROL_SESSION');
  const read = { authorization: `Bearer ${session.sessionToken}` };
  const start = base + '/services/catalog/start';
  await expectError(await post(start, { ...read, 'x-studio-csrf': session.csrfToken }), 403, 'CONTROL_ORIGIN');
  await expectError(await post(start, { ...read, origin: server.origin }), 403, 'CONTROL_CSRF');
  await expectError(await post(start, { ...read, origin: server.origin, 'x-studio-csrf': session.sessionToken }), 403, 'CONTROL_CSRF');
  await expectError(await post(start, { ...read, origin: 'null', 'x-studio-csrf': session.csrfToken }), 403, 'CONTROL_ORIGIN');
  await expectError(await get(base + '/workspace', { ...read, 'sec-fetch-site': 'same-site' }), 403, 'CONTROL_ORIGIN');
  for (const [bytes, status, code] of [[1_024, 400, 'CONTROL_BODY'], [1_025, 413, 'CONTROL_BODY_LIMIT']]) {
    const response = await fetch(start, {
      method: 'POST',
      headers: { ...read, origin: server.origin, 'x-studio-csrf': session.csrfToken },
      body: 'x'.repeat(bytes),
      signal: AbortSignal.timeout(3_000),
    });
    await expectError(response, status, code);
  }
  const details = await (await get(base + '/services/catalog', read)).json();
  assert.deepEqual(details.listener, { state: 'stopped' });
});

test('Control rejects unsafe header names around bootstrap and authenticated requests and keeps serving', { timeout: 15_000 }, async (t) => {
  const server = await startControlServer(checkout);
  t.after(() => server.close());
  const boot = new URLSearchParams(new URL(server.launchUrl).hash.slice(1)).get('bootstrap');
  const unsafe = ['__PrOtO__', 'Constructor', 'PROTOTYPE'];
  const sample = 'synthetic-header-value';
  const health = api + '/health';
  const sessionPath = api + '/session';
  for (const name of unsafe) {
    const read = await wireRequest(server, health, [name, sample]);
    await expectPrivateHeaderRejection(read, 400, 'CONTROL_HEADERS', [sample, boot]);
    const attempted = await wireRequest(server, sessionPath, ['Origin', server.origin, 'X-Studio-Bootstrap', boot, name, sample], 'POST');
    await expectPrivateHeaderRejection(attempted, 400, 'CONTROL_HEADERS', [sample, boot]);
  }

  // A real exchange succeeding after these rejections proves the bootstrap survived.
  const { sessionToken, csrfToken } = await exchange(server);
  const authorization = `Bearer ${sessionToken}`;
  const mutation = api + '/services/catalog/start';
  for (const name of unsafe) {
    const secrets = [sample, boot, sessionToken, csrfToken];
    const read = await wireRequest(server, health, ['Authorization', authorization, name, sample]);
    await expectPrivateHeaderRejection(read, 400, 'CONTROL_HEADERS', secrets);
    const write = ['Authorization', authorization, 'Origin', server.origin, 'X-Studio-Csrf', csrfToken, name, sample];
    await expectPrivateHeaderRejection(await wireRequest(server, mutation, write, 'POST'), 400, 'CONTROL_HEADERS', secrets);
  }
  const details = await get(server.origin + api + '/services/catalog', { authorization });
  assert.equal(details.status, 200);
  assert.equal((await details.json()).listener.state, 'stopped');
  await server.close();
  await assert.rejects(get(server.origin + health, { authorization }));
});

test('Control rejects case-insensitive duplicates and applies header occurrence and byte ceilings', { timeout: 15_000 }, async (t) => {
  const server = await startControlServer(checkout);
  t.after(() => server.close());
  const authority = new URL(server.origin).host;
  const boot = new URLSearchParams(new URL(server.launchUrl).hash.slice(1)).get('bootstrap');
  const health = api + '/health';
  const sessionPath = api + '/session';
  const bootHeaders = ['oRiGiN', server.origin, 'x-StUdIo-BoOtStRaP', boot];
  await expectError(await wireRequest(server, health, ['hOsT', authority]), 403, 'CONTROL_HOST');
  const originDuplicate = await wireRequest(server, sessionPath, [...bootHeaders, 'ORIGIN', server.origin], 'POST');
  await expectPrivateHeaderRejection(originDuplicate, 403, 'CONTROL_ORIGIN', [boot]);
  const bootstrapDuplicate = await wireRequest(server, sessionPath, [...bootHeaders, 'X-STUDIO-BOOTSTRAP', boot], 'POST');
  await expectPrivateHeaderRejection(bootstrapDuplicate, 401, 'CONTROL_BOOTSTRAP', [boot]);
  const exchanged = await wireRequest(server, sessionPath, bootHeaders, 'POST');
  assert.equal(exchanged.status, 200);
  const { sessionToken, csrfToken } = await exchanged.json();
  const auth = ['aUtHoRiZaTiOn', `Bearer ${sessionToken}`];
  const authDuplicate = await wireRequest(server, health, [...auth, 'AUTHORIZATION', auth[1]]);
  await expectPrivateHeaderRejection(authDuplicate, 401, 'CONTROL_SESSION', [sessionToken]);
  const fetchSiteDuplicate = await wireRequest(server, health, [...auth, 'Sec-Fetch-Site', 'same-origin', 'sEc-FeTcH-sItE', 'same-origin']);
  await expectError(fetchSiteDuplicate, 403, 'CONTROL_ORIGIN');
  const start = api + '/services/catalog/start';
  const write = [...auth, 'oRiGiN', server.origin, 'x-StUdIo-CsRf', csrfToken];
  const csrfDuplicate = await wireRequest(server, start, [...write, 'X-STUDIO-CSRF', csrfToken], 'POST');
  await expectPrivateHeaderRejection(csrfDuplicate, 403, 'CONTROL_CSRF', [csrfToken, sessionToken]);

  // Host, Connection, Authorization and 125 repeated benign fields make 128 occurrences.
  const fill = Array.from({ length: 125 }, () => ['X-Synthetic', 'ok']).flat();
  const atLimit = await wireRequest(server, health, [...auth, ...fill]);
  assert.equal(atLimit.status, 200);
  const overCount = await wireRequest(server, health, [...auth, ...fill, 'AUTHORIZATION', 'Bearer duplicate-at-end']);
  await expectPrivateHeaderRejection(overCount, 431, 'CONTROL_HEADER_LIMIT', [sessionToken, 'duplicate-at-end']);
  const baseline = ['Host', authority, 'Connection', 'close', ...auth, ...fill];
  const baselineBytes = 2 + baseline.length * 2 + baseline.reduce((bytes, field) => bytes + field.length, 0);
  const padded = 'ok' + 'a'.repeat(16_384 - baselineBytes);
  assert.equal((await wireRequest(server, health, [...auth, ...fill.slice(0, -1), padded])).status, 200);
  const overBytes = await wireRequest(server, health, [...auth, ...fill.slice(0, -1), padded + 'a']);
  await expectPrivateHeaderRejection(overBytes, 431, 'CONTROL_HEADER_LIMIT', [sessionToken]);
  const oversized = await wireRequest(server, health, [...auth, 'X-Synthetic', 'a'.repeat(16_384)]);
  assert.equal(oversized.status, 431);
  assert.equal((await oversized.text()).includes(sessionToken), false);

  assert.equal((await wireRequest(server, start, write, 'POST')).status, 200);
  assert.equal((await wireRequest(server, api + '/services/catalog/stop', write, 'POST')).status, 200);
});

test('Control API returns safe diagnostics for an invalid workspace and a valid empty workspace', { timeout: 10_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'studio-control-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const manifest = join(root, 'studio.json');
  await writeFile(manifest, '{');

  const invalid = await startControlServer(root);
  t.after(() => invalid.close());
  const invalidSession = await exchange(invalid);
  const error = await expectError(await get(invalid.origin + api + '/workspace', {
    authorization: `Bearer ${invalidSession.sessionToken}`,
  }), 422, 'WORKSPACE_UNAVAILABLE');
  assert.ok(error.details.some(({ source }) => source === 'manifest'));
  assert.equal(JSON.stringify(error).includes(root), false);

  await writeFile(manifest, JSON.stringify({
    schemaVersion: 1,
    id: 'empty',
    name: 'Empty demo',
    services: [],
    scenarios: [],
  }));
  const empty = await startControlServer(root);
  t.after(() => empty.close());
  const emptySession = await exchange(empty);
  const overview = await (await get(empty.origin + api + '/workspace', {
    authorization: `Bearer ${emptySession.sessionToken}`,
  })).json();
  assert.equal(overview.manifest.name, 'Empty demo');
  assert.deepEqual(overview.services, []);
  assert.deepEqual(overview.scenarios, []);
  assert.equal(overview.fixtureCount, 0);
});

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startControlServer } from '@api-scenario-studio/control-server';
import { serializeCanonicalJson } from '@api-scenario-studio/storage';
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

async function editableCheckout(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-edit-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  await cp(checkout, directory, { recursive: true });
  return directory;
}

async function editingClient(t, directory) {
  const server = await startControlServer(directory);
  t.after(() => server.close());
  const session = await exchange(server);
  const authorization = `Bearer ${session.sessionToken}`;
  const mutationHeaders = { origin: server.origin, 'x-studio-csrf': session.csrfToken };
  return {
    server,
    mutationHeaders: { authorization, ...mutationHeaders },
    send(path, method = 'GET', headers = {}, body) {
      return fetch(server.origin + api + path, {
        method,
        body,
        signal: AbortSignal.timeout(8_000),
        headers: {
          authorization,
          ...(method === 'GET' ? {} : mutationHeaders),
          ...headers,
        },
      });
    },
  };
}

const catalog = '/services/catalog';
const draftType = 'text/plain; charset=utf-8';
const attempt = () => randomBytes(16).toString('hex');

test('Control publishes an acknowledged exact edit and keeps the listener and probes on their pinned revision', { timeout: 25_000 }, async (t) => {
  const directory = await editableCheckout(t);
  const file = join(directory, 'services/catalog.json');
  const initial = (await readFile(file, 'utf8')).replace('"priceMinor": 1299', '"priceMinor": 1299, "extras": [-0, null, "\\ud800"]');
  await writeFile(file, initial);
  const { send } = await editingClient(t, directory);
  const definition = await send(catalog + '/definition');
  const tag = definition.headers.get('etag');
  assert.match(tag, /^"[0-9a-f]{64}"$/u);
  assert.ok(Object.is((await definition.json()).definition.rules[0].response.body.extras[0], -0));
  await expectError(await send(catalog + '/editors', 'POST', { 'if-match': tag }), 503, 'WRITE_UNAVAILABLE');
  const initialListener = await send(catalog + '/start', 'POST');
  assert.equal(initialListener.status, 200);
  const { url } = await initialListener.json();
  const opened = await send(catalog + '/editors', 'POST', { 'if-match': tag, 'x-studio-editing': 'activate' });
  assert.equal(opened.status, 201);
  const editor = await opened.json();
  assert.equal(editor.text, initial);
  assert.equal(opened.headers.get('etag'), null);
  const duplicate = initial.replace('"name": "Catalog"', '"name": "Catalog", "name": "Duplicate"');
  const validation = await send(`/editors/${editor.editorId}/validate`, 'POST', {
    'if-match': tag,
    'content-type': 'TEXT/PLAIN ; charset="UTF-8"',
  }, duplicate);
  assert.equal(validation.status, 200);
  const check = await validation.json();
  assert.equal(check.status, 'invalid');
  assert.equal(check.diagnostics[0].code, 'DUPLICATE_JSON_KEY');
  assert.equal(check.diagnostics[0].location.kind, 'text');
  assert.equal(await readFile(file, 'utf8'), initial);

  const updated = initial.replace('"name": "Catalog"', '"name": "Catalog edited"').replace('1299', '1399');
  const attemptId = attempt();
  const put = (text, id = attempt()) => send(catalog + '/definition', 'PUT', {
    'if-match': tag,
    'content-type': draftType,
    'x-studio-editor': editor.editorId,
    'x-studio-attempt': id,
  }, text);
  const saved = await put(updated, attemptId);
  assert.equal(saved.status, 200);
  const receipt = await saved.json();
  assert.equal(receipt.status, 'saved');
  assert.notEqual(receipt.revision, editor.revision);
  assert.deepEqual(await (await send(`/editors/${editor.editorId}/attempts/${attemptId}`)).json(), receipt);
  await expectError(await put(updated, attemptId), 409, 'ATTEMPT_ALREADY_USED');
  const savedBytes = await readFile(file, 'utf8');
  const value = JSON.parse(savedBytes);
  assert.equal(value.name, 'Catalog edited');
  assert.ok(Object.is(value.rules[0].response.body.extras[0], -0));
  assert.deepEqual(value.rules[0].response.body.extras.slice(1), [null, '\ud800']);
  const overview = await (await send('/workspace')).json();
  assert.equal(overview.revision, receipt.revision);
  const [owned] = overview.ownedListeners;
  assert.equal(owned.revision, editor.revision);
  assert.equal((await (await get(url + '/products/1')).json()).priceMinor, 1299);
  assert.equal(JSON.parse((await (await send(catalog + '/requests/product-found', 'POST')).json()).body).priceMinor, 1299);

  const currentTag = `"${receipt.revision}"`;
  const next = await (await send(catalog + '/editors', 'POST', { 'if-match': currentTag })).json();
  const before = (await readdir(join(directory, 'services'))).sort();
  const nextAttempt = () => send(catalog + '/definition', 'PUT', {
    'if-match': currentTag,
    'content-type': draftType,
    'x-studio-editor': next.editorId,
    'x-studio-attempt': attempt(),
  }, next.text);
  await expectError(await nextAttempt(), 409, 'SNAPSHOT_BUSY');
  await expectError(await send('/workspace/refresh', 'POST'), 409, 'SNAPSHOT_BUSY');
  assert.deepEqual((await readdir(join(directory, 'services'))).sort(), before);
  assert.equal(await readFile(file, 'utf8'), savedBytes);
  assert.equal((await send(`/listeners/${owned.id}/stop`, 'POST')).status, 200);
  const unchanged = await nextAttempt();
  assert.equal(unchanged.status, 200);
  assert.equal((await unchanged.json()).status, 'unchanged');
});

test('Control detects byte-only and logical drift, serves stable strong definitions and stops a removed listener', { timeout: 25_000 }, async (t) => {
  const directory = await editableCheckout(t);
  const file = join(directory, 'services/catalog.json');
  const original = JSON.parse(await readFile(file, 'utf8'));
  const { send } = await editingClient(t, directory);
  const definition = await send(catalog + '/definition');
  const tag = definition.headers.get('etag');
  const body = await definition.text();
  const open = async (revision = tag) => {
    const response = await send(catalog + '/editors', 'POST', { 'if-match': revision, 'x-studio-editing': 'activate' });
    assert.equal(response.status, 201);
    return response.json();
  };
  const editor = await open();
  const reordered = Object.fromEntries(Object.entries(original).reverse());
  const reformatted = JSON.stringify(reordered);
  await writeFile(file, reformatted);
  const put = (opening, text) => send(catalog + '/definition', 'PUT', {
    'if-match': `"${opening.revision}"`,
    'content-type': draftType,
    'x-studio-editor': opening.editorId,
    'x-studio-attempt': attempt(),
  }, text);
  await expectError(await put(editor, editor.text), 409, 'SELECTED_BYTES_CHANGED');
  assert.equal(await readFile(file, 'utf8'), reformatted);
  assert.equal((await send('/workspace/refresh', 'POST')).status, 200);
  const same = await send(catalog + '/definition');
  assert.equal(same.headers.get('etag'), tag);
  assert.equal(await same.text(), body);
  const next = await open();
  const formatted = await put(next, next.text);
  assert.equal(formatted.status, 200);
  assert.deepEqual((await formatted.json()).revision, next.revision);
  assert.equal(await readFile(file, 'utf8'), serializeCanonicalJson(original).text);

  const stale = await open();
  const external = JSON.stringify({ ...original, name: 'External edit' });
  await writeFile(file, external);
  await expectError(await put(stale, stale.text), 412, 'STALE_REVISION');
  assert.equal((await (await send('/workspace')).json()).freshness, 'stale');
  assert.equal(await readFile(file, 'utf8'), external);
  assert.equal((await send('/workspace/refresh', 'POST')).status, 200);
  assert.equal((await send(catalog + '/start', 'POST')).status, 200);
  const [owned] = (await (await send('/workspace')).json()).ownedListeners;
  const manifestPath = join(directory, 'studio.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({
    ...manifest,
    services: manifest.services.filter((entry) => entry !== 'services/catalog.json'),
    scenarios: [],
  }));
  assert.equal((await send('/workspace/refresh', 'POST')).status, 200);
  assert.equal((await send(catalog + '/definition')).status, 404);
  assert.equal((await send(`/listeners/${owned.id}/stop`, 'POST')).status, 200);
});

test('Control meters exact edit bytes and releases an interrupted or timed-out upload', { timeout: 18_000 }, async (t) => {
  const directory = await editableCheckout(t);
  const { send, server, mutationHeaders } = await editingClient(t, directory);
  const tag = (await send(catalog + '/definition')).headers.get('etag');
  const opening = await send(catalog + '/editors', 'POST', { 'if-match': tag, 'x-studio-editing': 'activate' });
  assert.equal(opening.status, 201);
  const editor = await opening.json();
  const path = `/editors/${editor.editorId}/validate`;
  const headers = { 'if-match': tag, 'content-type': draftType };
  const exact = editor.text.padEnd(1024 * 1024);
  assert.equal((await send(path, 'POST', headers, exact)).status, 200);
  await expectError(await send(path, 'POST', headers, exact + ' '), 413, 'CONTROL_BODY_LIMIT');
  await expectError(await send(path, 'POST', { ...headers, 'content-encoding': 'identity' }, editor.text), 415, 'UNSUPPORTED_MEDIA_TYPE');
  await expectError(await send(path, 'POST', headers, Uint8Array.of(0xff)), 400, 'INVALID_REQUEST');
  assert.equal((await (await send(path, 'POST', headers, '')).json()).status, 'invalid');

  const compact = JSON.parse(editor.text);
  compact.rules[0].response.body.padding = '';
  const base = serializeCanonicalJson(compact).text.length;
  compact.rules[0].response.body.padding = 'x'.repeat(1024 * 1024 - base);
  assert.equal((await (await send(path, 'POST', headers, JSON.stringify(compact))).json()).status, 'valid');
  compact.rules[0].response.body.padding += 'x';
  const limited = await (await send(path, 'POST', headers, JSON.stringify(compact))).json();
  assert.equal(limited.status, 'invalid');
  assert.equal(limited.diagnostics[0].code, 'CANONICAL_LIMIT');

  const endpoint = new URL(server.origin);
  for (const withDeadline of [false, true]) {
    const socket = createConnection({ host: endpoint.hostname, port: Number(endpoint.port) });
    t.after(() => socket.destroy());
    const started = performance.now();
    const received = [];
    socket.setEncoding('utf8').on('data', (data) => received.push(data));
    const closed = once(socket, 'close');
    await once(socket, 'connect');
    socket.write([
      `POST ${api + path} HTTP/1.1`,
      `Host: ${endpoint.host}`,
      `Origin: ${server.origin}`,
      `Authorization: ${mutationHeaders.authorization}`,
      `X-Studio-CSRF: ${mutationHeaders['x-studio-csrf']}`,
      `If-Match: ${headers['if-match']}`,
      `Content-Type: ${draftType}`,
      'Content-Length: 100',
      '',
      '{',
    ].join('\r\n'));
    if (!withDeadline) socket.end();
    await closed;
    if (withDeadline) {
      const duration = performance.now() - started;
      assert.match(received.join(''), /^HTTP\/1\.1 408 /u);
      assert.ok(duration >= 4_800 && duration <= 6_400, `ingress closed after ${duration} ms`);
    }
    assert.equal((await (await send(path, 'POST', headers, editor.text)).json()).status, 'valid');
  }
});

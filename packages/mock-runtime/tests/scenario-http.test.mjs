import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAssertions, prepareStep } from '../dist/scenario-http.js';

const request = { serviceId: 'catalog', method: 'GET', path: '/products/1', timeoutMs: 30_000 };
const step = (overrides = {}, assertions = []) => ({ id: 'check', request: { ...request, ...overrides }, assertions });

test('outgoing preflight accepts bounded origin form and rejects alternate destinations and transport overrides', () => {
  const valid = prepareStep(step({ path: '/products/1?view=full&view=table', method: 'get' }));
  assert.equal(valid.method, 'GET');
  for (const overrides of [
    { path: 'http://example.test/a' }, { path: '//example.test/a' }, { path: '/a#fragment' }, { path: '/%2e%2e' },
    { method: 'ANY' }, { method: 'CONNECT' }, { method: 'PATCH CUSTOM' }, { timeoutMs: 30_001 },
    { headers: { upgrade: 'websocket' } }, { headers: { host: 'example.test' } },
    { headers: { connection: 'upgrade' } }, { headers: { 'proxy-authorization': 'synthetic' } },
  ]) {
    assert.throws(() => prepareStep(step(overrides)), { code: 'INVALID_REQUEST' });
  }
});

test('outgoing preflight enforces exact header and body limits, including managed fields', () => {
  const atHeaderLimit = 16_384 - Buffer.byteLength(
    'host: 127.0.0.1:65535\r\ncontent-length: 0\r\nconnection: close\r\nx-fill: \r\n\r\n',
  );
  assert.ok(prepareStep(step({ headers: { 'x-fill': 'a'.repeat(atHeaderLimit) } })));
  assert.throws(() => prepareStep(step({ headers: { 'x-fill': 'a'.repeat(atHeaderLimit + 1) } })), { code: 'INVALID_REQUEST' });
  const path = '/' + 'a'.repeat(8_191);
  const atParserLimit = 16_384 - Buffer.byteLength(path + 'host127.0.0.1:65535content-length0connectionclosex-fill');
  assert.ok(prepareStep(step({ path, headers: { 'x-fill': 'a'.repeat(atParserLimit - 1) } })));
  assert.throws(() => prepareStep(step({ path, headers: { 'x-fill': 'a'.repeat(atParserLimit) } })),
    { code: 'INVALID_REQUEST' });
  const exact = 'é'.repeat(1_048_576 / 2);
  const headers = { 'content-type': 'text/plain' };
  assert.equal(prepareStep(step({ method: 'POST', headers, body: exact })).text, exact);
  assert.throws(() => prepareStep(step({ method: 'POST', headers, body: exact + 'a' })), { code: 'INVALID_REQUEST' });
});

test('JSON assertions fail safely for missing, unsupported and malformed responses and preserve types', () => {
  const assertions = prepareStep(step({}, [{ kind: 'json', pointer: '/value', op: 'eq', value: null }])).assertions;
  for (const [raw, type, status, code] of [
    ['', 'application/json', 'failed', 'JSON_BODY_MISSING'],
    ['{"value":null}', 'text/plain', 'failed', 'JSON_BODY_UNSUPPORTED'],
    ['{', 'application/json', 'failed', 'JSON_BODY_INVALID'],
    [Buffer.from([0xff]), 'application/json', 'failed', 'JSON_BODY_INVALID'],
    ['{}', 'application/json', 'failed', 'PREDICATE_MISMATCH'],
    ['{"value":"null"}', 'application/json', 'failed', 'PREDICATE_MISMATCH'],
    ['{"value":null}', 'application/json; charset=utf-8', 'passed'],
  ]) {
    const body = Buffer.from(raw);
    const response = { status: 200, headers: new Map([['content-type', [type]]]), body };
    assert.deepEqual(evaluateAssertions(assertions, response),
      [{ index: 0, status, ...(code === undefined ? {} : { code }) }]);
  }
});

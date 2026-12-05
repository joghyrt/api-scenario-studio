import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { previewLimit, responsePreview } from '../dist/response-preview.js';

const json = 'application/json; charset=utf-8';
const secret = 'synthetic-preview-secret';

test('response previews mask exact normalized keys at every object and array depth', () => {
  const body = `{"visible":"ok","PaSsWoRd":{"ignored":"${secret}"},"records":[{"Access_\\u0054oken":"${secret}","X-Studio-CSRF":["${secret}"],"Set-Cookie":"${secret}","publicTokenCount":2}],"apiKey":"${secret}","session-token":"${secret}"}`;
  const preview = responsePreview(Buffer.from(body), 'Application/vnd.studio+JSON', undefined, false);
  assert.equal(preview.truncated, false);
  assert.deepEqual(JSON.parse(preview.body), {
    visible: 'ok',
    PaSsWoRd: '[REDACTED]',
    records: [{ Access_Token: '[REDACTED]', 'X-Studio-CSRF': '[REDACTED]', 'Set-Cookie': '[REDACTED]', publicTokenCount: 2 }],
    apiKey: '[REDACTED]',
    'session-token': '[REDACTED]',
  });
  assert.ok(!preview.body.includes(secret));
});

test('response previews withhold text, malformed JSON, incomplete JSON, invalid UTF-8 and encoded bodies', () => {
  const value = Buffer.from(`{"password":"${secret}"}`);
  const cases = [
    [value, 'text/plain', undefined],
    [value, undefined, undefined],
    [value, json, 'gzip'],
    [Buffer.from(`"${secret}"`), json, undefined],
    [Buffer.from(`{"visible":"${secret}",`), json, undefined],
    [Buffer.from(`{"token":"${secret}","token":""}`), json, undefined],
    [Buffer.concat([value.subarray(0, -2), Buffer.from([255]), value.subarray(-2)]), json, undefined],
  ];
  for (const [bytes, type, encoding] of cases) {
    const preview = responsePreview(bytes, type, encoding, false);
    assert.match(preview.body, /^\[Preview withheld:/u);
    assert.ok(!preview.body.includes(secret));
    assert.equal(preview.truncated, false);
  }
  assert.deepEqual(responsePreview(Buffer.alloc(0), undefined, undefined, false), { body: '', truncated: false });
});

test('response preview bounds cover multibyte input and serialized redaction without exposing any prefix', () => {
  const boundary = Buffer.from(`["${'é'.repeat((previewLimit - 4) / 2)}"]`);
  assert.equal(boundary.length, previewLimit);
  assert.equal(responsePreview(boundary, json, 'identity', false).body, boundary.toString());
  const expands = Buffer.from(`{"password":"","data":"${'x'.repeat(previewLimit - 25)}"}`);
  assert.ok(expands.length <= previewLimit);
  for (const [bytes, overLimit] of [
    [Buffer.concat([boundary, Buffer.from(' ')]), false],
    [expands, false],
    [Buffer.alloc(0), true],
  ]) {
    assert.deepEqual(responsePreview(bytes, json, undefined, overLimit), {
      body: '[Preview withheld: exceeds the 32 KiB limit.]',
      truncated: true,
    });
  }
});

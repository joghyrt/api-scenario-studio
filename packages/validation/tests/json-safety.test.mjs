import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { validateJsonValue } from '@api-scenario-studio/validation';

function reject(value, code = 'INVALID_JSON_VALUE') {
  const result = validateJsonValue(value);
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics[0].code, code);
  assert.equal(result.truncated, false);
  assert.equal(Object.hasOwn(result, 'value'), false);
  return result.diagnostics[0];
}

function accept(input) {
  const result = validateJsonValue(input);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.truncated, false);
  return result.value;
}

test('retains the value and type of every JSON primitive, including negative zero', () => {
  for (const value of [null, true, false, '', '🚀', 'literal {{run:/item}}', 42, -0, -0.5, Number.MAX_VALUE]) {
    assert.equal(accept(value), value);
  }
});

test('copies frozen data and preserves array order and ordinary own field names', () => {
  const source = Object.freeze(Object.assign(Object.create(null), {
    items: Object.freeze([Object.freeze({ toString: 'value', valueOf: 12 }), null, true]),
    toJSON: 'literal data',
  }));
  const copy = accept(source);
  assert.equal(Object.getPrototypeOf(copy), null);
  assert.equal(Object.getPrototypeOf(copy.items[0]), null);
  assert.notStrictEqual(copy.items, source.items);
  assert.notStrictEqual(copy.items[0], source.items[0]);
  assert.equal(JSON.stringify(copy), JSON.stringify(source));
  copy.items[0].toString = 'changed';
  copy.items.push('new');
  assert.equal(source.items[0].toString, 'value');
  assert.equal(source.items.length, 3);
});

test('rejects unsupported primitives, ordinary class instances and foreign containers', () => {
  class NonJson {}
  for (const value of [
    undefined, 0n, Symbol(), () => {}, NaN, Infinity, -Infinity, new Date(), new Map(),
    new Set(), new NonJson(), Object.create({ inherited: 1 }), Object.assign(new Uint8Array(1), {}),
    runInNewContext('({})'), runInNewContext('[]'),
  ]) reject(value);
});

test('rejects cycles and shared references while permitting separate objects with equal values', () => {
  const cycle = { nested: [] };
  cycle.nested.push(cycle);
  reject(cycle);
  const shared = { flag: true };
  reject({ first: [shared], second: shared });
  assert.equal(accept([{ flag: true }, { flag: true }]).length, 2);
});

test('rejects sparse arrays, extra indices or properties, symbol keys and hidden own data', () => {
  for (const value of [
    Array(3), Object.assign([1], { extra: 2 }), Object.assign(Array(1), { '01': 3 }),
    Object.assign([], { [Symbol()]: 2 }), { [Symbol()]: 2 },
    Object.defineProperty({}, 'hidden', { value: 1 }),
    Object.defineProperty([1], '0', { value: 1, enumerable: false }),
  ]) reject(value);
  assert.deepEqual(accept(Object.freeze([1, 2])), [1, 2]);
});

test('rejects object and array accessors and never executes input toJSON', () => {
  let calls = 0;
  const getter = () => { calls += 1; return 1; };
  reject(Object.defineProperty({}, 'secret', { enumerable: true, get: getter }));
  reject(Object.defineProperty([1], '0', { enumerable: true, get: getter }));
  reject({ toJSON: getter });
  assert.equal(calls, 0);
});

test('rejects all three reserved own property names at root and nested depths', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const source = { [key]: true };
    const issue = reject(source, 'UNSAFE_PROPERTY');
    assert.equal(issue.path, '');
    assert.equal(issue.pathExact, false);
    reject([[[source]]], 'UNSAFE_PROPERTY');
  }
  assert.equal(accept({ Constructor: true }).Constructor, true);
});

test('checks depth at 63, 64 and 65 edges from the root', () => {
  const deep = (depth) => Array.from({ length: depth }).reduce((value) => [value], null);
  accept(deep(63));
  accept(deep(64));
  reject(deep(65), 'RESOURCE_LIMIT_EXCEEDED');
});

test('checks values and edges below, at and above their shared boundary', () => {
  for (const edges of [199999, 200000]) {
    const wide = Array.from({ length: edges }, () => null);
    assert.equal(accept(wide).length, edges);
  }
  reject(Array.from({ length: 200001 }, () => 0), 'RESOURCE_LIMIT_EXCEEDED');
  reject([Array.from({ length: 200000 }, () => 0)], 'RESOURCE_LIMIT_EXCEEDED');
  reject(Array(0xffffffff), 'RESOURCE_LIMIT_EXCEEDED');
});

test('bounds string values and own keys by UTF-16 code units', () => {
  const text = 's'.repeat(1_048_576);
  assert.equal(accept(text.slice(1)), text.slice(1));
  assert.equal(accept(text), text);
  assert.equal(accept({ [text]: null })[text], null);
  reject(text + 's', 'RESOURCE_LIMIT_EXCEEDED');
  reject({ [text + 's']: null }, 'RESOURCE_LIMIT_EXCEEDED');
});

test('counts compact UTF-8 bytes for keys, quotes, separators, escapes and Unicode', () => {
  const maxBytes = 5_242_880;
  const data = {
    '🔑~/"\n': ['\u0800'.repeat(1_048_576), 'x'.repeat(1_048_576), '😀\ud800\udc00\ud800\t\b\n\v\f\r\u0000"\\é', null, false, -0, 1e-10],
  };
  const key = Object.keys(data)[0];
  const body = data[key];
  const escapedText = body[2];
  const pad = maxBytes - Buffer.byteLength(JSON.stringify(data));
  assert.ok(pad > 0);
  for (const adjacent of [-1, 0, 1]) {
    body[2] = escapedText + 'x'.repeat(pad + adjacent);
    assert.equal(Buffer.byteLength(JSON.stringify(data)), maxBytes + adjacent);
    if (adjacent <= 0) accept(data);
    else reject(data, 'RESOURCE_LIMIT_EXCEEDED');
  }
});

test('keeps array-index paths and redacts arbitrary object keys', () => {
  const issue = reject([{ 'private/~field': undefined }]);
  assert.deepEqual([issue.path, issue.pathExact], ['/0', false]);
});

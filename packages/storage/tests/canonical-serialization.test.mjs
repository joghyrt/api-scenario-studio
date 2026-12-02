import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { TextDecoder } from 'node:util';
import { parseJsonText, serializeCanonicalJson } from '@api-scenario-studio/storage';
import { validateJsonValue } from '@api-scenario-studio/validation';

const fileLimit = 5_242_880;
const stringLimit = 1_048_576;

function serialized(input) {
  const result = serializeCanonicalJson(input);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return result;
}

function rejected(input, code) {
  const result = serializeCanonicalJson(input);
  assert.equal(result.ok, false);
  assert.equal('text' in result, false);
  assert.equal('byteLength' in result, false);
  assert.equal(result.truncated, false);
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].code, code);
  return result.diagnostics[0];
}

function parsed(text) {
  const result = parseJsonText(text);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostic));
  return result.value;
}

function roundTrip(input) {
  const output = serialized(input);
  const bytes = Buffer.from(output.text, 'utf8');
  assert.equal(output.byteLength, bytes.length);
  assert.equal(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, false);
  assert.equal(bytes.at(-1), 0x0a);
  assert.equal(output.text.includes('\r'), false);
  assert.equal(/[ \t]\n|\n\n$/.test(output.text), false);
  const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  assert.equal(decoded, output.text);
  const reparsed = parsed(decoded);
  // Strict comparison ignores key order, distinguishes signed zero and checks exact membership.
  assert.deepEqual(reparsed, input);
  assert.deepEqual(serialized(reparsed), output);
  return output;
}

test('canonical text and byte vectors specify indentation, separators, root LF and empty values', () => {
  const vectors = [
    [
      parsed('{"z":-0,"2":"two","10":"ten","a":{"b":2,"a":1}}'),
      '{\n  "10": "ten",\n  "2": "two",\n  "a": {\n    "a": 1,\n    "b": 2\n  },\n  "z": -0\n}\n',
      '7b0a2020223130223a202274656e222c0a20202232223a202274776f222c0a20202261223a207b0a202020202261223a20312c0a202020202262223a20320a20207d2c0a2020227a223a202d300a7d0a',
    ],
    [
      { array: [3, 1, 2], emptyObject: {}, emptyArray: [], value: null },
      '{\n  "array": [\n    3,\n    1,\n    2\n  ],\n  "emptyArray": [],\n  "emptyObject": {},\n  "value": null\n}\n',
      '7b0a2020226172726179223a205b0a20202020332c0a20202020312c0a20202020320a20205d2c0a202022656d7074794172726179223a205b5d2c0a202022656d7074794f626a656374223a207b7d2c0a20202276616c7565223a206e756c6c0a7d0a',
    ],
    [null, 'null\n', '6e756c6c0a'],
    [true, 'true\n', '747275650a'],
    [false, 'false\n', '66616c73650a'],
    [-0, '-0\n', '2d300a'],
    [0, '0\n', '300a'],
    ['', '""\n', '22220a'],
    ['é中😀', '"é中😀"\n', '22c3a9e4b8adf09f9880220a'],
    ['\ud800', '"\\ud800"\n', '225c7564383030220a'],
    [{}, '{}\n', '7b7d0a'],
    [[], '[]\n', '5b5d0a'],
    [[[[], [null]]], '[\n  [\n    [],\n    [\n      null\n    ]\n  ]\n]\n', '5b0a20205b0a202020205b5d2c0a202020205b0a2020202020206e756c6c0a202020205d0a20205d0a5d0a'],
  ];
  for (const [value, text, hex] of vectors) {
    const output = roundTrip(value);
    assert.equal(output.text, text);
    assert.equal(Buffer.from(output.text, 'utf8').toString('hex'), hex);
    assert.equal(output.byteLength, hex.length / 2);
  }
});

test('sorts decoded keys recursively in UTF-16 order regardless of insertion or array-index ordering', () => {
  const entries = [
    ['\ue000', 17], ['\udc00', 16], ['😀', 15], ['\ud800', 14],
    ['é', 13], ['e\u0301', 12], ['a', 11], ['Z', 10],
    ['4294967295', 9], ['4294967294', 8], ['2', 7], ['10', 6], ['1', 5],
    ['01', 4], ['00', 3], ['0', 2], ['!', 1], ['\n', 0], ['', -1],
  ];
  const input = Object.fromEntries(entries);
  const expected = '{\n' + [
    '  "": -1', '  "\\n": 0', '  "!": 1', '  "0": 2', '  "00": 3', '  "01": 4',
    '  "1": 5', '  "10": 6', '  "2": 7', '  "4294967294": 8', '  "4294967295": 9',
    '  "Z": 10', '  "a": 11', '  "e\u0301": 12', '  "é": 13', '  "\\ud800": 14',
    '  "😀": 15', '  "\\udc00": 16', '  "\ue000": 17',
  ].join(',\n') + '\n}\n';
  assert.equal(roundTrip(input).text, expected);
  assert.equal(serialized(Object.fromEntries(entries.toReversed())).text, expected);
  assert.equal(serialized(parsed('{"\\u0032":7,"\\u0031\\u0030":6}')).text, '{\n  "10": 6,\n  "2": 7\n}\n');
  assert.equal(serialized({ inner: [{ 2: 2, 10: 10 }] }).text, '{\n  "inner": [\n    {\n      "10": 10,\n      "2": 2\n    }\n  ]\n}\n');
});

test('uses binary64 decimal and exponent forms and preserves negative zero through strict parsing', () => {
  for (const [value, token] of [
    [-42, '-42'], [0.1, '0.1'], [1e-6, '0.000001'], [1e-7, '1e-7'],
    [1e20, '100000000000000000000'], [1e21, '1e+21'],
    [Number.MIN_VALUE, '5e-324'], [-Number.MIN_VALUE, '-5e-324'],
    [Number.MAX_VALUE, '1.7976931348623157e+308'],
    [Number.MAX_SAFE_INTEGER, '9007199254740991'], [Number.MIN_SAFE_INTEGER, '-9007199254740991'],
    [2 ** 53, '9007199254740992'], [-(2 ** 53), '-9007199254740992'],
  ]) {
    assert.equal(roundTrip(value).text, token + '\n');
    assert.equal(serialized(value).text, JSON.stringify(value) + '\n');
  }
  for (const [sources, token] of [
    [['1', '1.0', '1e0'], '1'], [['0.1', '1e-1'], '0.1'],
    [['-0', '-0.0', '-1e-9999'], '-0'], [['0', '1e-9999'], '0'],
    [['9007199254740992', '9007199254740993'], '9007199254740992'],
  ]) {
    for (const source of sources) assert.equal(serialized(parsed(source)).text, token + '\n');
  }
  assert.equal(Object.is(parsed(serialized(-0).text), -0), true);
  assert.equal(Object.is(parsed(serialized(0).text), 0), true);
  for (const input of [NaN, Infinity, -Infinity, 1n]) rejected(input, 'INVALID_JSON_INPUT');
});

test('quotes strings and keys with lowercase escapes and preserves Unicode code units', () => {
  const controls = Array.from({ length: 32 }, (_, code) => String.fromCharCode(code)).join('');
  const escapedControls = '\\u0000\\u0001\\u0002\\u0003\\u0004\\u0005\\u0006\\u0007\\b\\t\\n\\u000b\\f\\r\\u000e\\u000f'
    + '\\u0010\\u0011\\u0012\\u0013\\u0014\\u0015\\u0016\\u0017\\u0018\\u0019\\u001a\\u001b\\u001c\\u001d\\u001e\\u001f';
  const input = controls + '"\\/<>&é中\ud83d\ude00\ud800|\udfff\ufeff\u2028\u2029';
  const token = '"' + escapedControls + '\\"\\\\/<>&é中😀\\ud800|\\udfff\ufeff\u2028\u2029"';
  assert.equal(roundTrip(input).text, token + '\n');
  assert.equal(roundTrip({ [input]: input }).text, '{\n  ' + token + ': ' + token + '\n}\n');
  assert.equal(token, JSON.stringify(input));
  assert.notEqual(serialized('é').text, serialized('e\u0301').text);
});

test('preserves application-shaped JSON as data including omitted fields, ordered values and explicit null', () => {
  const input = {
    response: { bodyTemplate: { kind: 'literal', value: { kind: 'lookup', pointer: '/unused', default: null } } },
    initialState: { previous: -0, next: null },
    extensions: { data: [2, 2, -0, 0, null], extra: 'preserved' },
  };
  const { text } = roundTrip(input);
  const output = parsed(text);
  assert.equal(Object.hasOwn(output.response, 'body'), false);
  assert.equal(Object.hasOwn(output.initialState, 'next'), true);
  assert.equal(Object.hasOwn(output.initialState, 'other'), false);
  assert.deepEqual(output.extensions.data, [2, 2, -0, 0, null]);
  assert.notEqual(serialized({ omitted: null }).text, serialized({}).text);
  assert.notEqual(serialized([2, 1]).text, serialized([1, 2]).text);
});

test('uses owned data without calling accessors or conversion hooks', () => {
  let invoked = 0;
  const hook = () => { invoked += 1; throw new Error('private-hook-failure'); };
  for (const input of [
    { get secret() { return hook(); } },
    { set secret(value) { hook(value); } },
    { toJSON: hook }, { valueOf: hook }, { toString: hook },
  ]) rejected(input, 'INVALID_JSON_INPUT');
  assert.equal(invoked, 0);

  const input = Object.assign(Object.create(null), { toJSON: { payload: 1 }, toString: false, valueOf: null });
  const before = Object.getOwnPropertyDescriptors(input);
  const output = serialized(input);
  assert.deepEqual(Object.getOwnPropertyDescriptors(input), before);
  assert.equal(Object.getPrototypeOf(input), null);
  input.toJSON.payload = 2;
  input.other = true;
  assert.equal(output.text, '{\n  "toJSON": {\n    "payload": 1\n  },\n  "toString": false,\n  "valueOf": null\n}\n');
  assert.notEqual(serialized(input).text, output.text);
});

test('rejects JSON safety violations without substituting values or exposing input details', () => {
  const cycle = {};
  cycle.self = cycle;
  const shared = [];
  class Custom {}
  class CustomArray extends Array {}
  for (const input of [
    undefined, () => {}, Symbol('private'), { secret: undefined }, [undefined], { [Symbol('private')]: null },
    Array(1), Object.assign([0], { extra: null }), Object.defineProperty({}, 'hidden', { value: null }),
    Object.create({ inherited: true }), new Custom(), new CustomArray(), new Date(0), new Map(), new Set(),
    new Number(1), cycle, [shared, shared],
  ]) rejected(input, 'INVALID_JSON_INPUT');

  for (const name of ['__proto__', 'constructor', 'prototype']) {
    for (const depth of [0, 1]) {
      const leaf = { [name]: 'private-marker', ['extra-untrusted-' + name]: null };
      const input = depth === 0 ? leaf : [{ 'private-property': leaf }];
      const issue = rejected(input, 'INVALID_JSON_INPUT');
      const admission = validateJsonValue(input);
      assert.deepEqual(issue.validationDiagnostics, admission.diagnostics);
      assert.deepEqual(issue.validationDiagnostics.map(({ code, path, pathExact }) => [code, path, pathExact]),
        [['UNSAFE_PROPERTY', depth === 0 ? '' : '/0', false]]);
      for (const secret of ['private-marker', 'private-property', name]) {
        assert.equal(JSON.stringify(issue).includes(secret), false);
      }
    }
  }
  const manyFailures = Object.fromEntries(Array.from({ length: 40 }, (_, index) => ['secret-' + index, undefined]));
  const issue = rejected(manyFailures, 'INVALID_JSON_INPUT');
  assert.equal(issue.validationDiagnostics.length, 1, 'generic admission remains fail-fast within the 32 issue cap');
  assert.equal(JSON.stringify(issue).includes('secret-'), false);
});

test('distinguishes an unexpected byte-measurement failure and suppresses exception details', (t) => {
  const fault = t.mock.method(Buffer, 'byteLength', () => { throw new Error('private-byte-measurement-failure'); });
  try {
    assert.deepEqual(serializeCanonicalJson(null), {
      ok: false,
      diagnostics: [{
        code: 'CANONICAL_SERIALIZATION_INTERNAL_ERROR',
        severity: 'error',
        message: 'Canonical JSON serialization failed internally.',
      }],
      truncated: false,
    });
  } finally {
    fault.mock.restore();
  }
  assert.equal(serialized(null).text, 'null\n');
});

function nest(depth, leaf) {
  for (let index = 0; index < depth; index += 1) leaf = [leaf];
  return leaf;
}

test('preserves the inclusive depth, value, edge, string and key admission limits', { timeout: 15000 }, () => {
  roundTrip(nest(64, []));
  roundTrip(nest(64, -0));
  rejected(nest(65, null), 'JSON_INPUT_LIMIT_EXCEEDED');
  const maxValues = Array(200_000).fill(-0);
  const output = serialized(maxValues);
  assert.equal(output.byteLength, 1_200_003);
  assert.deepEqual(parsed(output.text), maxValues);
  rejected(Array(200_001).fill(null), 'JSON_INPUT_LIMIT_EXCEEDED');
  const text = 's'.repeat(stringLimit);
  assert.equal(serialized(text).byteLength, stringLimit + 3);
  assert.equal(serialized({ [text]: null }).byteLength, stringLimit + 15);
  rejected(text + 's', 'JSON_INPUT_LIMIT_EXCEEDED');
  rejected({ [text + 's']: null }, 'JSON_INPUT_LIMIT_EXCEEDED');
});

test('distinguishes five MiB compact admission from canonical whitespace and signed-zero expansion', { timeout: 15000 }, () => {
  const full = 'x'.repeat(stringLimit);
  const input = [full, full, full, full, 'x'.repeat(stringLimit - 18), -0];
  assert.equal(Buffer.byteLength(JSON.stringify(input)), fileLimit);
  assert.equal(validateJsonValue(input).ok, true);
  const issue = rejected(input, 'CANONICAL_OUTPUT_LIMIT_EXCEEDED');
  assert.equal(issue.limitBytes, fileLimit);
  input[4] += 'x';
  assert.equal(Buffer.byteLength(JSON.stringify(input)), fileLimit + 1);
  assert.equal(rejected(input, 'JSON_INPUT_LIMIT_EXCEEDED').validationDiagnostics[0].code, 'RESOURCE_LIMIT_EXCEEDED');

  const count = 42_000;
  const deep = nest(63, Array(count).fill(0));
  assert.equal(Buffer.byteLength(JSON.stringify(deep)), 84_127);
  assert.equal(validateJsonValue(deep).ok, true);
  rejected(deep, 'CANONICAL_OUTPUT_LIMIT_EXCEEDED');
});

test('counts five MiB exactly, including final LF, escaped surrogates and multibyte values', { timeout: 15000 }, () => {
  const full = 'x'.repeat(stringLimit);
  for (const [prefix, prefixBytes] of [['', 0], ['é中😀', 9], ['\ud800\u0000\udfff', 18]]) {
    // Five strings add 33 ASCII bytes in quotes, delimiters, indentation and LF.
    const end = prefix + 'x'.repeat(stringLimit - 33 - prefixBytes);
    const input = [full, full, full, full, end];
    const output = roundTrip(input);
    assert.equal(output.byteLength, fileLimit);
    assert.equal(Buffer.from(output.text.slice(0, -1)).length, fileLimit - 1);
    input[4] += 'x';
    assert.equal(validateJsonValue(input).ok, true);
    // The full root still fits. The terminating LF alone exceeds the file limit.
    assert.equal(rejected(input, 'CANONICAL_OUTPUT_LIMIT_EXCEEDED').limitBytes, fileLimit);
  }
  // This pair differs only by the explicit minus sign in the canonical output.
  const input = [full, full, full, full, 'x'.repeat(stringLimit - 38), 0];
  assert.equal(serialized(input).byteLength, fileLimit);
  input[5] = -0;
  rejected(input, 'CANONICAL_OUTPUT_LIMIT_EXCEEDED');
});

test('sorts a wide object with long common-prefix keys without depending on insertion order', { timeout: 15000 }, () => {
  const prefix = 'p'.repeat(1024);
  const entries = Array.from({ length: 2_000 }, (_, index) => [prefix + String(index).padStart(4, '0'), index]);
  const input = Object.fromEntries(entries.toReversed());
  const { text } = roundTrip(input);
  assert.equal(text, '{\n' + entries.map(([key, value]) => '  "' + key + '": ' + value).join(',\n') + '\n}\n');
  assert.equal(serialized(Object.fromEntries(entries)).text, text);
});

test('round-trips 512 seeded JSON trees and compares native primitive tokens', () => {
  let seed = 0x104a2026;
  function choose(length) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % length;
  }
  const scalars = [null, true, false, 0, -0, 0.1, 1e21, Number.MIN_VALUE, Number.MAX_VALUE, '', 'é😀', '\n"\\', '\ud800'];
  const keys = ['0', '10', '2', '01', 'A', 'a', '\n', 'é', 'e\u0301', '😀', '\ue000', '\ud800'];
  function generate(depth) {
    const kind = choose(4);
    if (depth === 5 || kind < 2) {
      if (choose(4) === 0) return (choose(2 ** 24) - 2 ** 23) * 2 ** (choose(2000) - 1000);
      return scalars[choose(scalars.length)];
    }
    const size = choose(6);
    if (kind === 2) return Array.from({ length: size }, () => generate(depth + 1));
    const start = choose(keys.length);
    return Object.fromEntries(Array.from({ length: size }, (_, index) => [
      keys[(start + index) % keys.length], generate(depth + 1),
    ]));
  }
  function reverseObjects(value) {
    if (typeof value === 'string' || typeof value === 'number') {
      assert.equal(serialized(value).text, (Object.is(value, -0) ? '-0' : JSON.stringify(value)) + '\n');
    }
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(reverseObjects);
    return Object.fromEntries(Object.entries(value).toReversed().map(([key, member]) => [key, reverseObjects(member)]));
  }
  for (let index = 0; index < 512; index += 1) {
    const input = generate(0);
    const original = structuredClone(input);
    const reordered = reverseObjects(input);
    assert.deepEqual(roundTrip(input), serialized(reordered), 'case ' + index);
    assert.deepEqual(input, original, 'input mutation in case ' + index);
  }
});

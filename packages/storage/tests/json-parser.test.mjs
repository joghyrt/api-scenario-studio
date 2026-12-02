import assert from 'node:assert/strict';
import test from 'node:test';
import { JsonParserInternalError, parseJsonText } from '@api-scenario-studio/storage';

function accepted(text, expected) {
  assert.deepEqual(parseJsonText(text), { ok: true, value: expected });
}

function rejected(text, code, limit) {
  const result = parseJsonText(text);
  assert.equal(result.ok, false, 'Expected one parser diagnostic');
  assert.equal(Object.hasOwn(result, 'value'), false);
  assert.equal(result.diagnostic.code, code);
  assert.equal(result.diagnostic.limit, limit);
  return result.diagnostic;
}

test('bounds direct UTF-16 text before scanning or native parsing', () => {
  const exact = ' '.repeat(5_242_879) + '0';
  accepted(exact, 0);
  const issue = rejected(exact + ' ', 'JSON_TEXT_LIMIT_EXCEEDED');
  assert.deepEqual([issue.offset, issue.line, issue.column], [0, 1, 1]);
  assert.equal(issue.message, 'The decoded JSON text exceeds the input length limit.');
});

test('parses JSON scalars, collections, whitespace and string escapes', () => {
  for (const text of [
    'null', 'true', 'false', '0', '-37', '1.4e+5', '7E-2', '4e0', '""', '"plain"',
    '[]', '{}', ' \t\r\n[1,{"object":{"nested":[true,null]}},1] \n', '{"toString":1,"valueOf":2}',
    '"quote: \\" backslash: \\\\ slash: \\/"', '"\\b\\f\\n\\r\\t\\u0000"', '"🦊\\uD83E\\uDD8A"',
    '"\\ud800"', '{"\\udc00":"\\udfff"}', '"café"', '"\u2028\u2029\uFEFF"',
  ]) {
    accepted(text, JSON.parse(text));
  }
});

test('retains native finite conversion including rounding, underflow and negative zero', () => {
  for (const text of ['-0', '-0.0', '-0e0', '-1e-9999', '9007199254740993', '1.7976931348623157e308']) {
    accepted(text, JSON.parse(text));
  }
  assert.equal(Object.is(parseJsonText('-0').value, -0), true);
  for (const text of ['1e309', '-1E+400', '[1e309]', '{"value":-1.8e308}']) {
    rejected(text, 'INVALID_JSON_VALUE');
  }
});

test('rejects malformed JSON without repair', () => {
  for (const text of [
    '', ' \n', '[', '{', '{"a"', '{"a":', '["unterminated', 'nul', 'trux', 'falsE',
    '[}', '{]', '[1 2]', '{"a": 1 "b": 2}', '{"a" 1}', '{a:1}', '{"a":}', '[,1]', '[1,]', '{"a":1,}',
    'true false', '0x1', '1_000', '00', '-01', '+1', '.1', '1.', '1e', '1e+-1', '-',
    'NaN', 'Infinity', 'undefined', '/* comment */ null', '1 // comment', '1\v', '\uFEFF{}',
    "'abc'", '"\\x41"', '"\\u12x4"', '"\\u12', '"\\', '"\n"', '"\u0000"', '"\u001f"',
  ]) {
    assert.throws(() => JSON.parse(text), SyntaxError, text);
    rejected(text, 'INVALID_JSON_SYNTAX');
  }
});

test('rejects duplicate decoded names within the same object and locates the second quote', () => {
  for (const [prefix, second] of [
    ['{"id":1,', '"id"'], ['{"id":1,', '"\\u0069d"'], ['{"a/b":1,', '"a\\/b"'],
    ['{"a\\"":1,', '"a\\u0022"'], ['{"🦊":1,', '"\\ud83e\\udd8a"'],
    ['{"":1,', '""'], ['{"outer":[{"inside":1,', '"inside"'],
  ]) {
    const text = prefix + second + (prefix.includes('outer') ? ':0}]}' : ':0}');
    const diagnostic = rejected(text, 'DUPLICATE_JSON_KEY');
    assert.equal(diagnostic.offset, prefix.length);
  }
  const distinct = '[{"id":1},{"id":1,"ID":3,"é":4,"e\\u0301":5},1,1]';
  accepted(distinct, JSON.parse(distinct));
});

test('rejects unsafe decoded own names at any depth', () => {
  for (const name of ['__proto__', 'constructor', 'prototype', '\\u005f_proto__', 'constr\\u0075ctor', 'proto\\u0074ype']) {
    const prefix = '[{"nested":{';
    const diagnostic = rejected(prefix + '"' + name + '":null}}]', 'UNSAFE_PROPERTY');
    assert.equal(diagnostic.offset, prefix.length);
  }
  accepted('["constructor","__proto__","prototype"]', ['constructor', '__proto__', 'prototype']);
});

test('permits depth 64 including empty containers and rejects the first value at depth 65', () => {
  for (const leaf of ['null', '[]', '{}']) {
    accepted('['.repeat(64) + leaf + ']'.repeat(64), JSON.parse('['.repeat(64) + leaf + ']'.repeat(64)));
    const diagnostic = rejected('['.repeat(65) + leaf + ']'.repeat(65), 'RESOURCE_LIMIT_EXCEEDED', 'depth');
    assert.equal(diagnostic.offset, 65);
  }
  const mixed = '{"x":['.repeat(32);
  const suffix = ']}'.repeat(32);
  accepted(mixed + '0' + suffix, JSON.parse(mixed + '0' + suffix));
  rejected(mixed + '[0]' + suffix, 'RESOURCE_LIMIT_EXCEEDED', 'depth');
});

test('counts exactly one value and edge per array element or object member', { timeout: 5000 }, () => {
  const elements = '0,'.repeat(199_999) + '0';
  const array = '[' + elements + ']';
  accepted(array, Array(200_000).fill(0));
  const arrayIssue = rejected('[' + elements + ',0]', 'RESOURCE_LIMIT_EXCEEDED', 'values-and-edges');
  assert.equal(arrayIssue.offset, array.length);

  const members = Array.from({ length: 199_997 }, (_, index) => '"' + index + '":0').join(',');
  const mixed = '{"one":[0],' + members + ',"last":0}';
  accepted(mixed, JSON.parse(mixed));
  rejected(mixed.slice(0, -1) + ',"extra":0}', 'RESOURCE_LIMIT_EXCEEDED', 'values-and-edges');
});

test('bounds decoded key and string lengths in UTF-16 code units', { timeout: 5000 }, () => {
  const ascii = 'a'.repeat(1_048_576);
  accepted('"' + ascii + '"', ascii);
  accepted('{"' + ascii + '":1}', { [ascii]: 1 });
  assert.equal(rejected('"' + ascii + 'x"', 'RESOURCE_LIMIT_EXCEEDED', 'string-length').offset, 1_048_577);
  rejected('{"' + ascii + 'x":1}', 'RESOURCE_LIMIT_EXCEEDED', 'string-length');
  const mixed = '🦊'.repeat(524_287) + '\\ud83e\\udd8a';
  accepted('"' + mixed + '"', '🦊'.repeat(524_288));
  assert.equal(rejected('"' + mixed + '\\n"', 'RESOURCE_LIMIT_EXCEEDED', 'string-length').offset, mixed.length + 1);
});

test('returns fixed private diagnostics with UTF-16 coordinates and stable end-of-input positions', () => {
  const prefix = '{\r\n "private-🦊":1,\r\n ';
  const result = rejected(prefix + '"private-🦊":"secret"}', 'DUPLICATE_JSON_KEY');
  assert.deepEqual(result, {
    code: 'DUPLICATE_JSON_KEY',
    severity: 'error',
    message: 'A property name occurs more than once in an object.',
    offset: prefix.length,
    line: 3,
    column: 2,
  });
  for (const [text, offset, line, column] of [
    ['""x', 2, 1, 3], ['"🦊"x', 4, 1, 5], ['[\n0,\n', 5, 3, 1], ['[\r\n0,', 5, 2, 3],
    ['[\r0,', 4, 2, 3], ['"\\u12Z4"', 5, 1, 6], ['  ', 2, 1, 3],
  ]) {
    const issue = rejected(text, 'INVALID_JSON_SYNTAX');
    assert.deepEqual([issue.offset, issue.line, issue.column], [offset, line, column], text);
    assert.equal(issue.message, 'Expected one complete JSON value.');
  }
});

test('rejects before building an object and distinguishes native syntax disagreement', (t) => {
  const realParse = JSON.parse;
  const native = t.mock.method(JSON, 'parse', (text) => {
    if (text.startsWith('"')) return realParse(text);
    throw new SyntaxError('private native exception');
  });
  const results = [
    parseJsonText('{"x":0,"x":1}'),
    parseJsonText('['.repeat(65) + '0' + ']'.repeat(65)),
    parseJsonText('"bad\\escape"'),
  ];
  const keyCalls = native.mock.callCount();
  let disagreement;
  try {
    parseJsonText('[0]');
  } catch (error) {
    disagreement = error;
  } finally {
    native.mock.restore();
  }
  assert.deepEqual(results.map((result) => result.diagnostic.code), [
    'DUPLICATE_JSON_KEY', 'RESOURCE_LIMIT_EXCEEDED', 'INVALID_JSON_SYNTAX',
  ]);
  assert.equal(keyCalls, 2);
  assert.ok(disagreement instanceof JsonParserInternalError);
  assert.equal(disagreement.message, 'JSON preflight and native parsing disagreed.');
  assert.equal(disagreement.cause, undefined);
});

test('agrees with native JSON.parse on 512 deterministic generated valid documents', { timeout: 5000 }, () => {
  let seed = 0x31a7de42;
  function choose(max) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 0x1_0000_0000) * max);
  }
  const strings = ['', 'a/b~c', 'e\u0301', 'é', '🦊', '\u0000\n\t', 'unit-\ud800', '"\\', '\u2028'];
  function generate(depth) {
    switch (choose(depth < 5 ? 7 : 5)) {
      case 0: return null;
      case 1: return choose(2) === 0;
      case 2: return (choose(1_000_000) - 500_000) * (10 ** (choose(41) - 20));
      case 3: return strings[choose(strings.length)];
      case 4: return 'word-' + choose(101);
      case 5: return Array.from({ length: choose(5) }, () => generate(depth + 1));
      default: return Object.fromEntries(Array.from({ length: choose(5) }, (_, index) => [
        String(index) + strings[choose(strings.length)], generate(depth + 1),
      ]));
    }
  }
  for (let index = 0; index < 512; index += 1) {
    const text = JSON.stringify(generate(0), null, index % 2 === 0 ? '' : '\t');
    assert.deepEqual(parseJsonText(text), { ok: true, value: JSON.parse(text) }, 'Generated case ' + index);
  }
});

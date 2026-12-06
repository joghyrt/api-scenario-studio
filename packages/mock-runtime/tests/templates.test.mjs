import assert from 'node:assert/strict';
import test from 'node:test';
import { CaptureStore } from '../dist/captures.js';
import { MAX_CAPTURES, MAX_CAPTURE_BYTES, MAX_REQUEST_WORK, MAX_TEMPLATE_PREFLIGHT_WORK, WorkBudget } from '../dist/limits.js';
import { responseJson } from '../dist/scenario-http.js';
import { prepareTemplates, TemplateEvaluator } from '../dist/templates.js';

const ref = (pointer, extra = {}) => ({ kind: 'lookup', source: 'run', pointer, ...extra });
const literal = (value) => ({ kind: 'literal', value });
const evaluator = (fields, run, target) =>
  new TemplateEvaluator(prepareTemplates(fields, target, new WorkBudget()), { run }, new WorkBudget());
const capture = (name, ...tokens) => ({ name, tokens });

test('whole values copy composites independently, preserve null, and keep defaults and literals inert', () => {
  const arr = [{ answer: 42, nested: [true, null] }];
  const inert = ref('/absent');
  const bodyTemplate = { kind: 'array', items: [
    ref('/arr'), ref('/arr'), ref('/nil', { default: 'unneeded' }), ref('/missing', { default: inert }),
    literal(inert), ref('/arr/0/nested/0'),
  ] };
  const rendered = evaluator({ bodyTemplate }, { arr, nil: null }).body(false);
  assert.deepEqual(rendered, [arr, arr, null, inert, inert, true]);
  assert.notEqual(rendered[0][0], arr[0]);
  assert.notEqual(rendered[0][0], rendered[1][0]);
  assert.notEqual(rendered[3], rendered[4]);
  assert.throws(() => evaluator({ bodyTemplate: ref('/absent') }, {}).body(false), { code: 'LOOKUP_MISSING' });
  assert.throws(() => evaluator({ bodyTemplate: {
    kind: 'string', parts: ['value=', ref('/nil', { default: 'ignored' })],
  } }, { nil: null }).body(false), { code: 'INTERPOLATION_TYPE' });
});

test('target and header rendering use the exact byte boundaries and reject invalid dynamic components', () => {
  const target = { segments: [['é', ref('/tail')]], trailingSlash: true, query: [
    { name: 'd&', value: [ref('/tail')] }, { name: 'd&', value: [''] }, { name: 'bare' },
  ] };
  assert.equal(evaluator({}, { tail: "💡 !" }, target).target(), '/%C3%A9%F0%9F%92%A1%20%21/?d%26=%F0%9F%92%A1%20%21&d%26=&bare');
  assert.equal(evaluator({}, {}, { segments: [] }).target(), '/');
  const single = { segments: [[ref('/part')]] };
  for (const part of ['', '..', 'a/b', '\\a', '\n', '\ud800']) {
    assert.throws(() => evaluator({}, { part }, single).target(), { code: 'HTTP_ADMISSION' });
  }
  assert.equal(evaluator({}, { part: 'a'.repeat(8191) }, single).target().length, 8192);
  assert.throws(() => evaluator({}, { part: 'a'.repeat(8192) }, single).target(), { code: 'RESOURCE_LIMIT' });
  const fields = { headerTemplates: { 'X-sample': { kind: 'repeat', values: [['a'], [ref('/tail')]] } } };
  assert.deepEqual(evaluator(fields, { tail: '' }).headers('request').get('x-sample'), ['a', '']);
  assert.throws(() => evaluator(fields, { tail: 'é' }).headers('request'), { code: 'HTTP_ADMISSION' });
});

test('mixed JSON string sizing allows a lookup to complete a literal surrogate pair', () => {
  const headers = () => new Map();
  for (const [parts, tail] of [
    [['\ud83d', ref('/tail')], '\udca1'],
    [[ref('/tail'), '\udca1'], '\ud83d'],
    [['\ud83d', ref('/tail'), '', ref('/tail'), '\udca1'], ''],
  ]) {
    const template = evaluator({ bodyTemplate: { kind: 'string', parts } }, { tail });
    assert.deepEqual(template.httpBody(headers(), true), { text: undefined, length: 6 });
    assert.deepEqual(template.httpBody(headers()), { text: '"💡"', length: 6 });
  }
});

test('work budget admits its configured limit and rejects the first additional unit', () => {
  for (const limit of [3, MAX_REQUEST_WORK, MAX_TEMPLATE_PREFLIGHT_WORK]) {
    const budget = new WorkBudget(limit);
    budget.spend(limit - 2);
    budget.bulk(65);
    budget.bulk(0);
    assert.throws(() => budget.spend(), { code: 'WORK_LIMIT' });
  }
});

test('capture staging preserves earlier committed values and publishes only a successful batch', () => {
  const store = new CaptureStore();
  const response = { object: { parts: [null, 2] }, yes: true };
  store.stage([capture('earlier', 'yes')], response, new WorkBudget()).publish();
  const failed = store.stage([capture('first', 'object'), capture('missing', 'none')], response, new WorkBudget());
  assert.equal(failed.code, 'CAPTURE_POINTER_MISSING');
  assert.deepEqual(store.values, { earlier: true });
  const success = store.stage([capture('first', 'object'), capture('nil', 'object', 'parts', '0')], response, new WorkBudget());
  assert.deepEqual(store.values, { earlier: true });
  success.publish();
  assert.deepEqual(store.values, { earlier: true, first: { parts: [null, 2] }, nil: null });
  assert.notEqual(store.values.first.parts, response.object.parts);
  assert.deepEqual(new CaptureStore().values, {});
});

test('capture count and compact UTF-8 bytes include names, quoting and separators', () => {
  const store = new CaptureStore();
  const declarations = Array.from({ length: MAX_CAPTURES }, (_, index) => capture('capture' + index));
  store.stage(declarations, null, new WorkBudget()).publish();
  assert.equal(Object.keys(store.values).length, MAX_CAPTURES);
  assert.equal(store.stage([capture('overflow')], null, new WorkBudget()).code, 'CAPTURE_LIMIT');

  const exact = 'é'.repeat((MAX_CAPTURE_BYTES - 8) / 2);
  const bytes = new CaptureStore();
  bytes.stage([capture('x')], exact, new WorkBudget()).publish();
  assert.equal(Buffer.byteLength(JSON.stringify(bytes.values)), MAX_CAPTURE_BYTES);
  const overflow = new CaptureStore();
  assert.equal(overflow.stage([capture('x')], exact + '\n', new WorkBudget()).code, 'CAPTURE_LIMIT');
  assert.deepEqual(overflow.values, {});
  assert.equal(overflow.stage([capture('x')], exact, new WorkBudget(1)).code, 'WORK_LIMIT');
});

test('the bounded response parser memoizes its result for assertions and captures', () => {
  for (const [body, type, code] of [
    ['', 'application/json', 'JSON_BODY_MISSING'],
    ['{}', 'text/plain', 'JSON_BODY_UNSUPPORTED'],
    ['{', 'application/json', 'JSON_BODY_INVALID'],
    ['null', 'application/json', undefined],
  ]) {
    const json = responseJson({ status: 200, headers: new Map([['content-type', [type]]]), body: Buffer.from(body) },
      new WorkBudget());
    assert.equal(json(), json());
    assert.deepEqual(json(), code === undefined ? { value: null } : { code });
  }
});

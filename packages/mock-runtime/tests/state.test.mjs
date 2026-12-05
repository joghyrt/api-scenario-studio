import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_REQUEST_WORK, MAX_STATE_BYTES, reserve, WorkBudget } from '../dist/limits.js';
import { prepareRules } from '../dist/rules.js';
import { copyState, planState } from '../dist/state.js';

const set = (pointer, value) => ({ op: 'set', pointer, value });
const remove = (pointer) => ({ op: 'remove', pointer });
const increment = (pointer, value) => ({ op: 'increment', pointer, value });
const transition = (state, effects, check = () => {}) => planState(state, effects, new WorkBudget(), check);

test('ordered effects replace, create, compact and increment owned JSON', () => {
  const initial = { items: [1, { value: 2 }, 3] };
  const original = copyState(initial);
  const replacement = { items: [9, { value: 5 }, 6] };
  const result = transition(original, [
    set('', replacement), set('/new~1field', true), set('/items/0', 2),
    remove('/items/0'), increment('/items/0/value', 4), remove('/new~1field'),
  ]);
  assert.deepEqual(result.value, { items: [{ value: 9 }, 6] });
  assert.equal(result.bytes, Buffer.byteLength(JSON.stringify(result.value)));
  assert.deepEqual(replacement, { items: [9, { value: 5 }, 6] });
  initial.items[1].value = 8;
  assert.deepEqual(original.value, { items: [1, { value: 2 }, 3] });
});

test('invalid effects leave their original untouched even after a valid first effect', () => {
  const state = copyState({ items: [1], number: Number.MAX_VALUE, word: '2', '01': 'object key' });
  for (const effect of [
    remove(''), set('', []), set('', null), set('/missing/child', 1), remove('/missing'),
    set('/items/01', 1), set('/items/-', 1), set('/items/-1', 1), set('/items/1', 1), set('/items/length', 1),
    set('/invalid~2', 1), set('invalid', 1), set('/__proto__/x', 1), set('/items/0/constructor', 1),
    set('/prototype', 1), set('/extra', JSON.parse('{"nested":{"__proto__":42}}')),
    increment('/missing', 1), increment('/word', 1), increment('/number', Infinity),
    increment('/number', Number.MAX_VALUE),
  ]) {
    assert.throws(() => transition(state, [set('/01', 'changed'), effect]), { code: 'STATE_EFFECT_FAILED' },
      JSON.stringify(effect));
    assert.equal(state.value['01'], 'object key');
  }
  assert.equal(transition(copyState({ n: 0.1 }), [increment('/n', 0.2)]).value.n, 0.1 + 0.2);
});

test('state admits the exact UTF-8 byte/depth limit and rejects an oversize intermediate', () => {
  const atLimit = { x: 'é'.repeat((MAX_STATE_BYTES - 8) / 2) };
  assert.equal(copyState(atLimit).bytes, MAX_STATE_BYTES);
  assert.throws(() => copyState({ x: atLimit.x + 'x' }), { code: 'RESOURCE_LIMIT' });
  assert.equal(copyState({ 'é': '\n😀' }).bytes, Buffer.byteLength(JSON.stringify({ 'é': '\n😀' })));
  const nest = (depth) => Array.from({ length: depth }).reduce((child) => ({ child }), 0);
  assert.ok(copyState(nest(64)));
  assert.throws(() => copyState(nest(65)), { code: 'RESOURCE_LIMIT' });
  const state = copyState(atLimit);
  assert.throws(() => transition(state, [set('/y', ''), remove('/x')]), { code: 'RESOURCE_LIMIT' });
  assert.equal(state.value.x, atLimit.x);
});

test('work and aggregate logical state accounting reject limit plus one and release capacity', (t) => {
  const budget = new WorkBudget();
  budget.spend(MAX_REQUEST_WORK);
  assert.throws(() => budget.spend(), { code: 'WORK_LIMIT' });
  const reservations = [];
  t.after(() => reservations.forEach((entry) => entry.release()));
  for (let index = 0; index < 32; index += 1) reservations.push(reserve(0, MAX_STATE_BYTES, false));
  assert.throws(() => reserve(0, 1, false), { code: 'RESOURCE_LIMIT' });
  const last = reservations.at(-1);
  last.publishState(MAX_STATE_BYTES - 1);
  reservations.push(reserve(0, 1, false));
  assert.throws(() => last.checkState(MAX_STATE_BYTES), { code: 'RESOURCE_LIMIT' });
  reservations.at(-1).release();
  last.checkState(MAX_STATE_BYTES);
  last.publishState(MAX_STATE_BYTES);
});

test('rules admit 256 ordered effects and reject a 257th effect', () => {
  const effects = Array.from({ length: 256 }, () => increment('/n', 1));
  const definition = { id: 's', rules: [{
    id: 'r', priority: 1, match: { method: 'GET', path: '/' }, response: { status: 200 }, effects,
  }] };
  assert.equal(transition(copyState({ n: 0 }), prepareRules(definition)[0].effects).value.n, 256);
  definition.rules[0].response.delayMs = 10_000;
  assert.equal(prepareRules(definition)[0].responses[0].delayMs, 10_000);
  definition.rules[0].response.delayMs += 1;
  assert.throws(() => prepareRules(definition), { name: 'UnsupportedServiceError', message: /delay limit/ });
  definition.rules[0].response.delayMs = 0;
  effects.push(increment('/n', 1));
  assert.throws(() => prepareRules(definition), { name: 'UnsupportedServiceError', message: /256 effect limit/ });
});

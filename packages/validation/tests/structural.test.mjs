import assert from 'node:assert/strict';
import test from 'node:test';
import { validateScenarioStructure, validateServiceStructure, validateWorkspaceStructure } from '@api-scenario-studio/validation';

const match = () => ({ method: 'GET', path: '/' });
const response = () => ({ status: 200 });
const rule = () => ({ id: 'listing', priority: 1, match: match(), response: response() });
const service = (rules = [rule()]) => ({ schemaVersion: 1, id: 'catalog', name: 'Catalog', listen: { port: 0 }, rules });
const manifest = () => ({ schemaVersion: 1, id: 'workspace', name: 'Workspace', services: [], scenarios: [] });
const request = () => ({ serviceId: 'catalog', method: 'GET', path: '/', timeoutMs: 2000 });
const step = () => ({ id: 'read', request: request(), assertions: [] });
const scenario = (steps = [step()]) => ({ schemaVersion: 1, id: 'checkout', name: 'Checkout', steps });
const lookup = () => ({ kind: 'lookup', source: 'run', pointer: '/paymentId', default: null });

function accept(validate, input) {
  const snapshot = JSON.stringify(input);
  const result = validate(input);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.truncated, false);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(JSON.stringify(result.value), snapshot);
  assert.equal(JSON.stringify(input), snapshot);
  assert.notStrictEqual(result.value, input);
  return result.value;
}

function reject(validate, input, code, path, exact = true) {
  const snapshot = JSON.stringify(input);
  const result = validate(input);
  assert.equal(result.ok, false, JSON.stringify(result.value));
  assert.deepEqual(result.diagnostics.map(({ code, path, pathExact, severity }) => [code, path, pathExact, severity]),
    [[code, path, exact, 'error']]);
  assert.equal(result.truncated, false);
  assert.equal(JSON.stringify(input), snapshot);
  return result;
}

test('accepts empty definition lists, optional omissions and declared extension locations', () => {
  const value = accept(validateWorkspaceStructure, { ...manifest(), defaults: {}, extensions: { team: [null, true] } });
  assert.equal(Object.hasOwn(value, 'fixtures'), false);
  assert.equal(Object.hasOwn(value.defaults, 'seed'), false);
  accept(validateServiceStructure, { ...service([]), extensions: {}, initialState: { ready: false } });
  accept(validateServiceStructure, service([{ ...rule(), effects: [], extensions: {}, enabled: false }]));
  accept(validateScenarioStructure, { ...scenario([]), continueOnFailure: false, extensions: {} });
  accept(validateScenarioStructure, scenario([{ ...step(), captures: [], extensions: {} }]));
});

test('rejects missing and mistyped fields without coercion or default insertion', () => {
  const input = manifest();
  delete input.services;
  reject(validateWorkspaceStructure, input, 'REQUIRED_PROPERTY_MISSING', '/services');
  reject(validateWorkspaceStructure, { ...manifest(), defaults: { seed: '1' } }, 'INVALID_TYPE', '/defaults/seed');
  reject(validateWorkspaceStructure, { ...manifest(), scenarios: null }, 'INVALID_TYPE', '/scenarios');
  reject(validateWorkspaceStructure, { ...manifest(), extensions: [] }, 'INVALID_TYPE', '/extensions');
});

test('redacts unknown record fields even when their names are structurally known elsewhere', () => {
  const original = manifest();
  for (const extra of ['secret/~field', 'method', 'x'.repeat(1024)]) {
    const input = { ...original, [extra]: 'private input' };
    const result = reject(validateWorkspaceStructure, input, 'UNKNOWN_PROPERTY', '', false);
    assert.doesNotMatch(JSON.stringify(result), /secret|method|private input/);
    assert.equal(Object.hasOwn(input, extra), true);
  }
  const input = service([{ ...rule(), response: { ...response(), extensions: {} } }]);
  reject(validateServiceStructure, input, 'UNKNOWN_PROPERTY', '/rules/0/response', false);
});

test('requires exactly one fixed response or sequence and accepts each sequence policy', () => {
  const valid = rule();
  const sequence = { responses: [{ status: 200 }, { status: 503 }], policy: 'cycle' };
  const withoutResponse = { id: valid.id, priority: valid.priority, match: valid.match };
  accept(validateServiceStructure, service());
  reject(validateServiceStructure, service([withoutResponse]), 'RESPONSE_MODE_CONFLICT', '/rules/0');
  reject(validateServiceStructure, service([{ ...valid, sequence }]), 'RESPONSE_MODE_CONFLICT', '/rules/0');
  for (const policy of ['repeatLast', 'cycle', 'exhaust']) {
    accept(validateServiceStructure, service([{ ...withoutResponse, sequence: { ...sequence, policy } }]));
  }
  reject(validateServiceStructure, service([{ ...withoutResponse, sequence: { ...sequence, responses: [] } }]),
    'INVALID_VALUE', '/rules/0/sequence/responses');
  reject(validateServiceStructure, service([{ ...withoutResponse, sequence: { ...sequence, policy: 'stop' } }]),
    'INVALID_VALUE', '/rules/0/sequence/policy');
  reject(validateServiceStructure, service([{ ...withoutResponse, sequence: { ...sequence, responses: [{}] } }]),
    'REQUIRED_PROPERTY_MISSING', '/rules/0/sequence/responses/0/status');
});

test('validates every named and pointer predicate and selects the corresponding operand rule', () => {
  const header = (predicate) => service([{ ...rule(), match: { ...match(), headers: [{ name: 'x-demo', ...predicate }] } }]);
  const body = (predicate) => service([{ ...rule(), match: { ...match(), body: [{ pointer: '/id', ...predicate }] } }]);
  const cases = [
    [{ op: 'eq', value: 'ready' }, { op: 'eq', value: null }, { op: 'eq', value: 1 }, { op: 'eq' }, 'INVALID_TYPE', 'REQUIRED_PROPERTY_MISSING'],
    [{ op: 'exists' }, { op: 'exists' }, { op: 'exists', value: 'ready' }, { op: 'exists', value: null }, 'UNKNOWN_PROPERTY', 'UNKNOWN_PROPERTY'],
    [{ op: 'contains', value: '' }, { op: 'contains', value: 'id' }, { op: 'contains', value: [] }, { op: 'contains', value: null }, 'INVALID_TYPE', 'INVALID_TYPE'],
    [{ op: 'oneOf', value: ['a', 'a'] }, { op: 'oneOf', value: [null, false, {}] }, { op: 'oneOf', value: [] }, { op: 'oneOf', value: [] }, 'INVALID_VALUE', 'INVALID_VALUE'],
  ];
  for (const [validNamed, validPointer, invalidNamed, invalidPointer, namedCode, pointerCode] of cases) {
    accept(validateServiceStructure, header(validNamed));
    accept(validateServiceStructure, body(validPointer));
    const namedPath = '/rules/0/match/headers/0';
    const pointerPath = '/rules/0/match/body/0';
    reject(validateServiceStructure, header(invalidNamed), namedCode,
      namedCode === 'UNKNOWN_PROPERTY' ? namedPath : namedPath + '/value', namedCode !== 'UNKNOWN_PROPERTY');
    reject(validateServiceStructure, body(invalidPointer), pointerCode,
      pointerCode === 'UNKNOWN_PROPERTY' ? pointerPath : pointerPath + '/value', pointerCode !== 'UNKNOWN_PROPERTY');
  }
  reject(validateServiceStructure, header({ op: 'or' }), 'INVALID_VALUE', '/rules/0/match/headers/0/op');
  reject(validateServiceStructure, body({}), 'REQUIRED_PROPERTY_MISSING', '/rules/0/match/body/0/op');
});

test('validates set, remove and increment variants and denies unrelated fields', () => {
  const withEffects = (effects) => service([{ ...rule(), effects }]);
  accept(validateServiceStructure, withEffects([
    { op: 'set', pointer: '/state', value: null },
    { op: 'remove', pointer: '/state' },
    { op: 'increment', pointer: '/count', value: 0.5 },
  ]));
  reject(validateServiceStructure, withEffects([{ op: 'set', pointer: '/x' }]),
    'REQUIRED_PROPERTY_MISSING', '/rules/0/effects/0/value');
  reject(validateServiceStructure, withEffects([{ op: 'remove', pointer: '/x', value: 0 }]),
    'UNKNOWN_PROPERTY', '/rules/0/effects/0', false);
  reject(validateServiceStructure, withEffects([{ op: 'increment', pointer: '/x', value: '0' }]),
    'INVALID_TYPE', '/rules/0/effects/0/value');
});

test('validates every scenario assertion kind, valid captures and targeted errors', () => {
  const withAssertions = (assertions) => scenario([{ ...step(), assertions }]);
  accept(validateScenarioStructure, scenario([{
    ...step(),
    assertions: [
      { kind: 'status', equals: 200 }, { kind: 'json', op: 'eq', pointer: '/id', value: null },
      { kind: 'json', op: 'exists', pointer: '/id' }, { kind: 'header', op: 'eq', name: 'link', value: 'path' },
      { kind: 'header', op: 'exists', name: 'link' }, { kind: 'header', op: 'contains', name: 'link', value: '/' },
      { kind: 'header', op: 'oneOf', name: 'link', value: ['a', 'b'] },
    ],
    captures: [{ name: 'item', pointer: '/id' }],
  }]));
  reject(validateScenarioStructure, withAssertions([{ kind: 'status', equals: 600 }]),
    'INVALID_VALUE', '/steps/0/assertions/0/equals');
  reject(validateScenarioStructure, withAssertions([{ kind: 'json', op: 'contains', pointer: '/id', value: '' }]),
    'INVALID_VALUE', '/steps/0/assertions/0/op');
  reject(validateScenarioStructure, withAssertions([{ kind: 'header', name: 'link', op: 'oneOf', value: [false] }]),
    'INVALID_TYPE', '/steps/0/assertions/0/value/0');
  reject(validateScenarioStructure, scenario([{ ...step(), captures: [{ name: 'item' }] }]),
    'REQUIRED_PROPERTY_MISSING', '/steps/0/captures/0/pointer');
});

test('supports the exact template AST and field forms with inert JSON literals and defaults', () => {
  const copy = accept(validateServiceStructure, service([{ ...rule(), response: {
    status: 200,
    headers: { accept: ['application/json', 'text/plain'] },
    headerTemplates: { 'x-first': { kind: 'single', parts: ['sample'] }, 'x-next': { kind: 'repeat', values: [['a'], ['b']] } },
    bodyTemplate: { kind: 'object', fields: {
      phase: { kind: 'array', items: [
        lookup(),
        { kind: 'literal', value: { kind: 'lookup', source: 'unrecognized', pointer: '{{verbatim}}' } },
        { kind: 'string', parts: ['id=', { ...lookup(), source: 'request.path', default: 'unavailable' }] },
      ] },
    } },
  } }]));
  assert.equal(copy.rules[0].response.bodyTemplate.fields.phase.items[0].default, null);
  const { path, ...requestWithTarget } = request();
  assert.equal(path, '/');
  accept(validateScenarioStructure, scenario([{ ...step(), request: {
    ...requestWithTarget, bodyTemplate: lookup(),
    targetTemplate: { segments: [['items'], [{ ...lookup(), default: 'all' }]], trailingSlash: true,
      query: [{ name: 'count', value: ['1'] }, { name: 'flag' }, { name: 'flag' }] },
  } }]));
  accept(validateScenarioStructure, scenario([{ ...step(), request: { ...requestWithTarget, targetTemplate: { segments: [] } } }]));
});

test('rejects conflicting body/target modes and malformed template node shapes', () => {
  const withBody = (body) => service([{ ...rule(), response: { ...response(), ...body } }]);
  const withRequest = (fields) => scenario([{ ...step(), request: fields }]);
  reject(validateServiceStructure, withBody({ body: null, bodyTemplate: lookup() }),
    'TEMPLATE_MODE_CONFLICT', '/rules/0/response');
  reject(validateScenarioStructure, withRequest({ ...request(), body: '', bodyTemplate: lookup() }),
    'TEMPLATE_MODE_CONFLICT', '/steps/0/request');
  reject(validateScenarioStructure, withRequest({ ...request(), targetTemplate: { segments: [] } }),
    'TEMPLATE_MODE_CONFLICT', '/steps/0/request');
  const { path, ...withoutTarget } = request();
  assert.equal(path, '/');
  reject(validateScenarioStructure, withRequest(withoutTarget), 'TEMPLATE_MODE_CONFLICT', '/steps/0/request');
  reject(validateScenarioStructure, withRequest({ ...withoutTarget, targetTemplate: { segments: [], host: 'local' } }),
    'UNKNOWN_PROPERTY', '/steps/0/request/targetTemplate', false);
  for (const [template, code, path, exact] of [
    [{ kind: 'literal' }, 'REQUIRED_PROPERTY_MISSING', '/value', true],
    [{ ...lookup(), scope: 'private' }, 'UNKNOWN_PROPERTY', '', false],
    [{ ...lookup(), source: 'system' }, 'INVALID_VALUE', '/source', true],
    [{ kind: 'string', parts: [] }, 'INVALID_VALUE', '/parts', true],
    [{ kind: 'string', parts: [lookup()] }, 'INVALID_TYPE', '/parts/0/default', true],
    [{ kind: 'array', items: {} }, 'INVALID_TYPE', '/items', true],
    [{ kind: 'array', items: [{ kind: 'lookup' }] }, 'REQUIRED_PROPERTY_MISSING', '/items/0/source', true],
    [{ kind: 'object', fields: { 'private/key~': { kind: 'literal' } } }, 'REQUIRED_PROPERTY_MISSING', '/fields', false],
  ]) reject(validateServiceStructure, withBody({ bodyTemplate: template }), code, '/rules/0/response/bodyTemplate' + path, exact);
});

test('validates literal and templated header shapes while redacting their names', () => {
  const withResponse = (fields) => service([{ ...rule(), response: { ...response(), ...fields } }]);
  reject(validateServiceStructure, withResponse({ headers: { 'x-secret': [] } }),
    'INVALID_VALUE', '/rules/0/response/headers', false);
  reject(validateServiceStructure, withResponse({ headers: { authorization: [100] } }),
    'INVALID_TYPE', '/rules/0/response/headers', false);
  reject(validateServiceStructure, withResponse({ headerTemplates: { cookie: { kind: 'repeat', values: [] } } }),
    'INVALID_VALUE', '/rules/0/response/headerTemplates', false);
  reject(validateServiceStructure, withResponse({ headerTemplates: { 'x-secret': { kind: 'single', parts: ['ok'], name: 'other' } } }),
    'UNKNOWN_PROPERTY', '/rules/0/response/headerTemplates', false);
});

test('accepts literal null and template-like payloads with ordinary comparison-key names', () => {
  const values = () => [{ toString: 'text', valueOf: 10, nested: { toString: false } }, { kind: 'lookup', source: 'unknown' }];
  const valid = {
    ...rule(),
    match: { ...match(), body: [{ pointer: '/data', op: 'oneOf', value: [...values(), ...values()] }] },
    response: { status: 200, body: { output: values(), literal: '{{run:/id}}', nil: null } },
  };
  const copy = accept(validateServiceStructure, service([valid]));
  assert.equal(copy.rules[0].match.body[0].value.length, 4);
  assert.equal(copy.rules[0].response.body.output[0].valueOf, 10);
  accept(validateScenarioStructure, scenario([{ ...step(), request: { ...request(), body: null } }]));
});

test('enforces response, delay and timeout ranges and integer-only wire fields', () => {
  const withResponse = (fields) => service([{ ...rule(), response: { ...response(), ...fields } }]);
  accept(validateServiceStructure, withResponse({ status: 599, delayMs: 10000 }));
  reject(validateServiceStructure, withResponse({ status: 199 }), 'INVALID_VALUE', '/rules/0/response/status');
  reject(validateServiceStructure, withResponse({ delayMs: -1 }), 'INVALID_VALUE', '/rules/0/response/delayMs');
  reject(validateServiceStructure, withResponse({ delayMs: 10001 }), 'INVALID_VALUE', '/rules/0/response/delayMs');
  reject(validateServiceStructure, service([{ ...rule(), priority: 1.5 }]), 'INVALID_TYPE', '/rules/0/priority');
  for (const timeoutMs of [1, 30000]) {
    accept(validateScenarioStructure, scenario([{ ...step(), request: { ...request(), timeoutMs } }]));
  }
  for (const timeoutMs of [0, 30001]) {
    reject(validateScenarioStructure, scenario([{ ...step(), request: { ...request(), timeoutMs } }]),
      'INVALID_VALUE', '/steps/0/request/timeoutMs');
  }
});

test('accepts exact structural collection caps and rejects the next rule or step', () => {
  const rules = Array.from({ length: 10_000 }, rule);
  const steps = Array.from({ length: 200 }, step);
  assert.equal(accept(validateServiceStructure, service(rules.slice(1))).rules.length, 9_999);
  assert.equal(accept(validateScenarioStructure, scenario(steps.slice(1))).steps.length, 199);
  assert.equal(accept(validateServiceStructure, service(rules)).rules.length, 10_000);
  assert.equal(accept(validateScenarioStructure, scenario(steps)).steps.length, 200);
  rules.push(rule());
  steps.push(step());
  reject(validateServiceStructure, service(rules), 'RESOURCE_LIMIT_EXCEEDED', '/rules');
  reject(validateScenarioStructure, scenario(steps), 'RESOURCE_LIMIT_EXCEEDED', '/steps');
});

test('stops at the first structural issue in schema order and preserves prior result snapshots', () => {
  const input = { ...manifest(), scenarios: 0, services: 0 };
  const first = reject(validateWorkspaceStructure, input, 'INVALID_TYPE', '/services');
  reject(validateWorkspaceStructure, { ...manifest(), name: 7 }, 'INVALID_TYPE', '/name');
  assert.equal(first.diagnostics[0].path, '/services');
});

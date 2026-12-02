import assert from 'node:assert/strict';
import { cp, link, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { authorizeWorkspaceRoot, loadWorkspace, loadWorkspaceCandidate } from '@api-scenario-studio/storage';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
const manifest = (fields) => ({ schemaVersion: 1, id: 'example', name: 'Example', services: [], scenarios: [], ...fields });
const service = (id, rules = [], fields) => ({ schemaVersion: 1, id, name: 'Service', listen: { port: 0 }, rules, ...fields });
const scenario = (id, steps) => ({ schemaVersion: 1, id, name: 'Scenario', steps });
const step = (id, serviceId, fields = { path: '/' }) => ({ id, request: { serviceId, method: 'GET', timeoutMs: 1, ...fields }, assertions: [] });
const fixed = (fields = {}, id = 'rule') => ({ id, priority: 0, match: { method: 'GET', path: '/' }, response: { status: 200, ...fields } });
const lookup = (pointer, fields) => ({ kind: 'lookup', source: 'fixture', pointer, ...fields });

async function area(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-acceptance-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function write(root, name, value) {
  const path = join(root, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value));
}

async function tokenFor(root) {
  const result = await authorizeWorkspaceRoot(root, (canonical) => canonical.length > 0);
  assert.equal(result.status, 'authorized', JSON.stringify(result));
  return result.root;
}

async function studio(t, { services = {}, scenarios = {}, fixtures = {} } = {}) {
  const root = await area(t);
  await write(root, 'studio.json', manifest({ services: Object.keys(services), scenarios: Object.keys(scenarios), fixtures: Object.keys(fixtures) }));
  for (const [name, value] of [...Object.entries(services), ...Object.entries(scenarios), ...Object.entries(fixtures)]) {
    await write(root, name, value);
  }
  return { root, token: await tokenFor(root) };
}

function accepted(result) {
  assert.equal(result.status, 'loaded', JSON.stringify(result.status === 'loaded' ? result.status : result));
  return result.snapshot;
}

function issues(result, status = 'invalid') {
  assert.equal(result.status, status, JSON.stringify(result));
  assert.equal('snapshot' in result, false);
  return result.diagnostics;
}

test('public complete loading accepts the maintained checkout and a copy under a renamed root', { timeout: 10000 }, async (t) => {
  const directory = await area(t);
  const before = join(directory, 'before');
  const after = join(directory, 'café checkout');
  await cp(checkout, before, { recursive: true });
  await rename(before, after);
  // Unsupported types at unreferenced paths make any attempt to load them fail.
  for (const path of ['README.md', '.gitignore', 'contracts/catalog.openapi.yaml']) {
    await rm(join(after, path));
    await mkdir(join(after, path));
  }
  const fixture = JSON.parse(await readFile(join(checkout, 'fixtures/products.json'), 'utf8'));
  for (const root of [checkout, after]) {
    const snapshot = accepted(await loadWorkspace(await tokenFor(root)));
    assert.equal(snapshot.manifest.id, 'checkout-demo');
    assert.deepEqual(snapshot.services.map(({ id }) => id), ['catalog', 'payments']);
    assert.equal(snapshot.getService('catalog'), snapshot.services[0]);
    assert.equal(snapshot.getService('payments'), snapshot.services[1]);
    assert.equal(snapshot.scenarios.length, 1);
    assert.equal(snapshot.getScenario('checkout-recovery'), snapshot.scenarios[0]);
    assert.deepEqual(Object.keys(snapshot.fixtures), ['fixtures/products.json']);
    assert.deepEqual(JSON.parse(JSON.stringify(snapshot.getFixture('fixtures/products.json'))), fixture);
    assert.deepEqual(snapshot.scenarios[0].steps.map(({ request }) => snapshot.getService(request.serviceId)?.id),
      ['catalog', 'payments', 'payments']);
    assert.equal(snapshot.services.reduce((total, { rules }) => total + rules.length, 0), 3);
    assert.deepEqual(snapshot.sources, [
      { kind: 'manifest', path: 'studio.json' },
      { kind: 'service', index: 0, path: 'services/catalog.json' },
      { kind: 'service', index: 1, path: 'services/payments.json' },
      { kind: 'scenario', index: 0, path: 'scenarios/checkout-recovery.json' },
      { kind: 'fixture', index: 0, path: 'fixtures/products.json' },
    ]);
    assert.throws(() => { snapshot.getFixture('fixtures/products.json').products[0].id = 2; }, TypeError);
  }
});

test('IDs and references use ordered independent namespaces and report the later source and step', { timeout: 5000 }, async (t) => {
  const first = scenario('alpha', [step('shared-step', 'alpha'), step('next', 'beta')]);
  const second = scenario('beta', [step('shared-step', 'beta')]);
  const { root, token } = await studio(t, {
    services: { 'z.service': service('beta', [fixed()]), 'a.service': service('alpha', [fixed()]) },
    scenarios: { 'z.scenario': first, 'a.scenario': second },
  });
  const snapshot = accepted(await loadWorkspace(token));
  assert.deepEqual(snapshot.services.map(({ id }) => id), ['beta', 'alpha']);
  assert.deepEqual(snapshot.scenarios.map(({ id }) => id), ['alpha', 'beta']);
  assert.equal(snapshot.services[0].listen.port, 0);

  await write(root, 'a.service', service('beta', [fixed()]));
  await write(root, 'a.scenario', { ...second, id: first.id });
  await write(root, 'z.scenario', { ...first, steps: [step('shared-step', 'beta'), step('next', 'private-missing')] });
  const result = await loadWorkspace(token);
  assert.deepEqual(issues(result).map(({ code, source, path, pathExact }) => [code, source.kind, source.index, path, pathExact]), [
    ['DUPLICATE_SERVICE_ID', 'service', 1, '/id', true],
    ['DUPLICATE_SCENARIO_ID', 'scenario', 1, '/id', true],
    ['UNRESOLVED_SERVICE_REFERENCE', 'scenario', 0, '/steps/1/request/serviceId', true],
  ]);
  assert.equal(JSON.stringify(result).includes('private-missing'), false);
});

test('complete loading preserves authorized source kind and physical alias policy', { timeout: 5000 }, async (t) => {
  const root = await area(t);
  const token = await tokenFor(root);
  await write(root, 'studio.json', manifest({ fixtures: ['STUDIO.JSON'] }));
  assert.equal(issues(await loadWorkspace(token))[0].code, 'PATH_OUTSIDE_WORKSPACE');
  await write(root, 'studio.json', manifest({ services: ['data.json'], fixtures: ['DATA.json'] }));
  assert.equal(issues(await loadWorkspace(token))[0].diagnostic.code, 'DUPLICATE_REFERENCE');
  const fixture = { schemaVersion: 99, info: 'fixture' };
  await write(root, 'data.json', fixture);
  await write(root, 'studio.json', manifest({ scenarios: ['data.json'] }));
  assert.equal((await loadWorkspace(token)).status, 'compatibility');
  await write(root, 'data.json', scenario('scenario', []));
  await write(root, 'studio.json', manifest({ services: ['data.json'] }));
  assert.equal(issues(await loadWorkspace(token))[0].source.kind, 'service');
  await write(root, 'data.json', fixture);
  await write(root, 'studio.json', manifest({ fixtures: ['data.json'] }));
  assert.deepEqual({ ...accepted(await loadWorkspace(token)).getFixture('data.json') }, fixture);
  await write(root, 'svc.json', service('target'));
  await link(join(root, 'svc.json'), join(root, 'alias.json'));
  await write(root, 'studio.json', manifest({ services: ['svc.json'], fixtures: ['alias.json'] }));
  const [alias] = issues(await loadWorkspace(token), 'filesystem-error');
  assert.equal(alias.code, 'HARD_LINK_NOT_ALLOWED');
  assert.deepEqual(alias.source, { kind: 'service', index: 0 });
});

test('workspace budget admits 10000 rules and counts disabled and sequence rules once each', { timeout: 15000 }, async (t) => {
  const rules = Array.from({ length: 9998 }, (_, i) => fixed({}, `rule-${i}`));
  const sequence = { id: 'sequence', priority: 0, match: { method: 'GET', path: '/' },
    sequence: { policy: 'cycle', responses: [{ status: 200 }, { status: 201 }] } };
  const disabled = { ...fixed({}, 'disabled'), enabled: false };
  const small = service('small', [disabled, sequence]);
  const { root, token } = await studio(t, { services: { 'first.json': service('large', rules), 'last.json': small } });
  const snapshot = accepted(await loadWorkspace(token));
  assert.deepEqual(snapshot.services.map(({ rules }) => rules.length), [9998, 2]);
  await write(root, 'last.json', service('small', [...small.rules, fixed({}, 'extra')]));
  const [issue] = issues(await loadWorkspace(token));
  assert.equal(issue.code, 'RESOURCE_LIMIT_EXCEEDED');
  assert.equal(issue.resource, 'rules');
  assert.deepEqual(issue.source, { kind: 'service', index: 1 });
});

test('fixture namespace retains exact paths, arbitrary roots and static default semantics', { timeout: 5000 }, async (t) => {
  const inert = lookup('/private-inert');
  const lookups = [lookup(''), lookup('/fixtures~1a~1products.json/absent'), lookup('/fixtures~1b~1products.json'),
    lookup('/fixtures~01a~01products.json', { default: 'string' }), lookup('/missing', { default: null }),
    lookup('/not-there', { default: inert }), { kind: 'literal', value: inert }, lookup('/fixtures~1part_10.data')];
  const response = { bodyTemplate: { kind: 'array', items: lookups } };
  const predicate = { op: 'eq', pointer: '', value: inert };
  const literalRule = { ...fixed({ body: inert }, 'literal'), match: { method: 'GET', path: '/', body: [predicate] } };
  const definition = service('target', [fixed(response), literalRule], { initialState: { inert }, extensions: { inert } });
  const request = { ...step('step', 'target', { path: '/', body: inert }), assertions: [{ kind: 'json', ...predicate }] };
  const { root, token } = await studio(t, {
    services: { 'service.json': definition },
    scenarios: { 'scenario.json': scenario('scenario', [request]) },
    fixtures: { 'fixtures/a/products.json': null, 'fixtures/b/products.json': [inert], 'fixtures/part_10.data': true,
      'text.data': 'text', 'number.data': 42, toString: false },
  });
  const snapshot = accepted(await loadWorkspace(token));
  assert.equal(Object.getPrototypeOf(snapshot.fixtures), null);
  assert.equal(snapshot.getFixture('fixtures/a/products.json'), null);
  assert.deepEqual({ ...snapshot.getFixture('fixtures/b/products.json')[0] }, inert);
  assert.equal(snapshot.getFixture('fixtures/part_10.data'), true);
  assert.equal(snapshot.getFixture('text.data'), 'text');
  assert.equal(snapshot.getFixture('number.data'), 42);
  assert.equal(snapshot.getFixture('toString'), false);
  for (const path of ['fixtures/A/products.json', 'products.json', 'valueOf', 'constructor', '__proto__']) {
    assert.equal(snapshot.getFixture(path), undefined);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot.services[0].rules[0].response.bodyTemplate)), response.bodyTemplate);
  await write(root, 'service.json', service('target', [fixed({ bodyTemplate: lookup('/fixtures~01a~01products.json') })]));
  assert.equal(issues(await loadWorkspace(token))[0].code, 'MISSING_FIXTURE_LOOKUP');
  await write(root, 'service.json', service('target', [fixed({ bodyTemplate: lookup('/fixtures~1A~1products.json') })]));
  assert.equal(issues(await loadWorkspace(token))[0].code, 'MISSING_FIXTURE_LOOKUP');
  await write(root, 'service.json', service('target', [fixed({ bodyTemplate: lookup('/fixtures~1a~1products.json', { default: null }) })]));
  await rm(join(root, 'fixtures/a/products.json'));
  assert.equal(issues(await loadWorkspace(token), 'filesystem-error')[0].code, 'REFERENCE_NOT_FOUND');
  await writeFile(join(root, 'fixtures/a/products.json'), '{');
  assert.equal(issues(await loadWorkspace(token))[0].diagnostic.code, 'INVALID_JSON_SYNTAX');

  await write(root, 'studio.json', manifest({ services: ['service.json'] }));
  await write(root, 'service.json', service('target', [fixed({ bodyTemplate: lookup('') })]));
  assert.deepEqual(Object.keys(accepted(await loadWorkspace(token)).fixtures), []);
});

test('fixture lookups cover every executable template position with redacted map paths', { timeout: 5000 }, async (t) => {
  const missing = lookup('/private-missing');
  const headers = { 'private-header': { kind: 'single', parts: [missing] } };
  const repeat = { 'private-header': { kind: 'repeat', values: [['prefix'], [missing]] } };
  const sequence = { id: 'sequence', priority: 0, match: { method: 'GET', path: '/' }, sequence: { policy: 'cycle', responses: [
    { status: 200, bodyTemplate: { kind: 'string', parts: ['prefix', missing] }, headerTemplates: headers },
    { status: 200, bodyTemplate: { kind: 'object', fields: { 'private-field': missing } }, headerTemplates: repeat },
  ] } };
  const { token } = await studio(t, {
    services: { 'service.json': service('target', [fixed({ bodyTemplate: { kind: 'array', items: [missing] }, headerTemplates: headers }), sequence]) },
    scenarios: { 'scenario.json': scenario('scenario', [step('step', 'target', {
      bodyTemplate: missing, headerTemplates: repeat,
      targetTemplate: { segments: [[missing]], query: [{ name: 'flag' }, { name: 'q', value: [missing] }] },
    })]) },
  });
  const result = await loadWorkspace(token);
  const diagnostics = issues(result);
  assert.ok(diagnostics.every(({ code }) => code === 'MISSING_FIXTURE_LOOKUP'));
  assert.deepEqual(diagnostics.map(({ path, pathExact }) => [path, pathExact]), [
    ['/rules/0/response/bodyTemplate/items/0/pointer', true], ['/rules/0/response/headerTemplates', false],
    ['/rules/1/sequence/responses/0/bodyTemplate/parts/1/pointer', true], ['/rules/1/sequence/responses/0/headerTemplates', false],
    ['/rules/1/sequence/responses/1/bodyTemplate/fields', false], ['/rules/1/sequence/responses/1/headerTemplates', false],
    ['/steps/0/request/bodyTemplate/pointer', true], ['/steps/0/request/headerTemplates', false],
    ['/steps/0/request/targetTemplate/segments/0/0/pointer', true], ['/steps/0/request/targetTemplate/query/1/value/0/pointer', true],
  ]);
  assert.equal(JSON.stringify(result).includes('private-'), false);
});

test('snapshot data and lookups stay frozen across candidate mutation, cancellation and later disk loads', { timeout: 5000 }, async (t) => {
  const template = { kind: 'literal', value: { inner: [1] } };
  const definition = service('target', [fixed({ bodyTemplate: template })], { initialState: { rows: [1] } });
  const { root, token } = await studio(t, {
    services: { 'service.json': definition }, scenarios: { 'scenario.json': scenario('scenario', [step('step', 'target')]) },
    fixtures: { 'fixture.json': { rows: [{ id: 1 }] } },
  });
  const candidate = await loadWorkspaceCandidate(token);
  assert.equal(candidate.status, 'candidate');
  candidate.candidate.services[0].value.initialState.rows.push(9);
  candidate.candidate.fixtures[0].value.rows[0].id = 9;
  const controller = new AbortController();
  const snapshot = accepted(await loadWorkspace(token, { signal: controller.signal }));
  for (const mutate of [
    () => { snapshot.manifest.name = 'changed'; }, () => snapshot.manifest.services.pop(),
    () => snapshot.services.pop(), () => snapshot.scenarios.pop(), () => snapshot.scenarios[0].steps.pop(),
    () => { snapshot.services[0].rules[0].response.status = 300; },
    () => snapshot.services[0].rules[0].response.bodyTemplate.value.inner.pop(),
    () => snapshot.services[0].initialState.rows.pop(), () => { snapshot.fixtures['fixture.json'] = null; },
    () => { snapshot.getFixture('fixture.json').rows[0].id = 2; },
    () => { snapshot.sources[1].path = 'other'; }, () => snapshot.sources.pop(),
    () => { snapshot.getService = () => undefined; }, () => { snapshot.getService.exposed = true; },
  ]) assert.throws(mutate, TypeError);
  assert.equal(snapshot.getService('target'), snapshot.services[0]);
  assert.equal(snapshot.getScenario('scenario'), snapshot.scenarios[0]);
  assert.equal(snapshot.getService('Target'), undefined);
  assert.equal(snapshot.getScenario('target'), undefined);
  assert.equal(Object.values(snapshot).some((value) => value instanceof Map || value instanceof Set), false);
  assert.equal(JSON.stringify(snapshot).includes(root), false);
  controller.abort();
  assert.equal(issues(await loadWorkspace(token, { signal: controller.signal }), 'aborted')[0].code, 'WORKSPACE_LOAD_ABORTED');
  await write(root, 'fixture.json', { rows: [{ id: 2 }] });
  const next = accepted(await loadWorkspace(token));
  assert.equal(next.getFixture('fixture.json').rows[0].id, 2);
  assert.equal(snapshot.getFixture('fixture.json').rows[0].id, 1);
  assert.deepEqual(snapshot.getService('target').initialState.rows, [1]);
  assert.equal(issues(await loadWorkspace({ ...token }), 'filesystem-error')[0].code, 'WORKSPACE_ROOT_NOT_AUTHORIZED');
});

test('mixed compatibility preserves bytes and definite failures while service references may be indeterminate', { timeout: 5000 }, async (t) => {
  const { root, token } = await studio(t, {
    services: { 'a.json': service('target'), 'b.json': service('other'), 'c.json': service('third') },
    scenarios: { 's.json': scenario('scenario', [step('step', 'private-service')]), 'next.json': { schemaVersion: 2 } },
  });
  const original = ' {"schemaVersion":2,"unknown":true}\r\n';
  await writeFile(join(root, 'a.json'), original);
  const result = await loadWorkspace(token);
  assert.equal(result.status, 'compatibility', JSON.stringify(result));
  assert.equal('candidate' in result || 'snapshot' in result, false);
  assert.deepEqual(result.sources.map(({ source }) => source), [{ kind: 'service', index: 0 }, { kind: 'scenario', index: 1 }]);
  const entry = result.sources[0];
  const copy = entry.copyOriginalBytes();
  assert.equal(new TextDecoder().decode(copy), original);
  copy.fill(0);
  assert.equal(new TextDecoder().decode(entry.copyOriginalBytes()), original);
  assert.throws(() => { entry.source.index = 3; }, TypeError);
  await write(root, 'c.json', service('other'));
  const [duplicate] = issues(await loadWorkspace(token));
  assert.equal(duplicate.code, 'DUPLICATE_SERVICE_ID');
  assert.deepEqual(duplicate.source, { kind: 'service', index: 2 });
  await write(root, 'c.json', service('third', [fixed({ bodyTemplate: lookup('/missing') })]));
  assert.equal(issues(await loadWorkspace(token))[0].code, 'MISSING_FIXTURE_LOOKUP');
  await write(root, 'a.json', service('target'));
  await write(root, 'c.json', service('third'));
  assert.equal(issues(await loadWorkspace(token))[0].code, 'UNRESOLVED_SERVICE_REFERENCE');
  await write(root, 's.json', scenario('scenario', [step('step', 'target')]));
  assert.equal((await loadWorkspace(token)).status, 'compatibility');
});

test('cross-file diagnostics stop after the 129th issue and never leak into a later load', { timeout: 5000 }, async (t) => {
  const steps = Array.from({ length: 129 }, (_, index) => step(`step-${index}`, 'missing'));
  const { root, token } = await studio(t, { scenarios: { 'scenario.json': scenario('scenario', steps) } });
  await write(root, 'scenario.json', scenario('scenario', steps.slice(0, 128)));
  const exact = await loadWorkspace(token);
  assert.equal(issues(exact).length, 128);
  assert.equal(exact.truncated, false);
  await write(root, 'scenario.json', scenario('scenario', steps));
  const over = await loadWorkspace(token);
  const diagnostics = issues(over);
  assert.equal(diagnostics.length, 128);
  assert.equal(diagnostics[126].path, '/steps/126/request/serviceId');
  assert.equal(diagnostics[127].code, 'DIAGNOSTICS_TRUNCATED');
  assert.equal(over.truncated, true);
  await write(root, 'scenario.json', scenario('scenario', []));
  assert.equal(accepted(await loadWorkspace(token)).scenarios.length, 1);
});

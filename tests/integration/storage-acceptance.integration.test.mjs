import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { cp, link, mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  authorizeWorkspaceRoot, loadWorkspace, loadWorkspaceCandidate, parseJsonText, serializeCanonicalJson,
} from '@api-scenario-studio/storage';
import {
  validateScenarioDefinition, validateServiceDefinition, validateWorkspaceManifest,
} from '@api-scenario-studio/validation';
import './storage-persistence-cases.mjs';
import './storage-editor-cases.mjs';
import './storage-writer-cases.mjs';
import './storage-public-editing-cases.mjs';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
const manifest = (fields) => ({ schemaVersion: 1, id: 'example', name: 'Example', services: [], scenarios: [], ...fields });
const service = (id, rules = [], fields) => ({ schemaVersion: 1, id, name: 'Service', listen: { port: 0 }, rules, ...fields });
const scenario = (id, steps) => ({ schemaVersion: 1, id, name: 'Scenario', steps });
const step = (id, serviceId, fields = { path: '/' }) => ({ id, request: { serviceId, method: 'GET', timeoutMs: 1, ...fields }, assertions: [] });
const fixed = (fields = {}, id = 'rule') => ({ id, priority: 0, match: { method: 'GET', path: '/' }, response: { status: 200, ...fields } });
const lookup = (pointer, fields) => ({ kind: 'lookup', source: 'fixture', pointer, ...fields });

async function area(t) {
  const directory = await mkdtemp(join(tmpdir(), 'studio-acceptance-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  return directory;
}

async function write(root, name, value) {
  await writeSource(root, name, JSON.stringify(value));
}

async function writeSource(root, name, contents) {
  const path = join(root, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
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
  assert.match(result.snapshot.revision, /^[0-9a-f]{64}$/);
  assert.equal('revision' in result, false);
  return result.snapshot;
}

function issues(result, status = 'invalid') {
  assert.equal(result.status, status, JSON.stringify(result));
  assert.equal('snapshot' in result, false);
  assert.equal('revision' in result, false);
  return result.diagnostics;
}

function canonicalDefinitions(snapshot) {
  return snapshot.sources.filter(({ kind }) => kind !== 'fixture').map(({ kind, index, path }) => {
    const value = kind === 'manifest' ? snapshot.manifest
      : kind === 'service' ? snapshot.services[index] : snapshot.scenarios[index];
    const output = serializeCanonicalJson(value);
    assert.equal(output.ok, true, path);
    assert.equal(output.byteLength, Buffer.byteLength(output.text, 'utf8'), path);
    return { path, text: output.text, byteLength: output.byteLength };
  });
}

async function writeCanonicalWorkspace(root, definitions, fixtures) {
  for (const { path, text } of definitions) await writeSource(root, path, text);
  for (const [path, bytes] of fixtures) await writeSource(root, path, bytes);
}

function assertJsonData(actual, expected, location) {
  if (expected === null || typeof expected !== 'object') {
    assert.ok(Object.is(actual, expected), location);
    return;
  }
  assert.ok(actual !== null && typeof actual === 'object', location);
  assert.equal(Array.isArray(actual), Array.isArray(expected), location);
  const keys = Object.getOwnPropertyNames(expected).sort();
  assert.deepEqual(Object.getOwnPropertyNames(actual).sort(), keys, location);
  for (const key of keys) assertJsonData(actual[key], expected[key], `${location}/${key}`);
}

async function roundTrip(t, source, fixtures) {
  const before = accepted(await loadWorkspace(await tokenFor(source)));
  const canonical = canonicalDefinitions(before);
  const target = await area(t);
  await writeCanonicalWorkspace(target, canonical, fixtures);
  const token = await tokenFor(target);
  const after = accepted(await loadWorkspace(token));
  for (const field of ['manifest', 'services', 'scenarios', 'fixtures', 'sources']) {
    assert.notEqual(after[field], before[field], field);
    assertJsonData(after[field], before[field], field);
  }
  assert.equal(after.revision, before.revision);
  assert.deepEqual(canonicalDefinitions(after), canonical);
  for (const [path, raw] of fixtures) {
    assert.deepEqual(await readFile(join(source, path)), raw, path);
    assert.deepEqual(await readFile(join(target, path)), raw, path);
    assert.equal(after.getFixture(path), after.fixtures[path], path);
  }
  for (const service of after.services) assert.equal(after.getService(service.id), service);
  for (const scenario of after.scenarios) assert.equal(after.getScenario(scenario.id), scenario);
  return { before, after, target, token, canonical };
}

async function checkoutReference() {
  const domain = Buffer.from('API Scenario Studio workspace revision\0', 'ascii');
  const header = Buffer.concat([domain, Uint8Array.of(0, 1, 0, 5)]);
  const records = [];
  function sorted(value) {
    if (Array.isArray(value)) return value.map(sorted);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  }
  for (const [kind, path] of [
    [4, 'fixtures/products.json'], [3, 'scenarios/checkout-recovery.json'],
    [2, 'services/catalog.json'], [2, 'services/payments.json'], [1, 'studio.json'],
  ]) {
    const raw = await readFile(join(checkout, path));
    const content = kind === 4 ? raw : Buffer.from(JSON.stringify(sorted(JSON.parse(raw.toString('utf8'))), null, 2) + '\n');
    const name = Buffer.from(path);
    const lengths = new DataView(new ArrayBuffer(8));
    lengths.setUint32(0, name.length);
    lengths.setUint32(4, content.length);
    const fields = new Uint8Array(lengths.buffer);
    records.push({ path, kind, name, content, frame: Buffer.concat([
      Uint8Array.of(kind), fields.subarray(0, 4), name, fields.subarray(4), content,
    ]) });
  }
  const frame = Buffer.concat([header, ...records.map((record) => record.frame)]);
  return { records, frame, digest: createHash('sha256').update(frame).digest('hex') };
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
  const reference = await checkoutReference();
  assert.deepEqual(reference.records.map(({ kind, path, name, content }) => [kind, path, name.length, content.length]), [
    [4, 'fixtures/products.json', 22, 162],
    [3, 'scenarios/checkout-recovery.json', 32, 1212],
    [2, 'services/catalog.json', 21, 486],
    [2, 'services/payments.json', 22, 1284],
    [1, 'studio.json', 11, 355],
  ]);
  assert.equal(reference.frame.length, 3695);
  assert.equal(reference.digest, '42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed');
  for (const root of [checkout, after]) {
    const token = await tokenFor(root);
    const snapshot = accepted(await loadWorkspace(token));
    assert.equal(snapshot.revision, reference.digest);
    assert.equal(accepted(await loadWorkspace(token)).revision, reference.digest);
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

test('canonicalizes all maintained checkout definitions from the public accepted snapshot', { timeout: 5000 }, async () => {
  const snapshot = accepted(await loadWorkspace(await tokenFor(checkout)));
  const definitions = [
    [snapshot.manifest, validateWorkspaceManifest],
    ...snapshot.services.map((value) => [value, validateServiceDefinition]),
    ...snapshot.scenarios.map((value) => [value, validateScenarioDefinition]),
  ];
  assert.equal(definitions.length, 4);
  for (const [definition, validate] of definitions) {
    const output = serializeCanonicalJson(definition);
    assert.equal(output.ok, true, definition.id);
    assert.equal(output.byteLength, Buffer.from(output.text, 'utf8').length);
    const parsed = parseJsonText(output.text);
    assert.equal(parsed.ok, true, definition.id);
    const validated = validate(parsed.value);
    assert.equal(validated.ok, true, JSON.stringify(validated.diagnostics));
    // Both sides use Validation-owned object prototypes and preserve ordered arrays under strict equality.
    assert.deepEqual(validated.value, definition);
    assert.deepEqual(serializeCanonicalJson(validated.value), output);
  }
  const snapshotOutput = serializeCanonicalJson(snapshot);
  assert.equal(snapshotOutput.ok, false);
  assert.equal(snapshotOutput.diagnostics[0].code, 'INVALID_JSON_INPUT');
});

test('round-trips the actual checkout with canonical definitions and byte-identical fixtures', { timeout: 10000 }, async (t) => {
  const paths = [
    '.gitignore', 'README.md', 'studio.json', 'services/catalog.json', 'services/payments.json',
    'scenarios/checkout-recovery.json', 'fixtures/products.json', 'contracts/catalog.openapi.yaml',
  ];
  const original = new Map(await Promise.all(paths.map(async (path) => [path, await readFile(join(checkout, path))])));
  const fixture = 'fixtures/products.json';
  const { after, canonical } = await roundTrip(t, checkout, [[fixture, original.get(fixture)]]);
  assert.equal(after.revision, '42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed');
  assert.deepEqual(canonical.map(({ path, byteLength }) => [path, byteLength]), [
    ['studio.json', 355], ['services/catalog.json', 486], ['services/payments.json', 1284],
    ['scenarios/checkout-recovery.json', 1212],
  ]);
  assert.equal(after.sources.length, 5);
  assert.deepEqual(Object.keys(after.fixtures), [fixture]);
  assert.deepEqual(after.services.map(({ rules }) => rules.length), [1, 2]);
  assert.equal(after.scenarios.length, 1);
  assert.deepEqual(after.scenarios[0].steps.map(({ request }) => after.getService(request.serviceId)?.id),
    ['catalog', 'payments', 'payments']);
  for (const [path, bytes] of original) assert.deepEqual(await readFile(join(checkout, path)), bytes, path);
});

test('workspace round-trip keeps exact JSON values, template data and independent snapshots', { timeout: 10000 }, async (t) => {
  const fixture = 'fixtures/data.json';
  const raw = Buffer.from(' { "text": "\\u00e9", "order": [2, 1], "zero": -0 }\r\n', 'utf8');
  const template = { kind: 'object', fields: {
    selected: lookup('/fixtures~1data.json/text'),
    rest: { kind: 'array', items: [{ kind: 'literal', value: null }, { kind: 'literal', value: [2, 1] }] },
  } };
  const initialState = { explicit: null, counters: [2, 1] };
  const definition = service('target', [fixed({ bodyTemplate: template })], { initialState });
  const request = scenario('run', [step('first', 'target')]);
  const { root, token: sourceToken } = await studio(t, {
    services: { 'services/target.json': definition }, scenarios: { 'runs/run.json': request }, fixtures: { [fixture]: 0 },
  });
  const extensions = '{"2":"second","10":"first","\\ue000":"bmp","\\ud83c\\udf0d":"pair-key",'
    + '"text":"\\ud83c\\udf0d\\ud800x\\udc00\\u2028\\u2029","forms":["\\u00e9","e\\u0301"],'
    + '"numbers":[-0,5e-324,1.7976931348623157e308],"toJSON":null,"toString":"value","valueOf":false}';
  const sourceDefinition = JSON.stringify(definition).slice(0, -1) + ',"extensions":' + extensions + '}\r\n';
  await writeSource(root, 'services/target.json', sourceDefinition);
  await writeSource(root, fixture, raw);

  const { before, after, target, token, canonical } = await roundTrip(t, root, [[fixture, raw]]);
  const acceptedService = after.getService('target');
  assertJsonData(acceptedService.initialState, initialState, 'initialState');
  assertJsonData(acceptedService.rules[0].response.bodyTemplate, template, 'template');
  assert.equal(Object.hasOwn(acceptedService.rules[0], 'enabled'), false);
  assert.equal(Object.hasOwn(acceptedService.initialState, 'explicit'), true);
  assertJsonData(acceptedService.extensions, {
    2: 'second', 10: 'first', '\ue000': 'bmp', '🌍': 'pair-key', text: '🌍\ud800x\udc00\u2028\u2029',
    forms: ['é', 'e\u0301'], numbers: [-0, Number.MIN_VALUE, Number.MAX_VALUE],
    toJSON: null, toString: 'value', valueOf: false,
  }, 'extensions');
  const fixedFragment = [
    '  "extensions": {', '    "10": "first",', '    "2": "second",', '    "forms": [', '      "é",',
    '      "e\u0301"', '    ],', '    "numbers": [', '      -0,', '      5e-324,', '      1.7976931348623157e+308',
    '    ],', '    "text": "🌍\\ud800x\\udc00\u2028\u2029",', '    "toJSON": null,',
    '    "toString": "value",', '    "valueOf": false,', '    "🌍": "pair-key",', '    "\ue000": "bmp"', '  },',
  ].join('\n');
  assert.ok(canonical.find(({ path }) => path === 'services/target.json').text.includes(fixedFragment));
  assert.ok(Object.is(after.getFixture(fixture).zero, -0));
  assert.notEqual(after.getFixture(fixture), before.getFixture(fixture));
  assert.throws(() => { acceptedService.extensions.numbers[0] = 0; }, TypeError);
  assert.throws(() => { after.revision = ''; }, TypeError);

  const revision = before.revision;
  await writeSource(target, fixture, '{"text":"changed","order":[2,1],"zero":-0}');
  const edited = accepted(await loadWorkspace(token));
  assert.notEqual(edited.revision, revision);
  assert.equal(edited.getFixture(fixture).text, 'changed');
  for (const previous of [before, after]) {
    assert.equal(previous.getFixture(fixture).text, 'é');
    assert.equal(previous.revision, revision);
  }
  assert.equal(accepted(await loadWorkspace(sourceToken)).revision, revision);
  assert.equal(await readFile(join(root, 'services/target.json'), 'utf8'), sourceDefinition);
  assert.deepEqual(await readFile(join(root, fixture)), raw);
});

test('complete loading accepts a compact definition whose canonical file would exceed five MiB', { timeout: 15000 }, async (t) => {
  let expanded = Array(42_000).fill(0);
  for (let depth = 1; depth <= 61; depth += 1) expanded = [expanded];
  const input = manifest({ extensions: { data: expanded } });
  assert.ok(Buffer.byteLength(JSON.stringify(input)) < 85_000);
  assert.equal(validateWorkspaceManifest(input).ok, true);
  const root = await area(t);
  await write(root, 'studio.json', input);
  const snapshot = accepted(await loadWorkspace(await tokenFor(root)));
  // Independent Python json/struct/hashlib frame uses 5,510,440 content bytes.
  assert.equal(snapshot.revision, '5595da39c3bbe7e097e5be73442a69458e492d460a8d6aed1975d2213ee2aaa2');
  const output = serializeCanonicalJson(snapshot.manifest);
  assert.equal(output.ok, false);
  assert.deepEqual(output.diagnostics.map(({ code, limitBytes }) => [code, limitBytes]),
    [['CANONICAL_OUTPUT_LIMIT_EXCEEDED', 5_242_880]]);
});

test('aggregate canonical expansion preserves the original revision and hits the existing raw limit on reload', { timeout: 30000 }, async (t) => {
  let data = Array(33_000).fill(0);
  for (let depth = 1; depth <= 61; depth += 1) data = [data];
  const expanded = { extensions: { data } };
  const fixturePaths = Array.from({ length: 5 }, (_, i) => `fixtures/${i + 1}.json`);
  const { root, token } = await studio(t, {
    services: { 'z.service': service('z', [], expanded), 'a.service': service('a', [], expanded) },
    fixtures: Object.fromEntries(fixturePaths.map((path) => [path, 0])),
  });
  const rawFixture = Buffer.alloc(5_242_880, 0x20);
  rawFixture[0] = 0x30;
  for (const path of fixturePaths) await writeSource(root, path, rawFixture);

  const snapshot = accepted(await loadWorkspace(token));
  // Fixed reference computed with independent binary framing of this ASCII, integer-only data.
  assert.equal(snapshot.revision, 'ce43a52d4eb65f59b4f2b721f2b62e25aec1291d0ec878c966f4c86c7f56ff1a');
  const canonical = canonicalDefinitions(snapshot);
  assert.deepEqual(canonical.map(({ byteLength }) => byteLength), [273, 4_331_445, 4_331_445]);
  const target = await area(t);
  await writeCanonicalWorkspace(target, canonical, fixturePaths.map((path) => [path, rawFixture]));
  const counts = [];
  for (const directory of [root, target]) {
    const sizes = await Promise.all(snapshot.sources.map(({ path }) => stat(join(directory, path)).then(({ size }) => size)));
    assert.ok(sizes.every((size) => size <= 5_242_880));
    counts.push(sizes.reduce((sum, size) => sum + size, 0));
  }
  assert.deepEqual(counts, [26_347_050, 34_877_563]);
  assert.ok(counts[0] < 33_554_432 && counts[1] > 33_554_432);
  t.diagnostic(`Aggregate raw bytes before canonical expansion: ${counts[0]}, after: ${counts[1]}`);
  const failure = issues(await loadWorkspace(await tokenFor(target)));
  assert.deepEqual(failure.map(({ code, resource, source }) => ({ code, resource, source })),
    [{ code: 'RESOURCE_LIMIT_EXCEEDED', resource: 'raw-bytes', source: { kind: 'fixture', index: 4 } }]);
});

test('empty authorized workspace publishes the fixed revision only on its immutable snapshot', { timeout: 5000 }, async (t) => {
  const root = await area(t);
  await write(root, 'studio.json', manifest({ id: 'empty', name: 'Empty' }));
  const token = await tokenFor(root);
  const candidate = await loadWorkspaceCandidate(token);
  assert.equal(candidate.status, 'candidate');
  assert.equal('revision' in candidate, false);
  assert.equal('revision' in candidate.candidate, false);
  candidate.candidate.manifest.name = 'Edited candidate';
  const snapshot = accepted(await loadWorkspace(token));
  assert.equal(snapshot.manifest.name, 'Empty');
  assert.equal(snapshot.revision, '96f815a0de537d75245372d58d4b9e81d03286dab77994c2128cbf639627ba7b');
  assert.equal(Object.isFrozen(snapshot), true);
  assert.throws(() => { snapshot.revision = 'edited'; }, TypeError);
  assert.equal(accepted(await loadWorkspace(token)).revision, snapshot.revision);
});

test('definition formatting, number spelling and string escapes preserve the revision', { timeout: 5000 }, async (t) => {
  const root = await area(t);
  const token = await tokenFor(root);
  const file = join(root, 'studio.json');
  await writeFile(file, '{"extensions":{"n":1,"text":"é🌍","lone":"\\ud800"},"name":"Example","id":"example","schemaVersion":1,"scenarios":[],"services":[]}');
  const expected = accepted(await loadWorkspace(token)).revision;
  await writeFile(file, '{\r\n\t"services": [], "scenarios": [], "schemaVersion": 1.0, "id": "example", "name": "Example",\r\n'
    + '"extensions": { "lone": "\\uD800", "text": "\\u00e9\\ud83c\\udf0d", "n": 1e0 }\r\n}\r\n');
  assert.equal(accepted(await loadWorkspace(token)).revision, expected);
  await utimes(file, 1_700_000_000, 1_700_000_000);
  assert.equal(accepted(await loadWorkspace(token)).revision, expected);
  await writeFile(join(root, 'unreferenced.json'), 'invalid and out of scope');
  assert.equal(accepted(await loadWorkspace(token)).revision, expected);
});

test('signed zero, array and definition order, and explicit optional fields change the revision', { timeout: 7500 }, async (t) => {
  const rules = [fixed({}, 'a'), fixed({}, 'b')];
  const steps = [step('a', 'target'), step('b', 'target')];
  const target = service('target', rules);
  const run = scenario('run', steps);
  const plan = manifest({ services: ['svc.json'], scenarios: ['run.json'], extensions: { n: 0, list: [1, 2] } });
  const { root, token } = await studio(t, { services: { 'svc.json': target }, scenarios: { 'run.json': run } });
  await write(root, 'studio.json', plan);
  const baseline = accepted(await loadWorkspace(token));
  const file = join(root, 'studio.json');
  await writeFile(file, JSON.stringify(plan).replace('"n":0', '"n":-0'));
  const signed = accepted(await loadWorkspace(token));
  assert.ok(Object.is(signed.manifest.extensions.n, -0));
  assert.notEqual(signed.revision, baseline.revision);
  await write(root, 'studio.json', { ...plan, extensions: { n: 0, list: [2, 1] } });
  assert.notEqual(accepted(await loadWorkspace(token)).revision, baseline.revision);
  await write(root, 'studio.json', plan);
  await write(root, 'run.json', { ...run, steps: [...steps].reverse() });
  assert.notEqual(accepted(await loadWorkspace(token)).revision, baseline.revision);
  await write(root, 'run.json', run);
  for (const updatedRules of [
    [...rules].reverse(),
    [fixed({ body: null }, 'a'), rules[1]],
    [{ ...rules[0], enabled: true }, rules[1]],
  ]) {
    await write(root, 'svc.json', service('target', updatedRules));
    assert.notEqual(accepted(await loadWorkspace(token)).revision, baseline.revision);
  }
});

test('original fixture whitespace, line endings, number spelling and reference names change the revision', { timeout: 5000 }, async (t) => {
  const { root, token } = await studio(t, { fixtures: { 'data.json': 1 } });
  const path = join(root, 'data.json');
  const original = accepted(await loadWorkspace(token));
  const seen = new Set([original.revision]);
  for (const text of ['1 ', '1\n', '1\r\n', '1e0']) {
    await writeFile(path, text);
    const current = accepted(await loadWorkspace(token));
    assert.equal(current.getFixture('data.json'), 1);
    assert.equal(seen.has(current.revision), false);
    seen.add(current.revision);
    assert.equal(original.getFixture('data.json'), 1);
  }
  await writeFile(path, '1');
  assert.equal(accepted(await loadWorkspace(token)).revision, original.revision);
  await rename(path, join(root, 'renamed.data'));
  await write(root, 'studio.json', manifest({ fixtures: ['renamed.data'] }));
  const renamed = accepted(await loadWorkspace(token));
  assert.notEqual(renamed.revision, original.revision);
  assert.equal(renamed.getFixture('renamed.data'), original.getFixture('data.json'));
  assert.equal(seen.has(original.revision), true);
});

test('reference ordering and field changes affect revisions while metadata and replacement identity do not', { timeout: 10000 }, async (t) => {
  const path = 'assets/text.json';
  const inputs = { 'z.service': service('z'), 'a.service': service('a') };
  const { root, token } = await studio(t, { services: inputs, fixtures: { [path]: 'é' } });
  const expected = accepted(await loadWorkspace(token)).revision;
  const file = join(root, path);
  await writeSource(root, path, '"\\u00e9"');
  const escaped = accepted(await loadWorkspace(token));
  assert.equal(escaped.getFixture(path), 'é');
  assert.notEqual(escaped.revision, expected);
  await write(root, path, 'é');

  const previous = await stat(file, { bigint: true });
  const replacement = join(root, 'replacement.json');
  await write(root, 'replacement.json', 'é');
  const next = await stat(replacement, { bigint: true });
  assert.notEqual(next.ino, previous.ino);
  await rm(file);
  await rename(replacement, file);
  assert.equal((await stat(file, { bigint: true })).ino, next.ino);
  await utimes(file, 946684800, 946684800);
  for (const name of ['README.md', 'contracts/extra.yaml', '.idea/workspace.xml', '.studio-local/log.json']) {
    await writeSource(root, name, 'Unreferenced synthetic data.');
  }
  assert.equal(accepted(await loadWorkspace(token)).revision, expected);

  const plan = manifest({ services: Object.keys(inputs), fixtures: [path] });
  await write(root, 'studio.json', { ...plan, services: [...plan.services].reverse() });
  const reordered = accepted(await loadWorkspace(token));
  assert.deepEqual(reordered.services.map(({ id }) => id), ['a', 'z']);
  assert.notEqual(reordered.revision, expected);
  await write(root, 'studio.json', plan);
  await write(root, 'z.service', { ...inputs['z.service'], name: 'Updated service name' });
  assert.notEqual(accepted(await loadWorkspace(token)).revision, expected);
});

test('complete revision includes several admitted five-MiB fixtures within the existing raw budget', { timeout: 15000 }, async (t) => {
  const { root, token } = await studio(t, { fixtures: { 'large-a': 1, 'large-b': 2 } });
  const size = 5_242_880;
  await writeFile(join(root, 'large-a'), '1' + ' '.repeat(size - 1));
  await writeFile(join(root, 'large-b'), '2' + ' '.repeat(size - 1));
  const snapshot = accepted(await loadWorkspace(token));
  assert.equal(snapshot.getFixture('large-a'), 1);
  assert.equal(snapshot.getFixture('large-b'), 2);
  await writeFile(join(root, 'large-b'), '2' + ' '.repeat(size - 2) + '\n');
  assert.notEqual(accepted(await loadWorkspace(token)).revision, snapshot.revision);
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
  assert.equal('candidate' in result || 'snapshot' in result || 'revision' in result, false);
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

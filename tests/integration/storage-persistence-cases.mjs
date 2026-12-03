import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  chmod, cp, link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, symlink, unlink, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { platform } from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as storage from '@api-scenario-studio/storage';
import {
  createReplacementPrimitives, getReplacementEvidence, randomStageName, replacementPrimitives,
} from '../../packages/storage/dist/fs/replacement.js';
import { createWriteAuthorization, writeAuthorization } from '../../packages/storage/dist/persistence/authorization.js';
import { createPlanner, planWorkspaceSave } from '../../packages/storage/dist/persistence/plan.js';
import { createWorkspaceSaver, saveWorkspace } from '../../packages/storage/dist/persistence/save.js';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
const catalogPath = 'services/catalog.json';
const paymentsPath = 'services/payments.json';
const scenarioPath = 'scenarios/checkout-recovery.json';
const fixturePath = 'fixtures/products.json';
const catalog = { kind: 'service', path: catalogPath, id: 'catalog' };
const payments = { kind: 'service', path: paymentsPath, id: 'payments' };
const manifestTarget = { kind: 'manifest', id: 'checkout-demo' };
const scenarioTarget = { kind: 'scenario', path: scenarioPath, id: 'checkout-recovery' };
const name = (number) => `.studio-save-${number.toString(16).padStart(32, '0')}.tmp`;
const fileError = (code) => Object.assign(new Error('Injected I/O result'), { code });
const testOptions = { timeout: 15_000 };

export { catalog, payments, manifestTarget, scenarioTarget, paymentsPath, fixturePath, workspace, rootToken, controlledHost, wrap };

async function rootToken(path) {
  const result = await storage.authorizeWorkspaceRoot(path, () => true);
  assert.equal(result.status, 'authorized');
  return result.root;
}

async function workspace(t) {
  const parent = await mkdtemp(join(tmpdir(), 'studio-persistence-'));
  t.after(() => rm(parent, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  const path = join(parent, 'workspace');
  await cp(checkout, path, { recursive: true });
  if (platform !== 'win32') {
    // The test owns these copies. Do not inherit mode bits from the source mount.
    await Promise.all(['studio.json', catalogPath, paymentsPath, scenarioPath]
      .map((document) => chmod(join(path, document), 0o640)));
  }
  const canonical = await realpath(path);
  const token = await rootToken(canonical);
  const original = JSON.parse(await readFile(join(canonical, catalogPath), 'utf8'));
  return {
    parent, path: canonical, token, original, changed: { ...original, name: 'Updated synthetic catalog' },
    destination: join(canonical, catalogPath), stagePath: join(canonical, 'services', name(1)),
  };
}

async function approve(ws, target = catalog, authority = writeAuthorization) {
  const result = await authority.request(ws.token, target, (approval) => {
    assert.deepEqual(approval, {
      canonicalRoot: ws.path,
      target,
      operation: 'replace-existing-v1-definition',
      placement: 'same-parent',
      metadataPolicy: 'qualified-ordinary-files-only',
    });
    assert.ok(Object.isFrozen(approval.target));
    return true;
  });
  assert.equal(result.status, 'authorized');
  return result;
}

async function plan(ws, options = {}) {
  const { target = catalog, draft = ws.changed, text = JSON.stringify(draft),
    authority = writeAuthorization, approval, useBase = false, signal } = options;
  const issued = approval ?? await approve(ws, target, authority);
  const planner = authority === writeAuthorization ? planWorkspaceSave : createPlanner(authority);
  return planner(ws.token, issued.grant, { target, jsonText: text, ...(useBase && { editBase: issued.editBase }) }, { signal });
}

async function save(ws, operations, options = {}) {
  const { target = catalog, draft = ws.changed, text = JSON.stringify(draft),
    authority = writeAuthorization, approval, useBase = false, signal } = options;
  const issued = approval ?? await approve(ws, target, authority);
  const execute = operations === undefined ? saveWorkspace : createWorkspaceSaver(authority, operations);
  return execute(ws.token, issued.grant, { target, jsonText: text, ...(useBase && { editBase: issued.editBase }) }, { signal });
}

async function snapshot(ws) {
  const result = await storage.loadWorkspace(ws.token);
  assert.equal(result.status, 'loaded');
  return result.snapshot;
}

async function controlledHost(ws, overrides = {}, targetPath = catalogPath) {
  const target = await lstat(join(ws.path, targetPath), { bigint: true });
  const directory = dirname(join(ws.path, targetPath));
  const calls = { names: [], opens: [], renames: [], unlinks: [] };
  const host = {
    qualify({ inspection: { leaf, canonical } }) {
      if (canonical !== join(ws.path, targetPath) || leaf.dev !== target.dev || leaf.ino !== target.ino) return undefined;
      return {
        ordinaryMode: platform === 'win32' ? 'windows' : 'posix',
        directorySync: overrides.directorySync ?? (platform === 'linux' ? 'supported' : 'unavailable'),
        inspectStage(path, stat) {
          return dirname(path) === directory && calls.opens.includes(path) && stat.dev === target.dev;
        },
      };
    },
    randomName() {
      const generated = (overrides.randomName ?? randomStageName)();
      assert.match(generated, /^\.studio-save-[0-9a-f]{32}\.tmp$/);
      calls.names.push(generated);
      return generated;
    },
    async openStage(path, flags, mode) {
      assert.equal(dirname(path), directory);
      assert.equal(flags, 'wx+');
      assert.equal(mode, 0o600);
      calls.opens.push(path);
      const handle = await (overrides.openStage ?? open)(path, flags, mode);
      return overrides.stageHandle ? overrides.stageHandle(handle, path) : handle;
    },
    openDirectory: overrides.openDirectory ?? open,
    async rename(from, to) {
      assert.equal(dirname(from), dirname(to));
      assert.equal(to, join(ws.path, targetPath));
      calls.renames.push([from, to]);
      await (overrides.rename ?? rename)(from, to);
    },
    async unlink(path) {
      assert.equal(dirname(path), directory);
      assert.ok(calls.opens.includes(path));
      calls.unlinks.push(path);
      await (overrides.unlink ?? unlink)(path);
    },
  };
  return { calls, operations: createReplacementPrimitives(host) };
}

async function stage(operations, planned) {
  assert.equal(planned.status, 'planned', JSON.stringify(planned));
  const result = await operations.stageWorkspaceSave(planned.plan);
  assert.equal(result.status, 'prepared', JSON.stringify(result));
  return result.prepared;
}

function wrap(handle, methods) {
  return {
    write: handle.write.bind(handle),
    read: handle.read.bind(handle),
    stat: handle.stat.bind(handle),
    chmod: handle.chmod.bind(handle),
    sync: handle.sync.bind(handle),
    close: handle.close.bind(handle),
    ...methods,
  };
}

async function assertNoStage(ws) {
  assert.deepEqual((await readdir(dirname(ws.destination))).sort(), ['catalog.json', 'payments.json']);
}

test('persistence approval requires explicit consent for the exact existing target', testOptions, async (t) => {
  const ws = await workspace(t);
  let calls = 0;
  for (const target of [
    { ...catalog, path: 'services/Catalog.json' }, { ...catalog, path: ws.destination },
    { ...catalog, path: 'services/../services/catalog.json' }, { ...catalog, kind: 'scenario' },
    { ...catalog, id: 'other' }, { ...manifestTarget, path: 'studio.json' },
  ]) {
    assert.equal((await writeAuthorization.request(ws.token, target, () => { calls += 1; return true; })).status, 'rejected');
  }
  assert.equal(calls, 0);
  assert.equal((await writeAuthorization.request(ws.token, catalog, () => false)).status, 'rejected');
  assert.equal((await writeAuthorization.request(ws.token, catalog, () => 1)).status, 'rejected');
  assert.equal((await writeAuthorization.request({}, catalog, () => true)).status, 'rejected');
  await approve(ws);
});

test('persistence claims reject forgeries, the read capability, other roots, paths and kinds', testOptions, async (t) => {
  const ws = await workspace(t);
  const anotherToken = await rootToken(ws.path);
  const payload = { target: catalog, jsonText: JSON.stringify(ws.changed) };
  const real = await approve(ws);
  for (const grant of [{}, ws.token, { ...real.grant }, JSON.parse(JSON.stringify(real.grant))]) {
    assert.equal((await planWorkspaceSave(ws.token, grant, payload)).code, 'WRITE_NOT_AUTHORIZED');
  }
  assert.equal((await planWorkspaceSave(anotherToken, real.grant, payload)).code, 'WRITE_NOT_AUTHORIZED');
  assert.equal((await planWorkspaceSave(ws.token, real.grant, payload)).code, 'WRITE_NOT_AUTHORIZED');
  for (const target of [payments, { ...catalog, kind: 'scenario' }]) {
    const issued = await approve(ws);
    assert.equal((await planWorkspaceSave(ws.token, issued.grant, { ...payload, target })).code, 'WRITE_NOT_AUTHORIZED');
  }
});

test('persistence consumes claims synchronously and never reuses a grant after rejection or completion', testOptions, async (t) => {
  const ws = await workspace(t);
  const issued = await approve(ws);
  const request = { target: catalog, jsonText: JSON.stringify(ws.changed) };
  const first = planWorkspaceSave(ws.token, issued.grant, request);
  const second = planWorkspaceSave(ws.token, issued.grant, request);
  assert.equal((await second).code, 'WRITE_NOT_AUTHORIZED');
  assert.equal((await first).status, 'planned');
  const malformed = await approve(ws);
  assert.equal((await planWorkspaceSave(ws.token, malformed.grant, { ...request, jsonText: '[' })).code, 'INVALID_DRAFT');
  assert.equal((await planWorkspaceSave(ws.token, malformed.grant, request)).code, 'WRITE_NOT_AUTHORIZED');
});

test('persistence grants expire after exactly 300000 monotonic milliseconds and can be revoked', testOptions, async (t) => {
  const ws = await workspace(t);
  let time = 20;
  const authority = createWriteAuthorization(() => time);
  const first = await approve(ws, catalog, authority);
  time += 299_999;
  assert.equal((await plan(ws, { approval: first, authority })).status, 'planned');
  const second = await approve(ws, catalog, authority);
  time += 300_000;
  assert.equal((await plan(ws, { approval: second, authority })).code, 'WRITE_NOT_AUTHORIZED');
  const third = await approve(ws, catalog, authority);
  authority.revoke(third.grant);
  assert.equal((await plan(ws, { approval: third, authority })).code, 'WRITE_NOT_AUTHORIZED');
});

test('persistence claims get rechecked after preparation and at the final dispatch boundary', testOptions, async (t) => {
  const ws = await workspace(t);
  for (const loss of ['expired', 'revoked']) {
    let time = 0;
    const authority = createWriteAuthorization(() => time);
    const approval = await approve(ws, catalog, authority);
    const target = await lstat(ws.destination, { bigint: true });
    let inspections = 0;
    let renameCalls = 0;
    const operations = createReplacementPrimitives({
      qualify: () => ({
        ordinaryMode: platform === 'win32' ? 'windows' : 'posix',
        directorySync: 'unavailable',
        inspectStage(path, stat) {
          assert.equal(path, ws.stagePath);
          assert.equal(stat.dev, target.dev);
          if (++inspections === 3) {
            if (loss === 'expired') time = 300_000;
            else authority.revoke(approval.grant);
          }
          return true;
        },
      }),
      randomName: () => name(1), openStage: open, openDirectory: open, unlink,
      async rename() { renameCalls += 1; },
    });
    const prepared = await stage(operations, await plan(ws, { authority, approval }));
    const result = await operations.replacePreparedWorkspaceFile(prepared);
    assert.equal(result.code, 'WRITE_NOT_AUTHORIZED');
    assert.equal(result.cleanup, 'removed');
    assert.equal(inspections, 3);
    assert.equal(renameCalls, 0);
  }
  await assertNoStage(ws);
});

test('persistence draft admission checks text, encoded bytes, parser safety and version order', testOptions, async (t) => {
  const ws = await workspace(t);
  for (const text of [
    {}, '[', '\uFEFF{}', JSON.stringify(ws.changed) + ' '.repeat(5_242_880), '界'.repeat(1_747_627),
    '{"a":1,"\\u0061":2}', '{"constructor":{}}', '{"a":1e999}',
    `{"extension":"${String.fromCharCode(0xd800)}"}`,
  ]) {
    assert.equal((await plan(ws, { text })).code, 'INVALID_DRAFT');
  }
  assert.equal((await plan(ws, { draft: { ...ws.changed, schemaVersion: 999 } })).code, 'UNSUPPORTED_VERSION');
  assert.equal((await plan(ws, { draft: { ...ws.changed, schemaVersion: 0 } })).code, 'INVALID_DRAFT');
  const text = JSON.stringify({ ...ws.changed, extensions: { text: '🌍\ud800', negative: 0 } }).replace('"negative":0', '"negative":-0');
  const { operations } = await controlledHost(ws);
  const prepared = await stage(operations, await plan(ws, { text }));
  assert.equal((await operations.replacePreparedWorkspaceFile(prepared)).status, 'replacement-confirmed');
  const edited = (await snapshot(ws)).getService('catalog');
  assert.equal(edited.extensions.text, '🌍\ud800');
  assert.ok(Object.is(edited.extensions.negative, -0));
});

test('persistence denies a currently newer workspace even with an existing grant', testOptions, async (t) => {
  const ws = await workspace(t);
  const issued = await approve(ws);
  await writeFile(ws.destination, JSON.stringify({ ...ws.original, schemaVersion: 99 }));
  assert.equal((await plan(ws, { approval: issued })).code, 'UNSUPPORTED_VERSION');
  await assertNoStage(ws);
});

test('persistence enforces stable IDs, memberships and optional fixture-list presence', testOptions, async (t) => {
  const ws = await workspace(t);
  const current = await snapshot(ws);
  for (const [target, draft, code] of [
    [catalog, { ...ws.changed, id: 'other' }, 'IDENTITY_CHANGED'],
    [catalog, { ...ws.changed, rules: [] }, 'IDENTITY_CHANGED'],
    [catalog, { ...ws.changed, rules: [{ ...ws.changed.rules[0], id: 'other' }] }, 'IDENTITY_CHANGED'],
    [scenarioTarget, { ...current.scenarios[0], id: 'other' }, 'IDENTITY_CHANGED'],
    [scenarioTarget, {
      ...current.scenarios[0], steps: current.scenarios[0].steps.map((step, index) => index ? step : { ...step, id: 'other' }),
    }, 'IDENTITY_CHANGED'],
    [manifestTarget, { ...current.manifest, id: 'other' }, 'IDENTITY_CHANGED'],
    [manifestTarget, { ...current.manifest, services: [catalogPath] }, 'TOPOLOGY_CHANGED'],
    [manifestTarget, { ...current.manifest, services: ['services/Catalog.json', paymentsPath] }, 'TOPOLOGY_CHANGED'],
    [manifestTarget, { ...current.manifest, fixtures: undefined }, 'TOPOLOGY_CHANGED'],
    [manifestTarget, { ...current.manifest, fixtures: ['fixtures/other.json'] }, 'TOPOLOGY_CHANGED'],
  ]) {
    assert.equal((await plan(ws, { target, draft })).code, code);
  }
  const manifest = { ...current.manifest };
  delete manifest.fixtures;
  await writeFile(join(ws.path, 'studio.json'), JSON.stringify(manifest));
  // Use only the admitted documents from this empty-fixture variant.
  assert.equal((await plan(ws, { target: manifestTarget, draft: { ...manifest, fixtures: [] } })).code, 'TOPOLOGY_CHANGED');
});

test('persistence preflight checks scenario and fixture references in the entire proposal', testOptions, async (t) => {
  const ws = await workspace(t);
  const current = await snapshot(ws);
  const scenario = current.scenarios[0];
  const first = scenario.steps[0];
  const missingService = { ...scenario, steps: [{ ...first, request: { ...first.request, serviceId: 'missing' } }, ...scenario.steps.slice(1)] };
  const result = await plan(ws, { target: scenarioTarget, draft: missingService });
  assert.equal(result.code, 'PROPOSED_WORKSPACE_INVALID');
  assert.equal(result.diagnostics[0].code, 'UNRESOLVED_SERVICE_REFERENCE');
  const rule = ws.original.rules[0];
  const response = {
    status: 200, bodyTemplate: { kind: 'lookup', source: 'fixture', pointer: '/missing.json' },
  };
  const missingFixture = await plan(ws, { draft: { ...ws.original, rules: [{ ...rule, response }] } });
  assert.equal(missingFixture.code, 'PROPOSED_WORKSPACE_INVALID');
  assert.equal(missingFixture.diagnostics[0].code, 'MISSING_FIXTURE_LOOKUP');
  await assertNoStage(ws);
});

test('persistence detects selected formatting against trusted edit-base evidence and tolerates prior nonselected formatting', testOptions, async (t) => {
  const ws = await workspace(t);
  const revision = (await snapshot(ws)).revision;
  const selectedBase = await approve(ws);
  await writeFile(ws.destination, '\n' + await readFile(ws.destination, 'utf8'));
  assert.equal((await snapshot(ws)).revision, revision);
  assert.equal((await plan(ws, { approval: selectedBase, useBase: true })).code, 'EDIT_BASE_CONFLICT');
  const otherBase = await approve(ws);
  const other = join(ws.path, paymentsPath);
  await writeFile(other, '\n' + await readFile(other, 'utf8'));
  assert.equal((await plan(ws, { approval: otherBase, useBase: true })).status, 'planned');
  const forged = await approve(ws);
  assert.equal((await plan(ws, { approval: { ...forged, editBase: { ...forged.editBase } }, useBase: true })).code, 'EDIT_BASE_CONFLICT');
});

test('persistence exact-byte no-change needs no stage while formatting alone can stage', testOptions, async (t) => {
  const ws = await workspace(t);
  const canonical = storage.serializeCanonicalJson(ws.original);
  assert.equal(canonical.ok, true);
  await writeFile(ws.destination, canonical.text);
  assert.deepEqual(await plan(ws, { draft: ws.original }), { status: 'unchanged', revision: (await snapshot(ws)).revision });
  await writeFile(ws.destination, JSON.stringify(ws.original));
  assert.equal((await plan(ws, { draft: ws.original })).status, 'planned');
  await assertNoStage(ws);
});

test('production replacement requires coordination and private plan or prepared tokens cannot be forged', testOptions, async (t) => {
  const ws = await workspace(t);
  const ready = await plan(ws);
  assert.equal(ready.status, 'planned');
  const denied = await replacementPrimitives.stageWorkspaceSave(ready.plan);
  assert.equal(denied.code, 'UNSUPPORTED_METADATA');
  assert.equal(denied.cleanup, 'not-created');
  assert.equal((await replacementPrimitives.stageWorkspaceSave(ready.plan)).code, 'INVALID_PLAN');
  assert.equal((await replacementPrimitives.replacePreparedWorkspaceFile({})).code, 'INVALID_PLAN');
  assert.equal(getReplacementEvidence({}), undefined);
  assert.deepEqual(Object.keys(storage).sort(), [
    'JsonParserInternalError', 'authorizeWorkspaceRoot', 'loadWorkspace', 'loadWorkspaceCandidate',
    'openWorkspaceEditing', 'parseJsonText', 'serializeCanonicalJson',
  ]);
  await assertNoStage(ws);
});

test('persistence replaces a controlled checkout document and preserves exact fixture and sibling bytes', testOptions, async (t) => {
  const ws = await workspace(t);
  const files = ['studio.json', paymentsPath, scenarioPath, fixturePath, 'contracts/catalog.openapi.yaml'];
  const unchanged = new Map(await Promise.all(files.map(async (path) => [path, await readFile(join(ws.path, path))])));
  const before = await lstat(ws.destination, { bigint: true });
  const { operations, calls } = await controlledHost(ws);
  const prepared = await stage(operations, await plan(ws, { useBase: true }));
  const result = await operations.replacePreparedWorkspaceFile(prepared);
  assert.equal(result.status, 'replacement-confirmed', JSON.stringify(result));
  assert.equal(result.directorySync, platform === 'linux' ? 'completed' : 'unavailable');
  assert.equal(result.fileSync, 'completed');
  assert.equal(result.destinationVerified, true);
  assert.equal(result.cleanup, 'consumed');
  assert.equal(calls.renames.length, 1);
  assert.equal(calls.unlinks.length, 0);
  const expected = storage.serializeCanonicalJson(ws.changed);
  assert.equal(await readFile(ws.destination, 'utf8'), expected.text);
  const after = await lstat(ws.destination, { bigint: true });
  assert.notEqual(after.ino, before.ino);
  if (platform !== 'win32') assert.equal(after.mode & 0o7777n, 0o640n);
  const evidence = getReplacementEvidence(result.verification);
  assert.equal(evidence.replacementIdentity.ino, after.ino);
  assert.equal(evidence.selected.length, expected.byteLength);
  assert.equal(evidence.selected.sha256, createHash('sha256').update(expected.text).digest('hex'));
  assert.equal(evidence.plannedRevision, (await snapshot(ws)).revision);
  for (const [path, bytes] of unchanged) assert.deepEqual(await readFile(join(ws.path, path)), bytes, path);
  const fixture = evidence.unchanged.find(({ observed }) => observed.path === fixturePath);
  assert.equal(fixture.sha256, createHash('sha256').update(unchanged.get(fixturePath)).digest('hex'));
  assert.equal((await operations.replacePreparedWorkspaceFile(prepared)).code, 'INVALID_PLAN');
  await assertNoStage(ws);
});

test('persistence rebuilds manifest order and proposed source slots without rewriting referenced files', testOptions, async (t) => {
  const ws = await workspace(t);
  const before = await snapshot(ws);
  const draft = { ...before.manifest, services: [...before.manifest.services].reverse() };
  const { operations } = await controlledHost(ws, {}, 'studio.json');
  const prepared = await stage(operations, await plan(ws, { target: manifestTarget, draft }));
  const result = await operations.replacePreparedWorkspaceFile(prepared);
  assert.equal(result.status, 'replacement-confirmed');
  const after = await snapshot(ws);
  assert.deepEqual(after.services.map(({ id }) => id), ['payments', 'catalog']);
  assert.equal(after.getService('payments'), after.services[0]);
  assert.deepEqual(after.sources.slice(1, 3), [
    { kind: 'service', index: 0, path: paymentsPath }, { kind: 'service', index: 1, path: catalogPath },
  ]);
  const proof = getReplacementEvidence(result.verification);
  assert.deepEqual(proof.unchanged.map(({ observed }) => ({ ...observed.source, path: observed.path })), after.sources.slice(1));
  assert.equal(proof.plannedRevision, after.revision);
});

test('persistence enforces canonical and aggregate raw bounds with selected-only accounting', { timeout: 55_000 }, async (t) => {
  const ws = await workspace(t);
  const target = manifestTarget;
  const base = { schemaVersion: 1, id: target.id, name: 'Synthetic', services: [], scenarios: [] };
  await writeFile(join(ws.path, 'studio.json'), JSON.stringify(base));
  let expanded = Array(42_000).fill(0);
  for (let depth = 1; depth <= 61; depth += 1) expanded = [expanded];
  assert.equal((await plan(ws, { target, draft: { ...base, extensions: { data: expanded } } })).code, 'CANONICAL_LIMIT');

  let partial = Array(33_000).fill(0);
  for (let depth = 1; depth <= 61; depth += 1) partial = [partial];
  const padded = Buffer.alloc(5_242_880, 0x20);
  padded[0] = 0x30;
  const fixtures = Array.from({ length: 5 }, (_, i) => `fixtures/filler-${i}.json`);
  const manifest = { ...base, services: [catalogPath, paymentsPath], fixtures };
  const catalogExpansion = { ...ws.original, extensions: { data: partial } };
  const paymentsOriginal = JSON.parse(await readFile(join(ws.path, paymentsPath), 'utf8'));
  const paymentsExpansion = { ...paymentsOriginal, extensions: { data: partial } };
  await writeFile(ws.destination, JSON.stringify(catalogExpansion));
  await writeFile(join(ws.path, paymentsPath), JSON.stringify(paymentsExpansion));
  await writeFile(join(ws.path, 'studio.json'), JSON.stringify(manifest));
  await Promise.all(fixtures.map((path) => writeFile(join(ws.path, path), padded)));
  assert.equal((await plan(ws, { draft: catalogExpansion })).status, 'planned');
  assert.ok(padded.length * 5 + storage.serializeCanonicalJson(catalogExpansion).byteLength
    + storage.serializeCanonicalJson(paymentsExpansion).byteLength > 33_554_432);
  const last = 'fixtures/filler-last.json';
  await writeFile(join(ws.path, last), padded);
  await writeFile(join(ws.path, 'studio.json'), JSON.stringify({ ...manifest, fixtures: [...fixtures, last] }));
  const aggregate = await plan(ws, { draft: catalogExpansion });
  assert.equal(aggregate.status, 'rejected');
  assert.equal(aggregate.diagnostics[0].resource, 'raw-bytes');
  await writeFile(join(ws.path, 'studio.json'), JSON.stringify(manifest));
  const { operations, calls } = await controlledHost(ws);
  const untouched = await readFile(join(ws.path, paymentsPath));
  const saved = await save(ws, operations, { draft: catalogExpansion });
  assert.equal(saved.verification.status, 'verified');
  assert.equal(calls.renames.length, 1);
  assert.deepEqual(await readFile(join(ws.path, paymentsPath)), untouched);
  await assertNoStage(ws);
});

test('persistence separately limits aggregate parsed values before canonical serialization', { timeout: 55_000 }, async (t) => {
  const ws = await workspace(t);
  const fixtures = Array.from({ length: 5 }, (_, i) => `fixtures/values-${i}.json`);
  const manifest = { schemaVersion: 1, id: manifestTarget.id, name: 'Synthetic', services: [], scenarios: [], fixtures };
  await writeFile(join(ws.path, 'studio.json'), JSON.stringify(manifest));
  const values = '[' + '0,'.repeat(189_999) + '0]';
  await Promise.all(fixtures.map((path) => writeFile(join(ws.path, path), values)));
  const result = await plan(ws, { target: manifestTarget, draft: { ...manifest, extensions: { values: Array(50_000).fill(0) } } });
  assert.equal(result.status, 'rejected');
  assert.equal(result.diagnostics[0].resource, 'values');
});

test('persistence independently rejects excess aggregate compact JSON bytes', { timeout: 55_000 }, async (t) => {
  const ws = await workspace(t);
  const fixtures = Array.from({ length: 6 }, (_, i) => `fixtures/compact-${i}.json`);
  const manifest = { schemaVersion: 1, id: manifestTarget.id, name: 'Synthetic', services: [], scenarios: [], fixtures };
  await writeFile(join(ws.path, 'studio.json'), JSON.stringify(manifest));
  const text = JSON.stringify(Array(5).fill('x'.repeat(1_048_572)));
  await Promise.all(fixtures.map((path) => writeFile(join(ws.path, path), text)));
  const draft = { ...manifest, extensions: { text: Array(3).fill('y'.repeat(700_000)) } };
  const result = await plan(ws, { target: manifestTarget, draft });
  assert.equal(result.code, 'PROPOSED_WORKSPACE_INVALID');
  assert.equal(result.diagnostics[0].resource, 'compact-bytes');
});

test('persistence uses exclusive same-parent creation and leaves an existing colliding file intact', testOptions, async (t) => {
  const ws = await workspace(t);
  await writeFile(ws.stagePath, 'owned by another operation');
  let candidate = 0;
  const { operations, calls } = await controlledHost(ws, { randomName: () => name(++candidate) });
  const prepared = await stage(operations, await plan(ws));
  assert.deepEqual(calls.opens.map((path) => basename(path)), [name(1), name(2)]);
  assert.equal((await operations.discardPreparedWorkspaceFile(prepared)).cleanup, 'removed');
  assert.equal(await readFile(ws.stagePath, 'utf8'), 'owned by another operation');
  assert.equal(calls.unlinks[0], join(dirname(ws.stagePath), name(2)));
  assert.equal(calls.renames.length, 0);
});

test('persistence stops after four name collisions and creates no stage', testOptions, async (t) => {
  const ws = await workspace(t);
  await writeFile(ws.stagePath, 'sentinel');
  const { operations, calls } = await controlledHost(ws, { randomName: () => name(1) });
  const result = await save(ws, operations);
  assert.equal(result.code, 'STAGE_COLLISIONS');
  assert.equal(result.cleanup, 'not-created');
  assert.equal(calls.opens.length, 4);
  assert.equal(calls.unlinks.length, 0);
  assert.equal(await readFile(ws.stagePath, 'utf8'), 'sentinel');
});

for (const kind of ['file symlink', 'file hard link', 'directory junction']) {
  const skip = kind === 'directory junction' && platform !== 'win32' && 'Windows junction only';
  test(`persistence rejects a destination ${kind} after planning`, { ...testOptions, skip }, async (t) => {
    const ws = await workspace(t);
    const ready = await plan(ws);
    const { operations, calls } = await controlledHost(ws);
    if (kind === 'directory junction') {
      const originalParent = dirname(ws.destination);
      const moved = join(ws.path, 'original-services');
      await rename(originalParent, moved);
      await symlink(moved, originalParent, 'junction');
    } else {
      const moved = join(ws.path, 'old-service');
      await rename(ws.destination, moved);
      if (kind === 'file symlink') {
        try {
          await symlink(moved, ws.destination, 'file');
        } catch (error) {
          if (platform !== 'win32' || error.code !== 'EPERM') throw error;
          t.skip('Windows denied unprivileged symlink creation');
          return;
        }
      } else await link(moved, ws.destination);
    }
    assert.equal((await operations.stageWorkspaceSave(ready.plan)).code, 'SOURCE_CHANGED');
    assert.deepEqual(calls.opens, []);
  });
}

for (const component of ['root', 'parent', 'destination']) {
  test(`persistence refuses replacement after observed ${component} identity change`, testOptions, async (t) => {
    const ws = await workspace(t);
    const { operations, calls } = await controlledHost(ws, { randomName: () => name(1) });
    const prepared = await stage(operations, await plan(ws));
    const path = component === 'root' ? ws.path : component === 'parent' ? dirname(ws.destination) : ws.destination;
    await rename(path, path + '-old');
    if (component === 'destination') await writeFile(path, JSON.stringify(ws.original));
    else await mkdir(path);
    const result = await operations.replacePreparedWorkspaceFile(prepared);
    assert.equal(result.code, 'SOURCE_CHANGED');
    assert.equal(result.cleanup, component === 'destination' ? 'removed' : 'ownership-uncertain');
    assert.equal(calls.renames.length, 0);
  });
}

test('persistence invalidates a prepared stage when an unrelated referenced source changes formatting', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws);
  const prepared = await stage(operations, await plan(ws));
  const other = join(ws.path, paymentsPath);
  await writeFile(other, await readFile(other, 'utf8') + '\n');
  const result = await operations.replacePreparedWorkspaceFile(prepared);
  assert.equal(result.code, 'SOURCE_CHANGED');
  assert.equal(result.cleanup, 'removed');
  assert.equal(calls.renames.length, 0);
  await assertNoStage(ws);
});

test('persistence preserves a foreign file that takes the stage pathname before dispatch', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws, { randomName: () => name(1) });
  const prepared = await stage(operations, await plan(ws));
  await rename(ws.stagePath, ws.stagePath + '.moved');
  await writeFile(ws.stagePath, 'foreign');
  const result = await operations.replacePreparedWorkspaceFile(prepared);
  assert.equal(result.code, 'STAGE_IDENTITY_UNCERTAIN');
  assert.equal(result.cleanup, 'ownership-uncertain');
  assert.equal(calls.renames.length, 0);
  assert.equal(calls.unlinks.length, 0);
  assert.equal(await readFile(ws.stagePath, 'utf8'), 'foreign');
});

test('persistence handles positive short writes and short readback at advancing offsets', testOptions, async (t) => {
  const ws = await workspace(t);
  const writes = [];
  const reads = [];
  const { operations } = await controlledHost(ws, {
    stageHandle: (handle) => wrap(handle, {
      write(buffer, offset, length, position) {
        assert.equal(offset, position);
        assert.ok(length <= 65_536);
        writes.push(position);
        return handle.write(buffer, offset, Math.min(140, length), position);
      },
      read(buffer, offset, length, position) {
        assert.equal(offset, 0);
        reads.push(position);
        return handle.read(buffer, offset, Math.min(120, length), position);
      },
    }),
  });
  const edited = { ...ws.changed, extensions: { text: 'a'.repeat(67_000) } };
  const result = await save(ws, operations, { draft: edited });
  assert.deepEqual(writes.slice(0, 3), [0, 140, 280]);
  assert.deepEqual(reads.slice(0, 3), [0, 120, 240]);
  const expected = storage.serializeCanonicalJson(edited);
  assert.equal(reads.at(-1), expected.byteLength);
  assert.equal(result.status, 'replacement-confirmed');
  assert.equal(result.verification.status, 'verified');
  assert.equal(await readFile(ws.destination, 'utf8'), expected.text);
});

for (const [label, progress] of [['zero', 0], ['negative', -1], ['fractional', 0.5], ['excessive', 65_537]]) {
  test(`persistence rejects ${label} write progress and removes its stage`, testOptions, async (t) => {
    const ws = await workspace(t);
    const { operations, calls } = await controlledHost(ws, {
      stageHandle: (handle) => wrap(handle, { async write() { return { bytesWritten: progress }; } }),
    });
    const result = await save(ws, operations);
    assert.equal(result.code, 'WRITE_FAILED');
    assert.equal(result.cleanup, 'removed');
    assert.equal(calls.renames.length, 0);
    await assertNoStage(ws);
  });
}

for (const mode of ['write', 'readback']) {
  test(`persistence bounds ${mode} calls under positive one-byte progress`, testOptions, async (t) => {
    const ws = await workspace(t);
    let count = 0;
    const { operations } = await controlledHost(ws, {
      stageHandle: (handle) => wrap(handle, mode === 'write' ? {
        async write() { count += 1; return { bytesWritten: 1 }; },
      } : {
        read(buffer, offset, length, position) { count += 1; return handle.read(buffer, offset, 1, position); },
      }),
    });
    const draft = { ...ws.changed, extensions: { text: 'a'.repeat(1500) } };
    const result = await save(ws, operations, { draft });
    assert.equal(result.code, mode === 'write' ? 'WRITE_FAILED' : 'STAGE_READBACK_FAILED');
    assert.equal(count, mode === 'write' ? 1024 : 1023); // Readback reserves the final EOF probe.
    assert.equal(result.cleanup, 'removed');
  });
}

for (const [label, code, override] of [
  ['ENOSPC', 'WRITE_FAILED', () => ({ async write() { throw fileError('ENOSPC'); } })],
  ['stage sync failure', 'FILE_SYNC_FAILED', () => ({ async sync() { throw fileError('EIO'); } })],
  ['stage close failure', 'STAGE_CLOSE_UNCONFIRMED', (handle) => ({
    async close() { await handle.close(); throw fileError('EIO'); },
  })],
  ['incorrect readback bytes', 'STAGE_READBACK_FAILED', (handle) => ({
    async read(buffer, offset, length, position) {
      const result = await handle.read(buffer, offset, length, position);
      if (result.bytesRead > 0) buffer[offset] ^= 0xff;
      return result;
    },
  })],
]) {
  test(`persistence treats ${label} as a pre-replacement failure`, testOptions, async (t) => {
    const ws = await workspace(t);
    const before = await readFile(ws.destination);
    const { operations, calls } = await controlledHost(ws, { stageHandle: (handle) => wrap(handle, override(handle)) });
    const result = await save(ws, operations);
    assert.equal(result.status, 'failed-before-replacement');
    assert.equal(result.code, code);
    assert.equal(result.cleanup, 'removed');
    assert.equal(result.closeUnconfirmed, label === 'stage close failure');
    if (label === 'ENOSPC') assert.equal(result.ioCode, 'ENOSPC');
    assert.equal(calls.renames.length, 0);
    assert.deepEqual(await readFile(ws.destination), before);
  });
}

test('persistence skips unlink when the acquired stage identity cannot be established', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws, {
    randomName: () => name(1),
    stageHandle: (handle) => wrap(handle, { async stat() { throw fileError('EIO'); } }),
  });
  const result = await operations.stageWorkspaceSave((await plan(ws)).plan);
  assert.equal(result.code, 'STAGE_IDENTITY_UNCERTAIN');
  assert.equal(result.cleanup, 'ownership-uncertain');
  assert.equal(calls.unlinks.length, 0);
  assert.equal((await lstat(ws.stagePath)).size, 0);
});

test('persistence cleans its stage on cancellation before rename', testOptions, async (t) => {
  const ws = await workspace(t);
  const controller = new AbortController();
  const { operations, calls } = await controlledHost(ws);
  const prepared = await stage(operations, await plan(ws, { signal: controller.signal }));
  controller.abort();
  const result = await operations.replacePreparedWorkspaceFile(prepared);
  assert.equal(result.status, 'aborted');
  assert.equal(result.cleanup, 'removed');
  assert.deepEqual(calls.renames, []);
  await assertNoStage(ws);
});

test('persistence reports a rejected rename with intact observed bytes and never retries', testOptions, async (t) => {
  const ws = await workspace(t);
  const before = await readFile(ws.destination);
  const controller = new AbortController();
  const { operations, calls } = await controlledHost(ws, {
    async rename() { controller.abort(); throw fileError('EPERM'); },
  });
  const result = await save(ws, operations, { signal: controller.signal });
  assert.equal(result.status, 'rename-rejected-observed-intact');
  assert.equal(result.cancellationRequestedAfterDispatch, true);
  assert.equal(result.cleanup, 'removed');
  assert.equal(calls.renames.length, 1);
  assert.deepEqual(await readFile(ws.destination), before);
  await assertNoStage(ws);
});

test('persistence preserves the rejected rename result and cleans the stage without an I/O code', testOptions, async (t) => {
  const ws = await workspace(t);
  const before = await readFile(ws.destination);
  let getterCalls = 0;
  const error = Object.defineProperty(new Error(), 'code', {
    get() { getterCalls += 1; throw new Error('unavailable'); },
  });
  const { operations, calls } = await controlledHost(ws, {
    async rename() { throw error; },
  });
  const result = await save(ws, operations);
  assert.equal(result.status, 'rename-rejected-observed-intact');
  assert.equal(result.ioCode, undefined);
  assert.equal(result.cleanup, 'removed');
  assert.equal(getterCalls, 0);
  assert.equal(calls.renames.length, 1);
  assert.deepEqual(calls.unlinks, calls.opens);
  assert.deepEqual(await readFile(ws.destination), before);
  await assertNoStage(ws);
});

test('persistence returns indeterminate after a rename error with conflicting observations', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws, {
    async rename(from, to) { await rename(from, to); throw fileError('EIO'); },
  });
  const result = await save(ws, operations);
  assert.equal(result.status, 'indeterminate');
  assert.equal(result.cleanup, 'missing');
  assert.equal(calls.renames.length, 1);
  assert.equal(await readFile(ws.destination, 'utf8'), storage.serializeCanonicalJson(ws.changed).text);
});

test('persistence preserves confirmed replacement after verification failure and never unlinks a reused pathname', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws, {
    randomName: () => name(1),
    async rename(from, to) {
      await rename(from, to);
      await writeFile(from, 'unrelated reused entry');
      await writeFile(to, '{}');
    },
  });
  const result = await save(ws, operations);
  assert.equal(result.status, 'replaced-with-warning');
  assert.deepEqual(result.warnings, ['DESTINATION_VERIFICATION_FAILED']);
  assert.equal(result.destinationVerified, false);
  assert.deepEqual(result.verification, {
    status: 'failed', issues: ['DESTINATION_SAMPLE_FAILED', 'RELOAD_FAILED'], loadStatus: 'invalid',
  });
  assert.equal(result.cleanup, 'consumed');
  assert.equal(calls.unlinks.length, 0);
  assert.equal(await readFile(ws.stagePath, 'utf8'), 'unrelated reused entry');
});

test('persistence distinguishes directory sync failure from confirmed mutation', testOptions, async (t) => {
  const ws = await workspace(t);
  const controller = new AbortController();
  const { operations } = await controlledHost(ws, {
    directorySync: 'supported',
    async openDirectory(path) {
      return {
        async stat() { return lstat(path, { bigint: true }); },
        async sync() { controller.abort(); throw fileError('EIO'); },
        async close() {},
      };
    },
  });
  const result = await save(ws, operations, { signal: controller.signal });
  assert.equal(result.status, 'replaced-with-warning');
  assert.equal(result.directorySync, 'failed');
  assert.equal(result.destinationVerified, true);
  assert.equal(result.verification.status, 'verified');
  assert.equal(result.cancellationRequestedAfterDispatch, true);
  assert.deepEqual(result.warnings, ['DIRECTORY_SYNC_FAILED']);
});

test('persistence preserves completed directory sync when the directory close is unconfirmed', testOptions, async (t) => {
  const ws = await workspace(t);
  let syncs = 0;
  let closes = 0;
  const { operations } = await controlledHost(ws, {
    directorySync: 'supported',
    async openDirectory(path) {
      return {
        async stat() { return lstat(path, { bigint: true }); },
        async sync() { syncs += 1; },
        async close() { closes += 1; throw fileError('EIO'); },
      };
    },
  });
  const prepared = await stage(operations, await plan(ws));
  const result = await operations.replacePreparedWorkspaceFile(prepared);
  assert.equal(result.status, 'replaced-with-warning');
  assert.equal(result.directorySync, 'completed');
  assert.deepEqual(result.warnings, ['DIRECTORY_CLOSE_UNCONFIRMED']);
  assert.equal(syncs, 1);
  assert.equal(closes, 1);
});

test('persistence rechecks metadata eligibility at the final destination and rejects lost qualification', testOptions, async (t) => {
  const ws = await workspace(t);
  let qualifications = 0;
  let renames = 0;
  const operations = createReplacementPrimitives({
    qualify({ inspection: { canonical } }) {
      assert.equal(canonical, ws.destination);
      if (++qualifications > 1) return undefined;
      return {
        ordinaryMode: platform === 'win32' ? 'windows' : 'posix',
        directorySync: 'unavailable',
        inspectStage: (path) => path === ws.stagePath,
      };
    },
    randomName: () => name(1), openStage: open, openDirectory: open, unlink,
    async rename() { renames += 1; },
  });
  const prepared = await stage(operations, await plan(ws));
  const result = await operations.replacePreparedWorkspaceFile(prepared);
  assert.equal(result.code, 'UNSUPPORTED_METADATA');
  assert.equal(result.cleanup, 'removed');
  assert.equal(qualifications, 2);
  assert.equal(renames, 0);
});

test('persistence continues verification after cancellation and revocation during rename dispatch', testOptions, async (t) => {
  const ws = await workspace(t);
  const approval = await approve(ws);
  const controller = new AbortController();
  const { operations } = await controlledHost(ws, {
    async rename(from, to) { controller.abort(); writeAuthorization.revoke(approval.grant); await rename(from, to); },
  });
  const result = await save(ws, operations, { approval, signal: controller.signal });
  assert.equal(result.status, 'replacement-confirmed');
  assert.equal(result.cancellationRequestedAfterDispatch, true);
  assert.equal(result.destinationVerified, true);
  assert.equal(result.verification.status, 'verified');
  assert.equal(result.cleanup, 'consumed');
});

test('persistence reports unlink failure without obscuring the original write failure', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws, {
    randomName: () => name(1),
    async unlink() { throw fileError('EPERM'); },
    stageHandle: (handle) => wrap(handle, { async write() { throw fileError('ENOSPC'); } }),
  });
  const result = await save(ws, operations);
  assert.equal(result.code, 'WRITE_FAILED');
  assert.equal(result.ioCode, 'ENOSPC');
  assert.equal(result.cleanup, 'unlink-failed');
  assert.equal(calls.unlinks.length, 1);
  assert.equal((await lstat(ws.stagePath)).size, 0);
});

test('persistence refuses the read-only destination before stage open', { ...testOptions }, async (t) => {
  const ws = await workspace(t);
  await chmod(ws.destination, 0o400);
  // Restore access before suite cleanup, including on Windows.
  try {
    const { operations, calls } = await controlledHost(ws);
    const result = await operations.stageWorkspaceSave((await plan(ws)).plan);
    assert.equal(result.code, 'UNSUPPORTED_METADATA');
    assert.equal(calls.opens.length, 0);
  } finally {
    await chmod(ws.destination, 0o600);
  }
});

for (const [target, digest, edit] of [
  [catalog, '213ab2a8d2d2ca9dd32b882233a6f01719ff94f4b9227131a9f9759f01558f85',
    (value) => { value.rules[0].response.body.priceMinor = 1399; }],
  [scenarioTarget, '69ffaa48df6f20fa53ec995f4d4a1df47b5a55fbef7418e1a68060f4371c4956',
    (value) => { value.steps[0].request.timeoutMs = 2100; }],
  [manifestTarget, '38034efee5aa1e498425f50c9d34f30bb163596f2fa05d9e8da67095f90990c0',
    (value) => { value.services.reverse(); }],
]) {
  test(`integrated checkout ${target.kind} save publishes a verified immutable snapshot`, testOptions, async (t) => {
    const ws = await workspace(t);
    const previous = await snapshot(ws);
    const path = target.path ?? 'studio.json';
    const unchangedPaths = [...previous.sources.map((source) => source.path), 'contracts/catalog.openapi.yaml']
      .filter((entry) => entry !== path);
    const unchanged = await Promise.all(unchangedPaths.map(async (entry) => [entry, await readFile(join(ws.path, entry))]));
    const original = JSON.parse(await readFile(join(ws.path, path), 'utf8'));
    const draft = structuredClone(original);
    edit(draft);
    const { operations, calls } = await controlledHost(ws, {}, path);
    const result = await save(ws, operations, { target, draft, useBase: true });
    assert.equal(result.status, 'replacement-confirmed');
    assert.equal(result.verification.status, 'verified');
    const after = result.verification.snapshot;
    // Independent Python json/struct/hashlib framing of each explicit change.
    assert.equal(after.revision, digest);
    assert.equal((await snapshot(ws)).revision, digest);
    assert.equal(previous.revision, '42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed');
    assert.equal(calls.renames.length, 1);
    assert.deepEqual(calls.unlinks, []);
    assert.equal(await readFile(join(ws.path, path), 'utf8'), storage.serializeCanonicalJson(draft).text);
    for (const [entry, bytes] of unchanged) assert.deepEqual(await readFile(join(ws.path, entry)), bytes, entry);
    assert.ok(Object.isFrozen(after) && Object.isFrozen(after.manifest));
    const select = (value) => {
      if (target.kind === 'service') return value.getService(target.id);
      if (target.kind === 'scenario') return value.getScenario(target.id);
      return value.manifest;
    };
    assert.equal(JSON.stringify(select(previous)), JSON.stringify(original));
    assert.equal(storage.serializeCanonicalJson(select(after)).text, storage.serializeCanonicalJson(draft).text);
    assert.throws(() => { select(after).name = 'forbidden'; }, TypeError);
    if (target.kind === 'manifest') {
      assert.deepEqual(after.services.map(({ id }) => id), ['payments', 'catalog']);
      assert.equal(after.getScenario(scenarioTarget.id), after.scenarios[0]);
      assert.deepEqual(after.sources.slice(1, 3), [
        { kind: 'service', index: 0, path: paymentsPath }, { kind: 'service', index: 1, path: catalogPath },
      ]);
    }
  });
}

test('integrated checkout normalizes unequal bytes once, then preserves exact canonical identity', testOptions, async (t) => {
  const ws = await workspace(t);
  const revision = (await snapshot(ws)).revision;
  const canonical = storage.serializeCanonicalJson(ws.original).text;
  await writeFile(ws.destination, JSON.stringify(ws.original));
  const before = await lstat(ws.destination, { bigint: true });
  const initial = await controlledHost(ws);
  const normalized = await save(ws, initial.operations, { draft: ws.original });
  assert.equal(normalized.status, 'replacement-confirmed');
  assert.equal(normalized.verification.snapshot.revision, revision);
  assert.equal(await readFile(ws.destination, 'utf8'), canonical);
  const after = await lstat(ws.destination, { bigint: true });
  assert.notEqual(after.ino, before.ino);
  const repeat = await controlledHost(ws, {
    directorySync: 'supported',
    async openDirectory() { assert.fail('Exact-byte no-change must not synchronize a directory'); },
  });
  const approval = await approve(ws);
  assert.deepEqual(await save(ws, repeat.operations, { draft: ws.original, approval }), {
    status: 'unchanged', revision, cleanup: 'not-created',
  });
  assert.equal((await save(ws, repeat.operations, { draft: ws.original, approval })).code, 'WRITE_NOT_AUTHORIZED');
  const final = await lstat(ws.destination, { bigint: true });
  for (const field of ['dev', 'ino', 'mode', 'nlink', 'ctimeNs', 'mtimeNs']) assert.equal(final[field], after[field], field);
  assert.deepEqual(repeat.calls, { names: [], opens: [], renames: [], unlinks: [] });
  await assertNoStage(ws);
});

for (const [label, change, expected] of [
  ['selected formatting', async (ws, to) => writeFile(to, JSON.stringify(ws.changed)),
    ['DESTINATION_SAMPLE_FAILED', 'SELECTED_BYTES_MISMATCH']],
  ['selected identity', async (ws, to) => {
    await rename(to, join(ws.parent, 'previous-stage'));
    await writeFile(to, storage.serializeCanonicalJson(ws.changed).text);
  }, ['DESTINATION_SAMPLE_FAILED', 'REPLACEMENT_IDENTITY_MISMATCH']],
  ['unchanged definition formatting', async (ws) => {
    const path = join(ws.path, paymentsPath);
    await writeFile(path, JSON.stringify(JSON.parse(await readFile(path, 'utf8'))));
  }, ['UNCHANGED_SOURCE_MISMATCH']],
  ['fixture representation', async (ws) => {
    const path = join(ws.path, fixturePath);
    await writeFile(path, JSON.stringify(JSON.parse(await readFile(path, 'utf8'))));
  }, ['REVISION_MISMATCH', 'UNCHANGED_SOURCE_MISMATCH']],
]) {
  test(`integrated save retains confirmed mutation after ${label} drifts`, testOptions, async (t) => {
    const ws = await workspace(t);
    const { operations, calls } = await controlledHost(ws, {
      async rename(from, to) { await rename(from, to); await change(ws, to); },
    });
    const result = await save(ws, operations);
    assert.equal(result.status, 'replaced-with-warning');
    assert.equal(result.cleanup, 'consumed');
    assert.deepEqual(result.verification, { status: 'failed', issues: expected });
    assert.equal(calls.renames.length, 1);
    assert.deepEqual(calls.unlinks, []);
    await assertNoStage(ws);
  });
}

test('integrated save aborts and cleans up when cancellation arrives at stage synchronization', testOptions, async (t) => {
  const ws = await workspace(t);
  const controller = new AbortController();
  const { operations, calls } = await controlledHost(ws, {
    stageHandle: (handle) => wrap(handle, {
      async sync() { await handle.sync(); controller.abort(); },
    }),
  });
  const approval = await approve(ws);
  const before = await readFile(ws.destination);
  const result = await save(ws, operations, { signal: controller.signal, approval });
  assert.equal(result.status, 'aborted');
  assert.equal(result.cleanup, 'removed');
  assert.deepEqual(calls.renames, []);
  assert.deepEqual(await readFile(ws.destination), before);
  assert.equal((await save(ws, operations, { approval })).code, 'WRITE_NOT_AUTHORIZED');
});

test('integrated save detects a source change after stage close and before dispatch', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws, {
    stageHandle: (handle) => wrap(handle, {
      async close() {
        await handle.close();
        const path = join(ws.path, paymentsPath);
        await writeFile(path, Buffer.concat([await readFile(path), Buffer.from(' ')]));
      },
    }),
  });
  const prior = await readFile(ws.destination);
  const result = await save(ws, operations);
  assert.equal(result.code, 'SOURCE_CHANGED');
  assert.equal(result.cleanup, 'removed');
  assert.deepEqual(calls.renames, []);
  assert.deepEqual(await readFile(ws.destination), prior);
});

test('integrated save consumes malformed, invalid, expired or revoked attempts before staging', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws);
  let now = 0;
  const authority = createWriteAuthorization(() => now);
  const execute = createWorkspaceSaver(authority, operations);
  const draft = { target: catalog, jsonText: JSON.stringify(ws.changed) };
  assert.equal((await execute(ws.token, {}, draft)).code, 'WRITE_NOT_AUTHORIZED');
  for (const [input, mutate, code] of [
    [undefined, () => {}, 'WRITE_NOT_AUTHORIZED'],
    [{ ...draft, target: payments }, () => {}, 'WRITE_NOT_AUTHORIZED'],
    [{ ...draft, jsonText: '{' }, () => {}, 'INVALID_DRAFT'],
    [{ ...draft, jsonText: JSON.stringify({ ...ws.changed, schemaVersion: 2 }) }, () => {}, 'UNSUPPORTED_VERSION'],
    [{ ...draft, jsonText: JSON.stringify({ ...ws.changed, rules: [] }) }, () => {}, 'IDENTITY_CHANGED'],
    [draft, () => { now += 300_000; }, 'WRITE_NOT_AUTHORIZED'],
    [draft, (grant) => authority.revoke(grant), 'WRITE_NOT_AUTHORIZED'],
  ]) {
    const { grant } = await approve(ws, catalog, authority);
    mutate(grant);
    assert.equal((await execute(ws.token, grant, input)).code, code);
    assert.equal((await execute(ws.token, grant, draft)).code, 'WRITE_NOT_AUTHORIZED');
  }
  const scenario = (await snapshot(ws)).getScenario(scenarioTarget.id);
  const incomplete = structuredClone(scenario);
  incomplete.steps[0].request.serviceId = 'absent';
  const result = await save(ws, operations, { target: scenarioTarget, draft: incomplete, authority });
  assert.equal(result.code, 'PROPOSED_WORKSPACE_INVALID');
  assert.deepEqual(calls, { names: [], opens: [], renames: [], unlinks: [] });
});

test('integrated save rejects non-data request fields and consumes each grant before staging', testOptions, async (t) => {
  const ws = await workspace(t);
  const before = await readFile(ws.destination);
  const { operations, calls } = await controlledHost(ws);
  const execute = createWorkspaceSaver(writeAuthorization, operations);
  const draft = { target: catalog, jsonText: JSON.stringify(ws.changed) };
  let getterCalls = 0;
  const accessor = (source, key) => Object.defineProperty({ ...source }, key, {
    enumerable: true,
    get() { getterCalls += 1; return source[key]; },
  });
  for (const [label, input, code] of [
    ['null envelope', null, 'WRITE_NOT_AUTHORIZED'],
    ['primitive envelope', 'draft', 'WRITE_NOT_AUTHORIZED'],
    ['missing target', { jsonText: draft.jsonText }, 'WRITE_NOT_AUTHORIZED'],
    ['inherited fields', Object.create(draft), 'WRITE_NOT_AUTHORIZED'],
    ['array envelope', Object.assign([], draft), 'WRITE_NOT_AUTHORIZED'],
    ['target getter', accessor(draft, 'target'), 'WRITE_NOT_AUTHORIZED'],
    ['hidden target', Object.defineProperty({ jsonText: draft.jsonText }, 'target', { value: catalog }), 'WRITE_NOT_AUTHORIZED'],
    ['inherited target fields', { ...draft, target: Object.create(catalog) }, 'WRITE_NOT_AUTHORIZED'],
    ...['kind', 'id', 'path'].map((key) => [`target ${key} getter`, { ...draft, target: accessor(catalog, key) }, 'WRITE_NOT_AUTHORIZED']),
    ['missing text', { target: catalog }, 'INVALID_DRAFT'],
    ['text getter', accessor(draft, 'jsonText'), 'INVALID_DRAFT'],
    ['edit-base getter', accessor(draft, 'editBase'), 'INVALID_DRAFT'],
  ]) {
    const { grant } = await approve(ws);
    assert.deepEqual(await execute(ws.token, grant, input), {
      status: 'rejected', code, diagnostics: [], truncated: false, cleanup: 'not-created',
    }, label);
    assert.equal((await execute(ws.token, grant, draft)).code, 'WRITE_NOT_AUTHORIZED', label);
  }
  assert.equal(getterCalls, 0);
  assert.deepEqual(calls, { names: [], opens: [], renames: [], unlinks: [] });
  assert.deepEqual(await readFile(ws.destination), before);
  await assertNoStage(ws);
});

test('integrated save consumes the grant before any request reflection', testOptions, async (t) => {
  const ws = await workspace(t);
  const { operations, calls } = await controlledHost(ws);
  const execute = createWorkspaceSaver(writeAuthorization, operations);
  const draft = { target: catalog, jsonText: JSON.stringify(ws.changed) };
  const { grant } = await approve(ws);
  let nested;
  const unavailable = new Proxy(draft, {
    getPrototypeOf() {
      nested = execute(ws.token, grant, draft);
      throw new Error('unavailable');
    },
  });
  assert.deepEqual(await execute(ws.token, grant, unavailable), {
    status: 'rejected', code: 'WRITE_NOT_AUTHORIZED', diagnostics: [], truncated: false, cleanup: 'not-created',
  });
  assert.ok(nested, 'Request reflection should have attempted a reentrant save');
  assert.equal((await nested).code, 'WRITE_NOT_AUTHORIZED');
  assert.deepEqual(calls, { names: [], opens: [], renames: [], unlinks: [] });

  const fresh = await approve(ws);
  const plainDraft = Object.assign(Object.create(null), draft, {
    target: Object.assign(Object.create(null), catalog), editBase: fresh.editBase,
  });
  const saved = await execute(ws.token, fresh.grant, plainDraft);
  assert.equal(saved.status, 'replacement-confirmed');
  assert.equal(saved.verification.status, 'verified');
  assert.equal(calls.renames.length, 1);
  assert.equal(await readFile(ws.destination, 'utf8'), storage.serializeCanonicalJson(ws.changed).text);
  assert.equal((await execute(ws.token, fresh.grant, draft)).code, 'WRITE_NOT_AUTHORIZED');
  await assertNoStage(ws);
});

test('integrated save admits exactly one concurrent caller and default metadata eligibility refuses replacement', testOptions, async (t) => {
  const ws = await workspace(t);
  const refused = await save(ws);
  assert.equal(refused.code, 'UNSUPPORTED_METADATA');
  assert.equal(refused.cleanup, 'not-created');
  const { operations, calls } = await controlledHost(ws);
  const approval = await approve(ws);
  const results = await Promise.all([save(ws, operations, { approval }), save(ws, operations, { approval })]);
  assert.equal(results[0].verification.status, 'verified');
  assert.equal(results[1].code, 'WRITE_NOT_AUTHORIZED');
  assert.equal(calls.renames.length, 1);
  await assertNoStage(ws);
});

test('integrated save bounds stage-open diagnostics and preserves the original destination on permission failures', testOptions, async (t) => {
  const ws = await workspace(t);
  const before = await readFile(ws.destination);
  for (const code of ['EACCES', 'E' + 'A'.repeat(100)]) {
    const { operations, calls } = await controlledHost(ws, {
      async openStage() { throw fileError(code); },
    });
    const result = await save(ws, operations);
    assert.equal(result.code, 'STAGE_CREATE_FAILED');
    assert.equal(result.ioCode, code === 'EACCES' ? code : undefined);
    assert.equal(result.cleanup, 'not-created');
    assert.deepEqual(calls.renames, []);
  }
  assert.deepEqual(await readFile(ws.destination), before);
  await assertNoStage(ws);
});

test('integrated save accepts 5 MiB selected and 32 MiB aggregate exactly and rejects either one byte over',
  { timeout: 90_000 }, async (t) => {
    const ws = await workspace(t);
    const perFile = 5_242_880;
    const perWorkspace = 33_554_432;
    const fixtures = Array.from({ length: 6 }, (_, index) => `fixtures/boundary-${index}.json`);
    const manifest = { schemaVersion: 1, id: manifestTarget.id, name: 'Synthetic', services: [catalogPath], scenarios: [], fixtures };
    const manifestBytes = Buffer.from(JSON.stringify(manifest));
    await writeFile(join(ws.path, 'studio.json'), manifestBytes);
    const draft = { ...ws.original, extensions: { data: Array(5).fill('') } };
    const required = perFile - storage.serializeCanonicalJson(draft).byteLength;
    for (let index = 0; index < 5; index += 1) {
      draft.extensions.data[index] = 'a'.repeat(Math.floor(required / 5) + Number(index < required % 5));
    }
    assert.equal(storage.serializeCanonicalJson(draft).byteLength, perFile);
    const filler = Buffer.alloc(perFile, 0x20);
    filler[0] = 0x30;
    await Promise.all(fixtures.slice(0, -1).map((path) => writeFile(join(ws.path, path), filler)));
    const tailBytes = perWorkspace - manifestBytes.length - 6 * perFile;
    const tail = join(ws.path, fixtures.at(-1));
    await writeFile(tail, filler.subarray(0, tailBytes + 1));
    const { operations, calls } = await controlledHost(ws);
    draft.extensions.data[0] += 'a';
    assert.equal(storage.serializeCanonicalJson(draft).diagnostics[0].code, 'CANONICAL_OUTPUT_LIMIT_EXCEEDED');
    assert.equal((await save(ws, operations, { draft })).code, 'CANONICAL_LIMIT');
    draft.extensions.data[0] = draft.extensions.data[0].slice(0, -1);
    const rejected = await save(ws, operations, { draft });
    assert.equal(rejected.diagnostics[0].resource, 'raw-bytes');
    assert.deepEqual(calls, { names: [], opens: [], renames: [], unlinks: [] });
    await writeFile(tail, filler.subarray(0, tailBytes));
    const result = await save(ws, operations, { draft });
    assert.equal(result.verification.status, 'verified');
    assert.equal(calls.renames.length, 1);
    assert.equal((await lstat(ws.destination)).size, perFile);
    const observedSizes = await Promise.all(['studio.json', catalogPath, ...fixtures].map(async (path) =>
      (await lstat(join(ws.path, path))).size));
    assert.equal(observedSizes.reduce((sum, size) => sum + size, 0), perWorkspace);
  });

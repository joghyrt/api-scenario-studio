import assert from 'node:assert/strict';
import { cp, mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as storage from '@api-scenario-studio/storage';
import { replacementPrimitives } from '../../packages/storage/dist/fs/replacement.js';
import { createEditorManager } from '../../packages/storage/dist/persistence/editor.js';
import { createWriterRegistry } from '../../packages/storage/dist/persistence/writer-coordinator.js';
import {
  catalog, controlledHost, fixturePath, manifestTarget, payments, paymentsPath, rootToken, scenarioTarget, workspace, wrap,
} from './storage-persistence-cases.mjs';
import { controlledMarker, localState } from './storage-writer-fixtures.mjs';

const options = { timeout: 15_000 };
const day = 86_400_000;
const minute = 60_000;

async function setup(t, overrides = {}, beforeHost = async () => {}) {
  const ws = await workspace(t);
  await beforeHost(ws);
  await mkdir(join(ws.path, localState), { mode: 0o700 });
  const host = await controlledHost(ws, overrides);
  const marker = await controlledMarker(ws.path);
  let time = 0;
  const clock = () => time;
  const manager = createEditorManager(clock, host.operations, marker.acquire, createWriterRegistry(clock));
  assert.equal(manager.bind(ws.token), true);
  return { ws, manager, calls: host.calls, at(value) { time = value; } };
}

async function opening(manager, target = catalog) {
  const result = await manager.open(target);
  assert.equal(result.status, 'opened');
  return result;
}

async function authorization(manager, opened, generation) {
  const result = await manager.authorizeSave(opened.session, generation, () => true);
  assert.equal(result.status, 'authorized');
  return result.consent;
}

function submission(opened, generation, changes = {}) {
  return { generation, expectedRevision: opened.revision, editBase: opened.editBase, ...changes };
}

async function save(manager, opened, text, { request, signal } = {}) {
  const generation = manager.edit(opened.session, text);
  assert.ok(generation);
  const grant = await authorization(manager, opened, generation);
  const result = await manager.save(opened.session, grant, request?.(generation) ?? submission(opened, generation), { signal });
  assert.equal(result.status, 'settled');
  return result.receipt;
}

function noStage(calls) {
  assert.deepEqual(calls, { names: [], opens: [], renames: [], unlinks: [] });
}

test('editor opens immutable admitted definitions and exact text through one accepted read-only acquisition', options, async (t) => {
  const { ws, manager, calls } = await setup(t);
  for (const [target, path] of [[catalog, catalog.path], [scenarioTarget, scenarioTarget.path], [manifestTarget, 'studio.json']]) {
    const opened = await opening(manager, target);
    assert.equal(opened.text, await readFile(join(ws.path, path), 'utf8'));
    assert.deepEqual(JSON.parse(JSON.stringify(opened.definition)), JSON.parse(opened.text));
    assert.ok(Object.isFrozen(opened.definition));
    assert.match(opened.revision, /^[0-9a-f]{64}$/);
  }
  assert.equal((await manager.open({ ...catalog, id: 'foreign' })).status, 'target-changed');
  const signal = AbortSignal.abort();
  assert.equal((await manager.open(payments, { signal })).status, 'aborted');
  noStage(calls);
});

test('editor approval expires independently and fresh approval preserves original opening evidence', options, async (t) => {
  const { ws, manager, calls, at } = await setup(t);
  const opened = await opening(manager);
  const generation = manager.edit(opened.session, JSON.stringify(ws.changed));
  const first = await authorization(manager, opened, generation);
  at(30_000);
  const expiredGrant = await manager.save(opened.session, first, submission(opened, generation));
  assert.equal(expiredGrant.receipt.code, 'CONSENT_EXPIRED');
  await writeFile(ws.destination, opened.text + '\n');
  const fresh = await authorization(manager, opened, generation);
  const conflict = await manager.save(opened.session, fresh, submission(opened, generation));
  assert.equal(conflict.receipt.code, 'SELECTED_BYTES_CHANGED');
  assert.equal(manager.draft(opened.session).text, JSON.stringify(ws.changed));
  assert.equal((await manager.authorizeSave(opened.session, generation, () => true)).code, 'UNRELATED_EDIT_BASE');
  noStage(calls);
});

test('editor edit bases expire at exactly one monotonic day even under a fresh write grant', options, async (t) => {
  const { ws, manager, calls, at } = await setup(t);
  const opened = await opening(manager);
  const generation = manager.edit(opened.session, JSON.stringify(ws.changed));
  at(day - 1);
  const grant = await authorization(manager, opened, generation);
  at(day);
  const result = await manager.save(opened.session, grant, submission(opened, generation));
  assert.equal(result.receipt.code, 'EDIT_BASE_EXPIRED');
  assert.equal(manager.draft(opened.session).generation, generation);
  noStage(calls);
});

test('editor base cannot be forged, shared with the same target, or reused for another target', options, async (t) => {
  const { ws, manager, calls } = await setup(t);
  const opened = await opening(manager);
  const sameTarget = await opening(manager);
  const wrongTarget = await opening(manager, payments);
  for (const base of [{ ...opened.editBase }, sameTarget.editBase, wrongTarget.editBase]) {
    const result = await save(manager, opened, JSON.stringify(ws.changed), {
      request: (generation) => submission(opened, generation, { editBase: base }),
    });
    assert.equal(result.code, 'UNRELATED_EDIT_BASE');
  }
  const generation = manager.edit(opened.session, opened.text);
  const grant = await authorization(manager, opened, generation);
  assert.equal((await manager.save(sameTarget.session, grant, submission(opened, generation))).code, 'WRITE_NOT_AUTHORIZED');
  noStage(calls);
});

test('editor closes a session and workspace while retaining detached drafts until discard', options, async (t) => {
  const { manager, ws, calls } = await setup(t);
  const first = await opening(manager);
  const second = await opening(manager);
  const generation = manager.edit(first.session, 'first draft');
  manager.edit(second.session, 'second draft');
  const grant = await authorization(manager, first, generation);
  manager.close(first.session);
  assert.equal((await manager.save(first.session, grant, submission(first, generation))).code, 'EDITOR_CLOSED');
  assert.equal(manager.draft(first.session).text, 'first draft');
  manager.closeWorkspace();
  assert.equal((await manager.open(catalog)).status, 'closed');
  assert.equal(manager.draft(second.session).text, 'second draft');
  assert.equal(manager.edit(second.session, 'new text'), undefined);
  assert.equal(manager.bind(await rootToken(ws.path)), true);
  const reopened = await opening(manager);
  const result = await save(manager, reopened, reopened.text, {
    request: (current) => submission(reopened, current, { editBase: second.editBase }),
  });
  assert.equal(result.code, 'UNRELATED_EDIT_BASE');
  manager.discard(second.session);
  assert.equal(manager.draft(second.session), undefined);
  noStage(calls);
});

test('editor invalidates the authorized root when the workspace directory is replaced', options, async (t) => {
  const { manager, ws, calls } = await setup(t);
  const opened = await opening(manager);
  const generation = manager.edit(opened.session, JSON.stringify(ws.changed));
  const grant = await authorization(manager, opened, generation);
  const previous = join(ws.parent, 'previous');
  await rename(ws.path, previous);
  await cp(previous, ws.path, { recursive: true });
  const result = await manager.save(opened.session, grant, submission(opened, generation));
  assert.equal(result.receipt.code, 'ROOT_CHANGED');
  assert.equal((await manager.refresh()).status, 'root-changed');
  assert.equal(manager.draft(opened.session).generation, generation);
  noStage(calls);
});

for (const [label, build, code] of [
  ['missing revision', (opened, generation) => ({ generation, editBase: opened.editBase }), 'MISSING_EXPECTED_REVISION'],
  ['missing base', (opened, generation) => ({ generation, expectedRevision: opened.revision }), 'MISSING_EDIT_BASE'],
  ['malformed revision', (opened, generation) => submission(opened, generation, { expectedRevision: '0'.repeat(64) + '\n' }), 'INVALID_EXPECTED_REVISION'],
  ['unrelated revision', (opened, generation) => submission(opened, generation, { expectedRevision: '0'.repeat(64) }), 'OPENING_REVISION_MISMATCH'],
  ['accessor revision', (opened, generation) => ({ generation, editBase: opened.editBase,
    get expectedRevision() { throw new Error('Revision accessor ran.'); } }), 'INVALID_EXPECTED_REVISION'],
  ['wrong generation', (opened) => submission(opened, {}), 'INVALID_SUBMISSION'],
]) {
  test(`editor rejects ${label} before staging, including an exact-byte no-change draft`, options, async (t) => {
    const { manager, calls } = await setup(t, {}, async (ws) => {
      await writeFile(ws.destination, storage.serializeCanonicalJson(ws.original).text);
    });
    const opened = await opening(manager);
    const receipt = await save(manager, opened, opened.text, { request: (generation) => build(opened, generation) });
    assert.equal(receipt.code, code);
    assert.equal(receipt.cleanup, 'not-created');
    assert.equal(manager.draft(opened.session).dirty, true);
    noStage(calls);
  });
}

test('editor consumes consent before any request reflection and rejects reentry', options, async (t) => {
  const { manager, calls } = await setup(t);
  const opened = await opening(manager);
  const generation = manager.edit(opened.session, opened.text);
  const grant = await authorization(manager, opened, generation);
  const request = submission(opened, generation);
  let reentrant;
  const wrapped = new Proxy(request, {
    getPrototypeOf() {
      reentrant = manager.save(opened.session, grant, request);
      throw new Error('Untrusted reflection failure');
    },
  });
  const result = await manager.save(opened.session, grant, wrapped);
  assert.equal(result.receipt.code, 'INVALID_SUBMISSION');
  assert.equal((await reentrant).code, 'WRITE_NOT_AUTHORIZED');
  assert.equal((await manager.save(opened.session, grant, request)).code, 'WRITE_NOT_AUTHORIZED');
  noStage(calls);
});

for (const [label, change, code] of [
  ['selected logical content', async ({ ws }) => writeFile(ws.destination, JSON.stringify({ ...ws.original, name: 'External catalog' })), 'STALE_REVISION'],
  ['fixture representation', async ({ ws }) => {
    const path = join(ws.path, fixturePath);
    await writeFile(path, (await readFile(path, 'utf8')) + '\n');
  }, 'STALE_REVISION'],
  ['invalid definition', async ({ ws }) => writeFile(join(ws.path, paymentsPath), '{ INVALID PRIVATE CONTENT'), 'CURRENT_WORKSPACE_INVALID'],
  ['incompatible definition', async ({ ws }) => {
    const path = join(ws.path, paymentsPath);
    const definition = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...definition, schemaVersion: 2 }));
  }, 'UNSUPPORTED_VERSION'],
]) {
  test(`editor gives current ${label} conflict precedence over invalid draft contents`, options, async (t) => {
    const environment = await setup(t);
    const { manager, ws, calls } = environment;
    const opened = await opening(manager);
    await change(environment);
    const receipt = await save(manager, opened, '{ malformed proposal');
    assert.equal(receipt.code, code);
    assert.equal(receipt.cleanup, 'not-created');
    assert.doesNotMatch(JSON.stringify(receipt), /PRIVATE CONTENT|malformed proposal/);
    assert.equal(JSON.stringify(receipt).includes(ws.path), false);
    assert.equal(manager.draft(opened.session).text, '{ malformed proposal');
    noStage(calls);
  });
}

test('editor recognizes an admitted target moved to a different logical path before comparing the revision', options, async (t) => {
  const { manager, ws, calls } = await setup(t);
  const opened = await opening(manager);
  const moved = 'services/moved.json';
  await rename(ws.destination, join(ws.path, moved));
  const manifestPath = join(ws.path, 'studio.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.services = manifest.services.map((path) => path === catalog.path ? moved : path);
  await writeFile(manifestPath, JSON.stringify(manifest));
  assert.equal((await save(manager, opened, opened.text)).code, 'TARGET_CHANGED');
  noStage(calls);
});

test('editor admits pre-acquisition formatting of a nonselected definition and preserves its bytes', options, async (t) => {
  const { manager, ws, calls } = await setup(t);
  const opened = await opening(manager);
  const path = join(ws.path, paymentsPath);
  const formatted = (await readFile(path, 'utf8')) + '\n';
  await writeFile(path, formatted);
  const receipt = await save(manager, opened, JSON.stringify(ws.changed));
  assert.equal(receipt.status, 'replacement-confirmed');
  assert.equal(receipt.change, 'logical');
  assert.equal(calls.renames.length, 1);
  assert.equal(await readFile(path, 'utf8'), formatted);
  assert.equal(JSON.parse(await readFile(ws.destination, 'utf8')).name, ws.changed.name);
});

test('editor accepts identical-byte replacement before fresh planning only as content equality', options, async (t) => {
  const { manager, ws, calls } = await setup(t, {}, async (ws) => {
    await writeFile(ws.destination, storage.serializeCanonicalJson(ws.original).text);
  });
  const opened = await opening(manager);
  await rename(ws.destination, join(ws.parent, 'old-catalog.json'));
  await writeFile(ws.destination, opened.text);
  const receipt = await save(manager, opened, opened.text);
  assert.equal(receipt.status, 'unchanged');
  const renewal = await manager.acknowledge(opened.session, receipt.operation);
  assert.equal(renewal.status, 'acknowledged');
  assert.notEqual(renewal.editBase, opened.editBase);
  const renewed = { ...opened, ...renewal };
  const changed = await save(manager, renewed, JSON.stringify(ws.changed));
  assert.equal(changed.code, 'UNSUPPORTED_METADATA', 'The test host only qualifies the original inode.');
  noStage(calls);
});

test('editor classifies observable drift after planning and preserves both the draft and external changes', options, async (t) => {
  const environment = await setup(t, {
    stageHandle(handle) {
      return wrap(handle, {
        async sync() {
          await handle.sync();
          const path = join(environment.ws.path, paymentsPath);
          await writeFile(path, (await readFile(path, 'utf8')) + '\n');
        },
      });
    },
  });
  const { manager, ws, calls } = environment;
  const opened = await opening(manager);
  const text = JSON.stringify(ws.changed);
  const receipt = await save(manager, opened, text);
  assert.equal(receipt.code, 'SOURCE_CHANGED');
  assert.equal(receipt.cleanup, 'removed');
  assert.deepEqual(calls.renames, []);
  assert.equal(await readFile(ws.destination, 'utf8'), opened.text);
  assert.equal(manager.draft(opened.session).text, text);
});

test('editor checks base expiration again after staging and before rename dispatch', options, async (t) => {
  const environment = await setup(t, {
    stageHandle(handle) {
      return wrap(handle, { async sync() { await handle.sync(); environment.at(day); } });
    },
  });
  const { manager, ws, calls, at } = environment;
  const opened = await opening(manager);
  at(day - 1);
  const receipt = await save(manager, opened, JSON.stringify(ws.changed));
  assert.equal(receipt.code, 'EDIT_BASE_EXPIRED');
  assert.equal(receipt.cleanup, 'removed');
  assert.deepEqual(calls.renames, []);
});

test('editor acknowledges a verified generation, renews its base and preserves newer in-flight edits', options, async (t) => {
  const openedStage = Promise.withResolvers();
  const allowStage = Promise.withResolvers();
  t.after(() => allowStage.resolve());
  const { manager, ws, calls } = await setup(t, {
    async openStage(...args) {
      openedStage.resolve();
      await allowStage.promise;
      return open(...args);
    },
  });
  const opened = await opening(manager);
  const other = await opening(manager, payments);
  const otherGeneration = manager.edit(other.session, other.text);
  const otherGrant = await authorization(manager, other, otherGeneration);
  const submitted = JSON.stringify(ws.changed);
  const older = manager.edit(opened.session, submitted);
  const grant = await manager.authorizeSave(opened.session, older, (selection, draft) => {
    assert.deepEqual(selection.target, catalog);
    assert.equal(draft.generation, older);
    assert.equal(draft.text, submitted);
    assert.ok(Object.isFrozen(draft));
    return true;
  });
  assert.equal(grant.status, 'authorized');
  const saving = manager.save(opened.session, grant.consent, submission(opened, older));
  await Promise.race([openedStage.promise, saving.then(() => assert.fail('Save settled before staging.'))]);
  const newer = manager.edit(opened.session, 'newer draft');
  assert.equal((await manager.refresh()).status, 'busy');
  assert.equal((await manager.open(payments)).status, 'busy');
  const cancel = new AbortController();
  const queued = manager.save(other.session, otherGrant, submission(other, otherGeneration), { signal: cancel.signal });
  cancel.abort();
  const cancelled = await queued;
  assert.equal(cancelled.receipt.status, 'aborted');
  assert.equal(cancelled.receipt.cleanup, 'not-created');
  assert.equal(manager.draft(other.session).generation, otherGeneration);
  allowStage.resolve();
  const result = await saving;
  const { receipt } = result;
  assert.equal(receipt.status, 'replacement-confirmed');
  assert.equal(calls.renames.length, 1);
  assert.equal(receipt.generation, older);
  assert.equal((await manager.authorizeSave(opened.session, newer, () => true)).code, 'RECONCILIATION_REQUIRED');
  assert.equal((await manager.acknowledge(opened.session, {})).status, 'unavailable');
  const renewal = await manager.acknowledge(opened.session, receipt.operation);
  assert.equal(renewal.status, 'acknowledged');
  assert.notEqual(renewal.revision, opened.revision);
  assert.notEqual(renewal.editBase, opened.editBase);
  assert.deepEqual(manager.draft(opened.session), { generation: newer, text: 'newer draft', dirty: true, reviewRequired: true });
  assert.equal((await manager.authorizeSave(opened.session, newer, () => true)).code, 'INVALID_SUBMISSION');
  assert.equal(manager.reviewDraft(opened.session, older), false);
  assert.equal(manager.reviewDraft(opened.session, newer), true);
  const clean = await readFile(ws.destination, 'utf8');
  const unchanged = await save(manager, { ...opened, ...renewal }, clean);
  assert.equal(unchanged.status, 'unchanged');
  assert.equal((await manager.acknowledge(opened.session, unchanged.operation)).status, 'acknowledged');
  assert.equal(manager.draft(opened.session).dirty, false);
});

test('editor pending renewal uses verified acquisition time and expires without extending the old base', options, async (t) => {
  const { manager, at } = await setup(t);
  const opened = await opening(manager);
  at(minute);
  const receipt = await save(manager, opened, opened.text);
  assert.equal(receipt.status, 'replacement-confirmed');
  assert.equal(receipt.change, 'formatting-only');
  at(day + minute);
  assert.equal((await manager.acknowledge(opened.session, receipt.operation)).status, 'expired');
  assert.equal(manager.draft(opened.session).dirty, true);
});

for (const [label, rejectRename, status] of [
  ['verified load divergence', false, 'replaced-unverified'],
  ['uncertain rename settlement', true, 'indeterminate'],
]) {
  test(`editor preserves draft and historical outcome after ${label}`, options, async (t) => {
    const environment = await setup(t, {
      async rename(from, to) {
        await rename(from, to);
        if (rejectRename) throw new Error('Test-owned dispatch outcome is uncertain.');
        const path = join(environment.ws.path, paymentsPath);
        await writeFile(path, (await readFile(path, 'utf8')) + '\n');
      },
    });
    const { manager, ws } = environment;
    const opened = await opening(manager);
    const other = await opening(manager, payments);
    const draft = JSON.stringify(ws.changed);
    const receipt = await save(manager, opened, draft);
    assert.equal(receipt.status, status);
    assert.equal('revision' in receipt, false);
    assert.equal('snapshot' in receipt, false);
    assert.equal((await manager.acknowledge(opened.session, receipt.operation)).status, 'unavailable');
    assert.equal(manager.edit(other.session, other.text), undefined);
    assert.equal(manager.draft(opened.session).text, draft);
    assert.equal((await manager.open(catalog)).status, 'reconciliation-required');
    assert.equal((await manager.refresh()).status, 'loaded');
    assert.equal(manager.receipts().at(-1), receipt);
    assert.equal((await opening(manager)).definition.name, ws.changed.name);
    assert.equal(manager.edit(opened.session, 'late change'), undefined);
  });
}

test('editor preserves draft after invalid input, explicit denial, cancellation and unavailable production eligibility', options, async (t) => {
  const { ws, manager, calls } = await setup(t);
  const opened = await opening(manager);
  const invalid = await save(manager, opened, 'invalid JSON');
  assert.equal(invalid.code, 'INVALID_DRAFT');
  const generation = manager.edit(opened.session, opened.text);
  assert.equal((await manager.authorizeSave(opened.session, generation, () => false)).status, 'rejected');
  const grant = await authorization(manager, opened, generation);
  const result = await manager.save(opened.session, grant, submission(opened, generation), { signal: AbortSignal.abort() });
  assert.equal(result.receipt.status, 'aborted');
  assert.equal(manager.draft(opened.session).text, opened.text);
  noStage(calls);
  const denied = createEditorManager(() => 0, replacementPrimitives);
  assert.equal(denied.bind(ws.token), true);
  const editor = await opening(denied);
  const text = JSON.stringify(ws.changed);
  const receipt = await save(denied, editor, text);
  assert.equal(receipt.code, 'UNSUPPORTED_METADATA');
  assert.equal(receipt.cleanup, 'not-created');
  assert.equal(denied.draft(editor.session).text, text);
  assert.equal(await readFile(ws.destination, 'utf8'), opened.text);
});

test('editor quarantine survives refresh and closure when owned stage cleanup cannot be confirmed', options, async (t) => {
  const { ws, manager, calls } = await setup(t, {
    stageHandle(handle) {
      return wrap(handle, { write: async () => { throw new Error('test-only write failure'); } });
    },
    unlink: async () => { throw new Error('test-only cleanup failure'); },
  });
  const opened = await opening(manager);
  const receipt = await save(manager, opened, JSON.stringify(ws.changed));
  assert.equal(receipt.code, 'WRITE_FAILED');
  assert.equal(receipt.cleanup, 'unlink-failed');
  assert.equal(calls.unlinks.length, 1);
  assert.equal(await readFile(ws.destination, 'utf8'), opened.text);
  assert.equal((await manager.refresh()).status, 'loaded');
  assert.equal((await manager.open(catalog)).status, 'reconciliation-required');
  manager.closeWorkspace();
  assert.equal(manager.bind(ws.token), true);
  assert.equal((await manager.open(catalog)).status, 'reconciliation-required');
  assert.equal(manager.draft(opened.session).dirty, true);
});

test('editor refresh cannot replace opening evidence even at equal logical revision', options, async (t) => {
  const { ws, manager, calls } = await setup(t);
  const opened = await opening(manager);
  await writeFile(ws.destination, opened.text + '\n');
  const refreshed = await manager.refresh();
  assert.equal(refreshed.snapshot.revision, opened.revision);
  assert.equal((await save(manager, opened, opened.text)).code, 'SELECTED_BYTES_CHANGED');
  noStage(calls);
});

test('editor bounds sessions, detached drafts, submitted text and compact receipts', options, async (t) => {
  const { manager, ws, calls, at } = await setup(t);
  const editors = [];
  assert.equal(manager.bind(ws.token), false);
  for (let index = 0; index < 4; index += 1) editors.push(await opening(manager));
  const [first, second] = editors;
  assert.equal((await manager.open(catalog)).status, 'busy');
  assert.ok(manager.edit(first.session, 'x'.repeat(5_242_880)));
  const maxBytes = 'é'.repeat(2_621_440);
  const limit = manager.edit(first.session, maxBytes);
  assert.ok(limit);
  assert.equal(manager.edit(first.session, maxBytes + 'a'), undefined);
  assert.equal(manager.edit(first.session, 'x'.repeat(5_242_881)), undefined);
  assert.equal(manager.draft(first.session).generation, limit);
  manager.close(first.session);
  assert.equal((await manager.open(catalog)).status, 'busy');
  manager.discard(first.session);
  await opening(manager);
  let initial;
  for (let index = 0; index < 17; index += 1) {
    const receipt = await save(manager, second, 'invalid synthetic draft');
    assert.equal(receipt.code, 'INVALID_DRAFT');
    assert.equal('snapshot' in receipt || 'text' in receipt || 'sha256' in receipt, false);
    initial ??= receipt;
  }
  assert.equal(manager.receipts().length, 16);
  assert.equal(manager.receipts().includes(initial), false);
  at(day);
  assert.deepEqual(manager.receipts(), []);
  assert.equal(manager.draft(second.session).dirty, true);
  noStage(calls);
});

test('editor lifecycle and write path stay outside the public Storage package', async () => {
  for (const name of ['workspaceEditors', 'createEditorManager', 'createEditorSaver', 'createWriteAuthorization']) {
    assert.equal(name in storage, false);
  }
  for (const name of ['editor', 'editor-opening', 'editor-preconditions', 'save']) {
    await assert.rejects(import(`@api-scenario-studio/storage/dist/persistence/${name}.js`), {
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
    });
  }
});

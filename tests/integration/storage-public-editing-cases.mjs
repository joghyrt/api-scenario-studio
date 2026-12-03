import assert from 'node:assert/strict';
import { chmod, lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { platform } from 'node:process';
import test from 'node:test';
import { loadWorkspace, openWorkspaceEditing, serializeCanonicalJson } from '@api-scenario-studio/storage';
import { catalog, fixturePath, paymentsPath, workspace } from './storage-persistence-cases.mjs';

const limits = { timeout: 15_000 };
const approve = () => true;
const marker = '.studio-local/writer-v1.lock';

async function setup(t) {
  const ws = await workspace(t);
  const editing = openWorkspaceEditing(ws.token);
  assert.equal(editing.status, 'opened');
  t.after(() => editing.close());
  const opened = await editing.openDefinition(catalog);
  assert.equal(opened.status, 'opened');
  return { ws, editing, ...opened };
}

test('public save persists a changed Catalog response in an ordinary checkout', limits, async (t) => {
  const { ws, editor, text } = await setup(t);
  const initialRevision = editor.revision;
  const before = await lstat(ws.destination, { bigint: true });
  const unrelated = await Promise.all(['studio.json', paymentsPath, fixturePath, 'scenarios/checkout-recovery.json',
    'contracts/catalog.openapi.yaml'].map(async (path) => [path, await readFile(join(ws.path, path))]));
  await assert.rejects(lstat(join(ws.path, '.studio-local')), { code: 'ENOENT' });
  const changed = JSON.parse(text);
  changed.rules[0].response.body.priceMinor = 1399;
  const draft = JSON.stringify(changed);
  assert.equal(editor.setDraft(draft), true);
  assert.equal((await editor.save(() => false)).status, 'unavailable');
  await assert.rejects(lstat(join(ws.path, '.studio-local')), { code: 'ENOENT' });
  let approved;
  const saved = await editor.save((selection) => { approved = selection; return true; });
  assert.deepEqual(approved, { canonicalRoot: ws.path, target: catalog, text: draft });
  assert.equal(saved.status, 'saved', JSON.stringify(saved));
  assert.notEqual(saved.revision, initialRevision);
  assert.equal(saved.revision, editor.revision);
  assert.ok(['completed', 'unavailable'].includes(saved.directorySync), JSON.stringify(saved));
  assert.deepEqual(editor.getDraft(), { text: draft, dirty: false });
  const reloaded = await loadWorkspace(ws.token);
  assert.equal(reloaded.status, 'loaded');
  assert.equal(reloaded.snapshot.revision, saved.revision);
  assert.equal(reloaded.snapshot.getService(catalog.id).rules[0].response.body.priceMinor, 1399);
  assert.equal(await readFile(ws.destination, 'utf8'), serializeCanonicalJson(changed).text);
  const after = await lstat(ws.destination, { bigint: true });
  assert.notEqual(after.ino, before.ino);
  if (platform !== 'win32') {
    assert.equal(after.mode & 0o7777n, before.mode & 0o7777n);
    assert.equal(after.uid, before.uid);
    assert.equal(after.gid, before.gid);
    assert.equal((await lstat(join(ws.path, '.studio-local'), { bigint: true })).mode & 0o777n, 0o700n);
  }
  for (const [path, bytes] of unrelated) assert.deepEqual(await readFile(join(ws.path, path)), bytes);
  await assert.rejects(lstat(join(ws.path, marker)), { code: 'ENOENT' });
  assert.deepEqual((await readdir(join(ws.path, 'services'))).sort(), ['catalog.json', 'payments.json']);
});

test('public invalid and stale saves preserve the draft and the definition', limits, async (t) => {
  const { ws, editing, editor, text } = await setup(t);
  assert.equal(editor.setDraft('invalid JSON'), true);
  assert.equal((await editor.save(approve)).status, 'validation-failed');
  assert.equal(await readFile(ws.destination, 'utf8'), text);
  assert.deepEqual(editor.getDraft(), { text: 'invalid JSON', dirty: true });
  const external = JSON.stringify({ ...ws.original, name: 'External edit' });
  const draft = JSON.stringify(ws.changed);
  assert.equal(editor.setDraft(draft), true);
  await writeFile(ws.destination, external);
  assert.deepEqual(await editor.save(approve), { status: 'conflict', reason: 'STALE_REVISION', diagnostics: [], truncated: false });
  assert.equal(await readFile(ws.destination, 'utf8'), external);
  assert.deepEqual(editor.getDraft(), { text: draft, dirty: true });
  assert.equal((await editing.refresh()).status, 'loaded');
  const fresh = await editing.openDefinition(catalog);
  assert.equal(fresh.status, 'opened');
  assert.equal(fresh.text, external);
  assert.equal(fresh.editor.setDraft(draft), true);
  assert.equal((await fresh.editor.save(approve)).status, 'saved');
});

test('public formatting-only save conflicts with an older same-target editor and exact no-op keeps identity', limits, async (t) => {
  const { ws, editing, editor, text } = await setup(t);
  const second = await editing.openDefinition(catalog);
  assert.equal(second.status, 'opened');
  const revision = editor.revision;
  assert.equal(editor.setDraft(text), true);
  const formatted = await editor.save(approve);
  assert.equal(formatted.status, 'saved', JSON.stringify(formatted));
  assert.equal(formatted.revision, revision);
  const before = await lstat(ws.destination, { bigint: true });
  assert.equal(editor.setDraft(await readFile(ws.destination, 'utf8')), true);
  assert.deepEqual(await editor.save(approve), { status: 'unchanged', revision });
  assert.equal((await lstat(ws.destination, { bigint: true })).ino, before.ino);
  const draft = JSON.stringify(ws.changed);
  assert.equal(second.editor.setDraft(draft), true);
  const conflict = await second.editor.save(approve);
  assert.equal(conflict.status, 'conflict', JSON.stringify(conflict));
  assert.equal(conflict.reason, 'SELECTED_BYTES_CHANGED');
  assert.deepEqual(second.editor.getDraft(), { text: draft, dirty: true });
});

test('public save refuses an unsafe coordination path and preserves the draft', limits, async (t) => {
  const { ws, editor, text } = await setup(t);
  await writeFile(join(ws.path, '.studio-local'), 'existing unrelated file');
  const draft = JSON.stringify(ws.changed);
  assert.equal(editor.setDraft(draft), true);
  assert.deepEqual(await editor.save(approve), { status: 'unavailable', reason: 'UNSUPPORTED_METADATA' });
  assert.equal(await readFile(join(ws.path, '.studio-local'), 'utf8'), 'existing unrelated file');
  assert.equal(await readFile(ws.destination, 'utf8'), text);
  assert.deepEqual(editor.getDraft(), { text: draft, dirty: true });
});

test('public POSIX save refuses shared-write target modes before creating a stage',
  { ...limits, skip: platform === 'win32' }, async (t) => {
    const ws = await workspace(t);
    await chmod(ws.destination, 0o660);
    const editing = openWorkspaceEditing(ws.token);
    assert.equal(editing.status, 'opened');
    t.after(() => editing.close());
    const opened = await editing.openDefinition(catalog);
    assert.equal(opened.status, 'opened');
    assert.equal(opened.editor.setDraft(JSON.stringify(ws.changed)), true);
    assert.deepEqual(await opened.editor.save(approve), { status: 'unavailable', reason: 'UNSUPPORTED_METADATA' });
    assert.equal(await readFile(ws.destination, 'utf8'), opened.text);
    assert.deepEqual((await readdir(join(ws.path, 'services'))).sort(), ['catalog.json', 'payments.json']);
  });

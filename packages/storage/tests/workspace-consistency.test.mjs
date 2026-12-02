import assert from 'node:assert/strict';
import { Hash } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authorizeWorkspaceRoot, loadWorkspace, loadWorkspaceCandidate } from '@api-scenario-studio/storage';
import { readConfinedFile, verifyConfinedSource } from '../dist/fs/confined.js';
import { readWorkspace } from '../dist/load.js';

const manifest = (fields) => ({ schemaVersion: 1, id: 'testing', name: 'Testing', services: [], scenarios: [], ...fields });
const service = (schemaVersion = 1) => ({ schemaVersion, id: 'service', name: 'Service', listen: { port: 0 }, rules: [] });

async function area(t) {
  const parent = await mkdtemp(join(tmpdir(), 'studio-consistency-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'root');
  await mkdir(join(root, 'assets'), { recursive: true });
  return root;
}

async function tokenFor(root) {
  const authorized = await authorizeWorkspaceRoot(root, () => true);
  assert.equal(authorized.status, 'authorized');
  return authorized.root;
}

async function write(root, path, value) {
  await writeFile(join(root, path), JSON.stringify(value));
}

async function planned(t, serviceVersion = 1) {
  const root = await area(t);
  await write(root, 'studio.json', manifest({ services: ['svc.json'], fixtures: ['assets/data.json', 'tail.json'] }));
  await write(root, 'svc.json', service(serviceVersion));
  await write(root, 'assets/data.json', 1);
  await write(root, 'tail.json', 2);
  return { root, token: await tokenFor(root) };
}

function diagnose(result, status, code, source) {
  assert.equal(result.status, status, JSON.stringify(result));
  const [issue] = result.diagnostics;
  assert.equal(issue.code, code);
  assert.deepEqual(issue.source, source);
  assert.equal('snapshot' in result, false);
  assert.equal('revision' in result, false);
  return issue;
}

function mutateAfter(token, after, mutate) {
  return readWorkspace(token, {}, async (...read) => {
    const observed = await readConfinedFile(...read);
    if (read[1] === after) await mutate();
    return observed;
  });
}

test('final scans reject observable edits to earlier services, manifest and fixtures after their handles close', { timeout: 5000 }, async (t) => {
  for (const [file, source] of [
    ['svc.json', { kind: 'service', index: 0 }], ['studio.json', { kind: 'manifest' }], ['assets/data.json', { kind: 'fixture', index: 0 }],
  ]) {
    const { root, token } = await planned(t);
    const result = await mutateAfter(token, 'tail.json', async () => {
      const path = join(root, file);
      if (source.kind === 'fixture') {
        // Keep the byte length and inode. Set a distinct mtime without depending on clock resolution.
        await writeFile(path, '2');
        await utimes(path, 1_700_000_000, 1_700_000_000);
      } else {
        await writeFile(path, '123456789');
      }
    });
    diagnose(result, 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD', source);
    assert.equal(JSON.stringify(result).includes(root), false);
  }
});

test('final scans reject replaced, vanished, wrong-type and newly hard-linked sources', { timeout: 5000 }, async (t) => {
  for (const mutate of [
    async (leaf) => { await rename(leaf, leaf + '-old'); await writeFile(leaf, '1'); },
    async (leaf) => { await rm(leaf); },
    async (leaf) => { await rm(leaf); await mkdir(leaf); },
    async (leaf) => { await link(leaf, leaf + '-alias'); },
  ]) {
    const { root, token } = await planned(t);
    const result = await mutateAfter(token, 'tail.json', () => mutate(join(root, 'assets/data.json')));
    diagnose(result, 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD', { kind: 'fixture', index: 0 });
  }
});

test('final scans reject ancestor replacement and loss of the authorized root identity', { timeout: 5000 }, async (t) => {
  const { root, token } = await planned(t);
  const path = 'assets/nested/data.json';
  await mkdir(join(root, 'assets/nested'));
  await rename(join(root, 'assets/data.json'), join(root, path));
  await write(root, 'studio.json', manifest({ services: ['svc.json'], fixtures: [path, 'tail.json'] }));
  const before = await lstat(join(root, path), { bigint: true });
  const result = await mutateAfter(token, 'tail.json', async () => {
    await rename(join(root, 'assets'), join(root, 'prior-assets'));
    await mkdir(join(root, 'assets'));
    await rename(join(root, 'prior-assets/nested'), join(root, 'assets/nested'));
    const after = await lstat(join(root, path), { bigint: true });
    for (const field of ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs']) assert.equal(after[field], before[field], field);
  });
  diagnose(result, 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD', { kind: 'fixture', index: 0 });
  const moved = await mutateAfter(token, 'tail.json', async () => {
    await rename(root, root + '-old');
    await mkdir(root);
  });
  diagnose(moved, 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD', { kind: 'root' });
});

test('final checks preserve newer-manifest traversal rules and recheck all compatibility sources', { timeout: 5000 }, async (t) => {
  const root = await area(t);
  const original = ' {"schemaVersion":2,"services":["../private.json"]}\n';
  await writeFile(join(root, 'studio.json'), original);
  const token = await tokenFor(root);
  const visited = [];
  const compatible = await readWorkspace(token, {}, async (...args) => {
    visited.push(args[1]);
    return readConfinedFile(...args);
  }, async (...args) => {
    visited.push(args[1].path);
    await verifyConfinedSource(...args);
  });
  assert.equal(compatible.status, 'compatibility');
  assert.equal('revision' in compatible, false);
  assert.equal('snapshot' in compatible, false);
  assert.deepEqual(visited, ['studio.json', 'studio.json']);
  compatible.sources[0].copyOriginalBytes().fill(0);
  assert.equal(new TextDecoder().decode(compatible.sources[0].copyOriginalBytes()), original);
  const stale = await mutateAfter(token, 'studio.json', () => write(root, 'studio.json', { schemaVersion: 3 }));
  diagnose(stale, 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD', { kind: 'manifest' });

  const mixed = await planned(t, 2);
  const staleNewer = await mutateAfter(mixed.token, 'tail.json', () => write(mixed.root, 'svc.json', { schemaVersion: 3 }));
  diagnose(staleNewer, 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD', { kind: 'service', index: 0 });
});

test('fixture bytes enter the revision once from the confined read, before final verification', { timeout: 5000 }, async (t) => {
  const { root, token } = await planned(t);
  await writeFile(join(root, 'assets/data.json'), ' 1e0\r\n');
  const expected = await loadWorkspace(token);
  assert.equal(expected.status, 'loaded');
  const readPaths = [];
  const phases = [];
  class ObservedBytes extends Uint8Array {
    get byteLength() {
      phases.push('frame fixture');
      return super.byteLength;
    }
  }
  async function read(...args) {
    readPaths.push(args[1]);
    const observed = await readConfinedFile(...args);
    if (args[1] !== 'assets/data.json') return observed;
    return { ...observed, bytes: new ObservedBytes(observed.bytes) };
  }
  const loaded = await readWorkspace(token, {}, read, async (...args) => {
    phases.push('verify ' + args[1].path);
    await verifyConfinedSource(...args);
  });
  assert.equal(loaded.status, 'loaded');
  assert.equal(loaded.snapshot.revision, expected.snapshot.revision);
  assert.equal(loaded.snapshot.getFixture('assets/data.json'), 1);
  assert.deepEqual(readPaths, ['studio.json', 'svc.json', 'assets/data.json', 'tail.json']);
  assert.deepEqual(phases, ['frame fixture', 'verify studio.json', 'verify svc.json', 'verify assets/data.json', 'verify tail.json']);
  assert.deepEqual(Object.keys(loaded.snapshot.sources[2]).sort(), ['index', 'kind', 'path']);
  assert.equal('bytes' in loaded.snapshot, false);

  const candidate = await loadWorkspaceCandidate(token);
  assert.equal(candidate.status, 'candidate');
  assert.deepEqual(Object.keys(candidate.candidate.fixtures[0]).sort(), ['path', 'value']);
});

test('a change at entry to final verification discards the computed revision', { timeout: 5000 }, async (t) => {
  const { root, token } = await planned(t);
  const previous = await loadWorkspace(token);
  assert.equal(previous.status, 'loaded');
  const previousRevision = previous.snapshot.revision;
  const failed = await readWorkspace(token, {}, readConfinedFile, async (...args) => {
    if (args[1].path === 'studio.json') {
      await writeFile(join(root, 'assets/data.json'), '17');
    }
    await verifyConfinedSource(...args);
  });
  diagnose(failed, 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD', { kind: 'fixture', index: 0 });
  const next = await loadWorkspace(token);
  assert.equal(next.status, 'loaded');
  assert.notEqual(next.snapshot.revision, previousRevision);
  assert.equal(next.snapshot.getFixture('assets/data.json'), 17);
  assert.equal(previous.snapshot.getFixture('assets/data.json'), 1);
  assert.equal(previous.snapshot.revision, previousRevision);
});

test('a broken private source association produces a sanitized internal error', { timeout: 5000 }, async (t) => {
  const { root, token } = await planned(t);
  const result = await readWorkspace(token, {}, async (...args) => {
    const observed = await readConfinedFile(...args);
    if (args[1] !== 'assets/data.json') return observed;
    return { ...observed, evidence: { ...observed.evidence, path: root + '/secret.json' } };
  }, () => { assert.fail('Unexpected final verification'); });
  diagnose(result, 'internal-error', 'STORAGE_INTERNAL_ERROR', { kind: 'fixture', index: 0 });
  assert.equal(JSON.stringify(result).includes(root), false);
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('revision failures are sanitized and hashing starts only after cross-file acceptance', { timeout: 5000 }, async (t) => {
  const { root, token } = await planned(t);
  await write(root, 'duplicate.json', service());
  const hash = t.mock.method(Hash.prototype, 'update', () => { throw new Error(root + ' private crypto detail'); });
  let finalChecks = 0;
  const load = () => readWorkspace(token, {}, readConfinedFile, async (...args) => {
    finalChecks += 1;
    await verifyConfinedSource(...args);
  });
  await write(root, 'studio.json', manifest({ services: ['svc.json', 'duplicate.json'] }));
  diagnose(await load(), 'invalid', 'DUPLICATE_SERVICE_ID', { kind: 'service', index: 1 });
  assert.equal(hash.mock.callCount(), 0);

  await write(root, 'studio.json', manifest({ services: ['svc.json'] }));
  const failed = await load();
  diagnose(failed, 'internal-error', 'STORAGE_INTERNAL_ERROR', { kind: 'manifest' });
  assert.equal(hash.mock.callCount(), 1);
  assert.equal(finalChecks, 0);
  assert.equal(JSON.stringify(failed).includes(root), false);
  assert.equal(JSON.stringify(failed).includes('private crypto detail'), false);
});

test('final verification shares the inclusive 8192 component budget with the three read inspections', { timeout: 25000 }, async (t) => {
  const root = await area(t);
  const prefix = 'd/d/d/d/d/d';
  await mkdir(join(root, prefix, 'd'), { recursive: true });
  const files = Array.from({ length: 256 }, (_, i) => `${prefix}/d/f${i}.json`);
  for (const file of files) await write(root, file, 1);
  const short = `${prefix}/last.json`;
  await write(root, short, 1);
  const token = await tokenFor(root);
  await write(root, 'studio.json', manifest({ fixtures: [...files.slice(0, -1), short] }));
  assert.equal((await loadWorkspace(token)).status, 'loaded'); // 4 * (1 + 255 * 8 + 7)
  await write(root, 'studio.json', manifest({ fixtures: files }));
  assert.equal((await loadWorkspaceCandidate(token)).status, 'candidate');
  const result = await loadWorkspace(token); // 4 * (1 + 256 * 8) would require 8196 visits.
  assert.equal(diagnose(result, 'invalid', 'RESOURCE_LIMIT_EXCEEDED', { kind: 'fixture', index: 255 }).resource, 'path-components');
});

test('cancellation during the final scan or after its last file prevents publication', { timeout: 5000 }, async (t) => {
  const { token } = await planned(t);
  for (const cancelAt of ['studio.json', 'tail.json']) {
    const controller = new AbortController();
    const visited = [];
    const result = await readWorkspace(token, { signal: controller.signal }, readConfinedFile, async (...args) => {
      const { path } = args[1];
      if (path === 'studio.json' && cancelAt === path) controller.abort();
      await verifyConfinedSource(...args);
      visited.push(path);
      if (path === 'tail.json' && cancelAt === path) controller.abort();
    });
    diagnose(result, 'aborted', 'WORKSPACE_LOAD_ABORTED', { kind: 'root' });
    assert.deepEqual(visited, cancelAt === 'studio.json' ? [] : ['studio.json', 'svc.json', 'assets/data.json', 'tail.json']);
  }
});

test('unexpected verification failures use a safe internal result and diagnostic slots cannot poison later loads', { timeout: 5000 }, async (t) => {
  const { root, token } = await planned(t);
  const failed = await readWorkspace(token, {}, readConfinedFile, () => { throw new Error(root + ' secret'); });
  const issue = diagnose(failed, 'internal-error', 'STORAGE_INTERNAL_ERROR', { kind: 'manifest' });
  assert.equal(JSON.stringify(failed).includes(root), false);
  assert.throws(() => { issue.source.kind = 'fixture'; }, TypeError);

  await write(root, 'studio.json', { schemaVersion: 2 });
  const first = await loadWorkspaceCandidate(token);
  assert.equal(first.status, 'compatibility');
  assert.throws(() => { first.sources[0].source.kind = 'fixture'; }, TypeError);
  const second = await loadWorkspaceCandidate(token);
  assert.deepEqual(second.sources[0].source, { kind: 'manifest' });
  assert.deepEqual(second.diagnostics[0].source, { kind: 'manifest' });
});

import assert from 'node:assert/strict';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { authorizeWorkspaceRoot } from '@api-scenario-studio/storage';
import { createReplacementPrimitives, randomStageName } from '../../packages/storage/dist/fs/replacement.js';
import { createEditorManager } from '../../packages/storage/dist/persistence/editor.js';
import { createWriterRegistry } from '../../packages/storage/dist/persistence/writer-coordinator.js';
import { controlledMarker } from './storage-writer-fixtures.mjs';

const { argv, platform } = process;
const path = argv[2];
const target = { kind: 'service', path: 'services/catalog.json', id: 'catalog' };
const selection = await authorizeWorkspaceRoot(path, () => true);
assert.equal(selection.status, 'authorized');
const markerAcquire = (await controlledMarker(path)).acquire;
const destination = join(path, target.path);
const original = await lstat(destination, { bigint: true });
const pause = Promise.withResolvers();
const replacement = createReplacementPrimitives({
  qualify({ inspection: { leaf, canonical } }) {
    if (canonical !== destination || leaf.dev !== original.dev || leaf.ino !== original.ino) return undefined;
    return {
      ordinaryMode: platform === 'win32' ? 'windows' : 'posix',
      directorySync: platform === 'linux' ? 'supported' : 'unavailable',
      inspectStage: (stagePath, stat) => dirname(stagePath) === dirname(destination) && stat.dev === original.dev,
    };
  },
  randomName: randomStageName,
  async openStage(stagePath, flags, mode) {
    const handle = await open(stagePath, flags, mode);
    if (argv[4] === 'pause') {
      process.send({ event: 'staged' });
      await pause.promise;
    }
    return handle;
  },
  openDirectory: open, rename, unlink,
});
const clock = () => performance.now();
const manager = createEditorManager(clock, replacement, markerAcquire, createWriterRegistry(clock));
assert.equal(manager.bind(selection.root), true);
const opened = await manager.open(target);
assert.equal(opened.status, 'opened');
const draft = JSON.stringify({ ...opened.definition, name: argv[3] });
const generation = manager.edit(opened.session, draft);
assert.ok(generation);

async function invoke(command) {
  if (command === 'continue') {
    pause.resolve();
  } else if (command === 'save') {
    const permit = await manager.authorizeSave(opened.session, generation, () => true);
    assert.equal(permit.status, 'authorized');
    const result = await manager.save(opened.session, permit.consent, { generation, expectedRevision: opened.revision, editBase: opened.editBase });
    assert.equal(result.status, 'settled');
    const { status, code, cleanup, ownership } = result.receipt;
    process.send({ event: 'attempt', status, code, cleanup, ownership, preserved: manager.draft(opened.session)?.text === draft });
  } else if (command === 'close') {
    const outcome = await manager.closeWorkspace();
    process.send({ event: 'closed', outcome });
    process.disconnect();
  }
}

process.on('message', (command) => {
  invoke(command).catch((error) => {
    process.exitCode = 1;
    process.stderr.write(String(error) + '\n');
    process.disconnect();
  });
});
process.send({ event: 'ready', revision: opened.revision });

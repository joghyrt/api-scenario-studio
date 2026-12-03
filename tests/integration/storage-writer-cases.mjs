import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { chmod, lstat, mkdir, open, readFile, readdir, rename, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { platform } from 'node:process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { loadWorkspace, serializeCanonicalJson } from '@api-scenario-studio/storage';
import { createEditorManager } from '../../packages/storage/dist/persistence/editor.js';
import { createWriterRegistry } from '../../packages/storage/dist/persistence/writer-coordinator.js';
import { catalog, controlledHost, fixturePath, paymentsPath, rootToken, workspace, wrap } from './storage-persistence-cases.mjs';
import { controlledMarker, localState } from './storage-writer-fixtures.mjs';

const limits = { timeout: 20_000 };
const workerPath = fileURLToPath(new URL('./storage-writer-worker.mjs', import.meta.url));
const publicWorkerPath = fileURLToPath(new URL('./storage-public-writer-worker.mjs', import.meta.url));

function manualClock() {
  let time = 0;
  const timers = new Set();
  return {
    now: () => time,
    arm(delay, fire) {
      const timer = { due: time + delay, fire };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    set(value, { fireTimers = true } = {}) {
      assert.ok(value >= time);
      time = value;
      if (!fireTimers) return;
      for (const timer of timers) {
        if (time >= timer.due) { timers.delete(timer); timer.fire(); }
      }
    },
    pending: () => timers.size,
  };
}

function barrier(t) {
  const started = Promise.withResolvers();
  const go = Promise.withResolvers();
  t.after(() => go.resolve());
  return {
    started: started.promise, reached: started.resolve, release: go.resolve, wait: go.promise,
  };
}

async function setup(t, overrides = {}) {
  const ws = await workspace(t);
  await mkdir(join(ws.path, localState), { mode: 0o700 });
  const marker = await controlledMarker(ws.path, overrides.marker);
  const controlled = await controlledHost(ws, overrides.replacement);
  const clock = manualClock();
  const registry = createWriterRegistry(clock.now, clock.arm);
  const manager = createEditorManager(clock.now, controlled.operations, marker.acquire, registry);
  assert.equal(manager.bind(ws.token), true);
  return { ws, marker, manager, clock, registry, controlled };
}

async function openDraft(manager, text, target = catalog) {
  const opened = await manager.open(target);
  assert.equal(opened.status, 'opened');
  const generation = manager.edit(opened.session, text ?? opened.text);
  assert.ok(generation);
  return { ...opened, generation };
}

async function consent(manager, draft) {
  const approval = await manager.authorizeSave(draft.session, draft.generation, () => true);
  assert.equal(approval.status, 'authorized');
  return approval.consent;
}

async function save(manager, draft, token, signal) {
  const result = await manager.save(draft.session, token ?? await consent(manager, draft), {
    generation: draft.generation, editBase: draft.editBase, expectedRevision: draft.revision,
  }, { signal });
  assert.equal(result.status, 'settled');
  return result.receipt;
}

function writer(binding, execute = async () => {}) {
  return binding.run(new AbortController().signal, Infinity, () => undefined, execute);
}

async function missing(path) {
  await assert.rejects(lstat(path), { code: 'ENOENT' });
}

test('writer FIFO shares genuine physical roots, admits three waiters, and rejects recursive or excess acquisition', limits, async (t) => {
  const { ws, registry, clock } = await setup(t);
  const alias = join(ws.parent, 'root-alias');
  await symlink(ws.path, alias, platform === 'win32' ? 'junction' : 'dir');
  const identical = registry.bind(await rootToken(alias));
  const distinctWorkspace = await workspace(t);
  const different = registry.bind(distinctWorkspace.token);
  const original = registry.bind(ws.token);
  const gate = barrier(t);
  const order = [];
  const first = writer(original, async () => {
    order.push('first');
    const nested = await writer(identical);
    assert.equal(nested.code, 'NON_REENTRANT');
    gate.reached();
    await gate.wait;
  });
  await Promise.race([gate.started, first.then(() => assert.fail('First writer never held its slot.'))]);
  const awaited = ['second', 'third', 'fourth'].map((name) => writer(identical, async () => { order.push(name); }));
  assert.equal((await writer(original)).code, 'QUEUE_FULL');
  assert.equal((await writer(different, async () => { order.push('independent'); })).status, 'settled');
  assert.deepEqual(order, ['first', 'independent']);
  clock.set(9_999);
  gate.release();
  assert.ok((await Promise.all([first, ...awaited])).every((result) => result.status === 'settled'));
  assert.deepEqual(order, ['first', 'independent', 'second', 'third', 'fourth']);
  assert.equal(clock.pending(), 0);
  assert.equal(await identical.close(), 'closed');
  assert.equal(await different.close(), 'closed');
  assert.equal(await original.close(), 'closed');
});

test('writer times out exactly at ten seconds without releasing an active operation', limits, async (t) => {
  const { ws, clock, registry } = await setup(t);
  const writerBinding = registry.bind(ws.token);
  const gate = barrier(t);
  const first = writer(writerBinding, async () => { gate.reached(); await gate.wait; });
  await gate.started;
  const waiting = writer(writerBinding, async () => assert.fail('Timed-out operation entered ownership.'));
  clock.set(9_999);
  assert.equal(clock.pending(), 1);
  clock.set(10_000);
  assert.equal((await waiting).code, 'QUEUE_TIMEOUT');
  const cancel = new AbortController();
  const cancelled = writerBinding.run(cancel.signal, Infinity, () => undefined, async () => assert.fail('Cancelled waiter ran.'));
  cancel.abort();
  assert.equal((await cancelled).code, 'ABORTED');
  assert.equal(clock.pending(), 0);
  gate.release();
  await first;
});

test('writer registry drains shutdown at its exact reporting limit and releases idle bindings', limits, async (t) => {
  const clock = manualClock();
  const registry = createWriterRegistry(clock.now, clock.arm);
  const { token } = await workspace(t);
  const binding = registry.bind(token);
  const gate = barrier(t);
  const current = writer(binding, async (signal) => { gate.reached(); await gate.wait; assert.equal(signal.aborted, true); });
  await gate.started;
  const waiting = writer(binding, async () => assert.fail('Closing writer ran a queued operation.'));
  const closing = binding.close();
  assert.equal((await waiting).code, 'ABORTED');
  clock.set(29_999);
  assert.equal(clock.pending(), 1);
  assert.equal(binding.close(), closing);
  let observed;
  const observation = closing.then((outcome) => { observed = outcome; });
  await Promise.resolve();
  assert.equal(observed, undefined);
  clock.set(30_000);
  await observation;
  assert.equal(observed, 'pending');
  assert.equal(binding.draining(), true);
  const repeated = Array.from({ length: 64 }, () => binding.close());
  assert.ok(repeated.every((call) => call === closing));
  assert.equal(clock.pending(), 0);
  assert.ok((await Promise.all(repeated)).every((outcome) => outcome === 'pending'));
  assert.equal((await writer(binding)).code, 'ABORTED');
  gate.release();
  await current;
  const final = binding.close();
  assert.equal(await final, 'closed');
  assert.equal(binding.close(), final);
  assert.equal(binding.draining(), false);
  for (let index = 0; index < 5; index += 1) {
    const another = await workspace(t);
    const fresh = registry.bind(another.token);
    assert.ok(fresh);
    assert.equal(await fresh.close(), 'closed');
  }
  assert.equal(clock.pending(), 0);
});

test('writer shares shutdown through early completion and cancels its deadline timer', limits, async (t) => {
  const clock = manualClock();
  const registry = createWriterRegistry(clock.now, clock.arm);
  const { token } = await workspace(t);
  const binding = registry.bind(token);
  const gate = barrier(t);
  let reentrant;
  const active = writer(binding, async (signal) => {
    signal.addEventListener('abort', () => { reentrant = binding.close(); }, { once: true });
    gate.reached();
    await gate.wait;
  });
  await gate.started;
  const closing = binding.close();
  assert.equal(reentrant, closing);
  assert.equal(binding.close(), closing);
  assert.equal(clock.pending(), 1);
  clock.set(29_999);
  gate.release();
  assert.equal(await closing, 'closed');
  assert.equal((await active).status, 'settled');
  assert.equal(await binding.close(), 'closed');
  assert.equal(binding.draining(), false);
  assert.equal(clock.pending(), 0);
});

test('writer observes the shutdown deadline even before the timer callback runs', limits, async (t) => {
  const clock = manualClock();
  const registry = createWriterRegistry(clock.now, clock.arm);
  const { token } = await workspace(t);
  const binding = registry.bind(token);
  const gate = barrier(t);
  const active = writer(binding, async () => { gate.reached(); await gate.wait; });
  await gate.started;
  const closing = binding.close();
  clock.set(30_000, { fireTimers: false });
  assert.equal(binding.close(), closing);
  assert.equal(clock.pending(), 0);
  assert.equal(await closing, 'pending');
  assert.equal(binding.draining(), true);
  gate.release();
  await active;
  assert.equal(await binding.close(), 'closed');
});

test('writer admits an exact semantic FIFO pair and stale second draft never reaches definition staging', limits, async (t) => {
  const gate = barrier(t);
  const { ws, marker, manager, controlled } = await setup(t, { replacement: {
    async openStage(...args) {
      gate.reached();
      await gate.wait;
      return open(...args);
    },
  } });
  const a = await openDraft(manager, JSON.stringify(ws.changed));
  const bText = JSON.stringify({ ...ws.original, name: 'Pending writer B' });
  const b = await openDraft(manager, bText);
  const first = save(manager, a);
  await Promise.race([gate.started, first.then(() => assert.fail('First save did not reach staging.'))]);
  const second = save(manager, b, await consent(manager, b));
  assert.equal((await manager.authorizeSave(b.session, b.generation, () => true)).status, 'busy');
  const record = await readFile(marker.marker, 'ascii');
  assert.match(record, /^1 [0-9a-f]{32}\n$/);
  gate.release();
  assert.equal((await first).ownership, 'released');
  const stale = await second;
  assert.equal(stale.code, 'STALE_REVISION');
  assert.equal(stale.cleanup, 'not-created');
  assert.equal(stale.ownership, 'released');
  assert.equal(controlled.calls.opens.length, 1);
  assert.equal(controlled.calls.renames.length, 1);
  assert.equal(marker.calls.opens, 2);
  assert.equal(marker.calls.unlinks, 2);
  assert.equal(manager.draft(b.session).text, bText);
  assert.equal(JSON.parse(await readFile(ws.destination, 'utf8')).name, ws.changed.name);
  await missing(marker.marker);
});

for (const kind of ['editor closure', 'explicit revocation', 'base expiry', 'consent expiry']) {
  test('writer drops waiting draft authority on ' + kind, limits, async (t) => {
    const gate = barrier(t);
    const { ws, manager, marker, clock } = await setup(t, { replacement: {
      async openStage(...args) { gate.reached(); await gate.wait; return open(...args); },
    } });
    const waiting = await openDraft(manager, 'retained input');
    if (kind === 'base expiry') clock.set(86_400_000 - 2);
    const active = await openDraft(manager, JSON.stringify(ws.changed));
    const token = await consent(manager, waiting);
    const operation = save(manager, active);
    await gate.started;
    if (kind === 'consent expiry') clock.set(29_999);
    const queued = save(manager, waiting, token);
    if (kind === 'editor closure') manager.close(waiting.session);
    if (kind === 'explicit revocation') manager.revokeSave(waiting.session, token);
    if (kind === 'base expiry') clock.set(86_400_000);
    if (kind === 'consent expiry') clock.set(30_000);
    const outcome = await queued;
    const code = kind === 'base expiry' ? 'EDIT_BASE_EXPIRED' : kind === 'consent expiry' ? 'CONSENT_EXPIRED' : 'ABORTED';
    assert.equal(outcome.code, code);
    assert.equal(manager.draft(waiting.session).text, 'retained input');
    assert.equal(marker.calls.opens, 1);
    gate.release();
    await operation;
  });
}

test('writer marker is required for unchanged and remains outside Revision v1', limits, async (t) => {
  const { ws, manager, marker, controlled } = await setup(t);
  await writeFile(ws.destination, serializeCanonicalJson(ws.original).text);
  const opened = await openDraft(manager);
  const blocking = Buffer.from('malformed marker\n');
  await writeFile(marker.marker, blocking);
  const inode = (await lstat(ws.destination, { bigint: true })).ino;
  assert.equal((await save(manager, opened)).code, 'OWNER_BUSY');
  assert.deepEqual(await readFile(marker.marker), blocking);
  const observed = await loadWorkspace(ws.token);
  assert.equal(observed.snapshot.revision, opened.revision);
  await unlink(marker.marker); // The test owns this synthetic marker and has no competing owner.
  const unchanged = await save(manager, opened);
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.ownership, 'released');
  assert.equal((await lstat(ws.destination, { bigint: true })).ino, inode);
  assert.deepEqual(controlled.calls.opens, []);
});

for (const mode of ['unprovisioned', 'file', 'alias']) {
  test('writer rejects a ' + mode + ' coordination parent before marker or definition mutation', limits, async (t) => {
    const { ws, manager, marker, controlled } = await setup(t);
    await rmdir(marker.parent);
    if (mode === 'file') await writeFile(marker.parent, 'outside protocol');
    if (mode === 'alias') {
      const other = join(ws.parent, 'outside-state');
      await mkdir(other);
      await symlink(other, marker.parent, platform === 'win32' ? 'junction' : 'dir');
    }
    const opened = await openDraft(manager, JSON.stringify(ws.changed));
    const rejected = await save(manager, opened);
    assert.equal(rejected.code, 'UNSUPPORTED_METADATA');
    assert.equal(marker.calls.opens, 0);
    assert.deepEqual(controlled.calls.opens, []);
    if (mode === 'file') assert.equal(await readFile(marker.parent, 'utf8'), 'outside protocol');
  });
}

for (const mode of ['replace', 'disappear', 'parent']) {
  test('writer observes marker ' + mode + ' before dispatch and preserves uncertain ownership', limits, async (t) => {
    let environment;
    environment = await setup(t, { replacement: {
      stageHandle(handle) {
        return wrap(handle, {
          async sync() {
            await handle.sync();
            const { marker, ws } = environment;
            if (mode === 'parent') {
              if (platform === 'win32') {
                await chmod(marker.parent, 0o500);
              } else {
                await rename(marker.parent, join(ws.parent, 'moved-local'));
                await mkdir(marker.parent, { mode: 0o700 });
              }
            } else await rename(marker.marker, join(ws.parent, 'moved-marker'));
            if (mode !== 'disappear' && !(mode === 'parent' && platform === 'win32')) {
              await writeFile(marker.marker, 'replacement must survive');
            }
          },
        });
      },
    } });
    const { ws, marker, manager, controlled } = environment;
    const opened = await openDraft(manager, JSON.stringify(ws.changed));
    const failure = await save(manager, opened);
    assert.equal(failure.code, 'OWNERSHIP_LOST');
    assert.equal(failure.ownership, 'uncertain');
    assert.equal(failure.cleanup, 'removed');
    assert.deepEqual(controlled.calls.renames, []);
    assert.equal(marker.calls.unlinks, 0);
    if (mode === 'parent' && platform === 'win32') {
      assert.match(await readFile(marker.marker, 'ascii'), /^1 /);
      await chmod(marker.parent, 0o700);
    } else if (mode !== 'disappear') assert.equal(await readFile(marker.marker, 'utf8'), 'replacement must survive');
    assert.equal((await manager.refresh()).status, 'loaded');
    assert.equal((await manager.open(catalog)).status, 'reconciliation-required');
  });
}

test('writer preserves a partial creation whose marker record cannot be verified', limits, async (t) => {
  const { ws, marker, manager, controlled } = await setup(t, { marker: {
    async openMarker(...args) {
      const handle = await open(...args);
      return wrap(handle, {
        async write(buffer, offset, _length, position) {
          return handle.write(buffer, offset, 1, position);
        },
      });
    },
  } });
  const opened = await openDraft(manager, JSON.stringify(ws.changed));
  assert.equal((await save(manager, opened)).code, 'OWNERSHIP_UNCERTAIN');
  assert.equal((await lstat(marker.marker)).size, 4);
  assert.equal(marker.calls.unlinks, 0);
  assert.deepEqual(controlled.calls.opens, []);
  assert.equal((await manager.closeWorkspace()), 'recovery-required');
});

test('writer preserves confirmed replacement and quarantines an unconfirmed release', limits, async (t) => {
  const { ws, marker, manager } = await setup(t, { marker: {
    async unlinkMarker() { throw new Error('test-owned release failure'); },
  } });
  const opened = await openDraft(manager, JSON.stringify(ws.changed));
  const receipt = await save(manager, opened);
  assert.equal(receipt.status, 'replacement-confirmed');
  assert.equal(receipt.ownership, 'uncertain');
  assert.equal(marker.calls.unlinks, 1);
  assert.equal(JSON.parse(await readFile(ws.destination, 'utf8')).name, ws.changed.name);
  assert.equal((await manager.acknowledge(opened.session, receipt.operation)).status, 'unavailable');
  assert.equal((await manager.refresh()).status, 'loaded');
  assert.equal((await manager.open(catalog)).status, 'reconciliation-required');
});

test('writer holds marker across dispatched cancellation, post-save directory sync and release', limits, async (t) => {
  const abort = new AbortController();
  let environment;
  let observedSync = false;
  environment = await setup(t, { replacement: {
    directorySync: 'supported',
    async rename(from, to) {
      await rename(from, to);
      abort.abort();
      assert.match(await readFile(environment.marker.marker, 'ascii'), /^1 /);
    },
    async openDirectory(...args) {
      const handle = await open(...args);
      return {
        stat: handle.stat.bind(handle), close: handle.close.bind(handle),
        async sync() {
          assert.match(await readFile(environment.marker.marker, 'ascii'), /^1 /);
          observedSync = true;
          throw new Error('test-owned directory sync failure');
        },
      };
    },
  } });
  const { ws, marker, manager } = environment;
  const opened = await openDraft(manager, JSON.stringify(ws.changed));
  const receipt = await save(manager, opened, undefined, abort.signal);
  assert.equal(observedSync, true);
  assert.equal(receipt.status, 'replaced-with-warning');
  assert.equal(receipt.directorySync, 'failed');
  assert.equal(receipt.cancellationRequestedAfterDispatch, true);
  assert.equal(receipt.ownership, 'released');
  assert.equal((await manager.acknowledge(opened.session, receipt.operation)).status, 'acknowledged');
  await missing(marker.marker);
});

for (const [label, expectedStatus, releaseFails, cancelDuringRelease] of [
  ['successful release', 'replacement-confirmed', false, true],
  ['failed release', 'replacement-confirmed', true, true],
  ['indeterminate dispatch and release', 'indeterminate', false, true],
  ['ordinary release without cancellation', 'replacement-confirmed', false, false],
]) {
  test('writer freezes the final cancellation indicator after ' + label, limits, async (t) => {
    const gate = barrier(t);
    const abort = new AbortController();
    const { ws, marker, manager, controlled } = await setup(t, {
      marker: {
        async unlinkMarker(path) {
          gate.reached();
          await gate.wait;
          if (releaseFails) throw new Error('test-owned marker release failure');
          await unlink(path);
        },
      },
      ...(expectedStatus === 'indeterminate' && {
        replacement: {
          async rename(from, to) {
            await rename(from, to);
            throw new Error('test-owned error after rename');
          },
        },
      }),
    });
    const draft = await openDraft(manager, JSON.stringify(ws.changed));
    const operation = save(manager, draft, undefined, abort.signal);
    let record;
    try {
      await Promise.race([gate.started, operation.then(() => assert.fail('Save settled before marker release.'))]);
      record = await readFile(marker.marker);
      assert.match(record.toString('ascii'), /^1 /);
      assert.equal(JSON.parse(await readFile(ws.destination, 'utf8')).name, ws.changed.name);
      assert.equal(manager.receipts().length, 0);
      if (cancelDuringRelease) abort.abort();
    } finally {
      gate.release();
    }

    const receipt = await operation;
    const retained = manager.receipts().at(-1);
    assert.equal(retained, receipt);
    assert.equal(receipt.status, expectedStatus);
    assert.equal(receipt.cancellationRequestedAfterDispatch, cancelDuringRelease);
    assert.equal(receipt.ownership, releaseFails ? 'uncertain' : 'released');
    assert.equal(receipt.cleanup, expectedStatus === 'indeterminate' ? 'missing' : 'consumed');
    assert.equal(controlled.calls.renames.length, 1);
    assert.equal(marker.calls.unlinks, 1);
    if (expectedStatus === 'replacement-confirmed') {
      const observed = await loadWorkspace(ws.token);
      assert.equal(observed.status, 'loaded');
      assert.equal(receipt.revision, observed.snapshot.revision);
    } else assert.equal(receipt.revision, undefined);
    abort.abort();
    assert.equal(manager.receipts().at(-1), receipt);
    assert.equal(receipt.cancellationRequestedAfterDispatch, cancelDuringRelease);
    if (releaseFails) {
      assert.deepEqual(await readFile(marker.marker), record);
      assert.equal((await manager.open(catalog)).status, 'reconciliation-required');
      const closing = manager.closeWorkspace();
      assert.equal(await closing, 'recovery-required');
      assert.equal(manager.closeWorkspace(), closing);
      assert.equal(await manager.closeWorkspace(), 'recovery-required');
    } else await missing(marker.marker);
  });
}

test('writer shutdown cancels pre-dispatch writer and drains exact stage and marker ownership', limits, async (t) => {
  const gate = barrier(t);
  const { ws, marker, manager, controlled, clock } = await setup(t, { replacement: {
    async openStage(...args) { gate.reached(); await gate.wait; return open(...args); },
  } });
  const draft = await openDraft(manager, JSON.stringify(ws.changed));
  const saving = save(manager, draft);
  await gate.started;
  const closed = manager.closeWorkspace();
  const repeatedClose = manager.closeWorkspace();
  assert.equal(manager.bind(ws.token), false);
  assert.equal(repeatedClose, closed);
  clock.set(30_000);
  assert.equal(await closed, 'pending');
  assert.equal(await repeatedClose, 'pending');
  assert.equal(manager.bind(ws.token), false);
  assert.match(await readFile(marker.marker, 'ascii'), /^1 /);
  gate.release();
  const cancelled = await saving;
  assert.equal(cancelled.status, 'aborted');
  assert.equal(cancelled.cleanup, 'removed');
  assert.equal(cancelled.ownership, 'released');
  assert.equal('cancellationRequestedAfterDispatch' in cancelled, false);
  assert.equal(await manager.closeWorkspace(), 'closed');
  assert.equal(clock.pending(), 0);
  assert.deepEqual(controlled.calls.renames, []);
  assert.equal(manager.draft(draft.session).dirty, true);
  await missing(marker.marker);
});

test('writer declines the active pre-dispatch deadline without using the queue deadline as an ownership timeout', limits, async (t) => {
  const gate = barrier(t);
  const { ws, marker, manager, clock, controlled } = await setup(t, { replacement: {
    async openStage(...args) { gate.reached(); await gate.wait; return open(...args); },
  } });
  const draft = await openDraft(manager, JSON.stringify(ws.changed));
  const operation = save(manager, draft);
  await gate.started;
  clock.set(120_000);
  assert.match(await readFile(marker.marker, 'ascii'), /^1 /);
  gate.release();
  const receipt = await operation;
  assert.equal(receipt.status, 'aborted');
  assert.equal(receipt.ownership, 'released');
  assert.deepEqual(controlled.calls.renames, []);
});

test('writer records confirmed but unverified replacement before releasing ownership', limits, async (t) => {
  let environment;
  environment = await setup(t, { replacement: {
    async rename(from, to) {
      await rename(from, to);
      const path = join(environment.ws.path, paymentsPath);
      await writeFile(path, 'invalid after the confirmed rename');
    },
  }, marker: {
    async unlinkMarker(path) {
      assert.equal((await environment.manager.open(catalog)).status, 'reconciliation-required');
      await unlink(path);
    },
  } });
  const { ws, marker, manager } = environment;
  const draft = await openDraft(manager, JSON.stringify(ws.changed));
  const receipt = await save(manager, draft);
  assert.equal(receipt.status, 'replaced-unverified');
  assert.equal(receipt.ownership, 'released');
  assert.ok(receipt.verificationIssues.includes('RELOAD_FAILED'));
  assert.equal(manager.draft(draft.session).dirty, true);
  assert.equal((await manager.acknowledge(draft.session, receipt.operation)).status, 'unavailable');
  await missing(marker.marker);
});

test('writer retains the exact marker when required stage cleanup is unconfirmed', limits, async (t) => {
  const { ws, marker, manager, controlled } = await setup(t, { replacement: {
    stageHandle(handle) { return wrap(handle, { write: async () => { throw new Error('test-owned write failure'); } }); },
    unlink: async () => { throw new Error('test-owned stage cleanup failure'); },
  } });
  const draft = await openDraft(manager, JSON.stringify(ws.changed));
  const receipt = await save(manager, draft);
  assert.equal(receipt.code, 'WRITE_FAILED');
  assert.equal(receipt.cleanup, 'unlink-failed');
  assert.equal(receipt.ownership, 'retained');
  assert.equal(marker.calls.unlinks, 0);
  assert.match(await readFile(marker.marker, 'ascii'), /^1 /);
  assert.equal(controlled.calls.opens.length, 1);
  assert.equal((await manager.closeWorkspace()), 'recovery-required');
});

for (const change of ['selected formatting', 'nonselected formatting', 'fixture formatting', 'invalid workspace']) {
  test('writer checks ' + change + ' in the fresh acquisition under ownership', limits, async (t) => {
    const { ws, marker, manager, controlled } = await setup(t);
    const draft = await openDraft(manager, JSON.stringify(ws.changed));
    const relative = change === 'selected formatting' ? catalog.path
      : change === 'fixture formatting' ? fixturePath : paymentsPath;
    const path = join(ws.path, relative);
    const before = await readFile(path, 'utf8');
    await writeFile(path, change === 'invalid workspace' ? '{invalid synthetic JSON' : before + '\n');
    const receipt = await save(manager, draft);
    const code = change === 'selected formatting' ? 'SELECTED_BYTES_CHANGED'
      : change === 'fixture formatting' ? 'STALE_REVISION' : 'CURRENT_WORKSPACE_INVALID';
    if (change === 'nonselected formatting') {
      assert.equal(receipt.status, 'replacement-confirmed');
      assert.equal(controlled.calls.renames.length, 1);
      assert.equal(await readFile(path, 'utf8'), before + '\n');
    } else {
      assert.equal(receipt.code, code);
      assert.deepEqual(controlled.calls.opens, []);
    }
    assert.equal(receipt.ownership, 'released');
    assert.equal(marker.calls.opens, 1);
    await missing(marker.marker);
  });
}

function worker(t, ws, name, mode) {
  const child = fork(mode === 'public' ? publicWorkerPath : workerPath, [ws.path, name, mode],
    { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  const output = [];
  const messages = [];
  const listeners = new Set();
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (text) => output.push(text));
  child.on('message', (message) => {
    messages.push(message);
    for (const notify of listeners) notify();
  });
  const exit = new Promise((resolve) => child.once('exit', (code, signal) => {
    resolve({ code, signal });
    for (const notify of listeners) notify();
  }));
  function receive(event) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        listeners.delete(check);
        reject(new Error('Worker timed out waiting for ' + event + ' ' + output.join('')));
      }, 8_000);
      function check() {
        const index = messages.findIndex((message) => message.event === event);
        if (index >= 0 || child.exitCode !== null || child.signalCode !== null) {
          listeners.delete(check);
          clearTimeout(timeout);
          if (index >= 0) resolve(messages.splice(index, 1)[0]);
          else reject(new Error('Worker exited before ' + event + ' ' + output.join('')));
        }
      }
      listeners.add(check);
      check();
    });
  }
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    return exit;
  }
  t.after(stop);
  return { receive, send: (command) => child.send(command), exit, stop };
}

test('writer serializes real cooperating processes and an explicit later save rejects the stale opening', limits, async (t) => {
  const { ws, marker } = await setup(t);
  const a = worker(t, ws, 'Process A accepted edit', 'pause');
  const b = worker(t, ws, 'Process B retained draft', 'normal');
  try {
    assert.equal((await a.receive('ready')).revision, (await b.receive('ready')).revision);
    a.send('save');
    await a.receive('staged');
    const record = await readFile(marker.marker);
    b.send('save');
    const busy = await b.receive('attempt');
    assert.equal(busy.code, 'OWNER_BUSY');
    assert.equal(busy.preserved, true);
    assert.deepEqual(await readFile(marker.marker), record);
    a.send('continue');
    const accepted = await a.receive('attempt');
    assert.equal(accepted.status, 'replacement-confirmed');
    assert.equal(accepted.ownership, 'released');
    assert.equal(accepted.preserved, true);
    await missing(marker.marker);
    b.send('save');
    const stale = await b.receive('attempt');
    assert.equal(stale.code, 'STALE_REVISION');
    assert.equal(stale.cleanup, 'not-created');
    assert.equal(stale.ownership, 'released');
    assert.equal(stale.preserved, true);
    assert.equal(JSON.parse(await readFile(ws.destination, 'utf8')).name, 'Process A accepted edit');
    for (const child of [a, b]) {
      child.send('close');
      assert.equal((await child.receive('closed')).outcome, 'closed');
      assert.deepEqual(await child.exit, { code: 0, signal: null });
    }
  } finally { await Promise.all([a.stop(), b.stop()]); }
});

test('writer restart preserves a real interrupted owner marker and its orphan stage while allowing reads', limits, async (t) => {
  const { ws, marker } = await setup(t);
  const interrupted = worker(t, ws, 'Interrupted editor', 'pause');
  try {
    await interrupted.receive('ready');
    interrupted.send('save');
    await interrupted.receive('staged');
    assert.equal((await interrupted.stop()).signal, 'SIGKILL');
    const original = await readFile(marker.marker);
    const staged = (await readdir(join(ws.path, 'services'))).filter((name) => name.startsWith('.studio-save-'));
    assert.equal(staged.length, 1);
    const next = worker(t, ws, 'Recovery reader', 'public');
    try {
      await next.receive('ready');
      next.send('save');
      const blocked = await next.receive('attempt');
      assert.equal(blocked.status, 'busy');
      assert.equal(blocked.reason, 'OWNER_BUSY');
      assert.equal(blocked.draft.dirty, true);
      assert.equal(JSON.parse(blocked.draft.text).name, 'Recovery reader');
      assert.deepEqual(await readFile(marker.marker), original);
      assert.ok((await readdir(join(ws.path, 'services'))).includes(staged[0]));
      assert.equal((await loadWorkspace(ws.token)).status, 'loaded');
      next.send('close');
      assert.equal((await next.receive('closed')).outcome, 'closed');
      assert.deepEqual(await next.exit, { code: 0, signal: null });
    } finally { await next.stop(); }
  } finally { await interrupted.stop(); }
});

test('public writers racing the first save preserve the losing process draft', limits, async (t) => {
  const ws = await workspace(t);
  const processes = ['First production edit', 'Second production edit']
    .map((name) => ({ name, child: worker(t, ws, name, 'public') }));
  try {
    const ready = await Promise.all(processes.map(({ child }) => child.receive('ready')));
    assert.equal(ready[0].revision, ready[1].revision);
    for (const { child } of processes) child.send('save');
    const attempts = await Promise.all(processes.map(async (process) => ({ ...process, result: await process.child.receive('attempt') })));
    const winner = attempts.find(({ result }) => result.status === 'saved');
    assert.ok(winner, JSON.stringify(attempts.map(({ result }) => result)));
    const loser = attempts.find(({ result }) => result.status !== 'saved');
    assert.ok(loser, 'Both processes claimed success');
    assert.ok(['busy', 'conflict'].includes(loser.result.status), JSON.stringify(loser.result));
    if (loser.result.status === 'busy') loser.child.send('save');
    const stale = loser.result.status === 'busy' ? await loser.child.receive('attempt') : loser.result;
    assert.equal(stale.status, 'conflict', JSON.stringify(stale));
    assert.equal(stale.reason, 'STALE_REVISION');
    assert.equal(stale.draft.dirty, true);
    assert.equal(JSON.parse(stale.draft.text).name, loser.name);
    assert.equal(JSON.parse(await readFile(ws.destination, 'utf8')).name, winner.name);
    for (const { child } of processes) {
      child.send('close');
      assert.equal((await child.receive('closed')).outcome, 'closed');
      assert.deepEqual(await child.exit, { code: 0, signal: null });
    }
  } finally { await Promise.all(processes.map(({ child }) => child.stop())); }
});

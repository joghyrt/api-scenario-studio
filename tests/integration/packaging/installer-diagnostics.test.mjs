
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { inspectInstallerState, observeInstallation, ownedCleanup, readInstallerUsage, removePartialPrefix,
  requireInstallExit } from './installer-diagnostics.mjs';

const phase = 'initial-install';
const privateText = 'private-path/private-project SECRET_SYNTHETIC_123';

function temporary(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'installer-diagnostics-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function observe(t, source, options = {}) {
  const events = [];
  const child = () => spawn(process.execPath, ['-e', source], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const result = observeInstallation(options.start ?? child, { phase, report: (event) => events.push(event), timeoutMs: 2000, ...options });
  t.after(result.finish);
  return { ...result, events };
}

test('settles successful npm-shaped children with monotonic timing, bytes and valid usage', { timeout: 5000 }, async (t) => {
  const file = join(temporary(t), 'usage.json');
  writeFileSync(file, '{"maxRSS":42,"userCPUTime":25,"systemCPUTime":3}');
  const run = observe(t, 'process.stdout.write("abc")', { readUsage: () => readInstallerUsage(file) });
  assert.equal(run.events[0].phase, phase);
  const outcome = await run.result;
  requireInstallExit(phase, outcome);
  assert.deepEqual(outcome, { exitCode: 0, exitSignal: null, termination: 'exited', settled: true,
    stdoutBytes: 3, stderrBytes: 0, usage: { maxRssKiB: 42, cpuMicroseconds: 28 }, failureState: null });
  assert.deepEqual(run.events.map(({ event }) => event), ['phase-start', 'phase-settlement']);
  assert.ok(run.events[1].elapsedMs >= 0);
  assert.equal(run.events[1].deadlineMs, 2000);
});

test('classifies expected missing archive and never emits private output', { timeout: 5000 }, async (t) => {
  const expected = 'expected-failed-sibling';
  const run = observe(t, 'process.stderr.write("ENOENT ' + privateText + '"); process.exitCode = 1', { phase: expected });
  const outcome = await run.result;
  assert.equal(outcome.exitCode, 1);
  assert.equal(outcome.termination, 'missing-archive');
  assert.throws(() => requireInstallExit(expected, outcome), { status: 1, termination: 'missing-archive' });
  assert.ok(outcome.stderrBytes > privateText.length);
  assert.doesNotMatch(JSON.stringify(run.events), /SECRET_SYNTHETIC|private-project/u);
});

test('reports spawn failure with no command or directory exposure', { timeout: 5000 }, async (t) => {
  const executable = join(temporary(t), 'private-project');
  const run = observe(t, '', { start: () => spawn(executable, [], { stdio: ['ignore', 'pipe', 'pipe'] }) });
  assert.equal((await run.result).termination, 'spawn-error');
  assert.equal(run.events[1].settled, true);
  assert.doesNotMatch(JSON.stringify(run.events), /private-project/u);
});

test('deadline requests termination first and cleanup leaves the timeout failed', { timeout: 5000 }, async (t) => {
  const run = observe(t, 'setInterval(() => {}, 1000)', {
    timeoutMs: 100,
    readUsage: () => assert.fail('Killed child did not provide usage'),
    inspectFailure: () => {
      assert.equal(run.child.signalCode, 'SIGKILL');
      return { prefix: { entries: 0 } };
    },
  });
  const outcome = await run.result;
  assert.equal(outcome.exitSignal, 'SIGKILL');
  assert.equal(outcome.settled, true);
  assert.equal(outcome.usage, null);
  assert.deepEqual(outcome.failureState, { prefix: { entries: 0 } });
  await run.finish();
  assert.throws(() => requireInstallExit(phase, outcome), { termination: 'deadline' });
  assert.equal(run.events.length, 2);
});

test('output cap remains the primary failure if diagnostic collection fails', { timeout: 5000 }, async (t) => {
  const run = observe(t, 'process.stderr.write("' + privateText + '".repeat(50)); setInterval(() => {}, 1000)', {
    outputLimit: 64, inspectFailure: () => { throw new Error(privateText); },
  });
  const outcome = await run.result;
  assert.ok(outcome.stderrBytes > 64);
  assert.equal(outcome.termination, 'output-cap');
  assert.equal(outcome.settled, true);
  assert.equal(outcome.failureState, null);
  assert.doesNotMatch(JSON.stringify(run.events), /SECRET_SYNTHETIC|private-project/u);
});

test('distinguishes a deliberate interruption from a deadline', { timeout: 5000 }, async (t) => {
  const run = observe(t, 'process.stdout.write("ready"); setInterval(() => {}, 1000)', { phase: 'controlled-interruption' });
  await once(run.child.stdout, 'data');
  assert.ok(run.interrupt());
  const outcome = await run.result;
  assert.equal(outcome.settled, true);
  assert.equal(outcome.termination, 'controlled-interruption');
  assert.equal(outcome.exitSignal, 'SIGKILL');
});

test('inspects fixed presence and bounded numeric evidence without following a directory link', { timeout: 5000 }, (t) => {
  const root = temporary(t);
  const prefix = join(root, 'prefix');
  const cache = join(root, 'cache');
  const unowned = join(root, 'outside');
  const pkg = join(prefix, 'node_modules', 'studio-test');
  const bin = join(prefix, 'node_modules', '.bin');
  mkdirSync(pkg, { recursive: true });
  mkdirSync(bin);
  mkdirSync(unowned);
  mkdirSync(cache);
  writeFileSync(join(pkg, 'LICENSE'), 'a');
  writeFileSync(join(bin, 'studio'), 'b');
  writeFileSync(join(unowned, 'private-project'), privateText);
  symlinkSync(unowned, join(cache, 'private-project'), process.platform === 'win32' ? 'junction' : 'dir');
  const full = inspectInstallerState(prefix, cache, 'studio-test', ['studio']);
  assert.equal(full.materialized, true);
  assert.equal(full.shimsPresent, true);
  assert.deepEqual(full.prefix, { entries: 5, bytes: 2, incomplete: false });
  assert.deepEqual(full.cache, { entries: 1, bytes: 0, incomplete: true });
  const limited = inspectInstallerState(prefix, cache, 'studio-test', ['studio'], { maxEntries: 1, maxBytes: 1 });
  assert.equal(limited.prefix.entries + limited.cache.entries, 1);
  assert.equal(limited.prefix.incomplete, true);
  assert.doesNotMatch(JSON.stringify([full, limited]), /private-project|SECRET_SYNTHETIC/u);
});

test('cleanup records owned settlement, sentinel and removal outcomes after failures', { timeout: 5000 }, async () => {
  const events = [];
  const report = (event) => events.push(event);
  const removed = [];
  await assert.rejects(ownedCleanup({
    processes: [{ finish: () => {}, isSettled: () => true },
      { finish: () => { throw new Error(privateText); }, isSettled: () => true }],
    sentinel: () => { throw new Error(privateText); }, directories: ['outside', 'output'],
    remove: (id) => {
      removed.push(id);
      if (id === 'outside') throw new Error(privateText);
    }, report,
  }), /Packaging test cleanup failed/u);
  assert.deepEqual(removed, ['outside', 'output']);
  assert.equal(events[1].processCleanups, 1);
  assert.equal(events[1].processCleanupFailures, 1);
  assert.equal(events[1].unresolvedProcesses, 0);
  assert.equal(events[1].sentinel, 'rejected');
  assert.equal(events[1].removalFailures, 1);
  assert.equal(events[1].directoriesRemoved, 1);
  assert.throws(() => removePartialPrefix(() => { throw new Error(privateText); }, report), /partial prefix/u);
  assert.equal(events[3].outcome, 'failed');
  assert.doesNotMatch(JSON.stringify(events), /SECRET_SYNTHETIC|private-project/u);
});

test('confirmed process exit precedes sentinel shutdown and normal directory cleanup', { timeout: 5000 }, async (t) => {
  const root = temporary(t);
  const prefix = join(root, 'owned');
  mkdirSync(prefix);
  const run = observe(t, '');
  const events = [];
  await ownedCleanup({
    processes: [run],
    sentinel: () => { assert.equal(run.isSettled(), true); assert.ok(existsSync(prefix)); },
    directories: [prefix],
    remove: rmdirSync,
    report: (event) => events.push(event),
  });
  assert.ok(!existsSync(prefix));
  assert.deepEqual(events[1], { event: 'phase-settlement', phase: 'final-cleanup', deadlineMs: null,
    elapsedMs: events[1].elapsedMs, outcome: 'complete', processCleanups: 1, processCleanupFailures: 0,
    unresolvedProcesses: 0, sentinel: 'fulfilled', directoriesRemoved: 1, directoriesRetained: 0, removalFailures: 0 });
});

test('confirmed process exit followed by directory removal failure reports settled ownership', { timeout: 5000 }, async (t) => {
  const run = observe(t, '');
  requireInstallExit(phase, await run.result);
  const events = [];
  await assert.rejects(ownedCleanup({
    processes: [run], sentinel: () => {}, directories: ['owned'],
    remove: () => { throw new Error(privateText); }, report: (record) => events.push(record),
  }), /Packaging test cleanup failed/u);
  assert.equal(events[1].unresolvedProcesses, 0);
  assert.equal(events[1].directoriesRetained, 0);
  assert.equal(events[1].removalFailures, 1);
});

test('an unresolved child retains its owned directory and the original deadline failure', { timeout: 5000 }, async (t) => {
  const prefix = temporary(t);
  writeFileSync(join(prefix, 'owned'), '');
  const child = new EventEmitter();
  const calls = [];
  child.stdout = Object.assign(new EventEmitter(), { destroy: () => calls.push('stdout') });
  child.stderr = Object.assign(new EventEmitter(), { destroy: () => calls.push('stderr') });
  child.kill = (signal) => { calls.push(signal); return true; };
  child.unref = () => calls.push('unref');
  const events = [];
  const report = (record) => events.push(record);
  const run = observeInstallation(() => child, { phase, report, timeoutMs: 20, settlementMs: 20,
    inspectFailure: () => { calls.push('inspect'); } });
  const outcome = await run.result;
  assert.equal(outcome.settled, false);
  assert.throws(() => requireInstallExit(phase, outcome), { termination: 'deadline' });
  await assert.rejects(ownedCleanup({
    processes: [run], sentinel: () => calls.push('sentinel'), directories: [prefix],
    remove: () => calls.push('remove'), report,
  }), /Packaging test cleanup failed/u);
  assert.deepEqual(calls, ['SIGKILL', 'stdout', 'stderr', 'unref', 'sentinel']);
  assert.ok(existsSync(join(prefix, 'owned')));
  assert.equal(events[3].unresolvedProcesses, 1);
  assert.equal(events[3].directoriesRetained, 1);
  assert.doesNotMatch(JSON.stringify(events), /installer-diagnostics-/u);
});

test('failed diagnostic recording preserves the deadline and does not prevent confirmed cleanup', { timeout: 5000 }, async (t) => {
  const run = observeInstallation(() => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }), {
    phase, timeoutMs: 100, report: () => { throw new Error(privateText); },
  });
  t.after(() => assert.rejects(run.finish(), /Installer diagnostic evidence could not be saved/u));
  const outcome = await run.result;
  assert.equal(outcome.settled, true);
  assert.throws(() => requireInstallExit(phase, outcome), { termination: 'deadline' });
  const removed = [];
  await assert.rejects(ownedCleanup({
    processes: [run], directories: ['owned'], remove: (directory) => removed.push(directory),
    report: () => { throw new Error(privateText); },
  }), /Packaging test cleanup failed/u);
  assert.deepEqual(removed, ['owned']);
});

test('a failed final report fails qualification even after successful teardown', { timeout: 5000 }, async () => {
  const removed = [];
  await assert.rejects(ownedCleanup({
    processes: [], sentinel: () => {}, directories: ['owned'],
    remove: (directory) => removed.push(directory),
    report: (record) => { if (record.event === 'phase-settlement') throw new Error(privateText); },
  }), /Installer diagnostic evidence could not be saved/u);
  assert.deepEqual(removed, ['owned']);
});

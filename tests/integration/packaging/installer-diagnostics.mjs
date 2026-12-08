
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { lstatSync, opendirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readBoundedFile } from '../../../scripts/release/files.mjs';
import { processLimits } from '../../../scripts/release/process.mjs';

const phases = new Set([
  'containment-preflight', 'initial-install', 'expected-failed-sibling', 'controlled-interruption',
  'new-sibling-install', 'uninstall-sibling', 'reinstall', 'uninstall-previous', 'uninstall-reinstall',
  'partial-prefix-removal', 'final-cleanup',
]);
const signals = new Set(['SIGKILL', 'SIGTERM', 'SIGINT', 'SIGHUP', 'SIGABRT', 'SIGSEGV']);
const settlementMs = 10_000;

function startPhase(phase, report, deadlineMs) {
  assert.ok(phases.has(phase), 'Unknown qualification phase');
  const start = performance.now();
  report({ event: 'phase-start', phase, deadlineMs });
  return (fields) => report({ event: 'phase-settlement', phase, deadlineMs,
    elapsedMs: Math.round(performance.now() - start), ...fields });
}

function collect(read) {
  try {
    return read();
  } catch {
    return null;
  }
}

export function readInstallerUsage(file) {
  const { maxRSS, userCPUTime, systemCPUTime } = JSON.parse(readBoundedFile(file, 4096).toString('utf8'));
  const cpuMicroseconds = userCPUTime + systemCPUTime;
  return [maxRSS, userCPUTime, systemCPUTime, cpuMicroseconds].every((value) => Number.isSafeInteger(value) && value >= 0)
    ? { maxRssKiB: maxRSS, cpuMicroseconds } : null;
}

function ordinaryDirectory(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat?.isDirectory() && realpathSync(path) === path;
}

// Only the settled installer's owned directories are scanned. No file contents
// are opened. Skip links, junctions and redirected directories before descent.
export function inspectInstallerState(prefix, cache, packageName, launcherFiles, {
  maxEntries = 8192, maxBytes = 32 * 1024 ** 2,
} = {}) {
  let entriesLeft = maxEntries;
  let bytesLeft = maxBytes;
  function scan(root) {
    const summary = { entries: 0, bytes: 0, incomplete: false };
    function walk(path, depth = 0) {
      if (depth >= 32) {
        summary.incomplete = true;
        return false;
      }
      const entries = opendirSync(path);
      try {
        for (let entry; (entry = entries.readSync()) !== null;) {
          if (entriesLeft === 0 || bytesLeft === 0) {
            summary.incomplete = true;
            return false;
          }
          entriesLeft--;
          summary.entries++;
          const child = join(path, entry.name);
          const stat = lstatSync(child);
          if (stat.isDirectory() && ordinaryDirectory(child)) {
            if (!walk(child, depth + 1)) return false;
          } else if (stat.isFile() && stat.nlink === 1 && realpathSync(child) === child) {
            const counted = Math.min(stat.size, bytesLeft);
            summary.bytes += counted;
            bytesLeft -= counted;
            if (counted !== stat.size) {
              summary.incomplete = true;
              return false;
            }
          } else {
            summary.incomplete = true;
          }
        }
        return true;
      } finally {
        entries.closeSync();
      }
    }
    try {
      if (ordinaryDirectory(root)) walk(root);
      else summary.incomplete = true;
    } catch {
      summary.incomplete = true;
    }
    return summary;
  }

  const modules = join(prefix, 'node_modules');
  const pkg = join(modules, packageName);
  const bin = join(modules, '.bin');
  const haveModules = ordinaryDirectory(prefix) && ordinaryDirectory(modules);
  const materialized = haveModules && ordinaryDirectory(pkg)
    && Boolean(lstatSync(join(pkg, 'LICENSE'), { throwIfNoEntry: false })?.isFile());
  const shimsPresent = haveModules && ordinaryDirectory(bin)
    && launcherFiles.some((file) => Boolean(lstatSync(join(bin, file), { throwIfNoEntry: false })));
  return { materialized: Boolean(materialized), shimsPresent: Boolean(shimsPresent), prefix: scan(prefix), cache: scan(cache) };
}

export function observeInstallation(spawnChild, {
  phase, report, readUsage = () => null, inspectFailure = () => null,
  timeoutMs = processLimits.installMs, outputLimit = processLimits.outputBytes,
}) {
  const settle = startPhase(phase, report, timeoutMs);
  let child;
  let spawnError = false;
  let reason;
  let deadline;
  let grace;
  let closed = false;
  let finished = false;
  let stdoutBytes = 0;
  let stderrBytes = 0;
  const stderr = [];
  let resolveResult;
  const result = new Promise((resolve) => { resolveResult = resolve; });

  function complete(code, signal) {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    clearTimeout(grace);
    const missingArchive = phase === 'expected-failed-sibling' && Number.isInteger(code) && code !== 0
      && /\bENOENT\b/u.test(Buffer.concat(stderr).toString('utf8'));
    const termination = reason ?? (spawnError ? 'spawn-error' : missingArchive ? 'missing-archive'
      : code === 0 ? 'exited' : signal ? 'signal' : 'nonzero-exit');
    const usage = !signal && closed && !spawnError && !reason ? collect(readUsage) : null;
    const failureState = closed && termination !== 'exited' && termination !== 'controlled-interruption'
      ? collect(inspectFailure) : null;
    const outcome = {
      exitCode: Number.isInteger(code) ? code : null,
      exitSignal: signals.has(signal) ? signal : signal ? 'other' : null,
      termination, settled: closed, stdoutBytes, stderrBytes, usage, failureState,
    };
    settle(outcome);
    resolveResult(outcome);
  }

  function terminate(request) {
    if (closed || reason) return false;
    reason = request;
    grace = setTimeout(() => complete(null, null), settlementMs);
    try {
      return child.kill('SIGKILL');
    } catch {
      return false;
    }
  }

  try {
    child = spawnChild();
  } catch {
    spawnError = true;
    closed = true;
    complete(null, null);
  }
  if (child) {
    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes + stderrBytes > outputLimit) terminate('output-cap');
    });
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stdoutBytes + stderrBytes > outputLimit) terminate('output-cap');
      else if (phase === 'expected-failed-sibling') stderr.push(chunk);
    });
    child.on('error', () => { if (!child.pid) spawnError = true; });
    child.once('close', (code, signal) => {
      closed = true;
      complete(code, signal);
    });
    deadline = setTimeout(() => terminate('deadline'), timeoutMs);
  }
  return {
    result,
    child,
    interrupt: () => terminate('controlled-interruption'),
    async finish() {
      if (!closed && !reason) terminate('cleanup');
      if (!closed) await result;
      assert.ok(closed, 'Installer child did not settle after termination');
    },
  };
}

export function requireInstallExit(phase, outcome) {
  if (outcome.termination === 'exited' && outcome.settled) return;
  throw Object.assign(new Error('Installer phase ' + phase + ' ended with ' + outcome.termination), {
    termination: outcome.termination, status: outcome.exitCode,
  });
}

export async function ownedCleanup({ processes, sentinel, directories, remove, report }) {
  const settle = startPhase('final-cleanup', report, null);
  const results = await Promise.allSettled(processes.map(async (finish) => finish()));
  const missed = results.filter(({ status }) => status === 'rejected').length;
  const { status: sentinelStatus } = sentinel
    ? (await Promise.allSettled([Promise.resolve().then(sentinel)]))[0] : { status: 'unavailable' };
  let removed = 0;
  let removalFailures = 0;
  for (const directory of directories) {
    if (!directory) continue;
    try {
      await remove(directory);
      removed++;
    } catch {
      removalFailures++;
    }
  }
  const failed = missed > 0 || sentinelStatus === 'rejected' || removalFailures > 0;
  settle({ outcome: failed ? 'failed' : 'complete', processCleanups: results.length - missed,
    processCleanupFailures: missed, sentinel: sentinelStatus, directoriesRemoved: removed, removalFailures });
  assert.ok(!failed, 'Packaging test cleanup failed');
}

export function removePartialPrefix(remove, report) {
  const settle = startPhase('partial-prefix-removal', report, null);
  try {
    remove();
  } catch {
    settle({ outcome: 'failed' });
    throw new Error('The owned partial prefix could not be removed');
  }
  settle({ outcome: 'complete' });
}

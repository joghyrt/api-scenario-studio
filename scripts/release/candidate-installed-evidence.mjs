import assert from 'node:assert/strict';
import { isSha256, pinnedToolchain } from './candidate-admission.mjs';
import { limits } from './files.mjs';
import { processLimits } from './process.mjs';

export const candidateProfiles = Object.freeze(['darwin-arm64', 'linux-x64', 'win32-x64']);
export const installedEvidenceVersion = 3;
const chromium = '159.0.8154.6';
const checkoutReplay = '298d7599ecf295e18ae62ca0882809aa6d72965acbd3105b29d7fa18357ca5c6';
const typedReplay = '486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3';
const checkoutStatuses = [200, 503, 200];
const containmentByProfile = {
  'darwin-arm64': 'seatbelt', 'linux-x64': 'bubblewrap', 'win32-x64': 'node-permission-model',
};
const resourceStages = ['resource profile', 'startup and idle summary', 'interactive listeners and HTTP', 'browser failure cleanup'];
const productStages = ['installed checkout', 'typed replay', 'installed control', 'installed editor', 'save recovery', 'installer recovery'];
const resultLimit = 256 * 1024;
const diskLimit = 32 * 1024 ** 2;

const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= min && value <= max;
const timing = (value, min = 0) => Number.isFinite(value) && value >= min;

function times(values, message) {
  assert.ok(values.every((value) => timing(value)), message);
}

function distribution({ min, median, p95, max }) {
  assert.ok([min, median, p95, max].every((value) => timing(value)) && min <= median && median <= p95 && p95 <= max,
    'Invalid measurement distribution');
}

function summarize(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return { min: sorted[0], median: (sorted[middle - 1] + sorted[middle]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1], max: sorted.at(-1) };
}

function memory(record, minimum = 1, span = 0) {
  assert.ok(record, 'Missing memory observations');
  if (minimum === 0 && record.status === 'unavailable') {
    assert.deepEqual(record, { status: 'unavailable', samples: 0 }, 'Unavailable memory must have zero samples');
    return;
  }
  assert.equal(record.status, 'sampled', 'Expected sampled memory');
  assert.ok(integer(record.samples, Math.max(minimum, 1)), 'Invalid memory sample count');
  assert.ok(timing(record.sampleSpanMs, span), 'Invalid memory sample span');
  assert.ok(integer(record.gapsOver750Ms, 0, record.samples - 1));
  for (const sample of [record.rssBytes, record.heapUsedBytes]) {
    assert.ok(sample && typeof sample === 'object', 'Missing or malformed memory distribution');
    const { min, median, p95, max } = sample;
    distribution(sample);
    const medianFraction = median % 1;
    assert.ok([min, p95, max].every((value) => integer(value, 1))
      && (medianFraction === 0 || (record.samples % 2 === 0 && medianFraction === 0.5)),
    'Expected positive byte counts in sampled memory');
    if (record.samples === 1) {
      assert.deepEqual([median, p95, max], [min, min, min], 'A single sample has one observed value');
    }
  }
  if (record.samples === 1) {
    assert.deepEqual([record.sampleSpanMs, record.intervalsMs], [0, null]);
  } else {
    assert.ok(record.sampleSpanMs > 0);
    distribution(record.intervalsMs);
    assert.ok(record.intervalsMs.min > 0);
    assert.ok(record.sampleSpanMs + 1 >= record.intervalsMs.min * (record.samples - 1)
      && record.sampleSpanMs - 1 <= record.intervalsMs.max * (record.samples - 1), 'Memory span disagrees with sample intervals');
  }
}

function browserMemory(record) {
  assert.ok(record, 'Missing browser working-set observation');
  if (record.status === 'unavailable') {
    assert.deepEqual(record, { status: 'unavailable' });
    return;
  }
  const { status, expected, matched, departed, missingStillReported, newAfterQuery, sampledSumBytes } = record;
  assert.ok(integer(expected, 1) && integer(matched, 0, expected));
  assert.ok([departed, missingStillReported, newAfterQuery].every((value) => integer(value)));
  assert.equal(departed + missingStillReported, expected - matched);
  assert.equal(status, matched === expected && newAfterQuery === 0 ? 'complete' : 'incomplete');
  assert.ok(matched === 0 ? sampledSumBytes === null : integer(sampledSumBytes, 1));
}

function sockets({ serverConnectionsAccepted, serverConnectionsClosed, clientConnections }) {
  assert.ok(integer(serverConnectionsAccepted));
  assert.equal(serverConnectionsClosed, serverConnectionsAccepted, 'Owned server socket counts are unbalanced');
  if (clientConnections) {
    assert.ok(integer(clientConnections.attempts) && integer(clientConnections.connected, 0, clientConnections.attempts));
    assert.equal(clientConnections.closed, clientConnections.attempts, 'Owned client socket counts are unbalanced');
  }
}

function browserShutdown({ browserDisconnected, browserShutdownMs, browserProcessesVerifiedExited, browserProcessCleanup }) {
  assert.equal(browserDisconnected, true, 'Browser disconnection evidence is missing');
  assert.ok(timing(browserShutdownMs) && integer(browserProcessesVerifiedExited));
  assert.equal(browserProcessCleanup, browserProcessesVerifiedExited > 0 ? 'observed identities exited' : 'identities unavailable');
}

function launcherShutdown(record) {
  assert.equal(record.launcherVerifiedExited, true);
  assert.ok(integer(record.listenersClosed, 1) && record.clientConnections);
  times([record.launcherShutdownMs, record.controlPortClosureCheckMs], 'Missing launcher shutdown timings');
  sockets(record);
}

function shutdown(record) {
  launcherShutdown(record);
  browserShutdown(record);
}

function ownedRunListeners(record, expected) {
  assert.deepEqual([record.listenersClosed, record.portsRefused], [expected, expected]);
  assert.ok(record.clientConnections && integer(record.clientConnections.connected, expected)
    && integer(record.serverConnectionsAccepted, expected));
  sockets(record);
}

function verifyToolchainObservations(record) {
  assert.deepEqual(record.buildToolchain, pinnedToolchain, 'Incorrect canonical build toolchain');
  assert.deepEqual(record.qualificationToolchain, pinnedToolchain, 'Missing or incorrect observed qualification toolchain');
}

function verifyArchive(record, profile, identity, observation) {
  assert.deepEqual(record.source, identity.source, 'Installed archive source differs from the candidate');
  verifyToolchainObservations(record);
  assert.deepEqual([record.compressedBytes, record.inflatedBytes, record.files, record.fileInventorySha256,
    record.runtimeSbomSha256, record.lockfileSha256, record.dependencyGraphSha256, record.checksumsSha256],
  [observation.tarball.bytes, observation.tarball.inflatedBytes, observation.files, observation.fileInventorySha256,
    observation.runtimeSbomSha256, observation.lockfileSha256, observation.dependencyGraphSha256, observation.checksumsSha256],
  'Installed archive measurements differ from authenticated build observations');
  assert.equal(record.verifiedArchiveSbomAndChecksums, true);
  assert.equal(record.releaseManifestSha256, identity.manifestSha256);
  assert.equal(record.installerDeadlineMs, processLimits.installMs);
  assert.equal(record.containment, containmentByProfile[profile]);
  assert.equal(record.shims, profile === 'win32-x64' ? 12 : 4);
  assert.deepEqual([record.externalPaths, record.externalDistributions], [57, 48]);
  assert.ok(integer(record.sbomComponents, record.externalDistributions, limits.files) && integer(record.sbomEdges, 1));
  assert.equal(record.verifiedSchemas, 4);
  assert.equal(record.installedExecutableInvoked, true);
}

function checkInstallerDiagnostics(rows, profile, resources) {
  const phases = [
    ...(profile === 'win32-x64' ? [] : ['containment-preflight']), 'initial-install',
    ...(resources ? [] : ['expected-failed-sibling', 'controlled-interruption', 'partial-prefix-removal',
      'new-sibling-install', 'uninstall-sibling', 'reinstall']),
    'uninstall-previous', ...(resources ? [] : ['uninstall-reinstall']), 'final-cleanup',
  ];
  assert.equal(rows.length, phases.length * 2, 'Incomplete installer diagnostic stages');
  for (const [index, phase] of phases.entries()) {
    const [start, end] = rows.slice(index * 2, index * 2 + 2);
    const cleanup = phase === 'partial-prefix-removal' || phase === 'final-cleanup';
    const deadline = cleanup ? null : processLimits.installMs;
    assert.deepEqual([start.phase, start.event, start.deadlineMs, end.phase, end.event, end.deadlineMs],
      [phase, 'phase-start', deadline, phase, 'phase-settlement', deadline], 'Unexpected installer diagnostic phase');
    assert.ok(integer(end.elapsedMs) && (cleanup || end.elapsedMs <= deadline + 10_000));
    if (cleanup) {
      assert.equal(end.outcome, 'complete', 'Installer cleanup did not complete');
      if (phase === 'final-cleanup') {
        assert.deepEqual([end.processCleanupFailures, end.unresolvedProcesses, end.sentinel,
          end.directoriesRemoved, end.directoriesRetained, end.removalFailures], [0, 0, 'fulfilled', 1, 0, 0]);
        const installers = phases.length - (resources ? 1 : 2);
        assert.equal(end.processCleanups, installers + (resources ? 14 : 3));
      }
      continue;
    }
    assert.equal(end.settled, true, 'Installer process ownership is unresolved');
    assert.ok(integer(end.stdoutBytes) && integer(end.stderrBytes)
      && end.stdoutBytes + end.stderrBytes <= processLimits.outputBytes);
    switch (phase) {
      case 'controlled-interruption':
        assert.deepEqual([end.termination, end.exitCode, end.exitSignal], ['controlled-interruption', null, 'SIGKILL']);
        break;
      case 'expected-failed-sibling':
        assert.equal(end.termination, 'missing-archive');
        assert.ok(integer(end.exitCode, 1) && end.exitSignal === null);
        break;
      default:
        assert.deepEqual([end.termination, end.exitCode, end.exitSignal], ['exited', 0, null]);
        break;
    }
    if (end.usage !== null || ['initial-install', 'new-sibling-install', 'reinstall'].includes(phase)) {
      assert.ok(end.usage && integer(end.usage.maxRssKiB) && integer(end.usage.cpuMicroseconds));
    }
    if (end.failureState !== null) {
      assert.equal(phase, 'expected-failed-sibling');
      const { materialized, shimsPresent, prefix, cache } = end.failureState;
      assert.deepEqual([materialized, shimsPresent], [false, false]);
      assert.ok([prefix, cache].every(({ entries, bytes, incomplete }) =>
        integer(entries) && integer(bytes) && typeof incomplete === 'boolean'));
      assert.ok(prefix.entries + cache.entries <= 8192 && prefix.bytes + cache.bytes <= diskLimit);
    }
  }
}

function stages(records, profile, identity, observation, resources) {
  const expected = ['installed archive verified', 'integrity and cleanup', ...(resources ? [
    ...resourceStages, ...Array(10).fill('idle pair'), 'concurrent scenarios', 'concurrent scenarios',
  ] : productStages)];
  assert.ok(Array.isArray(records) && records.length <= 48, 'Installed evidence exceeds its stage budget');
  assert.ok(records.every((record) => record?.archiveSha256 === identity.artifactSha256), 'Mismatched installed archive digest');
  assert.ok(records.every((record) => record.profile === profile), 'Mismatched installed evidence profile');
  const diagnostics = records.filter(({ stage }) => stage === 'installer diagnostic');
  const measurements = records.filter(({ stage }) => stage !== 'installer diagnostic');
  assert.deepEqual(measurements.map(({ stage }) => stage).sort(), expected.sort(), 'Missing or duplicate installed evidence stages');
  assert.equal(records.at(-1), diagnostics.at(-1), 'Expected final cleanup after all installed observations');
  checkInstallerDiagnostics(diagnostics, profile, resources);
  const get = (stage) => measurements.find((row) => row.stage === stage);
  verifyArchive(get('installed archive verified'), profile, identity, observation);
  const integrity = get('integrity and cleanup');
  assert.deepEqual([integrity.installedExamplesUnchanged, integrity.userExamplesUnchanged, integrity.installerRemoved,
    integrity.installerConnections, integrity.installerRequests], [true, true, true, 0, 0], 'Installer isolation or file preservation failed');
  return get;
}

export function verifyResourceEvidence(records, profile, identity, observation) {
  const get = stages(records, profile, identity, observation, true);
  const environment = get('resource profile');
  assert.equal(environment.os + '-' + environment.arch, profile);
  assert.deepEqual(environment.source, identity.source, 'Resource profile source differs from the candidate');
  verifyToolchainObservations(environment);
  assert.ok(integer(environment.logicalCpus, 1) && integer(environment.availableParallelism, 1)
    && integer(environment.totalMemory, 1) && isSha256(environment.listenerWorkload));
  assert.deepEqual([environment.senderMs, environment.fileCache], [3000, 'normal OS cache']);

  const pairs = records.filter(({ stage }) => stage === 'idle pair');
  assert.deepEqual(pairs.map(({ launch }) => launch), Array.from({ length: 10 }, (_, index) => index + 1));
  for (const pair of pairs) {
    assert.equal(pair.browser, chromium);
    times([pair.launchMs, pair.readyMs, pair.navigationMs], 'Missing launcher or browser timings');
    assert.ok(pair.launchMs <= pair.readyMs && pair.navigationMs <= pair.readyMs && timing(pair.observedIdleMs, 30_000));
    memory(pair.initial);
    memory(pair.idle, 50, 30_000);
    browserMemory(pair.browserInitial);
    browserMemory(pair.browserIdle);
    shutdown(pair.shutdown);
    assert.equal(pair.shutdown.listenersClosed, 1);
  }
  const summary = get('startup and idle summary');
  assert.deepEqual([summary.idleMs, summary.sampleMs], [30_000, 500]);
  assert.deepEqual([summary.launches, summary.authenticatedReady, summary.navigationReady, summary.launcherShutdown, summary.browserShutdown],
    [summarize(pairs.map(({ launchMs }) => launchMs)), summarize(pairs.map(({ readyMs }) => readyMs)),
      summarize(pairs.map(({ navigationMs }) => navigationMs)), summarize(pairs.map(({ shutdown }) => shutdown.launcherShutdownMs)),
      summarize(pairs.map(({ shutdown }) => shutdown.browserShutdownMs))], 'Startup summary disagrees with the completed launcher observations');

  const { latency, memoryLoad, nodeBefore, nodeAfter, cycles, shutdown: interactiveShutdown } = get('interactive listeners and HTTP');
  assert.deepEqual([latency.requests, latency.errors, latency.clientConnectionPolicy], [100, 0, 'close after each request']);
  assert.ok(timing(latency.requestsPerSecond) && latency.requestsPerSecond > 0 && integer(latency.retainedJournalCount, 1, 100));
  distribution(latency.transport);
  distribution(latency.retainedApplicationDurations);
  memory(latency.nodeDuringLatencyBurst, 0);
  assert.ok(memoryLoad.durationMs > 0 && timing(memoryLoad.durationMs) && integer(memoryLoad.completedRequests, 4, 4000)
    && memoryLoad.completedRequests % 4 === 0);
  memory(memoryLoad.nodeDuringTrafficWindow, 3);
  memory(memoryLoad.nodeWhileBatchInFlight, 0);
  assert.ok(memoryLoad.nodeWhileBatchInFlight.samples <= memoryLoad.nodeDuringTrafficWindow.samples);
  memory(nodeBefore);
  memory(nodeAfter);
  assert.deepEqual(cycles.map(({ cycle }) => cycle), Array.from({ length: 10 }, (_, index) => index + 1));
  for (const cycle of cycles) {
    assert.equal(cycle.listeners, 2);
    assert.ok(cycle.stopResponsesMs <= cycle.stopToPortClosureMs);
    times([cycle.controlReadyMs, cycle.stopResponsesMs, cycle.stopToPortClosureMs], 'Missing listener lifecycle timings');
    assert.equal(cycle.serverConnectionsAccepted, cycle.cycle === 1 ? 100 + memoryLoad.completedRequests : 0);
    sockets(cycle);
  }
  shutdown(interactiveShutdown);
  assert.equal(interactiveShutdown.listenersClosed, 21);

  const workloads = records.filter(({ stage }) => stage === 'concurrent scenarios');
  assert.deepEqual(workloads.map(({ stepCount }) => stepCount), [3, 200]);
  assert.equal(workloads[1].fixtureBytes - workloads[0].fixtureBytes, 4 * (2 * 1024 ** 2 + 7));
  for (const run of workloads) {
    assert.deepEqual([run.concurrentRuns, run.fifthStatus, run.capacityCode, run.snapshotStatus, run.snapshotCode,
      run.postSettlementStatus], [4, 429, 'RUN_CAPACITY', 409, 'SNAPSHOT_BUSY', 200]);
    assert.equal(run.passingAssertionsPerRun, run.stepCount + 1);
    assert.equal(run.stepCorrelations, run.stepCount * 4);
    assert.equal(run.rejectionCorrelations, 2);
    assert.ok([run.originalRevision, run.refreshedRevision, run.publishedRevision].every(isSha256)
      && new Set([run.originalRevision, run.refreshedRevision, run.publishedRevision]).size === 3,
    'Post-settlement publication must produce a distinct revision');
    assert.ok(run.resultBytes.length === 4 && run.resultBytes.every((bytes) => integer(bytes, 1, resultLimit)));
    assert.ok(isSha256(run.workload) && integer(run.fixtureBytes, run.stepCount === 200 ? 4 * (2 * 1024 ** 2 + 7) : 1, diskLimit));
    assert.equal(run.settlementPollingIntervalMs, 30);
    times([run.admissionMs, run.admissionToLastSettlementObservationMs, run.postSettlementRefreshMs], 'Missing scenario timings');
    memory(run.nodeDuring);
    browserMemory(run.browserDuring);
    ownedRunListeners(run.runCleanup, 8);
    shutdown(run.shutdown);
    assert.equal(run.shutdown.listenersClosed, run.stepCount === 3 ? 11 : 9);
    if (run.stepCount === 3) {
      assert.deepEqual(run.timedOut.steps, ['passed', 'timed_out', 'skipped']);
      assert.equal(run.timedOut.status, 'timed_out');
      assert.ok(integer(run.timedOut.resultBytes, 1, resultLimit));
      ownedRunListeners(run.timedOut, 2);
    } else assert.equal(run.timedOut, undefined);
  }
  const failure = get('browser failure cleanup');
  assert.deepEqual([failure.timedOut, failure.launcherVerifiedExited, failure.portsVerifiedClosed], [true, true, 2]);
  browserShutdown(failure);
}

export function verifyProductEvidence(records, profile, identity, observation) {
  const get = stages(records, profile, identity, observation, false);
  const checkout = get('installed checkout');
  assert.deepEqual([checkout.status, checkout.formatVersion, checkout.executionVersion, checkout.steps, checkout.assertions],
    ['passed', 1, 1, checkoutStatuses, Array(4).fill('passed')]);
  const replay = get('typed replay');
  assert.deepEqual([replay.status, replay.formatVersion, replay.executionVersion, replay.steps, replay.fingerprint],
    ['passed', 1, 1, [200, 200, 202, 200], typedReplay], 'Incorrect typed replay identity');
  const control = get('installed control');
  assert.deepEqual([control.assetsVerified, control.authenticated, control.portsVerifiedClosed, control.checkoutUnchanged],
    [4, true, 3, true]);
  const editor = get('installed editor');
  assert.deepEqual([editor.installedBrowser, editor.fingerprint, editor.checkout, editor.assertions, editor.portsVerifiedClosed],
    [true, checkoutReplay, checkoutStatuses, 4, 3], 'Incorrect installed editor or checkout replay observation');
  assert.ok(isSha256(editor.revision));
  assert.deepEqual([editor.previousPrice, editor.savedPrice, editor.pinnedPrice, editor.restartedPrice], [1299, 1399, 1299, 1399]);
  times([editor.authenticatedReadyMs, editor.catalogStopMs, editor.catalogRestartMs, editor.paymentStopMs], 'Missing editor timings');
  browserShutdown(editor);
  launcherShutdown(editor.launcher);
  const recovery = get('save recovery');
  assert.deepEqual([recovery.conflictAndLostReceiptRecovered, recovery.writerMarkerAbsent, recovery.saveStagesAbsent],
    [true, true, true]);
  browserShutdown(recovery);
  launcherShutdown(recovery.launcher);
  const installer = get('installer recovery');
  assert.deepEqual([installer.expectedMissingArchive, installer.partialPrefixRemoved, installer.previousShimWorked,
    installer.siblingVerified, installer.reinstallVerified, installer.uninstalledPrefixes], [true, true, true, true, true, 3]);
  assert.equal(installer.materializedFile.path, 'LICENSE');
  assert.ok(isSha256(installer.materializedFile.sha256) && integer(installer.materializedFile.size, 1, limits.fileBytes));
  for (const observation of [installer.initial, installer.sibling, installer.reinstall]) {
    assert.ok(integer(observation.prefixBytes, 1) && integer(observation.cacheBytes)
      && observation.prefixBytes + observation.cacheBytes <= diskLimit && integer(observation.wallMs)
      && integer(observation.maxRssKiB) && integer(observation.cpuMicroseconds));
  }
}

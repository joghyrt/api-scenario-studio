
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { candidateReceiptNotice, candidateWorkflow, foundationCheckNames, maintenanceApproval, packageIdentity, pinnedToolchain,
  repository, sourceRef, validateDispatch, verifyFoundationJobs, verifyFoundationSelection, verifyHostedCandidateRun } from './candidate-admission.mjs';
import { compareCandidateBuilds } from './candidate-bundle.mjs';
import { candidateProfiles } from './candidate-installed-evidence.mjs';
import { authenticateMaintainerManifest, candidateReadiness, verifyCanonicalReceipt, verifyTransfer } from './candidate-qualification.mjs';
import { jsonBytes, sha256 } from './files.mjs';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), workflowBlob: 'c'.repeat(40) };
const maintenance = { review: 24, mergeCommit: 'd'.repeat(40) };
const artifactSha256 = '1'.repeat(64);
const manifestSha256 = '2'.repeat(64);
const recordSha256 = '3'.repeat(64);
const workflow = {
  repository, path: candidateWorkflow, ref: sourceRef, commit: source.commit, blob: source.workflowBlob, runId: 55, attempt: 1,
};
const foundation = { runId: 42, attempt: 2, jobs: foundationCheckNames.map((name, index) => ({ id: 100 + index, name })) };
const env = {
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: repository, GITHUB_REF: sourceRef,
  GITHUB_SHA: source.commit, GITHUB_WORKFLOW_SHA: source.commit, GITHUB_WORKFLOW_REF: repository + '/' + candidateWorkflow + '@' + sourceRef,
  GITHUB_ACTOR: 'joghyrt', GITHUB_ACTOR_ID: '26901105', GITHUB_TRIGGERING_ACTOR: 'joghyrt', GITHUB_RUN_ID: '55', GITHUB_RUN_ATTEMPT: '1',
  CANDIDATE_COMMIT: source.commit, CANDIDATE_TREE: source.tree, CANDIDATE_VERSION: packageIdentity.version,
};

test('admits only a maintainer dispatch for the bound main commit, tree, workflow and package version', () => {
  assert.deepEqual(validateDispatch(env, source), workflow);
  for (const [field, value] of Object.entries({
    CANDIDATE_COMMIT: 'abcd', CANDIDATE_TREE: '0'.repeat(40), CANDIDATE_VERSION: '0.1.1',
    GITHUB_SHA: '0'.repeat(40), GITHUB_REF: 'refs/tags/v0.1.0', GITHUB_WORKFLOW_SHA: '0'.repeat(40),
    GITHUB_WORKFLOW_REF: 'fork/.github/workflows/release-candidate.yml@refs/heads/main',
    GITHUB_TRIGGERING_ACTOR: 'another-user', GITHUB_ACTOR_ID: '1', GITHUB_EVENT_NAME: 'pull_request',
  })) assert.throws(() => validateDispatch({ ...env, [field]: value }, source), { name: 'AssertionError' }, field);
  assert.throws(() => maintenanceApproval({ version: 1, maintenance: null }), /pending independent acceptance/u);
  assert.throws(() => maintenanceApproval({ version: 1, maintenance: { ...maintenance, review: 25 } }), /Invalid maintained/u);
  assert.deepEqual(maintenanceApproval({ version: 1, maintenance }), maintenance);
});

test('requires exactly five successful checks from the current protected source push and current attempt', () => {
  const branch = { name: 'main', protected: true, commit: { sha: source.commit }, protection: {
    required_status_checks: { checks: foundationCheckNames.map((context) => ({ context, app_id: 15368 })) },
  } };
  const path = '.github/workflows/ci.yml';
  const definition = { id: 11, name: 'Foundation CI', path, state: 'active' };
  const row = { id: foundation.runId, workflow_id: 11, path, head_sha: source.commit, head_branch: 'main',
    event: 'push', status: 'completed', conclusion: 'success', run_attempt: 2, run_started_at: '2026-12-08T16:13:56Z' };
  assert.equal(verifyFoundationSelection(branch, definition, { total_count: 1, workflow_runs: [row] }, source.commit), row);
  for (const variant of [{ ...row, event: 'pull_request' }, { ...row, conclusion: 'failure' },
    { ...row, workflow_id: 999 }, { ...row, head_sha: '0'.repeat(40) }, { ...row, status: 'in_progress' }]) {
    assert.throws(() => verifyFoundationSelection(branch, definition, { total_count: 1, workflow_runs: [variant] }, source.commit));
  }
  assert.throws(() => verifyFoundationSelection({ ...branch, protected: false }, definition,
    { total_count: 1, workflow_runs: [row] }, source.commit), /protected main/u);
  assert.throws(() => verifyFoundationSelection(branch, definition, { total_count: 0, workflow_runs: [] }, source.commit));
  const jobs = foundation.jobs.map((job) => ({ ...job, run_id: row.id, head_sha: row.head_sha, run_attempt: 2,
    status: 'completed', conclusion: 'success', started_at: '2026-12-08T16:14:03Z', completed_at: '2026-12-08T16:14:44Z' }));
  assert.deepEqual(verifyFoundationJobs(row, { total_count: 5, jobs }), foundation);
  assert.throws(() => verifyFoundationJobs(row, { total_count: 1, jobs: [jobs[0]] }), /complete Foundation rerun/u);
  for (const job of [{ ...jobs[0], run_attempt: 1 }, { ...jobs[0], conclusion: 'neutral' }, { ...jobs[0], name: jobs[1].name },
    { ...jobs[0], id: jobs[1].id }, { ...jobs[0], head_sha: source.tree }]) {
    assert.throws(() => verifyFoundationJobs(row, { total_count: 5, jobs: [job, ...jobs.slice(1)] }));
  }
  // GitHub gave retained successes a new ID and current attempt number on PR #24.
  const retained = { ...jobs[0], id: 512, created_at: '2026-12-08T16:14:10Z',
    started_at: '2026-12-08T16:03:37Z', completed_at: '2026-12-08T16:03:57Z' };
  assert.throws(() => verifyFoundationJobs(row, { total_count: 5, jobs: [retained, ...jobs.slice(1)] }), /complete rerun/u);
});

test('reproducibility comparison distinguishes compressed bytes, member order and file differences', () => {
  const file = { path: 'bin/studio.mjs', sha256: artifactSha256, mode: 0o755 };
  const secondFile = { path: 'README.md', sha256: artifactSha256, mode: 0o644 };
  const first = {
    observation: { tarball: { sha256: artifactSha256 }, gzipHeader: 'abc', fileInventorySha256: recordSha256 },
    files: [file, secondFile], metadata: { headers: [{ path: file.path, sha256: recordSha256 }, secondFile] },
  };
  assert.deepEqual(compareCandidateBuilds(first, structuredClone(first)), { identical: true, differences: [] });
  const next = structuredClone(first);
  next.observation.tarball.sha256 = manifestSha256;
  next.observation.gzipHeader = 'def';
  next.observation.fileInventorySha256 = manifestSha256;
  next.files[0].mode = 0o644;
  next.metadata.headers.reverse();
  const result = compareCandidateBuilds(first, next);
  assert.equal(result.identical, false);
  assert.deepEqual(result.differences, ['tarball', 'gzipHeader', 'fileInventorySha256']);
  assert.equal(result.inventoryDifferences.count, 1);
  assert.equal(result.inventoryDifferences.sample[0].second.mode, 0o644);
  assert.equal(result.memberOrderChanged, true);
});

function canonicalReceipt() {
  const output = {
    tarball: { file: 'api-scenario-studio-0.1.0.tgz', sha256: artifactSha256, bytes: 1_428_514, inflatedBytes: 9_021_952 },
    releaseManifestSha256: manifestSha256, fileInventorySha256: recordSha256,
    runtimeSbomSha256: recordSha256, lockfileSha256: recordSha256, checksumsSha256: recordSha256,
    dependencyGraphSha256: recordSha256, tarSha256: recordSha256, memberOrderAndHeadersSha256: recordSha256,
    gzipHeader: '1f8b0800000000000003', files: 2330, modes: { 644: 2326, 755: 4 },
  };
  return {
    version: 1, kind: 'canonical-build', package: packageIdentity,
    admission: { source, maintenance, workflow, foundation },
    environment: { platform: 'linux', arch: 'x64', image: 'ubuntu24', imageVersion: '20261208.1', toolchain: pinnedToolchain },
    observations: [{ build: 1, output }, { build: 2, output: structuredClone(output) }], comparison: { identical: true, differences: [] },
  };
}

test('canonical receipt refuses preview, mismatched source, non-Ubuntu builds and split archive results', () => {
  const receipt = canonicalReceipt();
  assert.equal(verifyCanonicalReceipt(receipt, source, maintenance).artifactSha256, artifactSha256);
  assert.throws(() => verifyCanonicalReceipt({ ...receipt, kind: 'local-build-preview' }, source, maintenance), /canonical build/u);
  assert.throws(() => verifyCanonicalReceipt(receipt, { ...source, tree: '0'.repeat(40) }, maintenance), /source identity/u);
  assert.throws(() => verifyCanonicalReceipt(receipt, source, { ...maintenance, mergeCommit: source.commit }), /maintenance/u);
  assert.throws(() => verifyCanonicalReceipt({ ...receipt, environment: { ...receipt.environment, platform: 'win32' } },
    source, maintenance));
  receipt.observations[1].output.tarball.sha256 = recordSha256;
  assert.throws(() => verifyCanonicalReceipt(receipt, source, maintenance), /must agree/u);
});

function hostedEvidence(bytes) {
  const attempt = 'actions/runs/55/attempts/1';
  const actor = { login: 'joghyrt', id: 26901105 };
  const canonicalJob = 'Verify canonical Ubuntu builds';
  const passed = { status: 'completed', conclusion: 'success' };
  return {
    'actions/workflows/release-candidate.yml': { id: 66, path: candidateWorkflow, name: 'Restricted release candidate' },
    [attempt]: { id: 55, workflow_id: 66, check_suite_id: 77, run_attempt: 1, head_sha: source.commit, head_branch: 'main',
      event: 'workflow_dispatch', path: candidateWorkflow, repository: { full_name: repository },
      head_repository: { full_name: repository }, actor, triggering_actor: { ...actor }, run_started_at: '2026-12-08T16:13:56Z', ...passed },
    ['commits/' + source.commit]: { sha: source.commit, commit: { tree: { sha: source.tree } } },
    [attempt + '/jobs?per_page=10']: { total_count: 1, jobs: [
      { id: 88, name: canonicalJob, run_id: 55, run_attempt: 1, head_sha: source.commit, ...passed,
        started_at: '2026-12-08T16:14:03Z', completed_at: '2026-12-08T16:19:44Z',
        check_run_url: 'https://api.github.com/repos/' + repository + '/check-runs/88',
        steps: ['Admit the exact source and verify the toolchain', 'Install and verify the locked project',
          'Build twice and emit restricted evidence', 'Verify tracked files'].map((name) => ({ name, ...passed })) },
    ] },
    'check-runs/88': { id: 88, name: canonicalJob, app: { id: 15368 }, check_suite: { id: 77 }, head_sha: source.commit,
      output: { annotations_count: 1 }, ...passed },
    'check-runs/88/annotations?per_page=100': [{ annotation_level: 'notice', path: candidateWorkflow, start_line: 1,
      title: candidateReceiptNotice, message: sha256(bytes) }],
  };
}

test('authenticates exact canonical bytes using a successful GitHub Actions job and its receipt notice', async () => {
  const receipt = canonicalReceipt();
  const bytes = jsonBytes(receipt);
  const evidence = hostedEvidence(bytes);
  const get = async (path) => { assert.ok(Object.hasOwn(evidence, path), path); return evidence[path]; };
  await verifyHostedCandidateRun(source, workflow, bytes, get);
  receipt.observations.forEach(({ output }) => { output.runtimeSbomSha256 = manifestSha256; });
  verifyCanonicalReceipt(receipt, source, maintenance);
  await assert.rejects(verifyHostedCandidateRun(source, workflow, jsonBytes(receipt), get), /receipt digest/u);
  for (const alter of [
    (api) => { api['actions/runs/55/attempts/1'].triggering_actor = { login: 'joghyrt', id: 1 }; },
    (api) => { api['actions/runs/55/attempts/1'].head_repository.full_name = 'another/repository'; },
    (api) => { api['actions/runs/55/attempts/1'].workflow_id = 65; },
    (api) => { api['actions/runs/55/attempts/1/jobs?per_page=10'] = { total_count: 0, jobs: [] }; },
    (api) => { api['actions/runs/55/attempts/1/jobs?per_page=10'].jobs[0].conclusion = 'skipped'; },
    (api) => { api['actions/runs/55/attempts/1/jobs?per_page=10'].jobs[0].steps[2].conclusion = 'skipped'; },
    (api) => { api['actions/runs/55/attempts/1/jobs?per_page=10'].jobs[0].run_attempt = 2; },
    (api) => { api['actions/runs/55/attempts/1/jobs?per_page=10'].jobs[0].started_at = '2026-12-08T16:03:37Z'; },
    (api) => { api['commits/' + source.commit].commit.tree.sha = source.commit; },
    (api) => { api['check-runs/88'].app.id = 1; },
    (api) => { api['check-runs/88/annotations?per_page=100'].push(api['check-runs/88/annotations?per_page=100'][0]); },
  ]) {
    const invalid = hostedEvidence(bytes);
    alter(invalid);
    await assert.rejects(verifyHostedCandidateRun(source, workflow, bytes, async (path) => invalid[path]));
  }
});

function diagnostics(profile, resources) {
  const phases = [
    ...(profile === 'win32-x64' ? [] : ['containment-preflight']), 'initial-install',
    ...(resources ? [] : ['expected-failed-sibling', 'controlled-interruption', 'partial-prefix-removal',
      'new-sibling-install', 'uninstall-sibling', 'reinstall']), 'uninstall-previous',
    ...(resources ? [] : ['uninstall-reinstall']), 'final-cleanup',
  ];
  return phases.flatMap((phase) => {
    const cleanup = phase === 'partial-prefix-removal' || phase === 'final-cleanup';
    const shared = { stage: 'installer diagnostic', phase, deadlineMs: cleanup ? null : 60_000 };
    const end = { ...shared, event: 'phase-settlement', elapsedMs: cleanup ? 71 : 2290 };
    const outcomes = {
      'expected-failed-sibling': { termination: 'missing-archive', exitCode: 254, exitSignal: null },
      'controlled-interruption': { termination: 'controlled-interruption', exitCode: null, exitSignal: 'SIGKILL' },
    };
    return [{ ...shared, event: 'phase-start' }, cleanup ? {
      ...end, outcome: 'complete', ...(phase === 'final-cleanup' && {
        processCleanups: (resources ? 16 : 11) + (profile === 'win32-x64' ? 0 : 1), processCleanupFailures: 0,
        unresolvedProcesses: 0, sentinel: 'fulfilled', directoriesRemoved: 1, directoriesRetained: 0, removalFailures: 0,
      }),
    } : {
      ...end, ...(outcomes[phase] ?? { termination: 'exited', exitCode: 0, exitSignal: null }), settled: true,
      stdoutBytes: 27, stderrBytes: 0, usage: phase === 'controlled-interruption' ? null : { maxRssKiB: 140_000, cpuMicroseconds: 1_872_433 },
      failureState: null,
    }];
  });
}

function installed(candidate, profile, build) {
  const [os, arch] = profile.split('-');
  const stats = (min, median, p95, max) => ({ min, median, p95, max });
  const sampled = (samples, span) => ({
    status: 'sampled', samples, sampleSpanMs: span, intervalsMs: samples === 1 ? null : stats(499, 500, 501, 505),
    gapsOver750Ms: 0, rssBytes: samples === 1 ? stats(60_000_000, 60_000_000, 60_000_000, 60_000_000)
      : stats(60_000_000, 63_000_000, 64_000_000, 65_000_000),
    heapUsedBytes: samples === 1 ? stats(7_000_000, 7_000_000, 7_000_000, 7_000_000)
      : stats(7_000_000, 8_000_000, 9_000_000, 10_000_000),
  });
  const sockets = (connections) => ({
    serverConnectionsAccepted: connections, serverConnectionsClosed: connections,
    clientConnections: { attempts: connections, connected: connections, closed: connections },
  });
  const browser = { browserDisconnected: true, browserShutdownMs: 35, browserProcessesVerifiedExited: 4,
    browserProcessCleanup: 'observed identities exited' };
  const launcher = { launcherVerifiedExited: true, launcherShutdownMs: 211, controlPortClosureCheckMs: 1.5,
    listenersClosed: 1, ...sockets(9) };
  const shutdown = { ...browser, ...launcher };
  const browserMemory = { status: 'complete', expected: 4, matched: 4, departed: 0,
    missingStillReported: 0, newAfterQuery: 0, sampledSumBytes: 350_000_000 };
  const archive = {
    stage: 'installed archive verified', source: candidate.source, buildToolchain: pinnedToolchain, qualificationToolchain: { ...pinnedToolchain },
    verifiedArchiveSbomAndChecksums: true, installerDeadlineMs: 60_000, containment: {
      win32: 'node-permission-model', linux: 'bubblewrap', darwin: 'seatbelt',
    }[os],
    compressedBytes: build.tarball.bytes, inflatedBytes: build.tarball.inflatedBytes, files: build.files,
    fileInventorySha256: build.fileInventorySha256, runtimeSbomSha256: build.runtimeSbomSha256,
    lockfileSha256: build.lockfileSha256, dependencyGraphSha256: build.dependencyGraphSha256,
    releaseManifestSha256: candidate.manifestSha256, checksumsSha256: build.checksumsSha256,
    shims: os === 'win32' ? 12 : 4, externalPaths: 57,
    externalDistributions: 48, sbomComponents: 52, sbomEdges: 89, verifiedSchemas: 4, installedExecutableInvoked: true,
  };
  const integrity = { stage: 'integrity and cleanup', installedExamplesUnchanged: true, userExamplesUnchanged: true,
    installerRemoved: true, installerConnections: 0, installerRequests: 0 };
  const checkout = [200, 503, 200];
  const installed = { prefixBytes: 7_658_565, cacheBytes: 1_428_862, wallMs: 16_852, maxRssKiB: 163_724, cpuMicroseconds: 18_796_000 };
  const product = [
    { stage: 'installed checkout', status: 'passed', formatVersion: 1, executionVersion: 1,
      steps: checkout, assertions: Array(4).fill('passed') },
    { stage: 'typed replay', status: 'passed', formatVersion: 1, executionVersion: 1, steps: [200, 200, 202, 200],
      fingerprint: '486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3' },
    { stage: 'installed control', assetsVerified: 4, authenticated: true, portsVerifiedClosed: 3, checkoutUnchanged: true },
    { stage: 'installed editor', installedBrowser: true, revision: recordSha256,
      fingerprint: '298d7599ecf295e18ae62ca0882809aa6d72965acbd3105b29d7fa18357ca5c6',
      checkout, assertions: 4, portsVerifiedClosed: 3, previousPrice: 1299, savedPrice: 1399, pinnedPrice: 1299, restartedPrice: 1399,
      authenticatedReadyMs: 412, catalogStopMs: 45, catalogRestartMs: 132, paymentStopMs: 20, ...browser, launcher },
    { stage: 'save recovery', conflictAndLostReceiptRecovered: true, writerMarkerAbsent: true, saveStagesAbsent: true,
      ...browser, launcher, portsVerifiedClosed: 0 },
    { stage: 'installer recovery', expectedMissingArchive: true, partialPrefixRemoved: true, previousShimWorked: true,
      siblingVerified: true, reinstallVerified: true, uninstalledPrefixes: 3,
      materializedFile: { path: 'LICENSE', size: 11_357, sha256: recordSha256 }, initial: installed, sibling: installed, reinstall: installed },
  ];
  const resources = [
    { stage: 'resource profile', os, arch, source: candidate.source, buildToolchain: pinnedToolchain,
      qualificationToolchain: { ...pinnedToolchain }, logicalCpus: 8,
      availableParallelism: 8, totalMemory: 17_179_869_184, listenerWorkload: recordSha256, senderMs: 3000, fileCache: 'normal OS cache' },
    ...Array.from({ length: 10 }, (_, index) => ({
      stage: 'idle pair', launch: index + 1, launchMs: 733 + index, readyMs: 1100 + index, navigationMs: 120 + index,
      initial: sampled(1, 0), observedIdleMs: 30_742, idle: sampled(61, 30_083), browserInitial: browserMemory,
      browserIdle: index === 3 ? { status: 'unavailable' } : browserMemory, shutdown, browser: '159.0.8154.6',
    })),
    { stage: 'startup and idle summary', idleMs: 30_000, sampleMs: 500, launches: stats(733, 737.5, 742, 742),
      authenticatedReady: stats(1100, 1104.5, 1109, 1109), navigationReady: stats(120, 124.5, 129, 129),
      launcherShutdown: stats(211, 211, 211, 211), browserShutdown: stats(35, 35, 35, 35) },
    { stage: 'interactive listeners and HTTP', latency: { requests: 100, errors: 0, requestsPerSecond: 540.5,
      transport: stats(0.7, 1, 2, 4), retainedApplicationDurations: stats(0.15, 0.3, 0.4, 1), retainedJournalCount: 100,
      clientConnectionPolicy: 'close after each request', nodeDuringLatencyBurst: { status: 'unavailable', samples: 0 } },
    memoryLoad: { durationMs: 3021, completedRequests: 2144, nodeDuringTrafficWindow: sampled(6, 2500),
      nodeWhileBatchInFlight: sampled(5, 2000) }, nodeBefore: sampled(1, 0), nodeAfter: sampled(1, 0),
    cycles: Array.from({ length: 10 }, (_, index) => ({ cycle: index + 1, listeners: 2, controlReadyMs: 35,
      stopResponsesMs: 3, stopToPortClosureMs: 4, serverConnectionsAccepted: index ? 0 : 2244,
      serverConnectionsClosed: index ? 0 : 2244 })), shutdown: { ...shutdown, listenersClosed: 21 } },
    ...[3, 200].map((stepCount) => ({ stage: 'concurrent scenarios', stepCount, concurrentRuns: 4, fifthStatus: 429,
      capacityCode: 'RUN_CAPACITY', snapshotStatus: 409, snapshotCode: 'SNAPSHOT_BUSY', postSettlementStatus: 200,
      originalRevision: sha256('original'), refreshedRevision: sha256('refreshed'), publishedRevision: sha256('published'),
      workload: sha256('workload-' + stepCount), fixtureBytes: stepCount === 3 ? 162 : 8_388_798,
      resultBytes: Array(4).fill(stepCount === 3 ? 5480 : 231_222), passingAssertionsPerRun: stepCount + 1,
      stepCorrelations: stepCount * 4, rejectionCorrelations: 2, admissionMs: 20, admissionToLastSettlementObservationMs: 20_693,
      settlementPollingIntervalMs: 30, postSettlementRefreshMs: 211, browserDuring: browserMemory, nodeDuring: sampled(41, 20_034),
      runCleanup: { listenersClosed: 8, portsRefused: 8, ...sockets(stepCount * 4) },
      ...(stepCount === 3 && { timedOut: { status: 'timed_out', steps: ['passed', 'timed_out', 'skipped'], resultBytes: 4659,
        listenersClosed: 2, portsRefused: 2, ...sockets(2) } }), shutdown: { ...shutdown, listenersClosed: stepCount === 3 ? 11 : 9 } })),
    { stage: 'browser failure cleanup', timedOut: true, portsVerifiedClosed: 2, launcherVerifiedExited: true, ...browser },
  ];
  function records(measurements, isResource) {
    const installer = diagnostics(profile, isResource);
    return structuredClone([...installer, archive, ...measurements, integrity].map((record) =>
      ({ ...record, archiveSha256: candidate.artifactSha256, profile })));
  }
  const rows = (measurements, isResource) => {
    const entries = records(measurements, isResource);
    entries.push(...entries.splice(entries.findIndex(({ phase }) => phase === 'final-cleanup'), 2));
    return entries;
  };
  return {
    version: 3, kind: 'installed-qualification', candidate, profile,
    transfer: { version: 1, kind: 'restricted-transfer', candidate, profile, approvalSha256: recordSha256, auditSha256: sha256(profile) },
    product: rows(product, false), resources: rows(resources, true),
  };
}

function maintainerManifest(candidate) {
  const dispositions = {
    transfer: 'approved', 'maintained-runtime': 'qualified', 'upstream-installer': 'qualified', 'native-build': 'risk-accepted',
    'cross-version-upgrade': 'qualified', browser: 'qualified', 'hosted-actions': 'risk-accepted', 'portable-fallback': 'declined', 'manual-accessibility': 'passed',
    'console-shutdown': 'passed', 'licensing-and-rights': 'approved', 'final-notices': 'approved',
    'product-and-package-names': 'approved', 'signing-and-provenance': 'declined', 'candidate-approval': 'approved',
  };
  return { version: 1, kind: 'maintainer-evidence', candidate,
    gates: Object.fromEntries(Object.entries(dispositions).map(([gate, disposition]) => [gate,
      { disposition, recordSha256: gate === 'transfer' ? recordSha256 : sha256(gate) }])),
    transferAudits: Object.fromEntries(candidateProfiles.map((profile) => [profile, {
      status: 'verified', approvalSha256: recordSha256, auditSha256: sha256(profile),
      archiveSha256: candidate.artifactSha256, manifestSha256: candidate.manifestSha256,
    }])),
  };
}

function readinessFixture() {
  const receipt = canonicalReceipt();
  const identity = verifyCanonicalReceipt(receipt, source, maintenance);
  const build = receipt.observations[0].output;
  const receipts = candidateProfiles.map((profile) => installed(identity, profile, build));
  const manifest = maintainerManifest(identity);
  const bytes = jsonBytes(manifest);
  const trusted = authenticateMaintainerManifest(bytes, sha256(bytes), identity);
  return { identity, build, receipts, manifest, trusted };
}

test('requires complete installed product and resource evidence on all authenticated profiles', () => {
  const { identity, build, receipts, trusted } = readinessFixture();
  assert.deepEqual(candidateReadiness(identity, build, receipts.slice(1), trusted),
    { status: 'incomplete', pending: ['darwin-arm64'] });
  assert.equal(candidateReadiness(identity, build, receipts, null).status, 'incomplete');
  assert.deepEqual(candidateReadiness(identity, build, receipts, trusted),
    { status: 'ready-for-release-authorization', pending: [] });
  assert.throws(() => candidateReadiness(identity, build, [...receipts, receipts[0]], trusted), /duplicate/u);
});

test('rejects stage placeholders, insufficient measurements, failed teardown and incorrect replay evidence', () => {
  const { identity, build, receipts, trusted } = readinessFixture();
  const row = (stages, name) => stages.find(({ stage }) => stage === name);
  for (const [label, alter] of [
    ['empty stage', (item) => { item.resources[2] = { stage: item.resources[2].stage }; }],
    ['missing idle observations', ({ resources }) => { delete row(resources, 'idle pair').idle; }],
    ['short idle duration', ({ resources }) => { row(resources, 'idle pair').idle.sampleSpanMs = 29_999; }],
    ['duplicate launch', ({ resources }) => { row(resources, 'idle pair').launch = 2; }],
    ['inconsistent summary', ({ resources }) => { row(resources, 'startup and idle summary').launches.min = 0; }],
    ['invalid timing', ({ resources }) => { row(resources, 'idle pair').navigationMs = -1; }],
    ['incorrect request count', ({ resources }) => { row(resources, 'interactive listeners and HTTP').latency.requests = 99; }],
    ['missing memory workload', ({ resources }) => { delete row(resources, 'interactive listeners and HTTP').memoryLoad; }],
    ['incorrect assertion count', ({ resources }) => { row(resources, 'concurrent scenarios').passingAssertionsPerRun = 3; }],
    ['unbalanced sockets', ({ resources }) => { row(resources, 'concurrent scenarios').runCleanup.serverConnectionsClosed = 0; }],
    ['failed browser cleanup', ({ resources }) => { row(resources, 'browser failure cleanup').browserDisconnected = false; }],
    ['wrong candidate source', ({ resources }) => { row(resources, 'resource profile').source = { ...identity.source, tree: source.commit }; }],
    ['wrong archive digest', ({ resources }) => { row(resources, 'resource profile').archiveSha256 = recordSha256; }],
    ['wrong SBOM digest', ({ resources }) => { row(resources, 'installed archive verified').runtimeSbomSha256 = artifactSha256; }],
    ['wrong replay identity', ({ product }) => { row(product, 'typed replay').fingerprint = artifactSha256; }],
    ['missing editor stage', ({ product }) => { product.splice(product.indexOf(row(product, 'installed editor')), 1); }],
    ['incomplete installer evidence', ({ product }) => { product.splice(1, 1); }],
    ['failed final cleanup', ({ product }) => { product.at(-1).unresolvedProcesses = 1; }],
  ]) {
    const modified = structuredClone(receipts);
    alter(modified[0]);
    assert.throws(() => candidateReadiness(identity, build, modified, trusted), undefined, label);
  }
});

test('requires the authenticated maintainer manifest, common authorization and per-profile audits', () => {
  const { identity, build, receipts, manifest, trusted } = readinessFixture();
  assert.throws(() => authenticateMaintainerManifest(jsonBytes(manifest), artifactSha256, identity), /authenticated digest/u);
  assert.throws(() => candidateReadiness(identity, build, receipts, manifest), /authenticated maintainer evidence/u);
  const [first, second] = receipts;
  assert.throws(() => verifyTransfer({ ...first.transfer, auditSha256: second.transfer.auditSha256 },
    identity, first.profile, trusted), /another profile transfer audit/u);
  assert.throws(() => verifyTransfer({ ...first.transfer, approvalSha256: manifestSha256 },
    identity, first.profile, trusted), /another transfer authorization/u);
  delete manifest.transferAudits[first.profile];
  delete manifest.gates.browser;
  const bytes = jsonBytes(manifest);
  assert.deepEqual(candidateReadiness(identity, build, receipts, authenticateMaintainerManifest(bytes, sha256(bytes), identity)),
    { status: 'incomplete', pending: [first.profile, 'browser'] });
  manifest.transferAudits[second.profile].archiveSha256 = manifestSha256;
  const changed = jsonBytes(manifest);
  assert.throws(() => authenticateMaintainerManifest(changed, sha256(changed), identity), /transfer digests/u);
});

test('supplied-bundle entry rejects an unverified active Node.js or npm before reading the archive', (t) => {
  const bundle = mkdtempSync(join(tmpdir(), 'studio-supplied-toolchain-'));
  t.after(() => rmSync(bundle, { recursive: true }));
  const build = canonicalReceipt();
  const candidate = verifyCanonicalReceipt(build, source, maintenance);
  const manifest = jsonBytes({ version: 1, scope: 'restricted-internal', package: packageIdentity,
    source: candidate.source, toolchain: build.environment.toolchain, artifact: build.observations[0].output.tarball });
  writeFileSync(join(bundle, 'release-manifest.json'), manifest);
  const npmCli = join(bundle, 'npm-cli.mjs');
  writeFileSync(npmCli, "if (process.argv[2] === '--version') console.log('10.9.4');\n");
  const otherNpm = join(bundle, 'other-npm-cli.mjs');
  writeFileSync(otherNpm, "if (process.argv[2] === '--version') console.log('10.9.9');\n");
  const entry = fileURLToPath(new URL('../../tests/integration/packaging/installed-package.integration.test.mjs', import.meta.url));
  const otherNode = 'data:text/javascript,' + encodeURIComponent("Object.defineProperty(process.versions, 'node', { value: '22.23.5' });");
  for (const [cli, flags, expected] of [
    [npmCli, ['--import', otherNode], /Active Node\.js is 22\.23\.5/u],
    [otherNpm, [], /Active npm is 10\.9\.9/u],
    ['', [], /npm CLI path is unavailable/u],
  ]) {
    const result = spawnSync(process.execPath, [...flags, entry], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'npm/10.9.4', STUDIO_PACKAGING_RESOURCES: '0',
        STUDIO_QUALIFICATION_BUNDLE: bundle, STUDIO_QUALIFICATION_ARCHIVE_SHA256: candidate.artifactSha256,
        STUDIO_QUALIFICATION_MANIFEST_SHA256: sha256(manifest) },
      encoding: 'utf8', timeout: 15_000, windowsHide: true,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, expected);
    assert.doesNotMatch(result.stdout + result.stderr, /Unexpected file set|installer diagnostic/u);
  }
});

test('rejects obsolete receipts and requires each suite to report the approved observed qualification versions', () => {
  const { identity, build, receipts, trusted } = readinessFixture();
  const receipt = receipts[0];
  const archive = (records) => records.find(({ stage }) => stage === 'installed archive verified');
  const profile = (records) => records.find(({ stage }) => stage === 'resource profile');
  for (const [alter, expected] of [
    [(item) => { item.version = 2; }, /Unsupported installed qualification evidence version/u],
    [(item) => { delete archive(item.product).qualificationToolchain; }, /observed qualification toolchain/u],
    [(item) => { delete archive(item.resources).qualificationToolchain; }, /observed qualification toolchain/u],
    [(item) => { archive(item.product).qualificationToolchain.node = '22.23.5'; }, /observed qualification toolchain/u],
    [(item) => { archive(item.resources).qualificationToolchain.npm = '10.9.9'; }, /observed qualification toolchain/u],
    [(item) => { profile(item.resources).qualificationToolchain = { node: pinnedToolchain.node }; }, /observed qualification toolchain/u],
    [(item) => { archive(item.product).buildToolchain = { ...pinnedToolchain, npm: '10.9.9' }; }, /canonical build toolchain/u],
  ]) {
    const modified = structuredClone(receipt);
    alter(modified);
    assert.throws(() => candidateReadiness(identity, build, [modified], trusted), expected);
  }
});

test('requires a separate authenticated cross-version decision even with complete same-version recovery', () => {
  const { identity, build, receipts, manifest } = readinessFixture();
  const gate = 'cross-version-upgrade';
  const qualified = manifest.gates[gate];
  const authenticate = () => {
    const bytes = jsonBytes(manifest);
    return authenticateMaintainerManifest(bytes, sha256(bytes), identity);
  };
  delete manifest.gates[gate];
  assert.deepEqual(candidateReadiness(identity, build, receipts, authenticate()), { status: 'incomplete', pending: [gate] });
  const firstRelease = { ...qualified, disposition: 'not-applicable', reason: 'no-previous-qualified-public-version' };
  for (const decision of [
    { ...qualified, disposition: 'passed' },
    { ...qualified, recordSha256: '' },
    { ...firstRelease, reason: undefined },
    { ...firstRelease, reason: 'same-version-recovery' },
    { ...qualified, reason: firstRelease.reason },
  ]) {
    manifest.gates[gate] = decision;
    assert.throws(authenticate, /invalid maintainer decision|retained record digest|first-release justification/u);
  }
  delete manifest.gates['maintained-runtime'];
  delete manifest.gates['upstream-installer'];
  for (const decision of [qualified, firstRelease]) {
    manifest.gates[gate] = decision;
    assert.throws(() => candidateReadiness(identity, build, receipts, manifest), /authenticated maintainer evidence/u);
    assert.throws(() => authenticateMaintainerManifest(jsonBytes(manifest), artifactSha256, identity), /authenticated digest/u);
    assert.deepEqual(candidateReadiness(identity, build, receipts, authenticate()),
      { status: 'incomplete', pending: ['maintained-runtime', 'upstream-installer'] });
  }
  const bytes = jsonBytes(manifest);
  assert.throws(() => authenticateMaintainerManifest(bytes, sha256(bytes), { ...identity, workflowAttempt: 2 }), /another candidate/u);
});

test('requires positive sampled Node memory and preserves the exact optional unavailable state', () => {
  const { identity, build, receipts, trusted } = readinessFixture();
  const receipt = receipts[0];
  const idle = (resources) => resources.find(({ stage }) => stage === 'idle pair');
  const interactive = (resources) => resources.find(({ stage }) => stage === 'interactive listeners and HTTP');
  const zero = { min: 0, median: 0, p95: 0, max: 0 };
  for (const [label, alter, expected] of [
    ['zero RSS', (rows) => { idle(rows).initial.rssBytes = zero; }, /positive byte counts/u],
    ['zero heap', (rows) => { idle(rows).idle.heapUsedBytes.min = 0; }, /positive byte counts/u],
    ['missing RSS', (rows) => { delete idle(rows).initial.rssBytes; }, /memory distribution/u],
    ['malformed heap', (rows) => { idle(rows).idle.heapUsedBytes = {}; }, /measurement distribution/u],
    ['unordered distribution', (rows) => { idle(rows).idle.heapUsedBytes.median = 1; }, /measurement distribution/u],
    ['fractional byte measurement', (rows) => { idle(rows).idle.rssBytes.max += 0.5; }, /positive byte counts/u],
    ['string byte measurement', (rows) => { idle(rows).initial.rssBytes.min = '60000000'; }, /measurement distribution/u],
    ['non-finite byte measurement', (rows) => { idle(rows).idle.rssBytes.max = Infinity; }, /measurement distribution/u],
    ['wrong sample count type', (rows) => { idle(rows).idle.samples = '61'; }, /Invalid memory sample count/u],
    ['fractional sample count', (rows) => { idle(rows).idle.samples = 61.5; }, /Invalid memory sample count/u],
    ['required samples unavailable', (rows) => { idle(rows).idle = { status: 'unavailable', samples: 0 }; }, /Expected sampled memory/u],
    ['unavailable with nonzero samples', (rows) => {
      interactive(rows).latency.nodeDuringLatencyBurst.samples = 1;
    }, /Unavailable memory must have zero samples/u],
    ['unavailable with measurements', (rows) => {
      interactive(rows).latency.nodeDuringLatencyBurst.rssBytes = zero;
    }, /Unavailable memory must have zero samples/u],
    ['unavailable without a sample count', (rows) => {
      delete interactive(rows).latency.nodeDuringLatencyBurst.samples;
    }, /Unavailable memory must have zero samples/u],
  ]) {
    const modified = structuredClone(receipt);
    alter(modified.resources);
    assert.throws(() => candidateReadiness(identity, build, [modified], trusted), expected, label);
  }

  const allowed = structuredClone(receipts);
  interactive(allowed[0].resources).memoryLoad.nodeDuringTrafficWindow.heapUsedBytes.median += 0.5;
  interactive(allowed[0].resources).memoryLoad.nodeWhileBatchInFlight = { status: 'unavailable', samples: 0 };
  assert.deepEqual(candidateReadiness(identity, build, allowed, trusted), { status: 'ready-for-release-authorization', pending: [] });
});

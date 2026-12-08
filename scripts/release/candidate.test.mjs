
import assert from 'node:assert/strict';
import test from 'node:test';
import { candidateWorkflow, foundationCheckNames, maintenanceApproval, packageIdentity, pinnedToolchain, repository, sourceRef,
  validateDispatch, verifyFoundationJobs, verifyFoundationSelection } from './candidate-admission.mjs';
import { compareCandidateBuilds } from './candidate-bundle.mjs';
import { candidateReadiness, qualificationProfiles, verifyCanonicalReceipt } from './candidate-qualification.mjs';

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
  GITHUB_ACTOR: 'joghyrt', GITHUB_TRIGGERING_ACTOR: 'joghyrt', GITHUB_RUN_ID: '55', GITHUB_RUN_ATTEMPT: '1',
  CANDIDATE_COMMIT: source.commit, CANDIDATE_TREE: source.tree, CANDIDATE_VERSION: packageIdentity.version,
};

test('admits only a maintainer dispatch for the bound main commit, tree, workflow and package version', () => {
  assert.deepEqual(validateDispatch(env, source), workflow);
  for (const [field, value] of Object.entries({
    CANDIDATE_COMMIT: 'abcd', CANDIDATE_TREE: '0'.repeat(40), CANDIDATE_VERSION: '0.1.1',
    GITHUB_SHA: '0'.repeat(40), GITHUB_REF: 'refs/tags/v0.1.0', GITHUB_WORKFLOW_SHA: '0'.repeat(40),
    GITHUB_WORKFLOW_REF: 'fork/.github/workflows/release-candidate.yml@refs/heads/main',
    GITHUB_TRIGGERING_ACTOR: 'another-user', GITHUB_EVENT_NAME: 'pull_request',
  })) assert.throws(() => validateDispatch({ ...env, [field]: value }, source), { name: 'AssertionError' }, field);
  assert.throws(() => maintenanceApproval({ version: 1, maintenance: null }), /pending independent acceptance/u);
  assert.deepEqual(maintenanceApproval({ version: 1, maintenance }), maintenance);
});

test('requires exactly five successful checks from the current protected source push and current attempt', () => {
  const branch = { name: 'main', protected: true, commit: { sha: source.commit }, protection: {
    required_status_checks: { checks: foundationCheckNames.map((context) => ({ context, app_id: 15368 })) },
  } };
  const path = '.github/workflows/ci.yml';
  const definition = { id: 11, name: 'Foundation CI', path, state: 'active' };
  const row = { id: foundation.runId, workflow_id: 11, path, head_sha: source.commit, head_branch: 'main',
    event: 'push', status: 'completed', conclusion: 'success', run_attempt: 2 };
  assert.equal(verifyFoundationSelection(branch, definition, { total_count: 1, workflow_runs: [row] }, source.commit), row);
  for (const variant of [{ ...row, event: 'pull_request' }, { ...row, conclusion: 'failure' },
    { ...row, workflow_id: 999 }, { ...row, head_sha: '0'.repeat(40) }, { ...row, status: 'in_progress' }]) {
    assert.throws(() => verifyFoundationSelection(branch, definition, { total_count: 1, workflow_runs: [variant] }, source.commit));
  }
  assert.throws(() => verifyFoundationSelection({ ...branch, protected: false }, definition,
    { total_count: 1, workflow_runs: [row] }, source.commit), /protected main/u);
  assert.throws(() => verifyFoundationSelection(branch, definition, { total_count: 0, workflow_runs: [] }, source.commit));
  const jobs = foundation.jobs.map((job) => ({ ...job, run_id: row.id, head_sha: row.head_sha, run_attempt: 2,
    status: 'completed', conclusion: 'success' }));
  assert.deepEqual(verifyFoundationJobs(row, { total_count: 5, jobs }), foundation);
  for (const job of [{ ...jobs[0], run_attempt: 1 }, { ...jobs[0], conclusion: 'neutral' }, { ...jobs[0], name: jobs[1].name }]) {
    assert.throws(() => verifyFoundationJobs(row, { total_count: 5, jobs: [job, ...jobs.slice(1)] }));
  }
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
    tarball: { file: 'api-scenario-studio-0.1.0.tgz', sha256: artifactSha256 },
    releaseManifestSha256: manifestSha256, fileInventorySha256: recordSha256,
    runtimeSbomSha256: recordSha256, lockfileSha256: recordSha256, checksumsSha256: recordSha256,
    dependencyGraphSha256: recordSha256, tarSha256: recordSha256, memberOrderAndHeadersSha256: recordSha256,
  };
  return {
    version: 1, kind: 'canonical-build', package: packageIdentity,
    admission: { source, maintenance, workflow, foundation },
    environment: { platform: 'linux', arch: 'x64', image: 'ubuntu24', imageVersion: '20261208.1', toolchain: pinnedToolchain },
    observations: [{ build: 1, output }, { build: 2, output: structuredClone(output) }], comparison: { identical: true },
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

function installed(candidate, profile) {
  const [os, arch] = profile.split('-');
  const records = [
    { stage: 'installed archive verified', source: candidate.source, toolchain: pinnedToolchain,
      installerDeadlineMs: 60_000, verifiedArchiveSbomAndChecksums: true },
    { stage: 'resource profile', os, arch },
    ...Array.from({ length: 10 }, () => ({ stage: 'idle pair' })),
    { stage: 'interactive listeners and HTTP' },
    { stage: 'concurrent scenarios', stepCount: 3 },
    { stage: 'concurrent scenarios', stepCount: 200 },
    { stage: 'browser failure cleanup', timedOut: true },
    { stage: 'integrity and cleanup', installerRemoved: true },
  ];
  return {
    version: 1, kind: 'installed-qualification', candidate, profile, installedProduct: 'passed',
    transfer: { version: 1, kind: 'restricted-transfer', candidate, profile, approvalSha256: recordSha256, auditSha256: recordSha256 },
    resources: records.map((record) => ({ ...record, archiveSha256: candidate.artifactSha256 })),
  };
}

test('readiness requires matching restricted transfer, all platforms and separate approved decisions', () => {
  const identity = verifyCanonicalReceipt(canonicalReceipt(), source, maintenance);
  const receipts = qualificationProfiles.map((profile) => installed(identity, profile));
  const incomplete = candidateReadiness(identity, receipts.slice(1), null);
  assert.equal(incomplete.status, 'incomplete');
  assert.ok(incomplete.pending.includes('darwin-arm64') && incomplete.pending.includes('candidate-approval'));
  const allGates = candidateReadiness(identity, receipts, null).pending;
  const decisions = {
    version: 1, candidate: identity, gates: Object.fromEntries(allGates.map((gate) => [gate, { status: 'approved', recordSha256 }])),
  };
  assert.deepEqual(candidateReadiness(identity, receipts, decisions), { status: 'ready-for-release-authorization', pending: [] });
  const mismatch = structuredClone(receipts);
  mismatch[0].resources[0].archiveSha256 = recordSha256;
  assert.throws(() => candidateReadiness(identity, mismatch, decisions), /Mismatched installed archive/u);
  assert.throws(() => candidateReadiness(identity, [...receipts, receipts[0]], decisions), /duplicate/u);
  receipts[0].transfer.approvalSha256 = manifestSha256;
  assert.throws(() => candidateReadiness(identity, receipts, decisions), /another transfer authorization/u);
});

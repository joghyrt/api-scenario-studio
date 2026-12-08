
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { candidateWorkflow, foundationCheckNames, isSha256, packageIdentity, pinnedToolchain, repository, sourceRef } from './candidate-admission.mjs';

export const qualificationProfiles = Object.freeze(['darwin-arm64', 'linux-x64', 'win32-x64']);
const approvals = [
  'transfer', 'manual-accessibility', 'console-shutdown', 'security', 'licensing-and-rights',
  'product-and-package-names', 'signing-and-provenance', 'candidate-approval',
];

export function verifyCanonicalReceipt(build, source, maintenance) {
  assert.ok(build.version === 1 && build.kind === 'canonical-build', 'Expected a canonical build receipt');
  assert.deepEqual(build.admission.source, source, 'Build source identity differs from the verified checkout');
  assert.deepEqual(build.admission.maintenance, maintenance, 'Build omits the independently accepted maintenance baseline');
  const { workflow, foundation } = build.admission;
  assert.deepEqual([workflow.repository, workflow.path, workflow.ref, workflow.commit, workflow.blob],
    [repository, candidateWorkflow, sourceRef, source.commit, source.workflowBlob]);
  for (const value of [workflow.runId, workflow.attempt, foundation.runId, foundation.attempt]) {
    assert.ok(Number.isSafeInteger(value) && value > 0, 'Invalid GitHub evidence identifier');
  }
  assert.equal(new Set(foundation.jobs.map(({ id }) => id)).size, 5);
  assert.ok(foundation.jobs.every(({ id }) => Number.isSafeInteger(id) && id > 0));
  assert.deepEqual(foundation.jobs.map(({ name }) => name).sort(), foundationCheckNames);
  assert.deepEqual(build.package, packageIdentity);
  assert.deepEqual(build.environment.toolchain, pinnedToolchain);
  assert.deepEqual([build.environment.platform, build.environment.arch, build.environment.image],
    ['linux', 'x64', 'ubuntu24']);
  assert.match(build.environment.imageVersion, /^[0-9.]+$/u);
  const [first, second] = build.observations;
  assert.equal(build.observations.length, 2);
  assert.deepEqual([first.build, second.build], [1, 2]);
  assert.ok(isDeepStrictEqual(first.output, second.output) && build.comparison.identical === true,
    'Canonical builds must agree on all verified outputs');
  for (const digest of [first.output.tarball.sha256, first.output.releaseManifestSha256, first.output.fileInventorySha256,
    first.output.runtimeSbomSha256, first.output.lockfileSha256, first.output.checksumsSha256, first.output.dependencyGraphSha256,
    first.output.tarSha256, first.output.memberOrderAndHeadersSha256]) assert.ok(isSha256(digest));
  assert.equal(first.output.tarball.file, packageIdentity.name + '-' + packageIdentity.version + '.tgz');
  return {
    source: { commit: source.commit, tree: source.tree },
    workflowId: workflow.runId, workflowAttempt: workflow.attempt,
    artifactSha256: first.output.tarball.sha256, manifestSha256: first.output.releaseManifestSha256,
  };
}

export function verifyResourceEvidence(records, profile, identity) {
  const identities = records.filter(({ stage }) => stage === 'installed archive verified');
  assert.equal(identities.length, 1, 'Expected one installed archive observation');
  assert.deepEqual(identities[0].source, identity.source);
  assert.ok(identities[0].verifiedArchiveSbomAndChecksums && identities[0].installerDeadlineMs === 60_000);
  assert.deepEqual(identities[0].toolchain, pinnedToolchain);
  assert.ok(records.every(({ archiveSha256 }) => archiveSha256 === identity.artifactSha256), 'Mismatched installed archive digest');
  const [environment] = records.filter(({ stage }) => stage === 'resource profile');
  assert.equal(environment.os + '-' + environment.arch, profile);
  assert.deepEqual(records.filter(({ stage }) => stage === 'concurrent scenarios').map(({ stepCount }) => stepCount), [3, 200]);
  assert.equal(records.filter(({ stage }) => stage === 'idle pair').length, 10);
  assert.ok(records.some(({ stage, installerRemoved }) => stage === 'integrity and cleanup' && installerRemoved === true));
  assert.ok(records.some(({ stage }) => stage === 'interactive listeners and HTTP'));
  assert.ok(records.some(({ stage, timedOut }) => stage === 'browser failure cleanup' && timedOut === true));
}

export function verifyTransfer(transfer, candidate, profile) {
  assert.ok(transfer.version === 1 && transfer.kind === 'restricted-transfer', 'Expected a restricted transfer receipt');
  assert.deepEqual(transfer.candidate, candidate, 'Transfer is for another candidate');
  assert.equal(transfer.profile, profile, 'Transfer is for another platform');
  assert.ok(isSha256(transfer.approvalSha256) && isSha256(transfer.auditSha256), 'Transfer evidence is incomplete');
}

export function candidateReadiness(identity, installations, decisions) {
  const completed = new Set();
  for (const installation of installations) {
    assert.ok(installation.version === 1 && installation.kind === 'installed-qualification');
    assert.deepEqual(installation.candidate, identity, 'Installed qualification is for another candidate');
    assert.ok(qualificationProfiles.includes(installation.profile) && !completed.has(installation.profile),
      'Unknown or duplicate installed qualification profile');
    assert.equal(installation.installedProduct, 'passed');
    verifyTransfer(installation.transfer, identity, installation.profile);
    verifyResourceEvidence(installation.resources, installation.profile, identity);
    completed.add(installation.profile);
  }
  if (decisions) {
    assert.equal(decisions.version, 1);
    assert.deepEqual(decisions.candidate, identity, 'Decisions are for another candidate');
    assert.ok(Object.keys(decisions.gates).every((gate) => approvals.includes(gate)), 'Unknown candidate decision');
  }
  const pending = [
    ...qualificationProfiles.filter((profile) => !completed.has(profile)),
    ...approvals.filter((gate) => decisions?.gates[gate]?.status !== 'approved'),
  ];
  for (const gate of approvals.filter((item) => !pending.includes(item))) {
    assert.ok(isSha256(decisions.gates[gate].recordSha256), 'Approved decision needs a retained evidence digest');
  }
  if (!pending.includes('transfer')) {
    assert.ok(installations.every(({ transfer }) => transfer.approvalSha256 === decisions.gates.transfer.recordSha256),
      'Installed evidence uses another transfer authorization');
  }
  return { status: pending.length === 0 ? 'ready-for-release-authorization' : 'incomplete', pending };
}

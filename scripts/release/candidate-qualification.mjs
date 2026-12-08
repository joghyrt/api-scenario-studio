
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { candidateWorkflow, foundationCheckNames, isSha256, packageIdentity, pinnedToolchain, repository, sourceRef } from './candidate-admission.mjs';
import { candidateProfiles, installedEvidenceVersion, verifyProductEvidence, verifyResourceEvidence } from './candidate-installed-evidence.mjs';
import { limits, sha256 } from './files.mjs';

const approvals = new Map([
  ['transfer', ['approved']],
  ['maintained-runtime', ['qualified']], ['upstream-installer', ['qualified']],
  ['cross-version-upgrade', ['qualified', 'not-applicable']],
  ['native-build', ['qualified', 'risk-accepted']], ['browser', ['qualified', 'risk-accepted']],
  ['hosted-actions', ['qualified', 'risk-accepted']], ['portable-fallback', ['approved', 'declined']],
  ['manual-accessibility', ['passed']], ['console-shutdown', ['passed']],
  ['licensing-and-rights', ['approved']], ['final-notices', ['approved']], ['product-and-package-names', ['approved']],
  ['signing-and-provenance', ['approved', 'declined']], ['candidate-approval', ['approved']],
]);
const authenticatedManifests = new WeakSet();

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
  assert.deepEqual(build.comparison, { identical: true, differences: [] });
  for (const digest of [first.output.tarball.sha256, first.output.releaseManifestSha256, first.output.fileInventorySha256,
    first.output.runtimeSbomSha256, first.output.lockfileSha256, first.output.checksumsSha256, first.output.dependencyGraphSha256,
    first.output.tarSha256, first.output.memberOrderAndHeadersSha256]) assert.ok(isSha256(digest));
  assert.equal(first.output.tarball.file, packageIdentity.name + '-' + packageIdentity.version + '.tgz');
  assert.ok(Number.isSafeInteger(first.output.tarball.bytes) && first.output.tarball.bytes > 0
    && first.output.tarball.bytes <= limits.archiveBytes);
  assert.ok(Number.isSafeInteger(first.output.tarball.inflatedBytes) && first.output.tarball.inflatedBytes > first.output.tarball.bytes
    && first.output.tarball.inflatedBytes <= limits.inflatedBytes);
  assert.match(first.output.gzipHeader, /^1f8b08[a-f0-9]{14}$/u);
  assert.ok(Number.isSafeInteger(first.output.files) && first.output.files > 0 && first.output.files <= limits.files
    && Object.keys(first.output.modes).every((mode) => mode === '644' || mode === '755')
    && Object.values(first.output.modes).every((count) => Number.isSafeInteger(count) && count > 0));
  assert.equal(Object.values(first.output.modes).reduce((sum, count) => sum + count, 0), first.output.files);
  return {
    source: { commit: source.commit, tree: source.tree },
    workflowId: workflow.runId, workflowAttempt: workflow.attempt,
    artifactSha256: first.output.tarball.sha256, manifestSha256: first.output.releaseManifestSha256,
  };
}

export function authenticateMaintainerManifest(bytes, trustedDigest, candidate) {
  assert.ok(isSha256(trustedDigest) && sha256(bytes) === trustedDigest, 'Maintainer manifest differs from the independently authenticated digest');
  const manifest = JSON.parse(bytes.toString('utf8'));
  assert.ok(manifest.version === 1 && manifest.kind === 'maintainer-evidence');
  assert.deepEqual(manifest.candidate, candidate, 'Maintainer evidence is for another candidate');
  for (const [gate, decision] of Object.entries(manifest.gates)) {
    assert.ok(approvals.get(gate)?.includes(decision.disposition), 'Unknown or invalid maintainer decision: ' + gate);
    assert.ok(isSha256(decision.recordSha256), 'Maintainer decision requires a retained record digest');
    if (gate === 'cross-version-upgrade') {
      assert.equal(decision.reason,
        decision.disposition === 'not-applicable' ? 'no-previous-qualified-public-version' : undefined,
        'Cross-version upgrade applicability requires a first-release justification');
    }
  }
  for (const [profile, audit] of Object.entries(manifest.transferAudits)) {
    assert.ok(candidateProfiles.includes(profile), 'Unknown transfer audit profile');
    assert.equal(audit.status, 'verified');
    assert.ok(isSha256(audit.auditSha256) && isSha256(audit.approvalSha256));
    assert.equal(audit.approvalSha256, manifest.gates.transfer?.recordSha256, 'Audit uses another common transfer authorization');
    assert.deepEqual([audit.archiveSha256, audit.manifestSha256],
      [candidate.artifactSha256, candidate.manifestSha256], 'Audited transfer digests differ from the candidate');
  }
  const auditDigests = Object.values(manifest.transferAudits).map(({ auditSha256 }) => auditSha256);
  assert.equal(new Set(auditDigests).size, auditDigests.length, 'Duplicate profile transfer audit digest');
  for (const record of [...Object.values(manifest.gates), ...Object.values(manifest.transferAudits)]) Object.freeze(record);
  Object.freeze(manifest.gates);
  Object.freeze(manifest.transferAudits);
  Object.freeze(manifest.candidate.source);
  Object.freeze(manifest.candidate);
  const authenticated = Object.freeze({ candidate: manifest.candidate, gates: manifest.gates, transferAudits: manifest.transferAudits });
  authenticatedManifests.add(authenticated);
  return authenticated;
}

export function verifyTransfer(transfer, candidate, profile, manifest) {
  assert.ok(transfer.version === 1 && transfer.kind === 'restricted-transfer', 'Expected a restricted transfer receipt');
  assert.deepEqual(transfer.candidate, candidate, 'Transfer is for another candidate');
  assert.equal(transfer.profile, profile, 'Transfer is for another platform');
  assert.ok(isSha256(transfer.approvalSha256) && isSha256(transfer.auditSha256), 'Transfer evidence is incomplete');
  if (manifest) {
    assert.ok(authenticatedManifests.has(manifest), 'Expected independently authenticated maintainer evidence');
    assert.deepEqual(manifest.candidate, candidate);
    assert.equal(transfer.approvalSha256, manifest.gates.transfer?.recordSha256, 'Installed evidence uses another transfer authorization');
    const audit = manifest.transferAudits[profile];
    if (audit) assert.equal(transfer.auditSha256, audit.auditSha256, 'Installed evidence uses another profile transfer audit');
    return Boolean(audit);
  }
  return false;
}

export function candidateReadiness(identity, observation, installations, manifest) {
  if (manifest) {
    assert.ok(authenticatedManifests.has(manifest), 'Expected independently authenticated maintainer evidence');
    assert.deepEqual(manifest.candidate, identity);
  }
  const completed = new Set();
  const seen = new Set();
  for (const installation of installations) {
    assert.equal(installation.kind, 'installed-qualification');
    assert.equal(installation.version, installedEvidenceVersion, 'Unsupported installed qualification evidence version');
    assert.deepEqual(installation.candidate, identity, 'Installed qualification is for another candidate');
    const { profile } = installation;
    assert.ok(candidateProfiles.includes(profile) && !seen.has(profile),
      'Unknown or duplicate installed qualification profile');
    seen.add(profile);
    const transferVerified = verifyTransfer(installation.transfer, identity, profile, manifest);
    verifyProductEvidence(installation.product, profile, identity, observation);
    verifyResourceEvidence(installation.resources, profile, identity, observation);
    if (transferVerified) completed.add(profile);
  }
  const pending = [
    ...candidateProfiles.filter((profile) => !completed.has(profile)),
    ...[...approvals.keys()].filter((gate) => !Object.hasOwn(manifest?.gates ?? {}, gate)),
  ];
  return { status: pending.length === 0 ? 'ready-for-release-authorization' : 'incomplete', pending };
}


import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { lstatSync, mkdtempSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform, release, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';
import { verifyActiveToolchain } from './check-toolchain.mjs';
import { createInternalPackage } from './package-internal.mjs';
import { admitCandidate, candidateReceiptBytes, candidateReceiptNotice, candidateWorkflow,
  checkoutIdentity, maintenanceApproval, packageIdentity, pinnedToolchain,
  verifyHostedCandidateRun } from './release/candidate-admission.mjs';
import { compareCandidateBuilds, loadCandidateBundle, observeCandidateBuild } from './release/candidate-bundle.mjs';
import { authenticateMaintainerManifest, candidateReadiness, verifyCanonicalReceipt,
  verifyTransfer } from './release/candidate-qualification.mjs';
import { candidateProfiles, installedEvidenceVersion, verifyProductEvidence,
  verifyResourceEvidence } from './release/candidate-installed-evidence.mjs';
import { jsonBytes, readBoundedFile, readJson, sha256 } from './release/files.mjs';
import { run } from './release/process.mjs';

const root = realpathSync(join(import.meta.dirname, '..'));
const hosted = process.env.GITHUB_ACTIONS === 'true';
const receiptFile = 'studio-candidate-admission.json';

function currentAdmission(source) {
  const admission = readEvidence(join(process.env.RUNNER_TEMP, receiptFile));
  assert.deepEqual(admission.source, source);
  assert.equal(admission.workflow.runId, Number(process.env.GITHUB_RUN_ID));
  assert.equal(admission.workflow.attempt, Number(process.env.GITHUB_RUN_ATTEMPT));
  assert.deepEqual(admission.maintenance, policy());
  return admission;
}

function readEvidence(path) {
  return JSON.parse(evidenceBytes(path, 256 * 1024).toString('utf8'));
}

function evidenceBytes(path, limit) {
  assert.ok(isAbsolute(path), 'Specify an absolute evidence path');
  return readBoundedFile(path, limit);
}

function policy() {
  return maintenanceApproval(readJson(join(root, 'scripts/release/candidate-policy.json')));
}

function emit(evidence) {
  process.stdout.write(JSON.stringify(evidence) + '\n');
}

async function authenticatedBuild(path, source) {
  const bytes = evidenceBytes(path, candidateReceiptBytes);
  const build = JSON.parse(bytes.toString('utf8'));
  const candidate = verifyCanonicalReceipt(build, source, policy());
  await verifyHostedCandidateRun(source, build.admission.workflow, bytes);
  return { candidate, observation: build.observations[0].output };
}

function doubleBuild(source) {
  const admission = hosted ? currentAdmission(source) : { source };
  const environment = {
    platform: platform(), arch: arch(), osRelease: release(),
    image: hosted ? process.env.ImageOS : null,
    imageVersion: hosted ? process.env.ImageVersion : null,
    toolchain: pinnedToolchain, zlib: process.versions.zlib, git: run('git', ['--version'], { cwd: root }),
  };
  if (hosted) {
    assert.deepEqual([environment.platform, environment.arch, environment.image], ['linux', 'x64', 'ubuntu24']);
    assert.match(environment.imageVersion, /^[0-9.]+$/u);
  }
  const products = [];
  let evidence;
  try {
    const build = () => {
      const result = createInternalPackage();
      products.push(result);
      assert.deepEqual(result.manifest.source, { commit: source.commit, tree: source.tree });
      assert.deepEqual(result.manifest.toolchain, pinnedToolchain);
      const observed = observeCandidateBuild(result);
      loadCandidateBundle(root, result.verified, {
        artifactSha256: observed.observation.tarball.sha256, manifestSha256: observed.observation.releaseManifestSha256,
      }, observed.observation);
      return observed;
    };
    const first = build();
    const second = build();
    assert.notEqual(products[0].output, products[1].output);
    const comparison = compareCandidateBuilds(first, second);
    evidence = {
      version: 1, kind: hosted ? 'canonical-build' : 'local-build-preview', admission, package: packageIdentity, environment,
      observations: [first, second].map(({ observation }, index) => ({ build: index + 1, output: observation })), comparison,
    };
  } finally {
    const failures = [];
    for (const { output } of products) {
      try {
        rmSync(output, { recursive: true, maxRetries: 5, retryDelay: 100 });
      } catch (error) {
        failures.push(error);
      }
    }
    assert.equal(failures.length, 0, 'Could not remove owned candidate build output');
  }
  if (hosted && evidence.comparison.identical) {
    verifyCanonicalReceipt(evidence, source, admission.maintenance);
    const receipt = JSON.stringify(evidence) + '\n';
    assert.ok(Buffer.byteLength(receipt) <= candidateReceiptBytes, 'Canonical receipt exceeded its budget');
    process.stdout.write(receipt);
    process.stdout.write('::notice file=' + candidateWorkflow + ',line=1,title=' + candidateReceiptNotice
      + '::' + sha256(receipt) + '\n');
    return;
  }
  emit(evidence);
  assert.ok(evidence.comparison.identical, 'Canonical reproducibility comparison failed');
}

function maintainerEvidence(path, digest, candidate) {
  if (path === '-' && digest === '-') return null;
  return authenticateMaintainerManifest(evidenceBytes(path, 65_536), digest, candidate);
}

function observations(path) {
  const json = readBoundedFile(path, 65_536).toString('utf8').trim();
  return json.split('\n').map((line) => JSON.parse(line));
}

async function qualify(source, [receipt, transferFile, bundle, result, manifestFile, manifestDigest]) {
  const qualificationToolchain = verifyActiveToolchain();
  assert.deepEqual(qualificationToolchain, pinnedToolchain, 'Unexpected candidate qualification toolchain');
  const { candidate, observation } = await authenticatedBuild(receipt, source);
  assert.ok(isAbsolute(result) && !lstatSync(result, { throwIfNoEntry: false }), 'Choose a new absolute result file');
  const profile = platform() + '-' + arch();
  assert.ok(candidateProfiles.includes(profile), 'Unsupported candidate qualification profile');
  const transfer = readEvidence(transferFile);
  const manifest = maintainerEvidence(manifestFile, manifestDigest, candidate);
  assert.ok(verifyTransfer(transfer, candidate, profile, manifest), 'Expected an authenticated transfer audit for this profile');
  loadCandidateBundle(root, bundle, candidate, observation);
  const parent = realpathSync(process.env.STUDIO_PACKAGING_INSTALL_PARENT ?? tmpdir());
  const temporary = mkdtempSync(join(parent, 'studio-candidate-'));
  const productFile = join(temporary, 'product.jsonl');
  const resourcesFile = join(temporary, 'resources.jsonl');
  let product;
  let resources;
  try {
    const env = {
      ...process.env,
      STUDIO_PACKAGING_INSTALL_PARENT: temporary,
      STUDIO_PACKAGING_EXPECTED_COMMIT: source.commit,
      STUDIO_PACKAGING_EXPECTED_TREE: source.tree,
      STUDIO_QUALIFICATION_BUNDLE: bundle,
      STUDIO_QUALIFICATION_ARCHIVE_SHA256: candidate.artifactSha256,
      STUDIO_QUALIFICATION_MANIFEST_SHA256: candidate.manifestSha256,
    };
    const entry = ['--test', 'tests/integration/packaging/installed-package.integration.test.mjs'];
    run(process.execPath, entry, {
      cwd: root, env: { ...env, STUDIO_PACKAGING_BROWSER: '1', STUDIO_PACKAGING_RESOURCES: '0',
        STUDIO_PACKAGING_PRODUCT_EVIDENCE: productFile }, timeout: 500_000,
    });
    product = observations(productFile);
    verifyProductEvidence(product, profile, candidate, observation);
    run(process.execPath, entry, {
      cwd: root, env: { ...env, STUDIO_PACKAGING_RESOURCES: '1', STUDIO_PACKAGING_RESOURCE_EVIDENCE: resourcesFile }, timeout: 740_000,
    });
    resources = observations(resourcesFile);
    verifyResourceEvidence(resources, profile, candidate, observation);
  } catch (error) {
    // Keep the parent and evidence if a qualification child may still own files.
    console.error('Candidate qualification did not complete. Its temporary parent and evidence were retained for recovery.');
    throw error;
  }
  rmSync(productFile);
  rmSync(resourcesFile);
  rmdirSync(temporary);
  writeFileSync(result, jsonBytes({
    version: installedEvidenceVersion, kind: 'installed-qualification', candidate, profile, transfer, product, resources,
  }), { flag: 'wx', mode: 0o600 });
  emit({ profile, artifactSha256: candidate.artifactSha256, status: 'passed' });
}

try {
  const [command, ...args] = process.argv.slice(2);
  const source = checkoutIdentity(root);
  if (command === 'admit' && args.length === 0 && hosted) {
    const admission = await admitCandidate(root, process.env, source);
    writeFileSync(join(process.env.RUNNER_TEMP, receiptFile), jsonBytes(admission), { flag: 'wx', mode: 0o600 });
  } else if (command === 'build' && args.length === 0) {
    doubleBuild(source);
  } else if (command === 'qualify' && args.length === 6 && !hosted) {
    await qualify(source, args);
  } else if (command === 'status' && args.length >= 3 && args.length <= 6 && !hosted) {
    const [build, manifest, digest, ...installations] = args;
    const { candidate, observation } = await authenticatedBuild(build, source);
    const verdict = candidateReadiness(candidate, observation, installations.map(readEvidence), maintainerEvidence(manifest, digest, candidate));
    emit(verdict);
    if (verdict.status === 'incomplete') process.exitCode = 1;
  } else {
    assert.fail('Expected candidate admit, build, qualify or status command and the documented inputs');
  }
} catch (error) {
  if (!hosted || error.message === 'M61B-R06 is pending independent acceptance') console.error(error.message);
  else console.error('Restricted candidate verification failed');
  process.exitCode = 1;
}

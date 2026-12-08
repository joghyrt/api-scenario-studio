
import assert from 'node:assert/strict';
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform, release, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';
import { createInternalPackage } from './package-internal.mjs';
import { admitCandidate, checkoutIdentity, maintenanceApproval, packageIdentity, pinnedToolchain,
  verifyHostedCandidateRun } from './release/candidate-admission.mjs';
import { compareCandidateBuilds, loadCandidateBundle, observeCandidateBuild } from './release/candidate-bundle.mjs';
import { candidateReadiness, qualificationProfiles, verifyCanonicalReceipt, verifyResourceEvidence,
  verifyTransfer } from './release/candidate-qualification.mjs';
import { jsonBytes, readBoundedFile, readJson } from './release/files.mjs';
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
  assert.ok(isAbsolute(path), 'Specify an absolute evidence path');
  return JSON.parse(readBoundedFile(path, 256 * 1024).toString('utf8'));
}

function policy() {
  return maintenanceApproval(readJson(join(root, 'scripts/release/candidate-policy.json')));
}

function emit(evidence) {
  process.stdout.write(JSON.stringify(evidence) + '\n');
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
      });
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
  if (hosted && evidence.comparison.identical) verifyCanonicalReceipt(evidence, source, admission.maintenance);
  emit(evidence);
  assert.ok(evidence.comparison.identical, 'Canonical reproducibility comparison failed');
}

async function qualify(source, [receipt, transferFile, bundle, result]) {
  const build = readEvidence(receipt);
  const candidate = verifyCanonicalReceipt(build, source, policy());
  await verifyHostedCandidateRun(build.admission.workflow);
  assert.ok(isAbsolute(result) && !lstatSync(result, { throwIfNoEntry: false }), 'Choose a new absolute result file');
  const profile = platform() + '-' + arch();
  assert.ok(qualificationProfiles.includes(profile), 'Unsupported candidate qualification profile');
  const transfer = readEvidence(transferFile);
  verifyTransfer(transfer, candidate, profile);
  loadCandidateBundle(root, bundle, candidate);
  const parent = realpathSync(process.env.STUDIO_PACKAGING_INSTALL_PARENT ?? tmpdir());
  const temporary = mkdtempSync(join(parent, 'studio-candidate-'));
  let resources;
  try {
    const evidence = join(temporary, 'resources.jsonl');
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
      cwd: root, env: { ...env, STUDIO_PACKAGING_BROWSER: '1', STUDIO_PACKAGING_RESOURCES: '0' }, timeout: 500_000,
    });
    run(process.execPath, entry, {
      cwd: root, env: { ...env, STUDIO_PACKAGING_RESOURCES: '1', STUDIO_PACKAGING_RESOURCE_EVIDENCE: evidence }, timeout: 740_000,
    });
    resources = readBoundedFile(evidence, 65_536).toString('utf8').trim().split('\n').map((line) => JSON.parse(line));
    verifyResourceEvidence(resources, profile, candidate);
  } finally {
    rmSync(temporary, { recursive: true, maxRetries: 5, retryDelay: 100 });
  }
  writeFileSync(result, jsonBytes({
    version: 1, kind: 'installed-qualification', candidate, profile, installedProduct: 'passed', transfer, resources,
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
  } else if (command === 'qualify' && args.length === 4 && !hosted) {
    await qualify(source, args);
  } else if (command === 'status' && args.length >= 2 && args.length <= 5 && !hosted) {
    const [build, decisions, ...installations] = args;
    const receipt = readEvidence(build);
    const candidate = verifyCanonicalReceipt(receipt, source, policy());
    await verifyHostedCandidateRun(receipt.admission.workflow);
    const verdict = candidateReadiness(candidate, installations.map(readEvidence), decisions === '-' ? null : readEvidence(decisions));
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

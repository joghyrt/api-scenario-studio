
import assert from 'node:assert/strict';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { verifyCycloneDx15 } from '../verify-runtime-sbom.mjs';
import { checkoutIdentity, isSha256, packageIdentity, pinnedToolchain } from './candidate-admission.mjs';
import { verifyReleaseEvidence } from './evidence.mjs';
import { jsonBytes, readBoundedFile, sha256, verifyDigest } from './files.mjs';
import { verifyNpmArchive } from './npm-archive.mjs';
import { productionPlan, schemas } from './production.mjs';

const manifestName = 'release-manifest.json';
const inventoryName = 'release-file-inventory.json';
const sbomName = 'runtime-sbom.cdx.json';
const checksumsName = 'SHA256SUMS';
const archiveName = packageIdentity.name + '-' + packageIdentity.version + '.tgz';
const schemaBase = 'node_modules/@api-scenario-studio/validation/dist/schemas/v1/';

export function loadCandidateBundle(root, directory, expected, hostedObservation) {
  assert.ok(isSha256(expected.artifactSha256) && isSha256(expected.manifestSha256),
    'Expected separately authorized archive and manifest digests');
  assert.ok(isAbsolute(directory), 'Choose an absolute restricted bundle location');
  const verified = resolve(directory);
  assert.ok(lstatSync(verified).isDirectory() && realpathSync(verified) === verified, 'Choose an ordinary bundle directory');
  assert.deepEqual(readdirSync(verified).sort(), [archiveName, manifestName, inventoryName, sbomName, checksumsName].sort(),
    'Unexpected file set in the restricted bundle');
  const manifestPath = join(verified, manifestName);
  verifyDigest(manifestPath, expected.manifestSha256);
  const manifest = JSON.parse(readBoundedFile(manifestPath, 256 * 1024).toString('utf8'));
  const { commit, tree } = checkoutIdentity(root);
  assert.deepEqual(manifest.source, { commit, tree }, 'Bundle source differs from the verified checkout');
  assert.deepEqual(manifest.package, packageIdentity);
  assert.deepEqual(manifest.toolchain, pinnedToolchain);
  assert.equal(manifest.version, 1);
  assert.equal(manifest.scope, 'restricted-internal');
  assert.equal(manifest.artifact.file, archiveName);
  assert.equal(manifest.artifact.sha256, expected.artifactSha256);
  assert.deepEqual([manifest.fileInventory.file, manifest.runtimeSbom.file], [inventoryName, sbomName]);
  const plan = productionPlan(root);
  assert.equal(manifest.lockfileSha256, plan.lockSha256);

  const artifact = join(verified, archiveName);
  verifyDigest(artifact, expected.artifactSha256);
  const { files, version } = JSON.parse(readBoundedFile(join(verified, inventoryName), 2 * 1024 ** 2).toString('utf8'));
  assert.ok(Array.isArray(files) && files.length > 0 && files.length <= 4096 && version === 1);
  assert.deepEqual({ file: archiveName, ...verifyNpmArchive(artifact, files) }, manifest.artifact);
  assert.deepEqual(manifest.schemas, schemas.map((name) => {
    const path = schemaBase + name;
    const sha = sha256(readBoundedFile(join(root, 'schemas/v1', name), 1024 ** 2));
    assert.equal(files.find((file) => file.path === path)?.sha256, sha, 'Candidate is missing an authoritative schema');
    return { name, path, sha256: sha, version: '1', license: 'Apache-2.0', notices: 'LICENSE' };
  }));
  readBoundedFile(join(verified, checksumsName), 4096);
  verifyReleaseEvidence(verified, manifest, files);
  const sbom = JSON.parse(readBoundedFile(join(verified, sbomName), 1024 ** 2).toString('utf8'));
  verifyCycloneDx15(sbom, join(root, 'scripts/release/schemas/cyclonedx-1.5'));
  const graph = manifest.installedDependencyPaths.map(({ upstreamNpmArchive, ...component }) => {
    const planned = plan.components.get(component.path);
    assert.ok(planned, 'Unexpected bundled dependency');
    assert.deepEqual([component.name, component.kind, component.version, component.license],
      [planned.name, planned.kind, planned.version, planned.license]);
    if (planned.kind === 'private') {
      assert.equal(upstreamNpmArchive, undefined);
      return { ...component, resolved: undefined, integrity: undefined };
    }
    assert.deepEqual(upstreamNpmArchive, { url: planned.resolved, integrity: planned.integrity });
    return { ...component, resolved: upstreamNpmArchive.url, integrity: upstreamNpmArchive.integrity };
  });
  assert.equal(new Set(graph.map(({ path }) => path)).size, plan.components.size);
  assert.equal(graph.length, plan.components.size);
  const bundle = { verified, artifact, graph, plan, files, manifest };
  if (hostedObservation) {
    assert.deepEqual(observeCandidateBuild(bundle).observation, hostedObservation,
      'Bundle observations differ from the authenticated hosted build');
  }
  return bundle;
}

export function observeCandidateBuild(output) {
  const { manifest, files, artifact, verified } = output;
  let metadata;
  verifyNpmArchive(artifact, files, (observed) => { metadata = observed; });
  return {
    observation: {
      tarball: manifest.artifact, fileInventorySha256: manifest.fileInventory.sha256,
      runtimeSbomSha256: manifest.runtimeSbom.sha256,
      releaseManifestSha256: sha256(readBoundedFile(join(verified, manifestName), 256 * 1024)),
      checksumsSha256: sha256(readBoundedFile(join(verified, checksumsName), 4096)),
      lockfileSha256: manifest.lockfileSha256,
      dependencyGraphSha256: sha256(jsonBytes(manifest.installedDependencyPaths)),
      gzipHeader: metadata.gzipHeader, tarSha256: metadata.tarSha256,
      memberOrderAndHeadersSha256: sha256(jsonBytes(metadata.headers)),
      modes: Object.fromEntries([...new Set(files.map(({ mode }) => mode))]
        .map((mode) => [mode.toString(8), files.filter((file) => file.mode === mode).length])),
      files: files.length,
    },
    files, metadata,
  };
}

function differingPaths(first, second) {
  const left = new Map(first.map((entry) => [entry.path, entry]));
  const right = new Map(second.map((entry) => [entry.path, entry]));
  const paths = [...new Set([...left.keys(), ...right.keys()])].filter((path) =>
    sha256(jsonBytes(left.get(path) ?? null)) !== sha256(jsonBytes(right.get(path) ?? null)));
  return { count: paths.length, sample: paths.slice(0, 8).map((path) => ({
    path, first: left.get(path) ?? null, second: right.get(path) ?? null,
  })) };
}

export function compareCandidateBuilds(first, second) {
  const differences = Object.keys(first.observation).filter((key) =>
    sha256(jsonBytes(first.observation[key])) !== sha256(jsonBytes(second.observation[key])));
  return {
    identical: differences.length === 0,
    differences,
    ...(differences.length > 0 && {
      inventoryDifferences: differingPaths(first.files, second.files),
      memberHeaderDifferences: differingPaths(first.metadata.headers, second.metadata.headers),
      memberOrderChanged: first.metadata.headers.map(({ path }) => path).join('\n')
        !== second.metadata.headers.map(({ path }) => path).join('\n'),
    }),
  };
}

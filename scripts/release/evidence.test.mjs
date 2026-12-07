import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeRuntimeSbom, verifyReleaseEvidence, verifyRuntimeSbom } from './evidence.mjs';
import { jsonBytes, sha256 } from './files.mjs';
import { verifyCycloneDx15 } from '../verify-runtime-sbom.mjs';

const validation = 'node_modules/@api-scenario-studio/validation';
const external = 'node_modules/example';
const nested = validation + '/' + external;
const bundle = 'dist/studio/assets/studio.js';
const canonical = validation + '/dist/schemas/v1/workspace.schema.json';
const meta = nested + '/dist/refs/meta.json';
const upstream = {
  url: 'https://registry.npmjs.org/example/-/example-1.0.0.tgz',
  integrity: 'sha512-' + Buffer.alloc(64, 21).toString('base64'),
};

function fixture() {
  const files = ['LICENSE', 'THIRD_PARTY_NOTICES.md', bundle, 'dist/studio/third-party-licenses.txt',
    validation + '/package.json', canonical, external + '/package.json', external + '/LICENSE',
    nested + '/package.json', nested + '/LICENSE', meta].sort().map((path) => ({
    path, mode: 0o644, size: Buffer.byteLength(path), sha256: sha256(path),
  }));
  const archive = Buffer.from('synthetic archive identity');
  const inventory = { version: 1, files };
  const dependency = (path) => ({
    name: 'example', version: '1.0.0', license: 'MIT', kind: 'external',
    path, upstreamNpmArchive: upstream, dependencies: [], notices: [path + '/LICENSE'],
  });
  const manifest = {
    package: { name: 'synthetic', version: '1.0.0' },
    artifact: { file: 'synthetic.tgz', sha256: sha256(archive) },
    fileInventory: { file: 'release-file-inventory.json', sha256: sha256(jsonBytes(inventory)) },
    installedDependencyPaths: [{
      name: '@api-scenario-studio/validation', version: '1.0.0', license: 'Apache-2.0', kind: 'private',
      path: validation, dependencies: [{ path: nested }], notices: ['LICENSE'],
    }, dependency(external), dependency(nested)],
    embeddedBrowserComponents: ['react', 'react-dom', 'scheduler'].map((name) => ({
      name, version: '1.0.0', license: 'MIT', path: bundle, notices: 'dist/studio/third-party-licenses.txt',
    })),
    schemas: [{
      name: 'workspace.schema.json', version: '1', path: canonical, license: 'Apache-2.0',
      sha256: sha256(canonical), notices: 'LICENSE',
    }],
    schemaAttribution: [{ path: nested, files: [meta], license: 'BSD-3-Clause', notices: 'THIRD_PARTY_NOTICES.md' }],
  };
  return { manifest, inventory, archive, sbom: makeRuntimeSbom(manifest, files) };
}

test('runtime SBOM binds repeated installs and exact shipped bytes to separate upstream provenance', () => {
  const { manifest, inventory, sbom } = fixture();
  verifyRuntimeSbom(sbom, manifest, inventory.files);
  assert.deepEqual(sbom.metadata.component.hashes, [{ alg: 'SHA-256', content: manifest.artifact.sha256 }]);
  const copies = sbom.components.filter(({ name }) => name === 'example');
  assert.deepEqual(copies.map((item) => item['bom-ref']), ['install:' + external, 'install:' + nested]);
  for (const [index, path] of [external, nested].entries()) {
    const item = copies[index];
    assert.equal(item.hashes, undefined);
    assert.equal(item.externalReferences[0].url, upstream.url);
    assert.equal(item.externalReferences[0].hashes[0].content, '15'.repeat(64));
    const expected = inventory.files.filter((file) => file.path.startsWith(path + '/'));
    assert.deepEqual(item.properties.at(-1), {
      name: 'studio:distribution:files:sha256', value: sha256(jsonBytes({ version: 1, files: expected })),
    });
  }
  const validationComponent = sbom.components.find((item) => item['bom-ref'] === 'install:' + validation);
  const ownFiles = inventory.files.filter((file) => file.path === canonical || file.path === validation + '/package.json');
  assert.equal(validationComponent.properties.at(-1).value, sha256(jsonBytes({ version: 1, files: ownFiles })));
  assert.deepEqual(sbom.dependencies.find(({ ref }) => ref === 'install:' + validation).dependsOn,
    ['install:' + nested, 'schema:' + canonical]);
  assert.ok(sbom.components.find((item) => item['bom-ref'] === 'embedded:react').properties
    .some(({ name, value }) => name === 'studio:distribution:container:sha256' && value === sha256(bundle)));
});

test('runtime SBOM verification rejects a missing component, unresolved edge and inventory digest drift', () => {
  const { manifest, inventory, sbom } = fixture();
  const check = (changed, files = inventory.files) => verifyRuntimeSbom(changed, manifest, files);
  const missing = structuredClone(sbom);
  const { 'bom-ref': removed } = missing.components.pop();
  missing.dependencies = missing.dependencies.filter(({ ref }) => ref !== removed).map(({ ref, dependsOn }) => ({
    ref, dependsOn: dependsOn.filter((target) => target !== removed),
  }));
  assert.throws(() => check(missing), /SBOM component inventory differs/u);
  const unresolved = structuredClone(sbom);
  unresolved.dependencies[0].dependsOn.push('unresolved');
  assert.throws(() => check(unresolved), /Unresolved SBOM dependency: unresolved/u);
  const drift = structuredClone(inventory.files);
  drift.find(({ path }) => path === bundle).sha256 = 'f'.repeat(64);
  assert.throws(() => check(sbom, drift), /file bindings/u);
});

function writeFixture(t, changeInventory = () => {}) {
  const output = mkdtempSync(join(tmpdir(), 'studio-release-evidence-'));
  t.after(() => rmSync(output, { recursive: true }));
  const { manifest, inventory, archive, sbom } = fixture();
  const files = structuredClone(inventory.files);
  changeInventory(inventory.files);
  manifest.fileInventory.sha256 = sha256(jsonBytes(inventory));
  manifest.runtimeSbom = { file: 'runtime-sbom.cdx.json', sha256: sha256(jsonBytes(sbom)) };
  const members = [
    [manifest.artifact.file, archive], [manifest.fileInventory.file, jsonBytes(inventory)],
    [manifest.runtimeSbom.file, jsonBytes(sbom)], ['release-manifest.json', jsonBytes(manifest)],
  ];
  for (const [file, bytes] of members) writeFileSync(join(output, file), bytes);
  writeFileSync(join(output, 'SHA256SUMS'), members.map(([file, bytes]) => sha256(bytes) + '  ' + file + '\n').join(''));
  return { output, manifest, files };
}

test('release evidence rejects tampered checksums, changed artifact bytes and a self-consistent but incorrect inventory', (t) => {
  const { output, manifest, files } = writeFixture(t);
  verifyReleaseEvidence(output, manifest, files);
  writeFileSync(join(output, manifest.artifact.file), 'changed');
  assert.throws(() => verifyReleaseEvidence(output, manifest, files), /SHA-256 mismatch/u);
  writeFileSync(join(output, 'SHA256SUMS'), 'changed');
  assert.throws(() => verifyReleaseEvidence(output, manifest, files), /Release checksum list mismatch/u);
  const wrong = writeFixture(t, (files) => { files.pop(); });
  assert.throws(() => verifyReleaseEvidence(wrong.output, wrong.manifest, wrong.files),
    /Shipped file inventory differs from the verified archive/u);
});

test('CycloneDX schema validation refuses unpinned reference schema bytes before compilation', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-cyclonedx-input-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'spdx.schema.json'), '{}');
  assert.throws(() => verifyCycloneDx15({}, dir), /Unreviewed CycloneDX schema bytes: spdx.schema.json/u);
});

test('the official CycloneDX schema accepts release evidence and requires a component type', () => {
  const { sbom } = fixture();
  const schemas = join(import.meta.dirname, 'schemas/cyclonedx-1.5');
  verifyCycloneDx15(sbom, schemas);
  delete sbom.components[0].type;
  assert.throws(() => verifyCycloneDx15(sbom, schemas), /must have required property 'type'/u);
});

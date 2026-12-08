import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsonBytes, readJson, sha256, verifyDigest } from './files.mjs';
import { schemas } from './production.mjs';

const fileInventory = 'release-file-inventory.json';
const sbomFile = 'runtime-sbom.cdx.json';
const manifestFile = 'release-manifest.json';
const checksumFile = 'SHA256SUMS';
const validation = 'node_modules/@api-scenario-studio/validation';
const browserModules = ['react', 'react-dom', 'scheduler'];

function npmPurl(name, version) {
  return 'pkg:npm/' + name.replace('@', '%40') + '@' + version;
}

function ref(path) {
  return 'install:' + path;
}

function browserComponents(build, stage) {
  const versions = { react: '19.3.1', 'react-dom': '19.3.1', scheduler: '0.28.0' };
  const notices = 'dist/studio/third-party-licenses.txt';
  const emitted = readFileSync(join(stage, notices), 'utf8');
  return browserModules.map((name) => {
    const source = join(build, 'node_modules', name);
    const { version, license } = readJson(join(source, 'package.json'));
    assert.equal(version, versions[name]);
    assert.equal(license, 'MIT');
    const text = readFileSync(join(source, 'LICENSE'), 'utf8').trim();
    assert.ok(emitted.includes(text), 'Missing exact embedded MIT license: ' + name);
    return { name, version, license, path: 'dist/studio/assets/studio.js', notices };
  });
}

function schemaComponents(files) {
  return schemas.map((name) => {
    const path = validation + '/dist/schemas/v1/' + name;
    const file = files.find((item) => item.path === path);
    assert.ok(file, path);
    return { name, path, sha256: file.sha256, version: '1', license: 'Apache-2.0', notices: 'LICENSE' };
  });
}

function metaSchemaAttribution(graph, files) {
  const ajv = graph.filter(({ name }) => name === 'ajv');
  return ajv.map(({ path }) => {
    const dialects = files.filter((file) => file.path.startsWith(path + '/')
      && /\/(?:dist|lib)\/refs\/json-schema[^/]*(?:\/.*)?\.json$/u.test(file.path)
      && !file.path.endsWith('/json-schema-secure.json'));
    assert.equal(dialects.length, 34, path + ' meta-schema attribution');
    return { path, license: 'BSD-3-Clause', notices: 'THIRD_PARTY_NOTICES.md', files: dialects.map((file) => file.path) };
  });
}

export function makeRuntimeSbom({ package: { name, version }, installedDependencyPaths, embeddedBrowserComponents,
  schemas: schemaFiles, schemaAttribution, artifact, fileInventory }, files) {
  const rootRef = 'application:' + name + '@' + version;
  const property = (name, value) => ({ name: 'studio:distribution:' + name, value });
  const properties = (path, notices) => [
    property('path', path),
    ...[notices].flat().map((value) => property('notice', value)),
  ];
  const sha256Of = (path) => {
    const file = files.find((item) => item.path === path);
    assert.ok(file, 'Expected a shipped file: ' + path);
    return file.sha256;
  };
  const inventorySubset = (rows) => property('files:sha256', sha256(jsonBytes({ version: 1, files: rows })));
  const license = (id) => [{ license: { id } }];
  const root = {
    type: 'application', name, version, 'bom-ref': rootRef, licenses: license('Apache-2.0'),
    hashes: [{ alg: 'SHA-256', content: artifact.sha256 }],
    properties: [property('artifact', artifact.file), property('inventory:sha256', fileInventory.sha256)],
  };
  const installed = installedDependencyPaths.map(({ path, name, version, license: spdx, upstreamNpmArchive, notices }) => {
    sha256Of(path + '/package.json');
    notices.forEach(sha256Of);
    const owned = files.filter(({ path: file }) => file.startsWith(path + '/') && !file.startsWith(path + '/node_modules/'));
    return {
      type: 'library', 'bom-ref': ref(path), name, version, purl: npmPurl(name, version),
      licenses: license(spdx), properties: [...properties(path, notices), inventorySubset(owned)],
      ...(upstreamNpmArchive ? {
        externalReferences: [{
          type: 'distribution', url: upstreamNpmArchive.url, comment: 'Upstream npm distribution archive',
          hashes: [{ alg: 'SHA-512', content: Buffer.from(upstreamNpmArchive.integrity.slice(7), 'base64').toString('hex') }],
        }],
      } : {}),
    };
  });
  const browser = embeddedBrowserComponents.map(({ path, name, version, license: spdx, notices }) => ({
    type: 'library', 'bom-ref': 'embedded:' + name, name, version, purl: npmPurl(name, version),
    licenses: license(spdx), properties: [...properties(path, notices),
      property('container:sha256', sha256Of(path)), property('notice:sha256', sha256Of(notices))],
  }));
  const projectSchemas = schemaFiles.map(({ path, sha256, name, version, license: spdx, notices }) => {
    assert.equal(sha256, sha256Of(path), 'Schema digest differs from the shipped file: ' + path);
    return {
      type: 'file', 'bom-ref': 'schema:' + path, name, version, licenses: license(spdx),
      hashes: [{ alg: 'SHA-256', content: sha256 }], properties: [...properties(path, notices),
        property('notice:sha256', sha256Of(notices))],
    };
  });
  const ajvSchemas = schemaAttribution.map(({ path, files: paths, license: spdx, notices }) => {
    paths.forEach(sha256Of);
    const dialectPaths = new Set(paths);
    return {
      type: 'data', 'bom-ref': 'meta-schemas:' + path, name: 'Bundled JSON Schema meta-schemas', licenses: license(spdx),
      properties: [...properties(path, notices), ...paths.map((value) => property('schema', value)),
        inventorySubset(files.filter(({ path }) => dialectPaths.has(path))), property('notice:sha256', sha256Of(notices))],
    };
  });
  const components = [...installed, ...browser, ...projectSchemas, ...ajvSchemas];
  const refs = (items) => items.map((item) => item['bom-ref']);
  const dependencies = [
    { ref: rootRef, dependsOn: refs(installed.filter((item) => item.name.startsWith('@api-scenario-studio/'))).concat(refs(browser)).sort() },
    ...installedDependencyPaths.map(({ path, dependencies }) => ({
      ref: ref(path),
      dependsOn: [...new Set(dependencies.map(({ path }) => ref(path)).concat(
        path === validation ? refs(projectSchemas) : [],
        schemaAttribution.some((item) => item.path === path) ? ['meta-schemas:' + path] : [],
      ))].sort(),
    })),
    { ref: 'embedded:react', dependsOn: [] },
    { ref: 'embedded:react-dom', dependsOn: ['embedded:react', 'embedded:scheduler'] },
    { ref: 'embedded:scheduler', dependsOn: [] },
    ...refs([...projectSchemas, ...ajvSchemas]).map((ref) => ({ ref, dependsOn: [] })),
  ];
  return {
    $schema: 'http://cyclonedx.org/schema/bom-1.5.schema.json', bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
    metadata: { component: root }, components, dependencies,
  };
}

export function verifyRuntimeSbom(sbom, manifest, files) {
  assert.equal(sbom.bomFormat, 'CycloneDX');
  assert.equal(sbom.specVersion, '1.5');
  const components = new Map([sbom.metadata.component, ...sbom.components].map((item) => [item['bom-ref'], item]));
  assert.equal(components.size, sbom.components.length + 1, 'Duplicate CycloneDX component reference');
  const edges = new Map(sbom.dependencies.map(({ ref, dependsOn }) => [ref, dependsOn]));
  assert.equal(edges.size, sbom.dependencies.length, 'Duplicate CycloneDX dependency reference');
  assert.deepEqual(new Set(edges.keys()), new Set(components.keys()), 'SBOM graph does not cover every component');
  for (const dependency of edges.values()) {
    for (const path of dependency) assert.ok(components.has(path), 'Unresolved SBOM dependency: ' + path);
  }
  const expected = makeRuntimeSbom(manifest, files);
  assert.deepEqual(new Set(components.keys()), new Set([expected.metadata.component, ...expected.components]
    .map((item) => item['bom-ref'])), 'SBOM component inventory differs from the shipped release');
  assert.deepEqual(sbom, expected, 'SBOM component provenance, file bindings or dependency relationships differ');
}

function checksumText(entries) {
  return entries.map(({ file, sha256 }) => sha256 + '  ' + file + '\n').join('');
}

export function verifyReleaseEvidence(output, expected, files) {
  const manifestDigest = { file: manifestFile, sha256: sha256(jsonBytes(expected)) };
  const entries = [expected.artifact, expected.fileInventory, expected.runtimeSbom, manifestDigest];
  assert.equal(readFileSync(join(output, checksumFile), 'utf8'), checksumText(entries), 'Release checksum list mismatch');
  for (const { file, sha256 } of entries) verifyDigest(join(output, file), sha256);

  const manifest = readJson(join(output, manifestFile));
  assert.deepEqual(manifest, JSON.parse(JSON.stringify(expected)), 'Release manifest mismatch');
  const inventory = readJson(join(output, fileInventory));
  assert.deepEqual(inventory, { version: 1, files }, 'Shipped file inventory differs from the verified archive');
  verifyRuntimeSbom(readJson(join(output, sbomFile)), manifest, inventory.files);
}

export function runtimeInventory({ build, stage, plan, graph, files }) {
  return {
    package: { name: plan.packageJson.name, version: plan.packageJson.version },
    installedDependencyPaths: graph.map(({ resolved, integrity, ...component }) => integrity
      ? { ...component, upstreamNpmArchive: { url: resolved, integrity } } : component),
    embeddedBrowserComponents: browserComponents(build, stage), schemas: schemaComponents(files),
    schemaAttribution: metaSchemaAttribution(graph, files),
  };
}

export function writeEvidence({ output, build, stage, plan, graph, files, artifact, source, toolchain }) {
  const runtime = runtimeInventory({ build, stage, plan, graph, files });
  const inventory = { version: 1, files };
  const writeJson = (file, value) => {
    const bytes = jsonBytes(value);
    writeFileSync(join(output, file), bytes, { flag: 'wx' });
    return { file, sha256: sha256(bytes) };
  };
  const inventoryDigest = writeJson(fileInventory, inventory);
  const bindings = {
    version: 1, scope: 'restricted-internal', package: runtime.package, source, toolchain, lockfileSha256: plan.lockSha256,
    artifact, fileInventory: inventoryDigest, ...runtime,
  };
  const sbomDigest = writeJson(sbomFile, makeRuntimeSbom(bindings, files));
  const manifest = { ...bindings, runtimeSbom: sbomDigest };
  const manifestDigest = writeJson(manifestFile, manifest);
  const entries = [artifact, inventoryDigest, sbomDigest, manifestDigest];
  writeFileSync(join(output, checksumFile), checksumText(entries), { flag: 'wx' });
  verifyReleaseEvidence(output, manifest, files);
  return manifest;
}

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

function makeSbom({ name, version }, graph, embedded, schemaFiles, metaSchemas) {
  const rootRef = 'application:' + name + '@' + version;
  const properties = (path, notices) => [
    { name: 'studio:distribution:path', value: path },
    ...[notices].flat().map((value) => ({ name: 'studio:distribution:notice', value })),
  ];
  const license = (id) => [{ license: { id } }];
  const root = { type: 'application', name, version, 'bom-ref': rootRef, licenses: license('Apache-2.0') };
  const installed = graph.map(({ path, name, version, license: spdx, integrity, notices }) => ({
    type: 'library', 'bom-ref': ref(path), name, version, purl: npmPurl(name, version),
    licenses: license(spdx), properties: properties(path, notices),
    ...(integrity ? { hashes: [{ alg: 'SHA-512', content: Buffer.from(integrity.slice(7), 'base64').toString('hex') }] } : {}),
  }));
  const browser = embedded.map(({ path, name, version, license: spdx, notices }) => ({
    type: 'library', 'bom-ref': 'embedded:' + name, name, version, purl: npmPurl(name, version),
    licenses: license(spdx), properties: properties(path, notices),
  }));
  const projectSchemas = schemaFiles.map(({ path, sha256, name, version, license: spdx, notices }) => ({
    type: 'file', 'bom-ref': 'schema:' + path, name, version, licenses: license(spdx),
    hashes: [{ alg: 'SHA-256', content: sha256 }], properties: properties(path, notices),
  }));
  const ajvSchemas = metaSchemas.map(({ path, files, license: spdx, notices }) => ({
    type: 'file', 'bom-ref': 'meta-schemas:' + path, name: 'Bundled JSON Schema meta-schemas', licenses: license(spdx),
    properties: properties(path, notices).concat(files.map((value) => ({ name: 'studio:distribution:schema', value }))),
  }));
  const components = [...installed, ...browser, ...projectSchemas, ...ajvSchemas];
  const refs = (items) => items.map((item) => item['bom-ref']);
  const dependencies = [
    { ref: rootRef, dependsOn: refs(installed.filter((item) => item.name.startsWith('@api-scenario-studio/'))).concat(refs(browser)).sort() },
    ...graph.map(({ path, dependencies }) => ({
      ref: ref(path),
      dependsOn: [...new Set(dependencies.map(({ path }) => ref(path)).concat(
        path === validation ? refs(projectSchemas) : [],
        metaSchemas.some((item) => item.path === path) ? ['meta-schemas:' + path] : [],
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

function checkSbom(sbom, graph) {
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
  for (const { path, name, version, dependencies } of graph) {
    const item = components.get(ref(path));
    assert.deepEqual([item?.name, item?.version], [name, version], path);
    assert.deepEqual(edges.get(ref(path)).filter((id) => id.startsWith('install:')),
      [...new Set(dependencies.map(({ path }) => ref(path)))].sort(), path);
  }
}

export function writeEvidence({ output, build, stage, plan, graph, files, artifact, source, toolchain }) {
  const identity = { name: plan.packageJson.name, version: plan.packageJson.version };
  const embedded = browserComponents(build, stage);
  const schemaFiles = schemaComponents(files);
  const metaSchemas = metaSchemaAttribution(graph, files);
  const sbom = makeSbom(identity, graph, embedded, schemaFiles, metaSchemas);
  const inventory = { version: 1, files };
  const writeJson = (file, value) => {
    const bytes = jsonBytes(value);
    writeFileSync(join(output, file), bytes, { flag: 'wx' });
    return { file, sha256: sha256(bytes) };
  };
  const inventoryDigest = writeJson(fileInventory, inventory);
  const sbomDigest = writeJson(sbomFile, sbom);
  const manifest = {
    version: 1, scope: 'restricted-internal', package: identity, source, toolchain, lockfileSha256: plan.lockSha256,
    artifact, fileInventory: inventoryDigest, runtimeSbom: sbomDigest, installedDependencyPaths: graph,
    embeddedBrowserComponents: embedded, schemas: schemaFiles, schemaAttribution: metaSchemas,
  };
  const manifestDigest = writeJson(manifestFile, manifest);
  const entries = [artifact, inventoryDigest, sbomDigest, manifestDigest];
  writeFileSync(join(output, checksumFile), entries.map(({ file, sha256 }) => sha256 + '  ' + file + '\n').join(''), { flag: 'wx' });
  const sums = readFileSync(join(output, checksumFile), 'utf8').trimEnd().split('\n');
  assert.equal(sums.length, entries.length);
  for (const [index, { file, sha256 }] of entries.entries()) {
    assert.equal(sums[index], sha256 + '  ' + file);
    verifyDigest(join(output, file), sha256);
  }
  assert.deepEqual(readJson(join(output, manifestFile)), JSON.parse(JSON.stringify(manifest)));
  assert.deepEqual(readJson(join(output, fileInventory)), inventory);
  const actualSbom = readJson(join(output, sbomFile));
  assert.deepEqual(actualSbom, sbom);
  checkSbom(actualSbom, graph);
  return manifest;
}

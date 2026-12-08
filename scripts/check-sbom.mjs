import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const npmPath = 'cdx:npm:package:path';
const npmDevelopment = 'cdx:npm:package:development';
const distributionProperty = ({ name }) => name !== npmPath && name !== npmDevelopment;

// npm 10 identifies components by name and version, even when npm installs
// the same distribution in several paths. CycloneDX references must be unique.
export function normalizeNpmSbom(sbom) {
  const grouped = Map.groupBy(sbom.components, (component) => component['bom-ref']);
  const components = [];
  for (const [ref, copies] of grouped) {
    const [first] = copies;
    if (copies.length === 1) {
      components.push(first);
      continue;
    }

    const { properties, scope: firstScope, ...metadata } = first;
    let scope = firstScope;
    let developmentOnly = true;
    const shared = properties.filter(distributionProperty);
    const paths = [];
    for (const { properties, scope: copyScope, ...copy } of copies) {
      assert.deepEqual(copy, metadata, `Conflicting component metadata for ${ref}`);
      // Scope describes an installation path. A distribution used by any required path is required.
      if (scope !== copyScope) {
        assert.ok([scope, copyScope].every((value) => value === 'required' || value === 'optional'),
          `Conflicting component scopes for ${ref}`);
        scope = 'required';
      }
      assert.deepEqual(properties.filter(distributionProperty), shared, `Conflicting properties for ${ref}`);
      const development = properties.filter(({ name }) => name === npmDevelopment);
      if (development.length === 0) developmentOnly = false;
      else assert.deepEqual(development, [{ name: npmDevelopment, value: 'true' }], `Invalid development flag for ${ref}`);
      const location = properties.filter(({ name }) => name === npmPath);
      assert.equal(location.length, 1, `Expected one installed path for ${ref}`);
      paths.push(location[0]);
    }
    components.push({
      ...metadata, ...(scope === undefined ? {} : { scope }),
      properties: [...(developmentOnly ? [{ name: npmDevelopment, value: 'true' }] : []), ...shared, ...paths],
    });
  }

  const graph = new Map();
  for (const { ref, dependsOn } of sbom.dependencies) {
    const edges = [...new Set(dependsOn)].sort();
    if (graph.has(ref)) assert.deepEqual(edges, graph.get(ref), `Conflicting dependency edges for ${ref}`);
    else graph.set(ref, edges);
  }
  const refs = new Set([sbom.metadata.component['bom-ref'], ...grouped.keys()]);
  assert.equal(refs.size, grouped.size + 1, 'The root reference overlaps an installed component');
  assert.deepEqual(new Set(graph.keys()), refs, 'The graph must identify every component');
  for (const edges of graph.values()) {
    for (const ref of edges) assert.ok(refs.has(ref), `Unknown dependency: ${ref}`);
  }
  return { ...sbom, components, dependencies: Array.from(graph, ([ref, dependsOn]) => ({ ref, dependsOn })) };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function platformPermits(values, current) {
  if (values === undefined) return true;
  if (values.includes(`!${current}`)) return false;
  return values.every((value) => value.startsWith('!')) || values.includes(current);
}

function writeVerifiedSbom(input, output) {
  const root = readJson(new URL('../package.json', import.meta.url));
  const lock = readJson(new URL('../package-lock.json', import.meta.url));
  const sbom = normalizeNpmSbom(readJson(input));
  assert.equal(sbom.bomFormat, 'CycloneDX');
  assert.equal(sbom.specVersion, '1.5');
  assert.equal(sbom.metadata.component.name, root.name);
  assert.equal(sbom.metadata.component.version, root.version);
  const byPath = new Map();
  for (const component of sbom.components) {
    for (const { name, value } of component.properties ?? []) {
      if (name !== npmPath) continue;
      assert.ok(!byPath.has(value), `Duplicate installed path: ${value}`);
      byPath.set(value, component);
    }
  }
  const libc = process.platform === 'linux'
    ? process.report.getReport().header.glibcVersionRuntime === undefined ? 'musl' : 'glibc'
    : '';
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!entry.integrity) continue;
    const name = path.split('node_modules/').at(-1);
    const component = byPath.get(path);
    if (component === undefined && entry.optional && (
      !platformPermits(entry.os, process.platform) || !platformPermits(entry.cpu, process.arch) ||
      !platformPermits(entry.libc, libc)
    )) continue;
    assert.equal(component?.['bom-ref'], `${name}@${entry.version}`, path);
    const [algorithm, base64] = entry.integrity.split('-');
    assert.equal(algorithm, 'sha512', path);
    const expected = Buffer.from(base64, 'base64').toString('hex');
    assert.ok(component.hashes?.some(({ alg, content }) => alg === 'SHA-512' && content === expected), path);
  }

  const graph = new Map(sbom.dependencies.map(({ ref, dependsOn }) => [ref, dependsOn]));
  assert.ok(graph.get('api-scenario-studio@0.1.0').includes('@stylistic/eslint-plugin@6.0.1'));
  assert.equal(lock.packages['node_modules/@stylistic/eslint-plugin'].dev, true);
  for (const [name, version] of [['vite', '8.4.1'], ['lightningcss', '1.33.0'], ['playwright-core', '1.65.2'],
    ['react', '19.3.1'], ['react-dom', '19.3.1']]) {
    assert.equal(lock.packages[`node_modules/${name}`].dev, true, name);
    assert.ok(graph.has(`${name}@${version}`), name);
  }
  assert.deepEqual(graph.get('@api-scenario-studio/control-server@0.1.0'), [
    '@api-scenario-studio/mock-runtime@0.1.0', '@api-scenario-studio/model@0.1.0',
    '@api-scenario-studio/storage@0.1.0', '@types/node@22.20.7', 'fastify@5.12.8',
  ]);
  assert.deepEqual(graph.get('@api-scenario-studio/cli@0.1.0'), [
    '@api-scenario-studio/control-server@0.1.0', '@api-scenario-studio/mock-runtime@0.1.0',
    '@api-scenario-studio/storage@0.1.0', '@types/node@22.20.7',
  ]);
  assert.deepEqual(graph.get('@api-scenario-studio/mock-runtime@0.1.0'), [
    '@api-scenario-studio/model@0.1.0', '@api-scenario-studio/storage@0.1.0', '@types/node@22.20.7',
  ]);
  assert.deepEqual(graph.get('@api-scenario-studio/model@0.1.0'), []);
  assert.deepEqual(graph.get('@api-scenario-studio/storage@0.1.0'), [
    '@api-scenario-studio/model@0.1.0', '@api-scenario-studio/validation@0.1.0', '@types/node@22.20.7',
  ]);
  assert.deepEqual(graph.get('@types/node@22.20.7'), ['undici-types@6.21.0']);
  assert.deepEqual(graph.get('undici-types@6.21.0'), []);
  assert.equal(lock.packages['node_modules/@types/node'].dev, true);
  assert.equal(lock.packages['node_modules/undici-types'].dev, true);
  assert.deepEqual(graph.get('@api-scenario-studio/validation@0.1.0'),
    ['@api-scenario-studio/model@0.1.0', 'ajv@8.20.0']);
  assert.ok(graph.get('eslint@10.16.0').includes('ajv@6.15.0'));
  assert.deepEqual(graph.get('ajv@8.20.0'), [
    'fast-deep-equal@3.1.3', 'fast-uri@3.1.9', 'json-schema-traverse@1.0.0', 'require-from-string@2.0.2',
  ]);
  writeFileSync(output, JSON.stringify(sbom, null, 2) + '\n');
  const edgeCount = sbom.dependencies.reduce((count, row) => count + row.dependsOn.length, 0);
  console.log(`CycloneDX ${sbom.specVersion}: ${sbom.components.length} unique components, ${edgeCount} dependency edges`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output || input === output) throw new Error('Provide separate npm SBOM input and verified output paths.');
  writeVerifiedSbom(input, output);
}

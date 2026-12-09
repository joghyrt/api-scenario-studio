import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import process from 'node:process';
import { checkPath, collectFiles, comparePath, jsonBytes, readJson, sha256 } from './files.mjs';

const scope = '@api-scenario-studio/';
export const privateModules = ['control-server', 'mock-runtime', 'model', 'storage', 'validation'];
export const assets = ['index.html', 'assets/studio.js', 'assets/studio.css', 'third-party-licenses.txt'];
const releaseDocs = [
  'docs/release/installation.md',
  'docs/release/quickstart.md',
  'docs/release/cli.md',
  'docs/release/workspace.md',
  'docs/release/studio.md',
  'docs/release/scenarios.md',
  'docs/release/replay.md',
  'docs/release/troubleshooting.md',
  'docs/release/limitations.md',
];
export const schemas = ['common', 'scenario', 'service', 'workspace'].map((name) => name + '.schema.json');
export const exampleFiles = [
  'checkout/contracts/catalog.openapi.yaml', 'checkout/fixtures/products.json', 'checkout/scenarios/checkout-recovery.json',
  'checkout/services/catalog.json', 'checkout/services/payments.json', 'checkout/studio.json',
  'typed-replay/fixtures/sample.json', 'typed-replay/scenarios/defaults-and-literals.json',
  'typed-replay/scenarios/typed-replay.json', 'typed-replay/services/sample.json', 'typed-replay/studio.json',
];

const validationRoot = 'node_modules/' + scope + 'validation';
const licenseFile = /^(?:licen[cs]e|notice|copying|copyright|third[-_ ]party[-_ ]notices?)(?:\.[\w.-]+)?$/i;
const vendorDevelopmentDir = /^(?:\.github|\.vscode|__tests__|test|tests|spec|benchmark|benchmarks|coverage)$/i;
const vendorDevelopmentFile = /^(?:\.eslintrc(?:\..*)?|\.taprc|\.gitignore|\.npmignore|\.npmrc|(?:bench(?:mark)?|test)\.[cm]?js)$/i;
const installScripts = ['preinstall', 'install', 'postinstall'];
const licenses = ['MIT', 'BSD-3-Clause', 'ISC'];
const reviewedRuntimeEntriesSha256 = 'a6eb482fc998cb09be564630730425e769851ff8e3912a82fe7c6b89d90b23e1';

function copyOrdinary(from, to, mode = 0o644) {
  const stat = lstatSync(from);
  assert.ok(stat.isFile() && stat.nlink === 1, 'Expected an ordinary input file: ' + from);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  chmodSync(to, mode);
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jsonBytes(value), { flag: 'wx', mode: 0o644 });
  chmodSync(file, 0o644);
}

function vendorDestination(path) {
  return path.replace(/^packages\/validation\/node_modules\//, validationRoot + '/node_modules/');
}

export function productionPlan(source) {
  const lockBytes = readFileSync(join(source, 'package-lock.json'));
  const lock = JSON.parse(lockBytes.toString('utf8'));
  const runtimeEntries = Object.entries(lock.packages).filter(([, entry]) => entry.integrity && !entry.dev);
  assert.equal(sha256(JSON.stringify(runtimeEntries)), reviewedRuntimeEntriesSha256,
    'The production lock entries differ from the M6.1a reviewed closure');
  const root = readJson(join(source, 'package.json'));
  const cli = readJson(join(source, 'apps/cli/package.json'));
  assert.equal(root.name, 'api-scenario-studio');
  assert.equal(root.version, cli.version);
  assert.equal(root.engines.node, cli.engines.node);
  assert.deepEqual(cli.bin, { studio: './bin/studio.mjs' });
  assert.deepEqual(root.overrides, {
    'fast-json-stringify': '7.3.11',
    'node-gyp@12.4.0': { tar: '8.1.5' },
  });

  const dependencies = {};
  const components = new Map();
  for (const id of privateModules) {
    const sourcePath = 'packages/' + id;
    const manifest = readJson(join(source, sourcePath, 'package.json'));
    const { name, version, license, type, engines, exports, types } = manifest;
    assert.equal(name, scope + id);
    assert.deepEqual([manifest.private, version, license, type, engines.node], [true, root.version, root.license, 'module', root.engines.node]);
    const path = 'node_modules/' + name;
    assert.deepEqual(lock.packages[path], { resolved: sourcePath, link: true });
    const runtime = manifest.dependencies ?? {};
    dependencies[name] = version;
    const packageJson = { name, version, private: true, type, license, engines, exports, types, dependencies: runtime };
    components.set(path, { name, version, license, path, sourcePath, packageJson, kind: 'private' });
  }
  for (const [sourcePath, entry] of runtimeEntries) {
    const name = sourcePath.split('node_modules/').at(-1);
    const path = vendorDestination(sourcePath);
    checkPath(path);
    assert.ok(!components.has(path) && !entry.link && !entry.hasInstallScript && !entry.inBundle, path);
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//u, path);
    assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/u, path);
    assert.ok(licenses.includes(entry.license), 'Unreviewed production dependency license: ' + path);
    const { version, license, resolved, integrity } = entry;
    components.set(path, { name, version, license, path, sourcePath, resolved, integrity, entry, kind: 'external' });
  }
  const external = [...components.values()].filter(({ kind }) => kind === 'external');
  assert.equal(external.length, 57, 'External install path count changed');
  assert.equal(new Set(external.map(({ name, version }) => name + '@' + version)).size, 48, 'External distribution count changed');
  assert.equal(components.get(validationRoot + '/node_modules/ajv')?.version, '8.20.0');
  assert.equal(components.get(validationRoot + '/node_modules/json-schema-traverse')?.version, '1.0.0');
  assert.deepEqual([...new Set(external.filter(({ name }) => name === 'fast-uri').map(({ version }) => version))].sort(), ['3.1.9', '4.2.4']);
  assert.deepEqual(external.filter(({ name }) => name === 'fast-json-stringify').map(({ version }) => version), ['7.3.11']);

  const packageJson = {
    name: root.name, version: root.version, private: true, description: root.description, license: root.license, type: 'module',
    engines: { node: root.engines.node }, bin: cli.bin, dependencies, bundleDependencies: Object.keys(dependencies),
    files: ['bin/', 'dist/', 'examples/', ...releaseDocs, 'README.md', 'SECURITY.md', 'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'],
  };
  return { components, packageJson, lockSha256: sha256(lockBytes), cliDependencies: cli.dependencies };
}

function copyCompiled(source, target, declarations) {
  for (const { path } of collectFiles(source, {
    skip: (path) => path === 'studio' || /.(?:map|tsbuildinfo)$/.test(path) || (!declarations && path.endsWith('.d.ts')),
  })) {
    assert.match(path, /\.(?:js|d\.ts)$/u, 'Unexpected compiled output: ' + path);
    copyOrdinary(join(source, path), join(target, path));
  }
}

function skipVendorFile(path) {
  const parts = path.split('/');
  return parts[0] === 'node_modules' || parts.some((name) => vendorDevelopmentDir.test(name))
    || vendorDevelopmentFile.test(parts.at(-1)) || /\.(?:map|log)$/i.test(path);
}

function readVendorManifest(root, component) {
  const manifest = readJson(join(root, 'package.json'));
  const { entry, name, version, license } = component;
  assert.deepEqual([manifest.name, manifest.version, manifest.license], [name, version, license], component.path);
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'engines']) {
    assert.deepEqual(manifest[field] ?? {}, entry[field] ?? {}, component.path + ' ' + field);
  }
  const bins = Object.fromEntries(Object.entries(manifest.bin ?? {}).map(([key, path]) => [key, path.replace(/^\.\//u, '')]));
  assert.deepEqual(bins, entry.bin ?? {}, component.path + ' executables');
  assert.ok(installScripts.every((script) => !Object.hasOwn(manifest.scripts ?? {}, script)), component.path);
  return manifest;
}

export function plannedMode(path) {
  return path === 'bin/studio.mjs' && process.platform !== 'win32' ? 0o755 : 0o644;
}

export function stageProduction(build, production, stage, plan) {
  const copy = (from, to = from) => copyOrdinary(join(build, from), join(stage, to), plannedMode(to));
  for (const name of ['studio.mjs', 'runtime-version.mjs']) copy('apps/cli/bin/' + name, 'bin/' + name);
  copyCompiled(join(build, 'apps/cli/dist'), join(stage, 'dist'), false);
  for (const leaf of assets) {
    const cliAsset = 'apps/cli/dist/studio/' + leaf;
    assert.deepEqual(readFileSync(join(build, cliAsset)), readFileSync(join(build, 'apps/studio/dist', leaf)), leaf);
    copy(cliAsset, 'dist/studio/' + leaf);
  }
  for (const leaf of exampleFiles) copy('examples/' + leaf);
  for (const path of releaseDocs) copy(path);
  copy('LICENSE');
  copy('scripts/release/notices/README.md', 'README.md');
  copy('scripts/release/notices/SECURITY.md', 'SECURITY.md');
  copy('scripts/release/notices/NOTICE', 'NOTICE');
  writeJson(join(stage, 'package.json'), plan.packageJson);

  for (const component of plan.components.values()) {
    const { path, sourcePath, kind, packageJson, name } = component;
    const target = join(stage, path);
    if (kind === 'private') {
      writeJson(join(target, 'package.json'), packageJson);
      const isValidation = name === scope + 'validation';
      const source = join(build, sourcePath, 'dist');
      if (isValidation) {
        const compiled = 'packages/validation/src';
        copyCompiled(join(source, compiled), join(target, 'dist', compiled), true);
        for (const schema of schemas) {
          const schemaPath = 'schemas/v1/' + schema;
          assert.deepEqual(readFileSync(join(source, schemaPath)), readFileSync(join(build, schemaPath)), schema);
          copyOrdinary(join(source, schemaPath), join(target, 'dist', schemaPath));
        }
      } else {
        copyCompiled(source, join(target, 'dist'), true);
      }
    } else {
      const installed = join(production, sourcePath);
      readVendorManifest(installed, component);
      for (const { path: leaf } of collectFiles(installed, { skip: skipVendorFile })) {
        assert.doesNotMatch(leaf, /(?:\.(?:node|dll|so|dylib|exe|wasm|zip|tgz|png|jpe?g|webp)$|(?:^|\/)\.env(?:\.|$))/i,
          'Unapproved runtime distribution file: ' + path + '/' + leaf);
        copyOrdinary(join(installed, leaf), join(target, leaf));
      }
    }
  }
  const graph = verifyProductionGraph(stage, plan);
  writeNotices(build, stage, graph);
  return graph;
}

function relativePath(root, path) {
  return relative(root, path).split(sep).join('/');
}

function resolveDependency(root, parent, dependency, installedPaths) {
  const require = createRequire(join(root, parent, 'package.json'));
  const location = require.resolve.paths(dependency)?.map((dir) => relativePath(root, join(dir, dependency)))
    .find((path) => installedPaths.has(path));
  assert.ok(location, 'Unresolved ' + dependency + ' from ' + (parent || 'package root'));
  if (!dependency.startsWith(scope)) {
    const entry = relativePath(root, require.resolve(dependency));
    assert.ok(entry.startsWith(location + '/'), 'Runtime resolution escaped the reviewed dependency path: ' + entry);
  }
  return location;
}

export function verifyProductionGraph(root, plan) {
  const installed = collectFiles(root, { skip: (path) => /(?:^|\/)node_modules\/\.bin$/.test(path) });
  const manifests = installed.filter(({ path }) => /(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(path))
    .map(({ path }) => path.slice(0, -'/package.json'.length));
  const graphPaths = new Set(manifests);
  assert.deepEqual([...graphPaths].sort(), [...plan.components.keys()].sort(), 'Installed packages differ from the reviewed production closure');
  assert.deepEqual(readJson(join(root, 'package.json')), JSON.parse(JSON.stringify(plan.packageJson)), 'Standalone manifest changed');
  const graph = [];
  for (const component of plan.components.values()) {
    const { path, name, version, license, kind, packageJson, resolved, integrity } = component;
    const manifest = kind === 'private' ? readJson(join(root, path, 'package.json')) : readVendorManifest(join(root, path), component);
    if (kind === 'private') {
      assert.deepEqual(manifest, JSON.parse(JSON.stringify(packageJson)), path);
      assert.ok(lstatSync(join(root, path, manifest.exports['.'].import)).isFile(), path);
      assert.ok(lstatSync(join(root, path, manifest.exports['.'].types)).isFile(), path);
    }
    const requirements = { ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies };
    const dependencies = Object.entries(requirements).map(([name, range]) => ({
      name, range, path: resolveDependency(root, path, name, graphPaths),
    }));
    const notices = kind === 'external'
      ? installed.filter((file) => dirname(file.path).split(sep).join('/') === path && licenseFile.test(file.path.split('/').at(-1)))
        .map((file) => file.path)
      : ['LICENSE'];
    if (name === 'abstract-logging') notices.push('THIRD_PARTY_NOTICES.md');
    assert.ok(notices.length > 0, 'Missing applicable dependency notices: ' + path);
    graph.push({ path, name, version, license, kind, resolved, integrity, dependencies, notices });
  }
  const validation = graph.find(({ path }) => path === validationRoot);
  const validationAjv = graph.find(({ path }) => path === validationRoot + '/node_modules/ajv');
  assert.equal(validation.dependencies.find(({ name }) => name === 'ajv')?.path, validationAjv.path);
  assert.equal(validationAjv.dependencies.find(({ name }) => name === 'json-schema-traverse')?.path,
    validationRoot + '/node_modules/json-schema-traverse');
  for (const [name, range] of Object.entries(plan.cliDependencies)) assert.equal(plan.packageJson.dependencies[name], range, name);
  return graph.sort(comparePath);
}

function writeNotices(build, stage, graph) {
  const notices = readFileSync(join(build, 'scripts/release/notices/THIRD_PARTY_NOTICES.md'), 'utf8').trimEnd();
  const projectNotices = readFileSync(join(build, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const attribution = /^Copyright \(c\) 2022 JSON Schema Specification Authors\n[\s\S]+?\n(?=\x60{3})/mu
    .exec(projectNotices.replaceAll('\r\n', '\n'))?.[0];
  assert.ok(attribution, 'Missing maintained JSON Schema attribution');
  const rows = graph.filter(({ kind }) => kind === 'external').map(({ name, version, license, path, notices }) =>
    '| ' + name + ' | ' + version + ' | ' + license + ' | ' + path + ' | ' + notices.join(', ') + ' |');
  const target = join(stage, 'THIRD_PARTY_NOTICES.md');
  writeFileSync(target, [
    notices, '', '## Ajv bundled JSON Schema meta-schemas', '', attribution.trimEnd(), '',
    '## Installed production dependencies', '', '| Distribution | Version | License | Path | Notices |', '|---|---|---|---|---|',
    ...rows, '',
  ].join('\n'), { flag: 'wx', mode: 0o644 });
  chmodSync(target, 0o644);
}

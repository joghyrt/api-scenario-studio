import assert from 'node:assert/strict';
import { cp, lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import test from 'node:test';
import { TextDecoder } from 'node:util';
import { fileURLToPath } from 'node:url';
import { isSupportedWorkspaceSchemaVersion } from '@api-scenario-studio/model';

const source = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
const timeout = 10_000;
const manifestPath = 'studio.json';
const contractPath = 'contracts/catalog.openapi.yaml';
const servicePaths = ['services/catalog.json', 'services/payments.json'];
const scenarioPath = 'scenarios/checkout-recovery.json';
const productsPath = 'fixtures/products.json';
const files = [
  '.gitignore',
  'README.md',
  contractPath,
  productsPath,
  scenarioPath,
  ...servicePaths,
  manifestPath,
];

async function readReferenceText(root, path) {
  const contents = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    .decode(await readFile(join(root, path)));
  assert.doesNotMatch(contents, /^\uFEFF|\r/, `${path} must use UTF-8 without BOM and LF`);
  assert.ok(contents.endsWith('\n') && !contents.endsWith('\n\n'), `${path} must end with one LF`);
  return contents;
}

async function readReferenceJson(root, path) {
  const contents = await readReferenceText(root, path);
  const value = JSON.parse(contents);
  assert.equal(contents, `${JSON.stringify(value, null, 2)}\n`, `${path} must use two-space JSON formatting`);
  return value;
}

function assertVersion(definition, path) {
  assert.ok(isSupportedWorkspaceSchemaVersion(definition.schemaVersion), `Unsupported schemaVersion in ${path}`);
}

async function readManifestReferences(root, manifest) {
  const paths = [...manifest.services, ...manifest.scenarios, ...manifest.fixtures];
  assert.equal(new Set(paths).size, paths.length, 'Duplicate manifest reference');
  const definitions = new Map();
  for (const path of paths) {
    assert.match(path, /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\.json$/, `Expected a portable checkout reference: ${path}`);
    definitions.set(path, await readReferenceJson(root, path));
  }
  return definitions;
}

async function assertCatalogProduct(root) {
  const catalog = await readReferenceJson(root, servicePaths[0]);
  const { products } = await readReferenceJson(root, productsPath);
  assert.deepEqual(catalog.rules[0].response.body, products[0], 'Catalog response differs from the products fixture');
  return catalog;
}

async function copyWorkspace(t) {
  const parent = await mkdtemp(join(tmpdir(), 'api scenario studio checkout-'));
  t.after(async () => {
    await rm(parent, { recursive: true, force: true });
    await assert.rejects(lstat(parent), { code: 'ENOENT' });
  });
  const copy = join(parent, 'renamed workspace');
  await cp(source, copy, { recursive: true, force: false, errorOnExist: true });
  return copy;
}

test('checkout manifest identifies the reference workspace and resolves its portable JSON references', { timeout }, async () => {
  const manifest = await readReferenceJson(source, manifestPath);
  assertVersion(manifest, manifestPath);
  assert.deepEqual(manifest, {
    schemaVersion: 1,
    id: 'checkout-demo',
    name: 'Checkout recovery',
    services: servicePaths,
    scenarios: [scenarioPath],
    fixtures: [productsPath],
    defaults: { seed: 42, logicalStart: '2026-01-01T00:00:00.000Z' },
  });
  const definitions = await readManifestReferences(source, manifest);
  for (const path of [...manifest.services, ...manifest.scenarios]) {
    assertVersion(definitions.get(path), path);
  }
});

test('Catalog describes a literal product response that agrees with the synthetic products fixture', { timeout }, async () => {
  const product = {
    id: 1,
    name: 'Synthetic notebook',
    priceMinor: 1299,
    currency: 'EUR',
    available: true,
  };
  assert.deepEqual(await readReferenceJson(source, productsPath), { products: [product] });
  assert.deepEqual(await assertCatalogProduct(source), {
    schemaVersion: 1,
    id: 'catalog',
    name: 'Catalog',
    listen: { port: 0 },
    rules: [{
      id: 'product-found',
      priority: 100,
      match: { method: 'GET', path: '/products/1' },
      response: { status: 200, body: product },
    }],
  });
});

test('Payments defines two ordered rules with the expected guards, responses and effects', { timeout }, async () => {
  const payments = await readReferenceJson(source, servicePaths[1]);
  assert.deepEqual(payments, {
    schemaVersion: 1,
    id: 'payments',
    name: 'Payments',
    listen: { port: 0 },
    initialState: { phase: 'ready' },
    rules: [
      {
        id: 'temporary-failure',
        priority: 100,
        match: { method: 'POST', path: '/payments', state: [{ pointer: '/phase', op: 'eq', value: 'ready' }] },
        response: { status: 503, body: { code: 'TEMPORARY_FAILURE' } },
        effects: [{ op: 'set', pointer: '/phase', value: 'recovering' }],
      },
      {
        id: 'payment-recovery',
        priority: 100,
        match: { method: 'POST', path: '/payments', state: [{ pointer: '/phase', op: 'eq', value: 'recovering' }] },
        response: { status: 200, body: { paymentId: 'synthetic-payment-1', status: 'accepted' } },
        effects: [{ op: 'set', pointer: '/phase', value: 'complete' }],
      },
    ],
  });
});

test('the checkout scenario links each ordered step and assertion to the intended service definition', { timeout }, async () => {
  const manifest = await readReferenceJson(source, manifestPath);
  const definitions = await readManifestReferences(source, manifest);
  const [catalog, payments] = manifest.services.map((path) => definitions.get(path));
  const [catalogRule] = catalog.rules;
  const [failureRule, recoveryRule] = payments.rules;
  const paymentBody = { orderId: 'demo-001' };
  assert.deepEqual(definitions.get(scenarioPath), {
    schemaVersion: 1,
    id: 'checkout-recovery',
    name: 'Checkout recovery',
    steps: [
      {
        id: 'load-product',
        request: { serviceId: catalog.id, method: catalogRule.match.method, path: catalogRule.match.path, timeoutMs: 2000 },
        assertions: [{ kind: 'status', equals: catalogRule.response.status }],
      },
      {
        id: 'first-payment',
        request: { serviceId: payments.id, method: failureRule.match.method, path: failureRule.match.path, body: paymentBody, timeoutMs: 2000 },
        assertions: [{ kind: 'status', equals: failureRule.response.status }],
      },
      {
        id: 'retry-payment',
        request: { serviceId: payments.id, method: recoveryRule.match.method, path: recoveryRule.match.path, body: paymentBody, timeoutMs: 2000 },
        assertions: [
          { kind: 'status', equals: recoveryRule.response.status },
          { kind: 'json', pointer: '/status', op: 'eq', value: recoveryRule.response.body.status },
        ],
      },
    ],
  });
});

test('Catalog OpenAPI reference text describes one operation with the matching response example', { timeout }, async () => {
  const contract = await readReferenceText(source, contractPath);
  const { rules: [rule] } = await assertCatalogProduct(source);
  const lines = contract.trimEnd().split('\n');

  // Compare the maintained fixture's expected text. This does not parse YAML.
  assert.deepEqual(lines.slice(0, 5), [
    'openapi: 3.1.0',
    'info:',
    '  title: Synthetic Catalog API',
    '  version: 1.0.0',
    '  description: Original synthetic reference contract for API Scenario Studio.',
  ]);
  assert.deepEqual(lines.filter((line) => /^ {2}\//.test(line)), [`  ${rule.match.path}:`]);
  assert.deepEqual(lines.filter((line) => /^ {4}\S/.test(line)), [`    ${rule.match.method.toLowerCase()}:`]);
  const operationStart = lines.indexOf('paths:');
  assert.notEqual(operationStart, -1, 'Expected the paths section');
  assert.deepEqual(lines.slice(operationStart, operationStart + 12), [
    'paths:',
    `  ${rule.match.path}:`,
    `    ${rule.match.method.toLowerCase()}:`,
    '      operationId: getProduct',
    '      summary: Retrieve the reference product',
    '      responses:',
    `        '${rule.response.status}':`,
    '          description: The synthetic reference product',
    '          content:',
    '            application/json:',
    '              schema:',
    '                type: object',
  ]);
  const example = lines.indexOf('              example:');
  assert.ok(example > operationStart + 11, 'Expected an example under application/json');
  assert.deepEqual(lines.slice(example + 1), Object.entries(rule.response.body)
    .map(([key, value]) => `                ${key}: ${value}`), 'OpenAPI example differs from the Catalog response');
  assert.doesNotMatch(contract, /(?:\$ref|servers|securitySchemes):|:\/\/|[!&*]/);
});

test('checkout contains only the maintained reference layout and ignores its local runtime directory', { timeout }, async () => {
  const entries = await readdir(source, { recursive: true, withFileTypes: true });
  const paths = entries.map((entry) => relative(source, join(entry.parentPath, entry.name)).split(sep).join('/'));
  assert.ok(entries.every((entry) => entry.isFile() || entry.isDirectory()), 'Expected only regular files and directories');
  assert.deepEqual(paths.sort(), [...files, 'contracts', 'fixtures', 'scenarios', 'services'].sort());
  assert.equal(await readReferenceText(source, '.gitignore'), '.studio-local/\n');
});

test('a checkout workspace copied to a renamed path with spaces retains its bytes and relative references', { timeout }, async (t) => {
  const original = await Promise.all(files.map((path) => readFile(join(source, path))));
  const copy = await copyWorkspace(t);
  const manifest = await readReferenceJson(copy, manifestPath);
  assert.deepEqual(manifest, await readReferenceJson(source, manifestPath));
  assert.deepEqual(await readManifestReferences(copy, manifest), await readManifestReferences(source, manifest));
  assert.deepEqual(await Promise.all(files.map((path) => readFile(join(copy, path)))), original);

  // A change in the relocated workspace must leave the maintained originals intact.
  await writeFile(join(copy, 'README.md'), 'Relocated reference workspace\n');
  assert.deepEqual(await Promise.all(files.map((path) => readFile(join(source, path)))), original);
});

test('checkout reference checks catch a duplicate or missing manifest target in an isolated copy', { timeout }, async (t) => {
  const copy = await copyWorkspace(t);
  const manifest = await readReferenceJson(copy, manifestPath);
  const duplicate = { ...manifest, fixtures: [...manifest.fixtures, manifest.services[0]] };
  await assert.rejects(readManifestReferences(copy, duplicate), /Duplicate manifest reference/);

  const missing = join(copy, manifest.services[1]);
  await rm(missing);
  await assert.rejects(readManifestReferences(copy, manifest), { code: 'ENOENT', path: missing });
});

test('checkout reference checks catch product drift in an isolated copy', { timeout }, async (t) => {
  const copy = await copyWorkspace(t);
  const products = await readReferenceJson(copy, productsPath);
  products.products[0].priceMinor += 1;
  await writeFile(join(copy, productsPath), `${JSON.stringify(products, null, 2)}\n`);
  await assert.rejects(assertCatalogProduct(copy), /Catalog response differs from the products fixture/);
});

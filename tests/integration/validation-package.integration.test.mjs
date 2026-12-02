import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  validateJsonValue, validateScenarioStructure, validateServiceStructure, validateWorkspaceStructure,
  validateScenarioDefinition, validateServiceDefinition, validateWorkspaceManifest,
} from '@api-scenario-studio/validation';

const root = new URL('../../', import.meta.url);
const assets = ['common', 'workspace', 'service', 'scenario'];
const urn = (name) => `urn:api-scenario-studio:schemas:workspace:v1:${name}`;
const exportPath = (name) => `@api-scenario-studio/validation/schemas/v1/${name}.schema.json`;
const readJson = async (url) => JSON.parse(await readFile(url, 'utf8'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('validates the maintained checkout manifest, services, scenario and fixture through the public package', { timeout: 5_000 }, async () => {
  for (const [file, validate] of [
    ['studio.json', validateWorkspaceStructure],
    ['services/catalog.json', validateServiceStructure],
    ['services/payments.json', validateServiceStructure],
    ['scenarios/checkout-recovery.json', validateScenarioStructure],
    ['fixtures/products.json', validateJsonValue],
  ]) {
    const input = await readJson(new URL(`examples/checkout/${file}`, root));
    const result = validate(input);
    assert.equal(result.ok, true, `${file}: ${JSON.stringify(result.diagnostics)}`);
    assert.equal(JSON.stringify(result.value), JSON.stringify(input), file);
    assert.notStrictEqual(result.value, input);
  }
});

test('accepts each maintained checkout definition through complete public validation', { timeout: 5_000 }, async () => {
  for (const [file, validate] of [
    ['studio.json', validateWorkspaceManifest],
    ['services/catalog.json', validateServiceDefinition],
    ['services/payments.json', validateServiceDefinition],
    ['scenarios/checkout-recovery.json', validateScenarioDefinition],
    ['fixtures/products.json', validateJsonValue],
  ]) {
    const input = await readJson(new URL('examples/checkout/' + file, root));
    const result = validate(input);
    assert.equal(result.ok, true, file + ': ' + JSON.stringify(result.diagnostics));
    assert.deepEqual(result.diagnostics, []);
    assert.equal(JSON.stringify(result.value), JSON.stringify(input), file);
    assert.notStrictEqual(result.value, input, file);
    const objectMember = Object.keys(input).find((key) => input[key] !== null && typeof input[key] === 'object');
    if (objectMember !== undefined) assert.notStrictEqual(result.value[objectMember], input[objectMember], file);
  }
});

test('public schema exports match authoritative bytes and statically reference only the trusted catalog', { timeout: 5_000 }, async () => {
  const catalog = new Map();
  for (const name of assets) {
    const canonical = await readFile(new URL(`schemas/v1/${name}.schema.json`, root));
    const emitted = await readFile(new URL(import.meta.resolve(exportPath(name))));
    assert.equal(sha256(emitted), sha256(canonical), name);
    const schema = JSON.parse(emitted);
    assert.equal(schema.$id, urn(name));
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    catalog.set(schema.$id, schema);
  }

  for (const [id, schema] of catalog) {
    const pending = [schema];
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === null || typeof current !== 'object') continue;
      for (const [keyword, value] of Object.entries(current)) {
        assert.ok(!['uniqueItems', '$async', '$data', 'format', '$dynamicRef', 'pattern'].includes(keyword), `${id} ${keyword}`);
        if (keyword === 'const') assert.ok(value === null || typeof value !== 'object', id);
        if (keyword === 'enum') assert.ok(value.every((item) => item === null || typeof item !== 'object'), id);
        if (keyword === '$ref') {
          const [base, fragment] = value.split('#');
          const referenced = catalog.get(base || id);
          assert.ok(referenced, value);
          assert.match(fragment, /^\/\$defs\/[a-zA-Z]+$/);
          assert.ok(Object.hasOwn(referenced.$defs, fragment.slice('/$defs/'.length)), value);
        }
        pending.push(value);
      }
    }
  }
});

test('built package assets and public ESM work in an isolated offline consumer directory', { timeout: 15_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ass-validation-consumer-'));
  t.after(() => rm(directory, { recursive: true, maxRetries: 3, retryDelay: 100 }));
  const modules = join(directory, 'node_modules');
  const workspace = join(modules, '@api-scenario-studio');

  for (const name of ['model', 'validation']) {
    const from = new URL(`packages/${name}/`, root);
    const to = join(workspace, name);
    await mkdir(to, { recursive: true });
    await copyFile(new URL('package.json', from), join(to, 'package.json'));
    const manifest = await readJson(new URL('package.json', from));
    for (const path of manifest.files ?? ['dist']) {
      await cp(new URL(path, from), join(to, path), {
        recursive: true,
        filter: (source) => !source.endsWith('.tsbuildinfo'),
      });
    }
  }

  const requireFromValidation = createRequire(fileURLToPath(new URL('packages/validation/package.json', root)));
  const ajv = dirname(requireFromValidation.resolve('ajv/package.json'));
  await symlink(ajv, join(modules, 'ajv'), 'junction');
  const child = `
    import assert from 'node:assert/strict';
    import { registerHooks } from 'node:module';
    const blocked = new Set(['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'dns/promises']);
    registerHooks({ resolve(specifier, context, next) {
      if (blocked.has(specifier.replace(/^node:/, ''))) throw new Error('Network module blocked');
      return next(specifier, context);
    } });
    globalThis.fetch = () => { throw new Error('Unexpected fetch'); };
    globalThis.WebSocket = class { constructor() { throw new Error('Unexpected WebSocket'); } };
    const validation = await import('@api-scenario-studio/validation');
    const model = await import('@api-scenario-studio/model');
    const value = { schemaVersion: model.WORKSPACE_SCHEMA_VERSION, id: 'demo', name: 'Demo', services: [], scenarios: [] };
    assert.equal(validation.validateWorkspaceStructure(value).ok, true);
    assert.equal(validation.validateWorkspaceStructure({ ...value, scenarios: 0 }).diagnostics[0].code, 'INVALID_TYPE');
    assert.equal(validation.validateWorkspaceManifest(value).ok, true);
    assert.equal(validation.validateWorkspaceManifest({ ...value, id: 'UNSAFE' }).diagnostics[0].code, 'INVALID_IDENTIFIER');
    const invalidService = { schemaVersion: 1, id: 'svc', name: 'Service', listen: { port: 80 }, rules: [] };
    assert.equal(validation.validateServiceStructure(invalidService).ok, true);
    assert.equal(validation.validateServiceDefinition(invalidService).diagnostics[0].path, '/listen/port');
    assert.equal(validation.validateScenarioDefinition({ schemaVersion: 1, id: 'scenario', name: 'Scenario', steps: [] }).ok, true);
    for (const name of ${JSON.stringify(assets)}) {
      const { default: schema } = await import('@api-scenario-studio/validation/schemas/v1/' + name + '.schema.json', { with: { type: 'json' } });
      assert.equal(schema.$id, 'urn:api-scenario-studio:schemas:workspace:v1:' + name);
    }
    await assert.rejects(import('@api-scenario-studio/validation/dist/packages/validation/src/schema-registry.js'), {
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
    });
  `;
  await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', child], {
    cwd: directory,
    timeout: 8_000,
    windowsHide: true,
  });
});

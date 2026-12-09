import assert from 'node:assert/strict';
import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { ESLint } from 'eslint';

const cwd = join(import.meta.dirname, '..');
const eslint = new ESLint({ cwd });
const architectureRule = 'architecture/model-imports';
const globalRule = 'no-restricted-globals';
const syntaxRule = 'no-restricted-syntax';

test('model lint checks actual TypeScript types and architecture', async (t) => {
  const negatives = [
    ['explicit any', 'export type Explicit = any;', '@typescript-eslint/no-explicit-any'],
    ['unsafe assignment', 'export const parsed = JSON.parse("{}");', '@typescript-eslint/no-unsafe-assignment'],
    ['unsafe member access', 'export const value = parsed.value;', '@typescript-eslint/no-unsafe-member-access'],
    ['unsafe call', 'export const called = parsed();', '@typescript-eslint/no-unsafe-call'],
    ['unsafe argument', 'export const rooted = Math.sqrt(parsed);', '@typescript-eslint/no-unsafe-argument'],
    ['unsafe return', 'export const result = () => parsed;', '@typescript-eslint/no-unsafe-return'],
    ['unused variable', 'const unused = 1;', '@typescript-eslint/no-unused-vars'],
    ['duplicate declaration', 'let duplicate = 1; let duplicate = 2;', '@typescript-eslint/no-redeclare'],
    ['floating promise', 'Promise.resolve(1);', '@typescript-eslint/no-floating-promises'],
    ['discarded promise', 'void Promise.resolve(1);', '@typescript-eslint/no-floating-promises'],
    ['misused promise', '[1].forEach(() => Promise.resolve(1));', '@typescript-eslint/no-misused-promises'],
    ['debugger', 'debugger;', 'no-debugger'],
    ['eval', 'eval("1");', 'no-eval'],
    ['implied eval', 'export const evaluate = new Function("return 1");', '@typescript-eslint/no-implied-eval'],
    ['unused disable', '/* eslint-disable-next-line no-debugger */', null],
    ['prefixed built-in', 'import "node:fs/promises";', architectureRule, 'builtin'],
    ['bare built-in', 'import "fs";', architectureRule, 'builtin'],
    ['bare built-in subpath', 'import "fs/promises";', architectureRule, 'builtin'],
    ['external package', 'import "ajv";', architectureRule, 'nonRelative'],
    ['other workspace', 'import "@api-scenario-studio/engine";', architectureRule, 'nonRelative'],
    ['external type import', 'import type { CompilerOptions } from "typescript";', architectureRule, 'nonRelative'],
    ['relative escape', 'import "../tests/schema-version.test.mjs";', architectureRule, 'outside'],
    ['normalized escape', 'import "./nested/../../package.json";', architectureRule, 'outside'],
    ['relative re-export', 'export * from "../tests/schema-version.test.mjs";', architectureRule, 'outside'],
    ['external type re-export', 'export type { CompilerOptions } from "typescript";', architectureRule, 'nonRelative'],
    ['dynamic loading', 'export const loading = import("node:module");', syntaxRule],
    ['CommonJS loading', 'export const required = require("node:fs");', '@typescript-eslint/no-require-imports'],
    ['import equals', 'import fs = require("node:fs");', syntaxRule],
    ['inline type import', 'export type Inline = import("typescript").CompilerOptions;', syntaxRule],
    ['Node.js global', 'export const platform = process.platform;', globalRule],
    ['browser global', 'export const title = document.title;', globalRule],
    ['globalThis access', 'export const network = globalThis.fetch;', globalRule],
    ['computed globalThis access', 'export const buffer = globalThis["Buffer"];', globalRule],
    ['type-only import', 'import { JsonArray } from "./json.js";', '@typescript-eslint/consistent-type-imports'],
    ['type-only export', 'type Unmarked = number; export { Unmarked };', '@typescript-eslint/consistent-type-exports'],
  ];
  const positiveSource = [
    'import type { JsonValue } from "./json.js";',
    'export type { JsonObject } from "./json.js";',
    'export { WORKSPACE_SCHEMA_VERSION } from "./schema-version.js";',
    'export const values: JsonValue = Array.from(new Set([Math.max(1, 2)]));',
    'export const promise = Promise.resolve(1);',
  ];
  const negativeSource = [
    '/// <reference lib="dom" />',
    ...negatives.map(([, source]) => source),
    'export type Options = CompilerOptions;',
    'export type Values = JsonArray;',
  ];
  // Existing project paths give virtual source the production parser and project service.
  const [positive] = await eslint.lintText(positiveSource.join('\n'), {
    filePath: 'packages/model/src/index.ts',
  });
  assert.deepEqual(positive.messages, []);
  const [negative] = await eslint.lintText(negativeSource.join('\n'), {
    filePath: 'packages/model/src/schema-version.ts',
  });
  assert.equal(negative.fatalErrorCount, 0, JSON.stringify(negative.messages));
  assert.ok(negative.messages.some(({ line, ruleId, severity }) =>
    line === 1 && ruleId === '@typescript-eslint/triple-slash-reference' && severity === 2,
  ));

  for (const [index, [name, , expectedRule, expectedMessage]] of negatives.entries()) {
    await t.test(name, () => {
      const onLine = negative.messages.filter(({ line }) => line === index + 2);
      assert.ok(
        onLine.some(({ ruleId, messageId, message, severity }) =>
          ruleId === expectedRule && severity === 2 &&
          (expectedRule === null
            ? /Unused eslint-disable directive/.test(message)
            : expectedMessage === undefined || messageId === expectedMessage),
        ),
        JSON.stringify(onLine),
      );
    });
  }
});

test('Node programs and node:test files receive JavaScript checks', async () => {
  const nodeProgram = 'export const byte = Buffer.from([process.pid % 256])[0];';
  const nodeTest = [
    'import assert from "node:assert/strict";',
    'import test from "node:test";',
    'test("example", () => { assert.equal(process.platform.length > 0, true); });',
  ].join('\n');

  for (const [filePath, source] of [
    ['scripts/check-runtime.mjs', nodeProgram],
    ['scripts/check-runtime.test.mjs', nodeTest],
    ['packages/model/tests/schema-version.test.mjs', nodeTest],
    ['tests/integration/http.integration.test.mjs', nodeTest],
    ['eslint.config.mjs', nodeProgram],
  ]) {
    const [valid] = await eslint.lintText(source, { filePath });
    assert.deepEqual(valid.messages, [], filePath);
    const [invalid] = await eslint.lintText(`${source}\nmissingName();`, { filePath });
    assert.equal(invalid.fatalErrorCount, 0, filePath);
    assert.deepEqual(invalid.messages.map(({ ruleId }) => ruleId), ['no-undef'], filePath);
  }
});

test('illustrative unused variables and documented assertions are limited to type tests', async () => {
  const filePath = 'packages/model/tests/public-api.types.ts';
  const [positive] = await eslint.lintText(
    '// @ts-expect-error This fixture verifies the public input type.\nconst example: string = 42;',
    { filePath },
  );
  assert.deepEqual(positive.messages, []);

  for (const directive of ['ts-ignore', 'ts-nocheck', 'ts-expect-error']) {
    const [negative] = await eslint.lintText(`// @${directive}\nconst example: string = 42;`, {
      filePath,
    });
    assert.equal(negative.fatalErrorCount, 0);
    assert.deepEqual(negative.messages.map(({ ruleId }) => ruleId), [
      '@typescript-eslint/ban-ts-comment',
    ]);
  }
});

test('maintained sources, type tests, generated output and design have the intended coverage', async () => {
  const model = await eslint.calculateConfigForFile('packages/model/src/index.ts');
  assert.equal(model.languageOptions.parserOptions.projectService, true);
  assert.equal(model.rules['@typescript-eslint/no-unused-vars'][0], 2);
  assert.equal(model.rules['@typescript-eslint/no-implied-eval'][0], 2);
  assert.equal(model.rules['@typescript-eslint/consistent-type-imports'][0], 2);
  assert.equal(model.rules[architectureRule][0], 2);

  const consumer = await eslint.calculateConfigForFile('packages/model/tests/public-api.types.ts');
  assert.equal(consumer.languageOptions.parserOptions.projectService, undefined);
  assert.equal(consumer.rules['@typescript-eslint/no-unused-vars'][0], 0);
  assert.equal(consumer.rules[architectureRule], undefined);

  for (const file of [
    'packages/model/dist/index.js',
    'packages/model/.cache/fixture.mjs',
    'reports/generated.mjs',
    'third-party/vendor.mjs',
    'design/preview.html',
  ]) {
    assert.equal(await eslint.isPathIgnored(file), true, file);
  }
});

test('npm test commands register every maintained runtime test in their scopes', async () => {
  const { scripts } = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  const modelTests = 'packages/model/tests/**/*.test.mjs';
  const validationTests = 'packages/validation/tests/**/*.test.mjs';
  const storageTests = 'packages/storage/tests/**/*.test.mjs';
  const mockTests = 'packages/mock-runtime/tests/**/*.test.mjs';
  const controlTests = 'packages/control-server/tests/**/*.test.mjs';
  const storageIntegration = [
    'tests/integration/storage-loading.integration.test.mjs', 'tests/integration/storage-acceptance.integration.test.mjs',
  ];
  for (const [command, patterns] of [
    ['test:foundation', ['scripts/**/check-runtime*.test.mjs', 'scripts/**/check-toolchain*.test.mjs']],
    ['test:quality', ['scripts/**/check-quality*.test.mjs', 'scripts/check-sbom.test.mjs', 'scripts/format.test.mjs',
      'scripts/check-lightning-css.test.mjs', 'scripts/release/**/*.test.mjs']],
    ['test:unit', [modelTests, validationTests, storageTests, mockTests, controlTests]],
    ['test:integration', ['tests/integration/**/*.test.mjs']],
    ['test:packaging', ['tests/integration/packaging/**/*.test.mjs']],
    ['test:coverage', [modelTests, validationTests, storageTests, mockTests, controlTests, ...storageIntegration,
      'tests/integration/mock-runtime.integration.test.mjs', 'tests/integration/scenario-runner.integration.test.mjs',
      'tests/integration/control-server.integration.test.mjs']],
  ]) {
    const files = [];
    const exclude = command === 'test:integration' ? ['tests/integration/packaging/**'] : [];
    for await (const file of glob(patterns, { cwd, exclude })) {
      files.push(file.replaceAll('\\', '/'));
    }
    assert.ok(files.length > 0, `No tests found for ${command}`);
    const registered = scripts[command].split(' --test ')[1].split(' ');
    assert.deepEqual(registered.sort(), files.sort(), `Update the registered test paths in ${command}`);
  }
});

test('Storage parser and canonical serializer participate in the build, public checks and minimum-runtime job', async () => {
  const read = (file) => readFile(join(cwd, file), 'utf8');
  const [{ scripts }, { references }, workflow, pure, base] = await Promise.all([
    read('package.json').then(JSON.parse),
    read('tsconfig.json').then(JSON.parse),
    read('.github/workflows/ci.yml'),
    read('packages/storage/tsconfig.parser.json').then(JSON.parse),
    read('tsconfig.base.json').then(JSON.parse),
  ]);
  assert.ok(references.some(({ path }) => path === './packages/storage'));
  assert.match(scripts.typecheck, /tsc -p packages\/storage\/tsconfig\.json/);
  assert.match(scripts['test:types'], /tsc -p packages\/storage\/tests\/tsconfig\.json/);
  assert.ok(scripts['test:coverage'].includes('packages/storage/dist/**/*.js'));
  const minimumJob = workflow.split('  minimum-runtime:\n')[1]?.split('  supply-chain:\n')[0];
  assert.ok(minimumJob, 'Expected the maintained minimum-runtime job');
  const registered = new Set(minimumJob.match(/(?:packages|tests)\/[^\s]+\.test\.mjs/g));
  assert.ok(registered.has('tests/integration/storage-package.integration.test.mjs'));
  assert.ok(registered.has('tests/integration/storage-loading.integration.test.mjs'));
  assert.ok(registered.has('tests/integration/storage-acceptance.integration.test.mjs'));
  assert.ok(registered.has('tests/integration/catalog-cli.integration.test.mjs'));
  assert.ok(registered.has('tests/integration/mock-runtime.integration.test.mjs'));
  assert.ok(registered.has('packages/mock-runtime/tests/matching.test.mjs'));
  assert.ok(registered.has('packages/mock-runtime/tests/templates.test.mjs'));
  assert.ok(registered.has('packages/mock-runtime/tests/replay.test.mjs'));
  assert.ok(registered.has('tests/integration/scenario-runner.integration.test.mjs'));
  assert.ok(registered.has('packages/storage/tests/workspace-revision.test.mjs'));
  assert.ok(scripts.typecheck.includes('packages/storage/tsconfig.parser.json'));
  assert.equal(pure.extends, '../../tsconfig.base.json');
  assert.equal(pure.compilerOptions.noEmit, true);
  assert.deepEqual(pure.compilerOptions.types ?? base.compilerOptions.types, []);
  assert.ok(pure.include.includes('src/json/parser.ts'));
  assert.ok(pure.include.includes('src/canonical/emitter.ts'));
  let unitCount = 0;
  for await (const file of glob('packages/storage/tests/**/*.test.mjs', { cwd })) {
    assert.ok(registered.has(file.replaceAll('\\', '/')), file);
    unitCount += 1;
  }
  assert.ok(unitCount > 0, 'Expected Storage unit tests');
});

test('Storage lint limits the parser to its own modules, the public model and ECMAScript', { timeout: 15_000 }, async () => {
  const filePath = 'packages/storage/src/index.ts';
  const [positive] = await eslint.lintText([
    'export type { JsonValue } from "@api-scenario-studio/model";',
    'export { parseJsonText } from "./json/parser.js";',
  ].join('\n'), { filePath });
  assert.deepEqual(positive.messages, []);

  const importRule = 'storage-architecture/imports';
  const negativeSources = [
    ['import "@api-scenario-studio/model/dist/index.js";', importRule],
    ['import "../../model/src/json.js";', importRule],
    ['import "@api-scenario-studio/validation";', importRule],
    ['import "node:fs/promises";', importRule],
    ['import "node:child_process";', importRule],
    ['import "node:http";', importRule],
    ['export const load = import("node:module");', syntaxRule],
    ['export const network = globalThis.fetch;', globalRule],
    ['export const decoder = new TextDecoder();', globalRule],
  ];
  const [negative] = await eslint.lintText(negativeSources.map(([source]) => source).join('\n'), { filePath });
  assert.equal(negative.fatalErrorCount, 0, JSON.stringify(negative.messages));
  for (const [index, [, rule]] of negativeSources.entries()) {
    assert.ok(negative.messages.some(({ line, ruleId, severity }) =>
      line === index + 1 && ruleId === rule && severity === 2), `Expected ${rule} on line ${index + 1}`);
  }
});

test('Storage permits only owning modules and named read-only host imports', { timeout: 15_000 }, async () => {
  const [yes] = await eslint.lintText(
    'export { open, lstat } from "node:fs/promises";\nimport { realpath } from "node:fs/promises";\nexport { realpath };',
    { filePath: 'packages/storage/src/fs/confined.ts' },
  );
  assert.deepEqual(yes.messages.map(({ ruleId, line }) => [ruleId, line]), [['storage-architecture/imports', 1]]);
  for (const [filePath, source] of [
    ['packages/storage/src/json/parser.ts', 'import "./decode.js";'],
    ['packages/storage/src/json/parser.ts', 'import { open } from "node:fs/promises";'],
    ['packages/storage/src/fs/confined.ts', 'import { writeFile } from "node:fs/promises";'],
    ['packages/storage/src/fs/root.ts', 'import { exec } from "node:child_process";'],
    ['packages/storage/src/fs/root.ts', 'import { request } from "node:http";'],
  ]) {
    const [no] = await eslint.lintText(source, { filePath });
    assert.ok(no.messages.some(({ ruleId }) => ruleId === 'storage-architecture/imports'), source);
  }
});

test('canonical Storage keeps admission and UTF-8 measurement at the serializer boundary', { timeout: 15_000 }, async () => {
  const serializer = 'packages/storage/src/canonical/serializer.ts';
  const emitter = 'packages/storage/src/canonical/emitter.ts';
  const [yes] = await eslint.lintText([
    'import { Buffer } from "node:buffer";',
    'import { validateJsonValue } from "@api-scenario-studio/validation";',
    'import type { ValidationDiagnostic } from "@api-scenario-studio/validation";',
    'export const admitted = validateJsonValue(Buffer.byteLength("x"));',
    'export type Issue = ValidationDiagnostic;',
  ].join('\n'), { filePath: serializer });
  assert.deepEqual(yes.messages, []);
  for (const [filePath, sources] of [
    [serializer, [
      'import { Blob } from "node:buffer";',
      'import { validateWorkspaceManifest } from "@api-scenario-studio/validation";',
      'import "@api-scenario-studio/validation/dist/index.js";',
      'import { open } from "node:fs/promises";',
      'import { createHash } from "node:crypto";',
    ]],
    [emitter, [
      'import { Buffer } from "node:buffer";',
      'import { validateJsonValue } from "@api-scenario-studio/validation";',
      'import "../fs/root.js";',
      'import "./serializer.js";',
    ]],
  ]) {
    const [no] = await eslint.lintText(sources.join('\n'), { filePath });
    assert.equal(no.fatalErrorCount, 0, JSON.stringify(no.messages));
    assert.deepEqual(
      no.messages.filter(({ ruleId }) => ruleId === 'storage-architecture/imports').map(({ line }) => line),
      sources.map((_, index) => index + 1),
    );
  }
});

test('Storage restricts revision calculation and named crypto imports to their owning modules', { timeout: 15_000 }, async () => {
  const revision = 'packages/storage/src/revision.ts';
  const [yes] = await eslint.lintText([
    'import { Buffer } from "node:buffer";',
    'import { createHash } from "node:crypto";',
    'export const digest = createHash("sha256").update(Buffer.from("frame")).digest("hex");',
  ].join('\n'), { filePath: revision });
  assert.deepEqual(yes.messages, []);
  const [loader] = await eslint.lintText(
    'import { hashAcceptedWorkspace } from "./revision.js";\nexport const available = typeof hashAcceptedWorkspace === "function";',
    { filePath: 'packages/storage/src/load.ts' });
  assert.deepEqual(loader.messages, []);

  for (const [filePath, sources] of [
    [revision, [
      'import { randomBytes } from "node:crypto";',
      'import * as crypto from "node:crypto";',
      'import crypto from "node:crypto";',
      'import { createHash } from "crypto";',
      'export { createHash } from "node:crypto";',
      'import { Blob } from "node:buffer";',
      'import { open } from "node:fs/promises";',
    ]],
    ['packages/storage/src/canonical/emitter.ts', ['import { createHash } from "node:crypto";', 'import "../revision.js";']],
    ['packages/storage/src/load.ts', ['import { createHash } from "node:crypto";', 'export { hashAcceptedWorkspace } from "./revision.js";']],
    ['packages/storage/src/index.ts', ['export { hashRevisionRecords } from "./revision.js";']],
  ]) {
    const [no] = await eslint.lintText(sources.join('\n'), { filePath });
    assert.equal(no.fatalErrorCount, 0, JSON.stringify(no.messages));
    assert.deepEqual(no.messages.filter(({ ruleId }) => ruleId === 'storage-architecture/imports').map(({ line }) => line),
      sources.map((_, index) => index + 1));
  }
});

test('validation lint permits the public model and trusted Ajv entry while enforcing its boundary', { timeout: 15_000 }, async () => {
  const positiveSource = [
    'export { WORKSPACE_SCHEMA_VERSION } from "@api-scenario-studio/model";',
    'export type { JsonValue } from "@api-scenario-studio/model";',
    'import type { ErrorObject } from "ajv/dist/2020.js";',
    'export { validateJsonValue } from "./json-safety.js";',
    'export type Diagnostic = ErrorObject;',
  ].join('\n');
  const filePath = 'packages/validation/src/index.ts';
  const [positive] = await eslint.lintText(positiveSource, { filePath });
  assert.deepEqual(positive.messages, []);

  const negativeSources = [
    ['import "@api-scenario-studio/model/dist/index.js";', 'validation-architecture/imports'],
    ['import "../../model/src/json.js";', 'validation-architecture/imports'],
    ['import "@api-scenario-studio/runner";', 'validation-architecture/imports'],
    ['import "node:fs";', 'validation-architecture/imports'],
    ['import "ajv";', 'validation-architecture/imports'],
    ['import "ajv/dist/2020.js";', 'validation-architecture/imports'],
    ['import "ajv/dist/standalone/instance.js";', 'validation-architecture/imports'],
    ['import "fast-uri";', 'validation-architecture/imports'],
    ['export const load = import("node:http");', syntaxRule],
    ['export const env = process.env;', globalRule],
    ['export const network = globalThis.fetch;', globalRule],
  ];
  const [negative] = await eslint.lintText(negativeSources.map(([source]) => source).join('\n'), { filePath });
  assert.equal(negative.fatalErrorCount, 0, JSON.stringify(negative.messages));
  for (const [index, [, rule]] of negativeSources.entries()) {
    assert.ok(negative.messages.some(({ line, ruleId, severity }) =>
      line === index + 1 && ruleId === rule && severity === 2), `Expected ${rule} on line ${index + 1}`);
  }
});
test('Storage isolates mutation, qualification, fake clocks and trusted load continuations', async () => {
  const cases = [
    ['packages/storage/src/fs/replacement.ts', 'import { open, rename, unlink } from "node:fs/promises";', true],
    ['packages/storage/src/fs/replacement.ts', 'import { copyFile } from "node:fs/promises";', false],
    ['packages/storage/src/fs/replacement.ts', 'import * as fs from "node:fs/promises";', false],
    ['packages/storage/src/fs/confined.ts', 'import { rename, unlink } from "node:fs/promises";', false],
    ['packages/storage/src/load.ts', 'import { createReplacementPrimitives } from "./fs/replacement.js";', false],
    ['packages/storage/src/load.ts', 'import { createWriteAuthorization } from "./persistence/authorization.js";', false],
    ['packages/storage/src/persistence/plan.ts', 'import { continueAuthorizedLoad } from "../load.js";', true],
    ['packages/storage/src/fs/root.ts', 'import * as loader from "../load.js";', false],
    ['packages/storage/src/index.ts', 'export { continueAuthorizedLoad } from "./load.js";', false],
    ['packages/storage/src/index.ts', 'export * from "./load.js";', false],
    ['packages/storage/src/index.ts', 'export * from "./fs/replacement.js";', false],
    ['packages/storage/src/index.ts', 'export { planWorkspaceSave } from "./persistence/plan.js";', false],
    ['packages/storage/src/index.ts', 'export { writeAuthorization } from "./persistence/authorization.js";', false],
    ['packages/storage/src/index.ts', 'export { saveWorkspace } from "./persistence/save.js";', false],
    ['packages/storage/src/index.ts', 'export { reloadWorkspaceForVerification } from "./load.js";', false],
    ['packages/storage/src/load.ts', 'import { saveWorkspace } from "./persistence/save.js";', false],
    ['packages/storage/src/persistence/save.ts', 'import { reloadWorkspaceForVerification } from "../load.js";', true],
    ['packages/storage/src/persistence/save.ts', 'import { replacementPrimitives } from "../fs/replacement.js";', true],
    ['packages/storage/src/persistence/save.ts', 'import { createReplacementPrimitives } from "../fs/replacement.js";', false],
    ['packages/storage/src/persistence/save.ts', 'import { open, rename, unlink } from "node:fs/promises";', false],
    ['packages/storage/src/fs/writer-marker.ts', 'import { open, unlink } from "node:fs/promises";', true],
    ['packages/storage/src/fs/writer-marker.ts', 'import { mkdir, rename } from "node:fs/promises";', false],
    ['packages/storage/src/persistence/writer-coordinator.ts', 'import { AsyncLocalStorage } from "node:async_hooks";', true],
    ['packages/storage/src/persistence/writer-coordinator.ts', 'import { open } from "node:fs/promises";', false],
    ['packages/storage/src/persistence/editor.ts', 'import { acquireWriterMarker } from "../fs/writer-marker.js";', true],
    ['packages/storage/src/load.ts', 'import { createWriterMarker } from "./fs/writer-marker.js";', false],
    ['packages/storage/src/index.ts', 'export { writerRegistry } from "./persistence/writer-coordinator.js";', false],
  ];
  for (const [filePath, source, allowed] of cases) {
    const [result] = await eslint.lintText(source, { filePath });
    const blocked = result.messages.some(({ ruleId }) => ruleId === 'storage-architecture/imports');
    assert.equal(blocked, !allowed, `${filePath}: ${source}`);
  }
});

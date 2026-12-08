import { isBuiltin } from 'node:module';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const modelSource = join(import.meta.dirname, 'packages/model/src');
const validationSource = join(import.meta.dirname, 'packages/validation/src');
const storageSource = join(import.meta.dirname, 'packages/storage/src');
const schemaImports = new Set(
  ['common', 'workspace', 'service', 'scenario'].map((name) => `../../../schemas/v1/${name}.schema.json`),
);
const modelImports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      builtin: 'Model source cannot load the Node.js built-in "{{specifier}}".',
      nonRelative: 'Model source can only import relative modules from its own source directory.',
      outside: 'The module "{{specifier}}" must resolve within packages/model/src.',
      invalid: 'The module "{{specifier}}" must be a valid relative file specifier.',
    },
  },
  create(context) {
    return {
      'ImportDeclaration, ExportNamedDeclaration[source], ExportAllDeclaration'({ source }) {
        const specifier = source.value;
        const data = { specifier };
        if (isBuiltin(specifier) || specifier.startsWith('node:')) {
          context.report({ node: source, messageId: 'builtin', data });
          return;
        }
        if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
          context.report({ node: source, messageId: 'nonRelative' });
          return;
        }

        let target;
        try {
          target = fileURLToPath(new URL(specifier, pathToFileURL(context.filename)));
        } catch {
          context.report({ node: source, messageId: 'invalid', data });
          return;
        }

        const fromModel = relative(modelSource, target);
        if (isAbsolute(fromModel) || fromModel === '..' || fromModel.startsWith(`..${sep}`)) {
          context.report({ node: source, messageId: 'outside', data });
        }
      },
    };
  },
};

const prohibitedModelGlobals = [
  'process',
  'Buffer',
  'require',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'global',
  'window',
  'self',
  'document',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Worker',
  'SharedWorker',
  'importScripts',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'console',
  'crypto',
  'URL',
  'URLSearchParams',
];

function isLocalSource(filename, specifier, directory) {
  if ((!specifier.startsWith('./') && !specifier.startsWith('../')) ||
      !specifier.endsWith('.js') || /[?#]/.test(specifier)) return false;
  try {
    const target = fileURLToPath(new URL(specifier, pathToFileURL(filename)));
    const fromSource = relative(directory, target);
    return !isAbsolute(fromSource) && fromSource !== '..' && !fromSource.startsWith(`..${sep}`);
  } catch {
    return false;
  }
}

const validationImports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { boundary: 'The module "{{specifier}}" is outside the validation import allowlist.' },
  },
  create(context) {
    return {
      'ImportDeclaration, ExportNamedDeclaration[source], ExportAllDeclaration'(node) {
        const { source } = node;
        const specifier = source.value;
        const registry = context.filename === join(validationSource, 'schema-registry.ts');
        if (specifier === '@api-scenario-studio/model' ||
          (node.type === 'ImportDeclaration' && specifier === 'ajv/dist/2020.js' &&
            (registry || node.importKind === 'type')) ||
          (node.type === 'ImportDeclaration' && registry && schemaImports.has(specifier))) return;

        if (isLocalSource(context.filename, specifier, validationSource)) return;
        context.report({ node: source, messageId: 'boundary', data: { specifier } });
      },
    };
  },
};

const storageJson = join(storageSource, 'json');
const pureStorageFiles = new Set(['diagnostics.ts', 'limits.ts', 'parser.ts'].map((file) => join(storageJson, file)));
pureStorageFiles.add(join(storageJson, 'readonly-value.ts'));
pureStorageFiles.add(join(storageSource, 'canonical', 'emitter.ts'));
const storageSerializer = join(storageSource, 'canonical', 'serializer.ts');
const storageLoad = join(storageSource, 'load.ts');
const storageIndex = join(storageSource, 'index.ts');
const publicLoadExports = [
  'loadWorkspace', 'loadWorkspaceCandidate', 'CandidateDocument', 'CompatibilitySource',
  'WorkspaceCandidateResult', 'WorkspaceCompatibilityResult', 'WorkspaceDocumentCandidate', 'WorkspaceLoadResult',
];
const storageBuiltins = new Map([
  ['budget.ts', { 'node:buffer': ['Buffer'] }],
  ['canonical/serializer.ts', { 'node:buffer': ['Buffer'] }],
  ['revision.ts', { 'node:buffer': ['Buffer'], 'node:crypto': ['createHash'] }],
  ['json/decode.ts', { 'node:util': ['TextDecoder'] }],
  ['fs/root.ts', {
    'node:fs': ['BigIntStats'],
    'node:fs/promises': ['lstat', 'realpath', 'statfs'],
    'node:path': ['isAbsolute', 'relative', 'resolve', 'sep'],
    'node:process': ['platform'],
  }],
  ['fs/confined.ts', {
    'node:fs': ['BigIntStats', 'constants'],
    'node:fs/promises': ['FileHandle', 'lstat', 'mkdir', 'open', 'realpath'],
    'node:path': ['join', 'relative', 'sep'],
  }],
  ['fs/identity.ts', { 'node:fs': ['BigIntStats'] }],
  ['fs/ordinary-metadata.ts', {
    'node:fs': ['BigIntStats'], 'node:os': ['userInfo'], 'node:process': ['platform'],
  }],
  ['fs/reader.ts', { 'node:fs/promises': ['FileHandle'] }],
  ['fs/replacement.ts', {
    'node:crypto': ['createHash', 'randomBytes'],
    'node:fs': ['BigIntStats'],
    'node:fs/promises': ['FileHandle', 'open', 'rename', 'unlink'],
    'node:path': ['join'],
  }],
  ['fs/writer-marker.ts', {
    'node:buffer': ['Buffer'],
    'node:crypto': ['randomBytes'],
    'node:fs': ['BigIntStats', 'constants'],
    'node:fs/promises': ['FileHandle', 'open', 'unlink'],
    'node:path': ['join'],
  }],
  ['persistence/source-evidence.ts', { 'node:crypto': ['createHash'] }],
  ['persistence/authorization.ts', { 'node:perf_hooks': ['performance'] }],
  ['persistence/editor.ts', { 'node:perf_hooks': ['performance'], 'node:timers': ['setTimeout', 'clearTimeout'] }],
  ['persistence/writer-coordinator.ts', {
    'node:async_hooks': ['AsyncLocalStorage'], 'node:perf_hooks': ['performance'], 'node:timers': ['setTimeout', 'clearTimeout'],
  }],
  ['persistence/plan.ts', { 'node:buffer': ['Buffer'] }],
].map(([file, imports]) => [join(storageSource, file), imports]));

const privatePersistence = new Map([
  ['persistence/source-evidence.ts', new Map([
    ['persistence/authorization.ts', ['byteEvidence', 'ByteEvidence']],
    ['persistence/plan.ts', ['byteEvidence', 'ByteEvidence', 'PersistenceSource', 'sameBytes']],
    ['persistence/save.ts', ['byteEvidence', 'ByteEvidence', 'sameBytes']],
    ['persistence/editor-opening.ts', ['byteEvidence', 'ByteEvidence']],
    ['persistence/editor.ts', ['ByteEvidence']],
    ['fs/replacement.ts', ['matchesBytes']],
  ])],
  ['persistence/authorization.ts', new Map([
    ['persistence/plan.ts', [
      'admitsTarget', 'targetPath', 'writeAuthorization', 'WriteNotAuthorized',
      'ClaimedWrite', 'DefinitionTarget', 'WorkspaceEditBase', 'WorkspaceWriteGrant', 'WriteAuthorization',
    ]],
    ['fs/replacement.ts', ['WriteNotAuthorized']],
    ['persistence/save.ts', ['writeAuthorization', 'WorkspaceWriteGrant', 'WriteAuthorization']],
    ['persistence/editor-opening.ts', ['admitsTarget', 'targetPath', 'DefinitionTarget']],
    ['persistence/editor.ts', ['copyTarget', 'createWriteAuthorization', 'DefinitionTarget', 'WorkspaceWriteGrant', 'WriteApproval']],
    ['editing.ts', ['DefinitionTarget']],
  ])],
  ['persistence/editor-preconditions.ts', new Map([
    ['persistence/editor.ts', ['EditorPreconditionFailure', 'EditorPreconditionCode', 'readEditorRequest']],
    ['persistence/plan.ts', ['EditorPreconditionFailure', 'EditorPreconditionCode']],
    ['fs/replacement.ts', ['EditorPreconditionFailure', 'EditorPreconditionCode']],
  ])],
  ['persistence/editor-opening.ts', new Map([['persistence/editor.ts', ['acquireEditorOpening']]])],
  ['persistence/editor.ts', new Map([['editing.ts', ['createWorkspaceEditors', 'workspaceEditors', 'Receipt']]])],
  ['persistence/writer-coordinator.ts', new Map([
    ['persistence/editor.ts', ['writerRegistry', 'AdmissionCode', 'WriterBinding', 'WriterRegistry']],
  ])],
  ['fs/writer-marker.ts', new Map([
    ['persistence/editor.ts', ['acquireWriterMarker', 'MarkerFailureCode', 'MarkerRelease']],
    ['persistence/authorization.ts', ['WriterLease']],
    ['persistence/plan.ts', ['OwnershipLost', 'WriterLease']],
    ['fs/replacement.ts', ['OwnershipLost']],
  ])],
  ['persistence/plan.ts', new Map([
    ['fs/replacement.ts', ['takePlan', 'PlanEvidence', 'SavePlan']],
    ['persistence/save.ts', ['createPlanner', 'WorkspaceSaveDraft', 'EditorPlanning']],
    ['persistence/editor.ts', ['canonicalEditLimit', 'inspectEditorDraft', 'withinDraftLimits']],
    ['editing.ts', ['canonicalEditLimit']],
  ])],
  ['fs/replacement.ts', new Map([
    ['persistence/save.ts', ['getReplacementEvidence', 'matchesReplacementSource', 'replacementPrimitives']],
    ['persistence/editor.ts', ['replacementPrimitives']],
  ])],
  ['persistence/save.ts', new Map([['persistence/editor.ts', ['createEditorSaver']]])],
  ['fs/ordinary-metadata.ts', new Map([
    ['fs/confined.ts', ['ordinaryDirectory']],
    ['fs/replacement.ts', ['directorySync', 'directorySyncUnavailable', 'ordinaryDefinition', 'ordinaryDirectory', 'ordinaryMode']],
    ['fs/writer-marker.ts', ['directorySync', 'directorySyncUnavailable', 'ordinaryDirectory', 'ordinaryMode']],
  ])],
].map(([file, imports]) => [join(storageSource, file), imports]));

function namedImports(node, names) {
  return node.type === 'ImportDeclaration' && names && node.specifiers.length > 0 &&
    node.specifiers.every((item) => item.type === 'ImportSpecifier' && names.includes(item.imported.name));
}

const storageImports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { boundary: 'The module "{{specifier}}" is outside this Storage module’s import allowlist.' },
  },
  create(context) {
    return {
      'ImportDeclaration, ExportNamedDeclaration[source], ExportAllDeclaration'(node) {
        const { source } = node;
        const specifier = source.value;
        const filename = context.filename;
        if (specifier === '@api-scenario-studio/model') return;

        if (isLocalSource(filename, specifier, storageSource)) {
          const target = fileURLToPath(new URL(specifier, pathToFileURL(filename))).slice(0, -3) + '.ts';
          if (target === join(storageSource, 'revision.ts')) {
            if (node.type === 'ImportDeclaration' && filename === join(storageSource, 'load.ts')) return;
            if (filename === join(storageSource, 'persistence', 'plan.ts') &&
                namedImports(node, ['hashAcceptedWorkspace', 'WORKSPACE_MANIFEST_PATH'])) return;
            if (filename === join(storageSource, 'persistence', 'authorization.ts') && namedImports(node, ['WORKSPACE_MANIFEST_PATH'])) return;
          } else if (privatePersistence.has(target)) {
            if (namedImports(node, privatePersistence.get(target).get(relative(storageSource, filename).split(sep).join('/')))) return;
          } else if (target === storageLoad && filename === storageIndex) {
            if (node.type === 'ExportNamedDeclaration' && node.specifiers.length > 0 &&
                node.specifiers.every((item) => publicLoadExports.includes(item.local.name))) return;
          } else if (target === storageLoad && !pureStorageFiles.has(filename)) {
            const names = [...publicLoadExports, 'IndexedDocument'];
            if (filename === join(storageSource, 'persistence', 'authorization.ts')) {
              names.push('continueAuthorizedLoad', 'IndexedWorkspaceDocuments');
            }
            if (filename === join(storageSource, 'persistence', 'plan.ts')) {
              names.push('continueAuthorizedLoad', 'IndexedWorkspaceDocuments', 'LoadContinuationInput', 'checkManifestPlan', 'recordValidation');
            }
            if (filename === join(storageSource, 'persistence', 'editor-opening.ts')) names.push('continueAuthorizedLoad');
            if (filename === join(storageSource, 'persistence', 'save.ts')) names.push('reloadWorkspaceForVerification');
            if (namedImports(node, names)) return;
          } else if (!pureStorageFiles.has(filename) || pureStorageFiles.has(target)) return;
        }

        if (specifier === '@api-scenario-studio/validation' &&
          (filename === join(storageSource, 'load.ts') || filename === join(storageSource, 'diagnostics.ts'))) return;
        const validationNames = filename === storageSerializer ? ['validateJsonValue', 'ValidationDiagnostic']
          : filename === join(storageSource, 'persistence', 'plan.ts')
            ? ['validateWorkspaceManifest', 'validateServiceDefinition', 'validateScenarioDefinition', 'ValidationResult'] : undefined;
        const names = specifier === '@api-scenario-studio/validation' ? validationNames : storageBuiltins.get(filename)?.[specifier];
        if (namedImports(node, names)) return;

        context.report({ node: source, messageId: 'boundary', data: { specifier } });
      },
    };
  },
};

const nodeEsm = {
  extends: [js.configs.recommended],
  languageOptions: { globals: globals.nodeBuiltin },
  rules: {
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-new-func': 'error',
  },
};

export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/coverage/',
    '**/.cache/',
    '**/*.tsbuildinfo',
    '**/.studio-local/',
    '**/.secrets/',
    '**/playwright-report/',
    '**/test-results/',
    '**/reports/',
    '**/vendor/',
    '**/third-party/',
    'design/',
  ]),
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },
  {
    name: 'development/node-esm',
    files: ['scripts/**/*.{js,mjs}', 'apps/cli/bin/*.mjs', 'apps/desktop/*.mjs', 'apps/studio/vite.config.mjs'],
    ignores: ['scripts/**/*.test.{js,mjs}'],
    ...nodeEsm,
  },
  {
    name: 'development/node-tests',
    files: [
      'scripts/**/*.test.{js,mjs}',
      '{apps,packages}/*/tests/**/*.{js,mjs}',
      'tests/integration/**/*.{js,mjs}',
      'tests/e2e/**/*.{js,mjs}',
    ],
    ...nodeEsm,
  },
  {
    name: 'development/eslint-config',
    files: ['eslint.config.mjs', 'eslint.format.config.mjs'],
    ...nodeEsm,
  },
  {
    name: 'studio/browser-acceptance',
    files: ['tests/e2e/**/*.{js,mjs}'],
    languageOptions: { globals: { document: 'readonly', window: 'readonly', getComputedStyle: 'readonly' } },
  },
  {
    name: 'workspaces/production-typescript',
    files: ['{apps,packages}/*/src/**/*.{ts,tsx,mts,cts}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'no-eval': 'error',
      'no-redeclare': 'off',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
      '@typescript-eslint/no-redeclare': 'error',
    },
  },
  {
    name: 'workspaces/compile-time-consumers',
    files: ['{apps,packages}/*/tests/**/*.types.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      // The compiler verifies these examples against built declarations separately.
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
        },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    name: 'model/ecmascript-only',
    files: ['packages/model/src/**/*.{ts,tsx,mts,cts}'],
    plugins: { architecture: { rules: { 'model-imports': modelImports } } },
    rules: {
      'architecture/model-imports': 'error',
      'no-restricted-globals': ['error', { globals: prohibitedModelGlobals, checkGlobalObject: true }],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: 'Use a static relative ESM import in model source.' },
        { selector: 'TSImportEqualsDeclaration', message: 'Use ESM import declarations in model source.' },
        { selector: 'TSImportType', message: 'Use a static import type declaration in model source.' },
      ],
      '@typescript-eslint/triple-slash-reference': [
        'error',
        { lib: 'never', path: 'never', types: 'never' },
      ],
    },
  },
  {
    name: 'validation/trusted-schema-boundary',
    files: ['packages/validation/src/**/*.{ts,tsx,mts,cts}'],
    plugins: { 'validation-architecture': { rules: { imports: validationImports } } },
    rules: {
      'validation-architecture/imports': 'error',
      'no-restricted-globals': ['error', {
        globals: [...prohibitedModelGlobals, 'globalThis'],
        checkGlobalObject: true,
      }],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: 'Use static ESM imports in validation source.' },
        { selector: 'TSImportEqualsDeclaration', message: 'Use ESM import declarations in validation source.' },
        { selector: 'TSImportType', message: 'Use a static import type declaration in validation source.' },
      ],
      '@typescript-eslint/triple-slash-reference': [
        'error',
        { lib: 'never', path: 'never', types: 'never' },
      ],
    },
  },
  {
    name: 'storage/private-persistence-boundary',
    files: ['packages/storage/src/**/*.{ts,tsx,mts,cts}'],
    plugins: { 'storage-architecture': { rules: { imports: storageImports } } },
    rules: {
      'storage-architecture/imports': 'error',
      'no-restricted-globals': ['error', {
        globals: [...prohibitedModelGlobals, 'globalThis', 'TextDecoder', 'TextEncoder'],
        checkGlobalObject: true,
      }],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: 'Use static ESM imports in Storage source.' },
        { selector: 'TSImportEqualsDeclaration', message: 'Use ESM import declarations in Storage source.' },
        { selector: 'TSImportType', message: 'Use a static import type declaration in Storage source.' },
      ],
      '@typescript-eslint/triple-slash-reference': [
        'error',
        { lib: 'never', path: 'never', types: 'never' },
      ],
    },
  },
);

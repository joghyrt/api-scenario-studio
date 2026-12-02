import { isBuiltin } from 'node:module';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const modelSource = join(import.meta.dirname, 'packages/model/src');
const validationSource = join(import.meta.dirname, 'packages/validation/src');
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

        if ((specifier.startsWith('./') || specifier.startsWith('../')) &&
          specifier.endsWith('.js') && !/[?#]/.test(specifier)) {
          try {
            const target = fileURLToPath(new URL(specifier, pathToFileURL(context.filename)));
            const fromValidation = relative(validationSource, target);
            if (!isAbsolute(fromValidation) && fromValidation !== '..' && !fromValidation.startsWith(`..${sep}`)) {
              return;
            }
          } catch {
            // Report invalid paths as boundary violations.
          }
        }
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
    files: ['scripts/**/*.{js,mjs}'],
    ignores: ['scripts/**/*.test.{js,mjs}'],
    ...nodeEsm,
  },
  {
    name: 'development/node-tests',
    files: [
      'scripts/**/*.test.{js,mjs}',
      '{apps,packages}/*/tests/**/*.{js,mjs}',
      'tests/integration/**/*.{js,mjs}',
    ],
    ...nodeEsm,
  },
  {
    name: 'development/eslint-config',
    files: ['eslint.config.mjs'],
    ...nodeEsm,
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
);

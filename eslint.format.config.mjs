import { defineConfig, globalIgnores } from 'eslint/config';
import stylistic from '@stylistic/eslint-plugin';
import tseslint from 'typescript-eslint';

export const formatFiles = [
  '{apps/studio,packages/control-server}/**/*.{js,mjs,ts,tsx}',
  'tests/integration/{studio,control-server}*.{js,mjs,ts,tsx}',
  'tests/e2e/studio*.{js,mjs,ts,tsx}',
  'scripts/format.test.mjs',
];

export default defineConfig(
  globalIgnores([
    '**/node_modules/', '**/dist/', '**/build/', '**/out/', '**/coverage/',
    '**/generated/', '**/.cache/', '**/test-results/', '**/playwright-report/',
    '**/vendor/', '**/third-party/', 'design/',
    '**/*.generated.*', '**/*.d.ts', '**/vite.config.*.timestamp-*',
  ]),
  {
    name: 'studio/format',
    files: formatFiles,
    languageOptions: { parser: tseslint.parser },
    plugins: { '@stylistic': stylistic },
    rules: {
      '@stylistic/arrow-spacing': 'error',
      '@stylistic/block-spacing': 'error',
      '@stylistic/comma-dangle': ['error', 'always-multiline'],
      '@stylistic/comma-spacing': 'error',
      '@stylistic/eol-last': 'error',
      '@stylistic/indent': ['error', 2, { SwitchCase: 1 }],
      '@stylistic/jsx-quotes': ['error', 'prefer-double'],
      '@stylistic/key-spacing': 'error',
      '@stylistic/keyword-spacing': 'error',
      '@stylistic/linebreak-style': ['error', 'unix'],
      '@stylistic/list-style': 'error',
      '@stylistic/no-multiple-empty-lines': ['error', { max: 1, maxEOF: 0 }],
      '@stylistic/no-trailing-spaces': 'error',
      '@stylistic/quotes': ['error', 'single', { avoidEscape: true }],
      '@stylistic/semi': ['error', 'always'],
      '@stylistic/space-before-blocks': 'error',
      '@stylistic/space-infix-ops': 'error',
    },
  },
);

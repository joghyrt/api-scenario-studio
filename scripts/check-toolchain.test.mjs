import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getToolchainIssues } from './check-toolchain.mjs';

const configuration = {
  nodePin: '22.23.5',
  nvmPin: '22.23.5',
  manifest: {
    engines: { node: '>=22.21.0 <23.0.0', npm: '10.9.9' },
    packageManager: 'npm@10.9.9',
  },
  nodeVersion: '22.23.5',
  npmVersion: '10.9.9',
};

test('toolchain accepts matching pins, runtime range and active versions', () => {
  assert.deepEqual(getToolchainIssues(configuration), []);
});

test('toolchain rejects mismatched Node.js pin files', () => {
  assert.deepEqual(getToolchainIssues({ ...configuration, nvmPin: '22.23.4' }), [
    '.node-version and .nvmrc must pin the same Node.js version.',
  ]);
});

test('toolchain rejects a different active Node.js even within the runtime range', () => {
  assert.deepEqual(getToolchainIssues({ ...configuration, nodeVersion: '22.21.0' }), [
    'Active Node.js is 22.21.0. Select 22.23.5 from .node-version.',
  ]);
});

test('toolchain rejects mismatched npm pins', () => {
  const manifest = { ...configuration.manifest, packageManager: 'npm@10.9.8' };
  assert.deepEqual(getToolchainIssues({ ...configuration, manifest }), [
    'package.json engines.npm and packageManager must pin the same exact npm version.',
  ]);
});

test('toolchain rejects npm version ranges as pins', () => {
  const manifest = {
    engines: { ...configuration.manifest.engines, npm: '^10.9.9' },
    packageManager: 'npm@^10.9.9',
  };
  assert.deepEqual(getToolchainIssues({ ...configuration, manifest }), [
    'package.json engines.npm and packageManager must pin the same exact npm version.',
  ]);
});

test('toolchain rejects a different active npm version', () => {
  assert.deepEqual(getToolchainIssues({ ...configuration, npmVersion: '10.9.8' }), [
    'Active npm is 10.9.8. Select npm 10.9.9 from package.json.',
  ]);
});

for (const nodeVersion of ['22.20.9', '23.0.0']) {
  test(`toolchain rejects unsupported Node.js pin ${nodeVersion}`, () => {
    assert.deepEqual(getToolchainIssues({
      ...configuration,
      nodePin: nodeVersion,
      nvmPin: nodeVersion,
      nodeVersion,
    }), ['.node-version must pin a Node.js release within >=22.21.0 <23.0.0.']);
  });
}

test('toolchain rejects a runtime range that disagrees with the runtime guard', () => {
  const manifest = {
    ...configuration.manifest,
    engines: { ...configuration.manifest.engines, node: '>=22.20.0 <23.0.0' },
  };
  assert.deepEqual(getToolchainIssues({ ...configuration, manifest }), [
    'package.json engines.node must match the runtime guard (>=22.21.0 <23.0.0).',
  ]);
});

const script = fileURLToPath(new URL('./check-toolchain.mjs', import.meta.url));

for (const [name, npmCli, diagnostic] of [
  ['missing', '', /npm CLI path is unavailable/],
  ['unusable', fileURLToPath(new URL('.', import.meta.url)), /Could not run the npm CLI version check/],
]) {
  test(`toolchain CLI fails with an actionable diagnostic when npm CLI path is ${name}`, () => {
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: { ...process.env, npm_execpath: npmCli, npm_config_user_agent: 'npm/10.9.9' },
    });

    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, diagnostic);
    assert.match(result.stderr, /npm run check:toolchain/);
  });
}

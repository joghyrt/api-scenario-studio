import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkRuntime, isSupportedNodeVersion } from './check-runtime.mjs';

const versions = [
  ['18.20.0', false],
  ['20.19.0', false],
  ['21.7.0', false],
  ['22.0.0', false],
  ['22.20.9', false],
  ['22.21.0', true],
  ['22.21.1', true],
  ['22.23.5', true],
  ['22.99.0', true],
  ['23.0.0', false],
  ['24.14.0', false],
  ['22.21.0-rc.1', false],
  ['invalid', false],
  ['', false],
  ['22.21.0+build', true],
  ['22.021.0', false],
  ['22.21.0\n', false],
  ['22.21.9007199254740992', false],
  ['22.21.0+build..one', false],
];

for (const [version, supported] of versions) {
  test(`runtime guard ${supported ? 'accepts' : 'rejects'} ${JSON.stringify(version)}`, (t) => {
    const error = t.mock.method(console, 'error', () => {});
    const log = t.mock.method(console, 'log', () => {});

    assert.equal(isSupportedNodeVersion(version), supported);
    assert.equal(checkRuntime(version), supported ? 0 : 1);
    if (supported) {
      assert.equal(error.mock.callCount(), 0);
      assert.match(log.mock.calls[0].arguments[0], /satisfies >=22\.21\.0 <23\.0\.0/);
    } else {
      assert.equal(log.mock.callCount(), 0);
      assert.match(error.mock.calls[0].arguments[0], /requires Node\.js >=22\.21\.0 <23\.0\.0/);
      assert.match(error.mock.calls[1].arguments[0], /npm run check:runtime/);
    }
  });
}

for (const [name, value] of [
  ['null', null],
  ['undefined', undefined],
  ['a number', 22],
  ['a boolean', true],
  ['an object', {}],
  ['an array containing a supported version', ['22.21.0']],
]) {
  test(`runtime guard rejects ${name}`, (t) => {
    const error = t.mock.method(console, 'error', () => {});

    assert.equal(isSupportedNodeVersion(value), false);
    assert.equal(checkRuntime(value), 1);
    assert.match(error.mock.calls[0].arguments[0], /non-string version/);
  });
}

test('runtime guard rejects a coercible object without calling its hooks', (t) => {
  const toString = t.mock.fn(() => '22.21.0');
  const toJSON = t.mock.fn(() => '22.21.0');
  t.mock.method(console, 'error', () => {});

  assert.equal(isSupportedNodeVersion({ toString, toJSON }), false);
  assert.equal(checkRuntime({ toString, toJSON }), 1);
  assert.equal(toString.mock.callCount(), 0);
  assert.equal(toJSON.mock.callCount(), 0);
});

test('runtime CLI checks the active Node.js executable', () => {
  const script = fileURLToPath(new URL('./check-runtime.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /satisfies >=22\.21\.0 <23\.0\.0/);
  assert.ok(result.stdout.includes(process.versions.node));
});

test('Studio launcher refuses unsupported versions before importing its application', () => {
  const script = fileURLToPath(new URL('../apps/cli/bin/studio.mjs', import.meta.url));
  for (const version of ['22.20.0', '23.0.0']) {
    const source = 'Object.defineProperty(process.versions, "node", { value: ' + JSON.stringify(version) + ' });';
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(source), script, '--help'],
      { encoding: 'utf8', timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Install Node\.js >=22\.21\.0 <23\.0\.0 and rerun studio/);
    assert.ok(result.stderr.includes(version));
  }
});

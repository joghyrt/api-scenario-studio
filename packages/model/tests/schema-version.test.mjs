import assert from 'node:assert/strict';
import test from 'node:test';
import { isSupportedWorkspaceSchemaVersion, WORKSPACE_SCHEMA_VERSION } from '@api-scenario-studio/model';

test('the public workspace schema version is 1', () => {
  assert.equal(WORKSPACE_SCHEMA_VERSION, 1);
});

test('schema compatibility accepts numeric 1', () => {
  assert.equal(isSupportedWorkspaceSchemaVersion(1), true);
});

for (const [name, value] of [
  ['zero', 0],
  ['a newer version', 2],
  ['a negative number', -1],
  ['the string "1"', '1'],
  ['null', null],
  ['undefined', undefined],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['an object', { schemaVersion: 1 }],
  ['an array', [1]],
  ['true', true],
  ['false', false],
]) {
  test(`schema compatibility rejects ${name}`, () => {
    assert.equal(isSupportedWorkspaceSchemaVersion(value), false);
  });
}

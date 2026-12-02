import assert from 'node:assert/strict';
import test from 'node:test';
import { validateScenarioStructure, validateServiceStructure, validateWorkspaceStructure } from '@api-scenario-studio/validation';

function issue(input, code, path = '/schemaVersion') {
  for (const validate of [validateWorkspaceStructure, validateServiceStructure, validateScenarioStructure]) {
    const result = validate(input);
    assert.equal(result.ok, false);
    assert.deepEqual(result.diagnostics.map(({ code, path, pathExact }) => [code, path, pathExact]), [[code, path, true]]);
    assert.equal(result.truncated, false);
  }
}

test('classifies invalid record roots and absent own versions', () => {
  for (const root of [null, [], 0, 'version']) issue(root, 'INVALID_TYPE', '');
  issue({ next: 1 }, 'SCHEMA_VERSION_MISSING');
});

test('rejects nonpositive, non-integer, unsafe and incorrectly typed versions', () => {
  for (const schemaVersion of [null, '1', false, true, 1.5, -1, 0, -0, Number.MAX_SAFE_INTEGER + 1, {}, []]) {
    issue({ schemaVersion }, 'SCHEMA_VERSION_INVALID');
  }
  for (const schemaVersion of [undefined, NaN, Infinity, -Infinity]) {
    issue({ schemaVersion }, 'INVALID_JSON_VALUE');
  }
});

test('accepts version 1 for structural checking and reports newer versions before v1 fields', () => {
  assert.equal(validateWorkspaceStructure({ schemaVersion: 1, id: 'a', name: 'A', services: [], scenarios: [] }).ok, true);
  issue({ schemaVersion: 2, unsupportedFutureField: true }, 'SCHEMA_VERSION_UNSUPPORTED_NEWER');
  issue({ schemaVersion: Number.MAX_SAFE_INTEGER }, 'SCHEMA_VERSION_UNSUPPORTED_NEWER');
});

test('still rejects unsafe or oversized newer documents before the version stage', () => {
  const bad = validateWorkspaceStructure({ schemaVersion: 2, nested: { ['constructor']: null } });
  assert.equal(bad.diagnostics[0].code, 'UNSAFE_PROPERTY');
  const over = validateWorkspaceStructure({ schemaVersion: 2, future: 'x'.repeat(1_048_577) });
  assert.equal(over.diagnostics[0].code, 'RESOURCE_LIMIT_EXCEEDED');
});

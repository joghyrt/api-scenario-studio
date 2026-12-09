import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeNpmSbom } from './check-sbom.mjs';

test('normalizes duplicate npm distribution references only when their evidence agrees', () => {
  const location = (value) => ({ name: 'cdx:npm:package:path', value });
  const components = [
    { 'bom-ref': 'dep@1.0.0', properties: [location('node_modules/dep')] },
    { 'bom-ref': 'dep@1.0.0', properties: [location('node_modules/tool/node_modules/dep')] },
  ];
  const raw = {
    metadata: { component: { 'bom-ref': 'app@1.0.0' } },
    components,
    dependencies: [
      { ref: 'app@1.0.0', dependsOn: ['dep@1.0.0', 'dep@1.0.0'] },
      { ref: 'dep@1.0.0', dependsOn: [] },
      { ref: 'dep@1.0.0', dependsOn: [] },
    ],
  };
  const result = normalizeNpmSbom(raw);
  assert.deepEqual(result.components, [{
    'bom-ref': 'dep@1.0.0',
    properties: [location('node_modules/dep'), location('node_modules/tool/node_modules/dep')],
  }]);
  assert.deepEqual(result.dependencies, [
    { ref: 'app@1.0.0', dependsOn: ['dep@1.0.0'] },
    { ref: 'dep@1.0.0', dependsOn: [] },
  ]);
  assert.equal(raw.components.length, 2);

  const distinctScopes = structuredClone(raw);
  distinctScopes.components[0].scope = 'optional';
  distinctScopes.components[0].properties.push({ name: 'cdx:npm:package:development', value: 'true' });
  distinctScopes.components[1].scope = 'required';
  assert.deepEqual(normalizeNpmSbom(distinctScopes).components, [{ ...result.components[0], scope: 'required' }]);
  distinctScopes.components[0].scope = 'excluded';
  assert.throws(() => normalizeNpmSbom(distinctScopes), /Conflicting component scopes/u);

  const conflicting = structuredClone(raw);
  conflicting.dependencies[2].dependsOn = ['app@1.0.0'];
  assert.throws(() => normalizeNpmSbom(conflicting), /Conflicting dependency edges/u);
  const unknown = structuredClone(raw);
  unknown.dependencies[0].dependsOn = ['missing@1.0.0'];
  assert.throws(() => normalizeNpmSbom(unknown), /Unknown dependency/u);
});

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as storage from '@api-scenario-studio/storage';
import {
  validateJsonValue,
  validateScenarioDefinition,
  validateServiceDefinition,
  validateWorkspaceManifest,
} from '@api-scenario-studio/validation';

test('parses and validates the five maintained checkout JSON files through public packages', { timeout: 5000 }, async () => {
  const checkout = new URL('../../examples/checkout/', import.meta.url);
  for (const [file, validate] of [
    ['studio.json', validateWorkspaceManifest],
    ['services/catalog.json', validateServiceDefinition],
    ['services/payments.json', validateServiceDefinition],
    ['scenarios/checkout-recovery.json', validateScenarioDefinition],
    ['fixtures/products.json', validateJsonValue],
  ]) {
    const text = await readFile(new URL(file, checkout), 'utf8');
    const parsed = storage.parseJsonText(text);
    assert.deepEqual(parsed, { ok: true, value: JSON.parse(text) }, file);
    const validated = validate(parsed.value);
    assert.equal(validated.ok, true, file + ' ' + JSON.stringify(validated.diagnostics));
  }
});

test('rejects imports of private Storage implementation files', async () => {
  await assert.rejects(import('@api-scenario-studio/storage/dist/json/parser.js'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
  await assert.rejects(import('@api-scenario-studio/storage/dist/load.js'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
  await assert.rejects(import('@api-scenario-studio/storage/dist/snapshot.js'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
  assert.equal('emitCanonicalJson' in storage, false);
  await assert.rejects(import('@api-scenario-studio/storage/dist/canonical/emitter.js'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
  for (const name of ['hashAcceptedWorkspace', 'hashRevisionRecords', 'writeFrameLength', 'finalizeCandidate']) {
    assert.equal(name in storage, false, name);
  }
  await assert.rejects(import('@api-scenario-studio/storage/dist/revision.js'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
});

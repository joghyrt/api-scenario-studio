import assert from 'node:assert/strict';
import test from 'node:test';
import { ValidationInternalError } from '@api-scenario-studio/validation';
import {
  appendToken, diagnostic, retainDiagnostics, ROOT_PATH,
} from '../dist/packages/validation/src/diagnostics.js';
import { DOCUMENT_PATHS } from '../dist/packages/validation/src/paths.js';
import { checkedStructure } from '../dist/packages/validation/src/structural.js';

test('escapes RFC 6901 tokens and retains or redacts paths on token boundaries', () => {
  assert.deepEqual(appendToken(ROOT_PATH, 'a/~b'), { path: '/a~1~0b', pathExact: true });
  const exact = appendToken(ROOT_PATH, 'a'.repeat(511));
  assert.equal(exact.path.length, 512);
  assert.deepEqual(appendToken(exact, 'next'), { path: exact.path, pathExact: false });
  assert.deepEqual(appendToken(ROOT_PATH, '~'.repeat(256)), { path: '', pathExact: false });
});

test('returns up to 32 ordered unique issues and marks the observed 33rd issue', () => {
  const issue = (index) => diagnostic('INVALID_VALUE', appendToken(ROOT_PATH, String(index)));
  const first = issue(0);
  for (const total of [31, 32, 33]) {
    const remainder = Array.from({ length: total - 1 }, (_, index) => issue(index + 1));
    const { diagnostics, truncated } = retainDiagnostics(first, [first, ...remainder]);
    assert.equal(diagnostics.length, Math.min(32, total));
    assert.equal(truncated, total === 33);
    assert.deepEqual(diagnostics[0], first);
    assert.deepEqual(diagnostics.at(-1), total === 33 ? diagnostic('DIAGNOSTICS_TRUNCATED') : issue(total - 1));
  }
});

test('sanitizes an unexpected validator exception and missing validator errors', () => {
  for (const check of [() => { throw new Error('confidential raw input'); }, () => false]) {
    assert.throws(
      () => checkedStructure({ schemaVersion: 1 }, DOCUMENT_PATHS.workspace, { errors: [] }, check),
      (error) => {
        assert.ok(error instanceof ValidationInternalError);
        assert.equal(error.phase, 'structure');
        assert.equal(error.message, 'Structural validation could not complete.');
        assert.equal(error.cause, undefined);
        assert.equal(error.stack, undefined);
        return true;
      },
    );
  }
});

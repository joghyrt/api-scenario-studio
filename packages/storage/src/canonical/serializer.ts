import { Buffer } from 'node:buffer';
import { validateJsonValue } from '@api-scenario-studio/validation';
import type { ValidationDiagnostic } from '@api-scenario-studio/validation';
import { MAX_AGGREGATE_BYTES } from '../budget.js';
import { MAX_SOURCE_BYTES } from '../json/limits.js';
import { emitCanonicalJson } from './emitter.js';

const messages = {
  INVALID_JSON_INPUT: 'Canonical serialization requires an inert JSON tree.',
  JSON_INPUT_LIMIT_EXCEEDED: 'The JSON input exceeds an admission resource limit.',
  CANONICAL_OUTPUT_LIMIT_EXCEEDED: 'The canonical JSON exceeds the raw-file byte limit.',
  CANONICAL_SERIALIZATION_INTERNAL_ERROR: 'Canonical JSON serialization failed internally.',
} as const;

export type CanonicalSerializationDiagnosticCode = keyof typeof messages;
export type CanonicalSerializationDiagnostic = { readonly severity: 'error'; readonly message: string }
  & (
    | {
        readonly code: 'INVALID_JSON_INPUT' | 'JSON_INPUT_LIMIT_EXCEEDED';
        readonly validationDiagnostics: readonly [ValidationDiagnostic, ...ValidationDiagnostic[]];
      }
    | { readonly code: 'CANONICAL_OUTPUT_LIMIT_EXCEEDED'; readonly limitBytes: number }
    | { readonly code: 'CANONICAL_SERIALIZATION_INTERNAL_ERROR' }
  );

export type CanonicalSerializationResult =
  | { readonly ok: true; readonly text: string; readonly byteLength: number }
  | { readonly ok: false; readonly diagnostics: readonly [CanonicalSerializationDiagnostic]; readonly truncated: boolean };

const outputLimit = new Error('Canonical output limit exceeded.');

/** Admits a JSON value and serializes it as bounded, canonical UTF-8 file content. */
export function serializeCanonicalJson(input: unknown, options?: { readonly compact: true }): CanonicalSerializationResult {
  const limitBytes = options?.compact === true ? MAX_AGGREGATE_BYTES : MAX_SOURCE_BYTES;
  try {
    const admitted = validateJsonValue(input);
    if (!admitted.ok) {
      const code = admitted.diagnostics[0].code === 'RESOURCE_LIMIT_EXCEEDED'
        ? 'JSON_INPUT_LIMIT_EXCEEDED' : 'INVALID_JSON_INPUT';
      return {
        ok: false,
        diagnostics: [{ code, severity: 'error', message: messages[code], validationDiagnostics: admitted.diagnostics }],
        truncated: admitted.truncated,
      };
    }

    const chunks: string[] = [];
    let byteLength = 0;
    emitCanonicalJson(admitted.value, (chunk) => {
      byteLength += Buffer.byteLength(chunk, 'utf8');
      if (byteLength > limitBytes) throw outputLimit;
      if (chunk !== '') chunks.push(chunk);
    }, options?.compact === true);
    return { ok: true, text: chunks.join(''), byteLength };
  } catch (error) {
    const code = error === outputLimit ? 'CANONICAL_OUTPUT_LIMIT_EXCEEDED' : 'CANONICAL_SERIALIZATION_INTERNAL_ERROR';
    const detail = { severity: 'error', message: messages[code] } as const;
    const diagnostic: CanonicalSerializationDiagnostic = code === 'CANONICAL_OUTPUT_LIMIT_EXCEEDED'
      ? { code, ...detail, limitBytes } : { code, ...detail };
    return { ok: false, diagnostics: [diagnostic], truncated: false };
  }
}

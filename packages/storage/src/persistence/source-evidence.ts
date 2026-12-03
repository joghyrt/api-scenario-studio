import { createHash } from 'node:crypto';
import type { SourceEvidence } from '../fs/confined.js';

export interface ByteEvidence {
  readonly length: number;
  readonly sha256: string;
}

export interface PersistenceSource extends ByteEvidence {
  readonly observed: SourceEvidence;
  readonly compact: number;
  readonly values: number;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function byteEvidence(bytes: Uint8Array): ByteEvidence {
  return { length: bytes.byteLength, sha256: sha256(bytes) };
}

export function sameBytes(expected: ByteEvidence, current: ByteEvidence): boolean {
  return expected.length === current.length && expected.sha256 === current.sha256;
}

export function matchesBytes(bytes: Uint8Array, expected: ByteEvidence): boolean {
  return bytes.byteLength === expected.length && sha256(bytes) === expected.sha256;
}

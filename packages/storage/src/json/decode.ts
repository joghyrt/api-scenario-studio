import { TextDecoder } from 'node:util';
import { StorageFailure } from '../diagnostics.js';
import type { DocumentSource } from '../diagnostics.js';
import { MAX_SOURCE_BYTES } from './limits.js';

export function decodeSource(bytes: Uint8Array, source: DocumentSource): string {
  if (bytes.length > MAX_SOURCE_BYTES) {
    throw new StorageFailure('invalid', { code: 'FILE_SIZE_LIMIT_EXCEEDED' }, source);
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw new StorageFailure('invalid', { code: 'UTF8_BOM_NOT_ALLOWED' }, source);
  }
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  try {
    return decoder.decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) throw new StorageFailure('invalid', { code: 'INVALID_UTF8' }, source);
    throw error;
  }
}

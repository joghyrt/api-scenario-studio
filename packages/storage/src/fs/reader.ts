import type { FileHandle } from 'node:fs/promises';
import { resourceFailure } from '../budget.js';
import type { LoadBudget } from '../budget.js';
import { checkAbort, StorageFailure } from '../diagnostics.js';
import type { DocumentSource } from '../diagnostics.js';
import { MAX_SOURCE_BYTES } from '../json/limits.js';

export function fileChanged(source: DocumentSource): StorageFailure {
  return new StorageFailure('filesystem-error', { code: 'FILE_CHANGED_DURING_READ' }, source);
}

export function checkSourceSize(size: bigint, source: DocumentSource, budget: LoadBudget): void {
  if (size < 0n) {
    throw new StorageFailure('filesystem-error', { code: 'UNSUPPORTED_FILESYSTEM_OBJECT' }, source);
  }
  if (size > BigInt(MAX_SOURCE_BYTES)) {
    throw new StorageFailure('invalid', { code: 'FILE_SIZE_LIMIT_EXCEEDED' }, source);
  }
  if (size > BigInt(budget.rawRemaining)) throw resourceFailure('raw-bytes', source);
}

export async function readSourceBytes(
  handle: Pick<FileHandle, 'read'>,
  size: bigint,
  source: DocumentSource,
  budget: LoadBudget,
  signal: AbortSignal | undefined,
): Promise<Uint8Array> {
  checkSourceSize(size, source, budget);
  const bytes = new Uint8Array(Number(size));
  let position = 0;
  while (position < bytes.length) {
    checkAbort(signal, source);
    const length = Math.min(64 * 1024, bytes.length - position);
    const { bytesRead } = await handle.read(bytes, position, length, position);
    budget.readBytes(bytesRead, source);
    checkAbort(signal, source);
    if (bytesRead === 0) throw fileChanged(source);
    position += bytesRead;
  }

  checkAbort(signal, source);
  const { bytesRead } = await handle.read(new Uint8Array(1), 0, 1, position);
  budget.readBytes(bytesRead, source);
  checkAbort(signal, source);
  if (bytesRead !== 0) {
    if (position === MAX_SOURCE_BYTES) {
      throw new StorageFailure('invalid', { code: 'FILE_SIZE_LIMIT_EXCEEDED' }, source);
    }
    throw fileChanged(source);
  }
  return bytes;
}

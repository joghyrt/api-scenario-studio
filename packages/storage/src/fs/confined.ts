import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { LoadBudget } from '../budget.js';
import { checkAbort, StorageFailure } from '../diagnostics.js';
import type { DocumentSource } from '../diagnostics.js';
import { errorCode, hasIdentity, sameIdentity, sameMetadata } from './identity.js';
import { checkSourceSize, fileChanged, readSourceBytes } from './reader.js';
import { verifyRoot, withinRoot } from './root.js';
import type { RootAnchor } from './root.js';

type OpenedDocument = Pick<FileHandle, 'read' | 'stat' | 'close'>;
type OpenDocument = (path: string, flags: number) => Promise<OpenedDocument>;

interface PathInspection {
  readonly canonical: string;
  readonly ancestors: readonly BigIntStats[];
  readonly leaf: BigIntStats;
}

export interface SourceEvidence {
  readonly path: string;
  readonly source: DocumentSource;
  readonly inspection: PathInspection;
}

export interface ReadDocument {
  readonly bytes: Uint8Array;
  readonly evidence: SourceEvidence;
}

export interface LoadContext {
  readonly budget: LoadBudget;
  readonly identities: Set<string>;
  readonly signal: AbortSignal | undefined;
}

export const documentOpenFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
  | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0);

function checkObject(stat: BigIntStats, root: RootAnchor, source: DocumentSource, file: boolean): void {
  if (stat.isSymbolicLink()) {
    throw new StorageFailure('filesystem-error', { code: 'SYMLINK_NOT_ALLOWED' }, source);
  }
  if (!hasIdentity(stat) || stat.dev !== root.identity.dev || !(file ? stat.isFile() : stat.isDirectory())) {
    throw new StorageFailure('filesystem-error', { code: 'UNSUPPORTED_FILESYSTEM_OBJECT' }, source);
  }
  if (file && stat.nlink !== 1n) {
    const code = stat.nlink > 1n ? 'HARD_LINK_NOT_ALLOWED' : 'UNSUPPORTED_FILESYSTEM_OBJECT';
    throw new StorageFailure('filesystem-error', { code }, source);
  }
}

async function inspectPath(
  root: RootAnchor, name: string, source: DocumentSource, context: LoadContext,
): Promise<PathInspection> {
  const { signal, budget } = context;
  await verifyRoot(root, signal);
  const components = name.split('/');
  const path = join(root.canonical, name);
  if (!withinRoot(root.canonical, path)) {
    throw new StorageFailure('invalid', { code: 'PATH_OUTSIDE_WORKSPACE' }, source);
  }

  const ancestors: BigIntStats[] = [];
  let current = root.canonical;
  for (const component of components.slice(0, -1)) {
    checkAbort(signal, source);
    budget.inspectComponent(source);
    current = join(current, component);
    const stat = await lstat(current, { bigint: true });
    checkAbort(signal, source);
    checkObject(stat, root, source, false);
    ancestors.push(stat);
  }

  checkAbort(signal, source);
  budget.inspectComponent(source);
  const leaf = await lstat(path, { bigint: true });
  checkAbort(signal, source);
  checkObject(leaf, root, source, true);
  const canonical = await realpath(path);
  checkAbort(signal, source);
  if (!withinRoot(root.canonical, canonical)) {
    throw new StorageFailure('filesystem-error', { code: 'PATH_OUTSIDE_WORKSPACE' }, source);
  }
  return { canonical, ancestors, leaf };
}

function samePath(before: PathInspection, current: PathInspection): boolean {
  return relative(before.canonical, current.canonical) === ''
    && sameMetadata(before.leaf, current.leaf)
    && before.ancestors.every((ancestor, index) => {
      const now = current.ancestors[index];
      return now !== undefined && sameIdentity(ancestor, now);
    });
}

function changedDuringLoad(source: DocumentSource): StorageFailure {
  return new StorageFailure('filesystem-error', { code: 'WORKSPACE_CHANGED_DURING_LOAD' }, source);
}

/** Use the same path policy and budget as the original read, without opening the file again. */
export async function verifyConfinedSource(root: RootAnchor, evidence: SourceEvidence, context: LoadContext): Promise<void> {
  const { path, source, inspection } = evidence;
  let current: PathInspection;
  try {
    current = await inspectPath(root, path, source, context);
  } catch (error) {
    if (error instanceof StorageFailure && error.status === 'filesystem-error') {
      if (error.diagnostic.source.kind === 'root') throw error;
      throw changedDuringLoad(source);
    }
    const code = errorCode(error);
    if (code === 'ELOOP' || (code !== undefined && missingErrors.has(code))) throw changedDuringLoad(source);
    throw mappedError(error, source, true);
  }
  if (!samePath(inspection, current)) throw changedDuringLoad(source);
}

const missingErrors = new Set(['ENOENT', 'ENOTDIR']);

function mappedError(error: unknown, source: DocumentSource, inspected: boolean): unknown {
  const code = errorCode(error);
  if (code === undefined) return error;
  if (code === 'ELOOP') return new StorageFailure('filesystem-error', { code: 'SYMLINK_NOT_ALLOWED' }, source);
  if (missingErrors.has(code)) {
    if (inspected) return fileChanged(source);
    return new StorageFailure('filesystem-error', {
      code: source.kind === 'manifest' ? 'WORKSPACE_MANIFEST_MISSING' : 'REFERENCE_NOT_FOUND',
    }, source);
  }
  return new StorageFailure('filesystem-error', { code: 'FILE_READ_FAILED' }, source);
}

async function closeDocument(handle: OpenedDocument, source: DocumentSource): Promise<void> {
  try {
    await handle.close();
  } catch {
    throw new StorageFailure('filesystem-error', { code: 'FILE_CLOSE_FAILED' }, source);
  }
}

/** Only orchestration supplies names, from the reserved manifest or the full manifest validator. */
export async function readConfinedFile(
  root: RootAnchor, name: string, source: DocumentSource, context: LoadContext, openDocument: OpenDocument = open,
): Promise<ReadDocument> {
  const { signal, budget, identities } = context;
  let inspected = false;
  try {
    const before = await inspectPath(root, name, source, context);
    inspected = true;
    checkSourceSize(before.leaf.size, source, budget);
    const identity = String(before.leaf.dev) + ':' + String(before.leaf.ino);
    if (identities.has(identity)) {
      throw new StorageFailure('invalid', { code: 'DUPLICATE_FILE_IDENTITY' }, source);
    }
    checkAbort(signal, source);
    const handle = await openDocument(before.canonical, documentOpenFlags);
    let bytes: Uint8Array;
    try {
      checkAbort(signal, source);
      const opened = await handle.stat({ bigint: true });
      checkAbort(signal, source);
      checkObject(opened, root, source, true);
      if (!sameIdentity(before.leaf, opened)) {
        throw new StorageFailure('filesystem-error', { code: 'FILE_IDENTITY_MISMATCH' }, source);
      }
      if (!sameMetadata(before.leaf, opened)) throw fileChanged(source);
      if (!samePath(before, await inspectPath(root, name, source, context))) throw fileChanged(source);
      bytes = await readSourceBytes(handle, opened.size, source, budget, signal);
      const after = await handle.stat({ bigint: true });
      checkAbort(signal, source);
      if (!sameMetadata(opened, after)) throw fileChanged(source);
      if (!samePath(before, await inspectPath(root, name, source, context))) throw fileChanged(source);
    } finally {
      await closeDocument(handle, source);
    }
    checkAbort(signal, source);
    identities.add(identity);
    return { bytes, evidence: { path: name, source, inspection: before } };
  } catch (error) {
    throw mappedError(error, source, inspected);
  }
}

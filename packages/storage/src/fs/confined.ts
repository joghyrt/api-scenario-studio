import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { LoadBudget } from '../budget.js';
import { checkAbort, manifestSource, StorageFailure } from '../diagnostics.js';
import type { DocumentSource } from '../diagnostics.js';
import { errorCode, hasIdentity, sameIdentity, sameMetadata } from './identity.js';
import { ordinaryDirectory } from './ordinary-metadata.js';
import { checkSourceSize, fileChanged, readSourceBytes } from './reader.js';
import { verifyRoot, withinRoot } from './root.js';
import type { RootAnchor } from './root.js';

type OpenedDocument = Pick<FileHandle, 'read' | 'stat' | 'close'>;
type OpenDocument = (path: string, flags: number) => Promise<OpenedDocument>;

interface PathInspection {
  readonly canonical: string;
  readonly root: BigIntStats;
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

async function inspectAncestors(
  root: RootAnchor, components: readonly string[], source: DocumentSource, context: LoadContext,
): Promise<{ path: string; ancestors: BigIntStats[]; rootIdentity: BigIntStats }> {
  const { signal, budget } = context;
  const rootIdentity = await verifyRoot(root, signal);
  const ancestors: BigIntStats[] = [];
  let current = root.canonical;
  for (const component of components) {
    checkAbort(signal, source);
    budget.inspectComponent(source);
    current = join(current, component);
    if (!withinRoot(root.canonical, current)) {
      throw new StorageFailure('invalid', { code: 'PATH_OUTSIDE_WORKSPACE' }, source);
    }
    const stat = await lstat(current, { bigint: true });
    checkAbort(signal, source);
    checkObject(stat, root, source, false);
    ancestors.push(stat);
  }
  return { path: current, ancestors, rootIdentity };
}

async function inspectPath(
  root: RootAnchor, name: string, source: DocumentSource, context: LoadContext,
): Promise<PathInspection> {
  const { signal, budget } = context;
  const path = join(root.canonical, name);
  if (!withinRoot(root.canonical, path)) {
    throw new StorageFailure('invalid', { code: 'PATH_OUTSIDE_WORKSPACE' }, source);
  }
  const { ancestors, rootIdentity } = await inspectAncestors(root, name.split('/').slice(0, -1), source, context);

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
  return { canonical, root: rootIdentity, ancestors, leaf };
}

function sameAncestors(before: readonly BigIntStats[], current: readonly BigIntStats[]): boolean {
  return before.length === current.length && before.every((ancestor, index) => {
    const now = current[index];
    return now !== undefined && sameIdentity(ancestor, now);
  });
}

function samePath(before: PathInspection, current: PathInspection): boolean {
  return relative(before.canonical, current.canonical) === ''
    && sameMetadata(before.leaf, current.leaf)
    && sameAncestors(before.ancestors, current.ancestors);
}

export function samePersistenceSource(before: SourceEvidence, current: SourceEvidence): boolean {
  return before.path === current.path && samePath(before.inspection, current.inspection)
    && before.inspection.leaf.birthtimeNs === current.inspection.leaf.birthtimeNs
    && before.inspection.leaf.uid === current.inspection.leaf.uid
    && before.inspection.leaf.gid === current.inspection.leaf.gid;
}

export function samePersistenceParent(before: SourceEvidence, current: SourceEvidence): boolean {
  return sameAncestors(before.inspection.ancestors, current.inspection.ancestors);
}

/** Inspect one admitted write path or one internally generated sibling. */
export async function inspectPersistencePath(
  root: RootAnchor, path: string, source: DocumentSource, context: LoadContext,
): Promise<SourceEvidence> {
  const inspection = await inspectPath(root, path, source, context);
  if (relative(root.canonical, inspection.canonical).split(sep).join('/') !== path) throw fileChanged(source);
  return { path, source, inspection };
}

/** A missing or replaced leaf does not give permission to use a different parent. */
export async function verifyPersistenceParent(
  root: RootAnchor, destination: SourceEvidence, context: LoadContext,
): Promise<{ readonly path: string; readonly identity: BigIntStats }> {
  const { path, source, inspection } = destination;
  const parent = await inspectAncestors(root, path.split('/').slice(0, -1), source, context);
  if (!sameAncestors(inspection.ancestors, parent.ancestors)) throw fileChanged(source);
  const canonical = await realpath(parent.path);
  checkAbort(context.signal, source);
  if (relative(root.canonical, canonical).split(sep).join('/') !== path.split('/').slice(0, -1).join('/')) {
    throw fileChanged(source);
  }
  return { path: parent.path, identity: parent.ancestors.at(-1) ?? parent.rootIdentity };
}

/** Writer ownership uses a fixed directory outside workspace references. */
export async function inspectWriterParent(root: RootAnchor, context: LoadContext) {
  const { path, ancestors, rootIdentity } = await inspectAncestors(root, ['.studio-local'], manifestSource, context);
  const canonical = await realpath(path);
  checkAbort(context.signal, manifestSource);
  const identity = ancestors[0];
  if (identity === undefined || relative(root.canonical, canonical) !== '.studio-local') throw fileChanged(manifestSource);
  return { path, identity, rootIdentity };
}

/** Provision only the reserved directory and only after an authorized save. */
export async function prepareWriterParent(root: RootAnchor, context: LoadContext) {
  try {
    return await inspectWriterParent(root, context);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
  if (!ordinaryDirectory(await verifyRoot(root, context.signal))) {
    throw new StorageFailure('filesystem-error', { code: 'UNSUPPORTED_FILESYSTEM_OBJECT' }, manifestSource);
  }
  checkAbort(context.signal, manifestSource);
  try {
    await mkdir(join(root.canonical, '.studio-local'), { mode: 0o700 });
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
  }
  return inspectWriterParent(root, context);
}

function changedDuringLoad(source: DocumentSource): StorageFailure {
  return new StorageFailure('filesystem-error', { code: 'WORKSPACE_CHANGED_DURING_LOAD' }, source);
}

/** Use the same path policy and budget as the original read, without opening the file again. */
export async function verifyConfinedSource(
  root: RootAnchor, evidence: SourceEvidence, context: LoadContext, persistence = false,
): Promise<void> {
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
  const consistent = persistence ? samePersistenceSource(evidence, { path, source, inspection: current })
    : samePath(inspection, current);
  if (!consistent) throw changedDuringLoad(source);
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

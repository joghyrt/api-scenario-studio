import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { LoadBudget } from '../budget.js';
import { checkAbort, isRootChange, rootSource, StorageFailure, manifestSource } from '../diagnostics.js';
import { inspectPersistencePath, inspectWriterParent, prepareWriterParent, samePersistenceSource } from './confined.js';
import type { SourceEvidence } from './confined.js';
import { errorCode, hasIdentity, sameIdentity, sameMetadata } from './identity.js';
import { directorySync, directorySyncUnavailable, ordinaryDirectory, ordinaryMode } from './ordinary-metadata.js';
import { requireAnchor } from './root.js';
import type { AuthorizedWorkspaceRoot } from './root.js';

const markerName = 'writer-v1.lock';
const markerPath = '.studio-local/writer-v1.lock';

interface MarkerProfile {
  readonly directorySync: 'supported' | 'unavailable';
  readonly unsupportedDirectorySync?: (error: unknown) => boolean;
  verifyDirectories?(root: BigIntStats, parent: BigIntStats): boolean;
  verifyMarker(identity: BigIntStats): boolean;
}

interface MarkerHost {
  prepareParent?: typeof prepareWriterParent;
  qualify(parent: string, identity: BigIntStats, root: BigIntStats): MarkerProfile | undefined;
  openMarker(path: string, flags: 'wx+', mode: number): Promise<Pick<FileHandle, 'write' | 'read' | 'stat' | 'sync' | 'close'>>;
  openParent(path: string, flags: number): Promise<Pick<FileHandle, 'stat' | 'sync' | 'close'>>;
  unlinkMarker(path: string): Promise<void>;
}

export type MarkerFailureCode = 'OWNER_BUSY' | 'UNSUPPORTED_METADATA' | 'ROOT_CHANGED' | 'ABORTED'
  | 'OWNERSHIP_UNCERTAIN' | 'MARKER_DIRECTORY_SYNC_FAILED' | 'WRITER_PARENT_IO_FAILED';
export type MarkerRelease = 'released' | 'retained' | 'uncertain';
export interface WriterLease {
  check(): void;
  verify(): Promise<void>;
  release(retain: boolean): Promise<MarkerRelease>;
}

export class OwnershipLost extends Error {}
class MarkerDirectorySyncFailed extends Error {}

function sameDirectory(first: BigIntStats, current: BigIntStats): boolean {
  return sameIdentity(first, current) && current.isDirectory() && first.birthtimeNs === current.birthtimeNs
    && first.mode === current.mode && first.uid === current.uid && first.gid === current.gid;
}

function sameMarker(first: BigIntStats, current: BigIntStats): boolean {
  return current.isFile() && current.nlink === 1n && sameMetadata(first, current)
    && first.birthtimeNs === current.birthtimeNs && first.uid === current.uid && first.gid === current.gid;
}

/** This module alone owns marker mutation. */
export function createWriterMarker(host: MarkerHost) {
  return async function acquire(root: AuthorizedWorkspaceRoot, signal: AbortSignal): Promise<
    { readonly status: 'owned'; readonly lease: WriterLease } | { readonly status: 'rejected'; readonly code: MarkerFailureCode }
  > {
    const anchor = requireAnchor(root);
    const budget = new LoadBudget();
    const identities = new Set<string>();
    let activeSamples = 16;
    let releaseSamples = 8;
    let attempted = false;
    let handle: Awaited<ReturnType<MarkerHost['openMarker']>> | undefined;

    function sample(releasing: boolean, completingOpen = false) {
      const remaining = releasing ? releaseSamples-- : activeSamples--;
      if (remaining <= 0) throw new OwnershipLost();
      return { budget, identities, signal: releasing || completingOpen ? undefined : signal };
    }

    try {
      const parent = await (host.prepareParent ?? inspectWriterParent)(anchor, sample(false));
      const profile = host.qualify(parent.path, parent.identity, parent.rootIdentity);
      if (profile === undefined) return { status: 'rejected', code: 'UNSUPPORTED_METADATA' };
      const path = join(parent.path, markerName);
      const record = Buffer.from('1 ' + randomBytes(16).toString('hex') + '\n', 'ascii');
      checkAbort(signal, rootSource);
      attempted = true;
      try {
        handle = await host.openMarker(path, 'wx+', 0o600);
      } catch (error) {
        if (errorCode(error) === 'EEXIST') return { status: 'rejected', code: 'OWNER_BUSY' };
        throw error;
      }
      const owned = handle;
      const initial = await owned.stat({ bigint: true });
      if (!initial.isFile() || initial.nlink !== 1n || !hasIdentity(initial) || initial.dev !== anchor.identity.dev
        || initial.size !== 0n || !profile.verifyMarker(initial)) throw new OwnershipLost();

      async function sampleMarker(releasing: boolean, completingOpen = false): Promise<SourceEvidence> {
        const evidence = await inspectPersistencePath(anchor, markerPath, manifestSource, sample(releasing, completingOpen));
        const { ancestors, leaf } = evidence.inspection;
        if (ancestors[0] === undefined || !sameDirectory(parent.identity, ancestors[0]) || !profile?.verifyMarker(leaf)
          || profile.verifyDirectories?.(evidence.inspection.root, ancestors[0]) === false) {
          throw new OwnershipLost();
        }
        return evidence;
      }

      if (!sameMarker(initial, (await sampleMarker(false, true)).inspection.leaf)) throw new OwnershipLost();
      let written = 0;
      for (let call = 0; written < record.length && call < 4; call += 1) {
        const { bytesWritten } = await owned.write(record, written, record.length - written, written);
        if (!Number.isInteger(bytesWritten) || bytesWritten < 1 || bytesWritten > record.length - written) throw new OwnershipLost();
        written += bytesWritten;
      }
      if (written !== record.length) throw new OwnershipLost();
      const full = await owned.stat({ bigint: true });
      if (!sameIdentity(initial, full) || full.size !== BigInt(record.length) || !profile.verifyMarker(full)) throw new OwnershipLost();
      const matching = Buffer.alloc(record.length);
      let reads = 0;
      async function confirmRecord() {
        reads += 1;
        if (reads > 4) throw new OwnershipLost();
        const { bytesRead } = await owned.read(matching, 0, matching.length, 0);
        if (bytesRead !== matching.length || !matching.equals(record)) throw new OwnershipLost();
      }
      await confirmRecord();
      const { bytesRead } = await owned.read(Buffer.alloc(1), 0, 1, record.length);
      if (bytesRead !== 0) throw new OwnershipLost();
      await owned.sync();
      const directory = await host.openParent(parent.path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0)
        | (constants.O_NOFOLLOW ?? 0));
      try {
        if (!sameDirectory(parent.identity, await directory.stat({ bigint: true }))) throw new OwnershipLost();
        if (profile.directorySync === 'supported') {
          try { await directory.sync(); } catch (error) {
            if (!profile.unsupportedDirectorySync?.(error)) {
              if (!profile.unsupportedDirectorySync) throw error;
              throw new MarkerDirectorySyncFailed();
            }
          }
        }
      } finally {
        await directory.close();
      }
      const published = await sampleMarker(false, true);
      if (!sameMarker(full, published.inspection.leaf) || !sameMarker(full, await owned.stat({ bigint: true }))) {
        throw new OwnershipLost();
      }

      let alive = true;
      let lost = false;
      async function verify(releasing: boolean): Promise<void> {
        await confirmRecord();
        if (!sameMarker(full, await owned.stat({ bigint: true }))) throw new OwnershipLost();
        const evidence = await sampleMarker(releasing);
        if (!samePersistenceSource(published, evidence)) throw new OwnershipLost();
      }

      return { status: 'owned', lease: {
        check() { if (!alive || lost) throw new OwnershipLost(); },
        async verify() {
          if (!alive || lost) throw new OwnershipLost();
          try { await verify(false); } catch {
            if (!signal.aborted) lost = true;
            throw new OwnershipLost();
          }
        },
        async release(retain) {
          if (!alive) return 'uncertain';
          alive = false;
          let allowRemoval = !lost && !retain;
          if (allowRemoval) {
            try { await verify(true); } catch { allowRemoval = false; }
          }
          try { await owned.close(); } catch { return 'uncertain'; }
          if (!allowRemoval) return retain && !lost ? 'retained' : 'uncertain';
          try {
            if (!samePersistenceSource(published, await sampleMarker(true))) return 'uncertain';
            await host.unlinkMarker(path);
            return 'released';
          } catch { return 'uncertain'; }
        },
      } };
    } catch (error) {
      if (handle !== undefined) {
        try { await handle.close(); } catch { return { status: 'rejected', code: 'OWNERSHIP_UNCERTAIN' }; }
      }
      if (error instanceof MarkerDirectorySyncFailed) return { status: 'rejected', code: 'MARKER_DIRECTORY_SYNC_FAILED' };
      if (attempted) return { status: 'rejected', code: 'OWNERSHIP_UNCERTAIN' };
      if (signal.aborted) return { status: 'rejected', code: 'ABORTED' };
      if (error instanceof StorageFailure && isRootChange(error.diagnostic)) return { status: 'rejected', code: 'ROOT_CHANGED' };
      if (host.prepareParent !== undefined && errorCode(error) !== undefined) {
        return { status: 'rejected', code: 'WRITER_PARENT_IO_FAILED' };
      }
      return { status: 'rejected', code: 'UNSUPPORTED_METADATA' };
    }
  };
}

export const acquireWriterMarker = createWriterMarker({
  prepareParent: prepareWriterParent,
  qualify(_parent, identity, root) {
    if (!ordinaryDirectory(root) || !ordinaryDirectory(identity)) return undefined;
    return {
      directorySync, unsupportedDirectorySync: directorySyncUnavailable,
      verifyDirectories: (root, parent) => ordinaryDirectory(root) && ordinaryDirectory(parent),
      verifyMarker: (mark) => ordinaryMode === 'windows'
        || ((mark.mode & 0o7777n) === 0o600n && mark.uid === identity.uid),
    };
  },
  openMarker: open, openParent: open, unlinkMarker: unlink,
});

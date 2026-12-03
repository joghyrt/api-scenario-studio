import { createHash, randomBytes } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { LoadBudget } from '../budget.js';
import { checkAbort, isRootChange, rootSource, StorageFailure } from '../diagnostics.js';
import { WriteNotAuthorized } from '../persistence/authorization.js';
import { EditorPreconditionFailure } from '../persistence/editor-preconditions.js';
import type { EditorPreconditionCode } from '../persistence/editor-preconditions.js';
import { takePlan } from '../persistence/plan.js';
import type { PlanEvidence, SavePlan } from '../persistence/plan.js';
import { matchesBytes } from '../persistence/source-evidence.js';
import {
  documentOpenFlags, inspectPersistencePath, readConfinedFile, samePersistenceParent, samePersistenceSource,
  verifyPersistenceParent,
} from './confined.js';
import type { LoadContext, SourceEvidence } from './confined.js';
import { errorCode, hasIdentity, sameIdentity, sameMetadata } from './identity.js';
import { directorySync, directorySyncUnavailable, ordinaryDefinition, ordinaryDirectory, ordinaryMode } from './ordinary-metadata.js';
import { OwnershipLost } from './writer-marker.js';

const preparedBrand: unique symbol = Symbol('PreparedWorkspaceFile');
const verificationBrand: unique symbol = Symbol('ReplacementVerification');
const chunkBytes = 65_536;
const maxCalls = 1024;
const maxCandidates = 4;

export type PreparedWorkspaceFile = { readonly [preparedBrand]: true };
export type ReplacementVerification = { readonly [verificationBrand]: true };

type StageHandle = Pick<FileHandle, 'write' | 'read' | 'stat' | 'chmod' | 'sync' | 'close'>;
type DirectoryHandle = Pick<FileHandle, 'stat' | 'sync' | 'close'>;

interface QualifiedMetadata {
  readonly ordinaryMode: 'posix' | 'windows';
  readonly directorySync: 'supported' | 'unavailable';
  readonly unsupportedDirectorySync?: (error: unknown) => boolean;
  verifyDirectories?(source: SourceEvidence): boolean;
  /** Private profile proof of stage confidentiality and applicable metadata, independently of numeric mode. */
  inspectStage(path: string, stat: BigIntStats): boolean;
}

interface ReplacementHost {
  qualify(destination: SourceEvidence, coordinated: boolean): QualifiedMetadata | undefined;
  randomName(): string;
  openStage(path: string, flags: 'wx+', mode: number): Promise<StageHandle>;
  openDirectory(path: string, flags: number): Promise<DirectoryHandle>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

type Issue =
  | EditorPreconditionCode | 'INVALID_PLAN' | 'WRITE_NOT_AUTHORIZED' | 'ABORTED' | 'SOURCE_CHANGED' | 'UNSUPPORTED_METADATA'
  | 'SOURCE_RECHECK_FAILED'
  | 'OWNERSHIP_LOST'
  | 'STAGE_CREATE_FAILED' | 'STAGE_COLLISIONS' | 'STAGE_IDENTITY_UNCERTAIN'
  | 'WRITE_FAILED' | 'STAGE_READBACK_FAILED' | 'FILE_SYNC_FAILED' | 'STAGE_CLOSE_UNCONFIRMED'
  | 'RENAME_REJECTED' | 'REPLACEMENT_UNCERTAIN' | 'DESTINATION_VERIFICATION_FAILED' | 'DIRECTORY_SYNC_FAILED'
  | 'DIRECTORY_CLOSE_UNCONFIRMED'
  | 'DISCARDED';

type Cleanup =
  | 'not-created' | 'removed' | 'missing' | 'consumed' | 'ownership-uncertain' | 'unlink-failed';

type Unreplaced = {
  readonly status: 'rejected' | 'aborted' | 'failed-before-replacement';
  readonly code: Issue;
  readonly cleanup: Cleanup;
  readonly closeUnconfirmed: boolean;
  readonly ioCode: string | undefined;
};

type AfterDispatch = {
  readonly cleanup: Cleanup;
  readonly cancellationRequestedAfterDispatch: boolean;
};

type ReplacementOutcome = Unreplaced
  | (AfterDispatch & {
      readonly status: 'rename-rejected-observed-intact' | 'indeterminate';
      readonly code: 'RENAME_REJECTED' | 'REPLACEMENT_UNCERTAIN';
      readonly ioCode: string | undefined;
    })
  | (AfterDispatch & {
      readonly status: 'replacement-confirmed' | 'replaced-with-warning';
      readonly fileSync: 'completed';
      readonly directorySync: 'completed' | 'unavailable' | 'failed';
      readonly destinationVerified: boolean;
      readonly warnings: readonly Issue[];
      readonly verification: ReplacementVerification;
    });

interface OwnedStage {
  readonly relativePath: string;
  readonly absolutePath: string;
  identity?: BigIntStats;
}

interface PreparedStage {
  readonly plan: StagedPlan;
  readonly stage: OwnedStage;
  readonly staged: SourceEvidence;
  readonly profile: QualifiedMetadata;
  readonly inspection: LoadContext;
}

type StagedPlan = Omit<PlanEvidence, 'output'>;

interface VerificationRecord {
  readonly root: PlanEvidence['claim']['root'];
  readonly plannedRevision: string;
  readonly selected: PlanEvidence['outputEvidence'];
  readonly replacementIdentity: BigIntStats;
  readonly original: PlanEvidence['selected']['observed'];
  readonly unchanged: readonly PlanEvidence['sources'][number][];
}

const verifications = new WeakMap<ReplacementVerification, VerificationRecord>();

/**
 * M1.05c compares this with a fresh genuine complete acquisition.
 * The handle is private and the planned digest stays out of primitive outcomes.
 */
export function getReplacementEvidence(token: ReplacementVerification): VerificationRecord | undefined {
  return verifications.get(token);
}

class ReplacementFailure extends Error {
  constructor(readonly code: Issue) {
    super(code);
  }
}

function failed(
  status: Unreplaced['status'], code: Issue, cleanup: Cleanup, closeUnconfirmed = false, error?: unknown,
): Unreplaced {
  return { status, code, cleanup, closeUnconfirmed, ioCode: errorCode(error) };
}

function context(signal?: AbortSignal): LoadContext {
  return { signal, budget: new LoadBudget(), identities: new Set() };
}

function checkPermission(plan: StagedPlan): void {
  checkAbort(plan.signal, rootSource);
  plan.claim.check();
}

function rejectionCode(plan: StagedPlan, error: unknown, phase: Issue): Issue {
  if (error instanceof OwnershipLost) return 'OWNERSHIP_LOST';
  if (error instanceof ReplacementFailure || error instanceof EditorPreconditionFailure) return error.code;
  if (error instanceof WriteNotAuthorized) return 'WRITE_NOT_AUTHORIZED';
  if (plan.claim.editor && error instanceof StorageFailure && error.diagnostic.stage === 'storage') {
    if (isRootChange(error.diagnostic)) return 'ROOT_CHANGED';
    if (phase === 'SOURCE_CHANGED' && ['FILE_READ_FAILED', 'FILE_CLOSE_FAILED', 'RESOURCE_LIMIT_EXCEEDED']
      .includes(error.diagnostic.code)) return 'SOURCE_RECHECK_FAILED';
  }
  return phase;
}

function originalMode(stat: BigIntStats): bigint {
  return stat.mode & 0o7777n;
}

function ordinaryWritable(stat: BigIntStats, profile: QualifiedMetadata): boolean {
  const mode = originalMode(stat);
  return (mode & 0o200n) !== 0n && (profile.ordinaryMode === 'windows' || (mode & ~0o666n) === 0n);
}

function isOwned(expected: BigIntStats, observed: BigIntStats): boolean {
  return sameIdentity(expected, observed) && expected.birthtimeNs === observed.birthtimeNs
    && observed.isFile() && observed.nlink === 1n;
}

export function matchesReplacementSource(
  original: SourceEvidence, replacement: BigIntStats, current: SourceEvidence,
): boolean {
  const { leaf } = current.inspection;
  return original.path === current.path && original.inspection.canonical === current.inspection.canonical
    && samePersistenceParent(original, current) && isOwned(replacement, leaf)
    && originalMode(replacement) === originalMode(leaf) && replacement.uid === leaf.uid && replacement.gid === leaf.gid;
}

function requireOwned(stage: OwnedStage, stat: BigIntStats): BigIntStats {
  if (stage.identity === undefined || !isOwned(stage.identity, stat)) throw new ReplacementFailure('STAGE_IDENTITY_UNCERTAIN');
  return stat;
}

function requireStageMetadata(
  stage: OwnedStage, actual: BigIntStats, original: BigIntStats, profile: QualifiedMetadata, privateMode: boolean,
): void {
  requireOwned(stage, actual);
  if (!profile.inspectStage(stage.absolutePath, actual) || actual.uid !== original.uid || actual.gid !== original.gid
    || (profile.ordinaryMode === 'posix' && originalMode(actual) !== (privateMode ? 0o600n : originalMode(original)))) {
    throw new ReplacementFailure('UNSUPPORTED_METADATA');
  }
}

function checkedProgress(progress: number, requested: number, code: 'WRITE_FAILED' | 'STAGE_READBACK_FAILED'): void {
  if (!Number.isInteger(progress) || progress <= 0 || progress > requested) throw new ReplacementFailure(code);
}

async function writeStage(handle: StageHandle, plan: PlanEvidence): Promise<void> {
  const { output, signal } = plan;
  let position = 0;
  for (let calls = 0; position < output.byteLength; calls += 1) {
    checkAbort(signal, rootSource);
    if (calls === maxCalls) throw new ReplacementFailure('WRITE_FAILED');
    const length = Math.min(chunkBytes, output.byteLength - position);
    const { bytesWritten } = await handle.write(output, position, length, position);
    checkedProgress(bytesWritten, length, 'WRITE_FAILED');
    position += bytesWritten;
  }
}

async function readbackStage(handle: StageHandle, plan: PlanEvidence): Promise<void> {
  const { outputEvidence: expected, signal } = plan;
  const bytes = new Uint8Array(chunkBytes);
  const hash = createHash('sha256');
  let position = 0;
  let calls = 0;
  while (position < expected.length) {
    checkAbort(signal, rootSource);
    if (++calls >= maxCalls) throw new ReplacementFailure('STAGE_READBACK_FAILED');
    const length = Math.min(bytes.length, expected.length - position);
    const { bytesRead } = await handle.read(bytes, 0, length, position);
    checkedProgress(bytesRead, length, 'STAGE_READBACK_FAILED');
    hash.update(bytes.subarray(0, bytesRead));
    position += bytesRead;
  }
  checkAbort(signal, rootSource);
  const { bytesRead } = await handle.read(bytes, 0, 1, position);
  if (bytesRead !== 0 || hash.digest('hex') !== expected.sha256) throw new ReplacementFailure('STAGE_READBACK_FAILED');
}

async function verifySourceBytes(
  plan: StagedPlan, original: PlanEvidence['selected'], reads: LoadContext,
): Promise<void> {
  const { observed } = original;
  const current = await readConfinedFile(plan.claim.anchor, observed.path, observed.source, reads);
  if (!samePersistenceSource(observed, current.evidence) || !matchesBytes(current.bytes, original)) {
    throw new ReplacementFailure('SOURCE_CHANGED');
  }
}

async function verifySourcePaths(
  plan: StagedPlan, reads: LoadContext,
): Promise<void> {
  for (const { observed } of plan.sources) {
    const checked = await inspectPersistencePath(plan.claim.anchor, observed.path, observed.source, reads);
    if (!samePersistenceSource(observed, checked)) throw new ReplacementFailure('SOURCE_CHANGED');
  }
}

/** Private owner of named mutation calls and replaceable I/O seams. No application profile exists. */
export function createReplacementPrimitives(host: ReplacementHost) {
  const prepared = new WeakMap<PreparedWorkspaceFile, PreparedStage>();

  async function cleanup(plan: StagedPlan, stage: OwnedStage | undefined): Promise<Cleanup> {
    if (stage === undefined) return 'not-created';
    const observed = plan.selected.observed;
    const root = plan.claim.anchor;
    const allowance = context();
    try {
      const parent = await verifyPersistenceParent(root, observed, allowance);
      if (stage.identity === undefined || join(parent.path, stage.relativePath.split('/').at(-1) ?? '') !== stage.absolutePath) {
        return 'ownership-uncertain';
      }
      try {
        const current = await inspectPersistencePath(root, stage.relativePath, observed.source, allowance);
        requireOwned(stage, current.inspection.leaf);
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') return 'ownership-uncertain';
        await verifyPersistenceParent(root, observed, allowance);
        return 'missing';
      }
      await verifyPersistenceParent(root, observed, allowance);
    } catch {
      return 'ownership-uncertain';
    }
    try {
      await host.unlink(stage.absolutePath);
      return 'removed';
    } catch (error) {
      return errorCode(error) === 'ENOENT' ? 'missing' : 'unlink-failed';
    }
  }

  async function synchronizeParent(
    plan: StagedPlan, profile: QualifiedMetadata, allowance: LoadContext,
  ): Promise<{ state: 'completed' | 'unavailable' | 'failed'; closeUnconfirmed: boolean }> {
    if (profile.directorySync === 'unavailable') return { state: 'unavailable', closeUnconfirmed: false };
    const root = plan.claim.anchor;
    const destination = plan.selected.observed;
    let handle: DirectoryHandle | undefined;
    let state: 'completed' | 'unavailable' | 'failed' = 'failed';
    let closeUnconfirmed = false;
    try {
      const parent = await verifyPersistenceParent(root, destination, allowance);
      handle = await host.openDirectory(parent.path, documentOpenFlags);
      const opened = await handle.stat({ bigint: true });
      const checked = await verifyPersistenceParent(root, destination, allowance);
      if (opened.isDirectory() && sameIdentity(parent.identity, opened) && sameIdentity(checked.identity, opened)) {
        try {
          await handle.sync();
          state = 'completed';
        } catch (error) {
          if (profile.unsupportedDirectorySync?.(error)) state = 'unavailable';
        }
      }
    } catch {
      state = 'failed';
    } finally {
      if (handle !== undefined) {
        try {
          await handle.close();
        } catch {
          closeUnconfirmed = true;
        }
      }
    }
    return { state, closeUnconfirmed };
  }

  async function stageWorkspaceSave(planToken: SavePlan): Promise<Unreplaced | {
    readonly status: 'prepared'; readonly prepared: PreparedWorkspaceFile;
  }> {
    const plan = takePlan(planToken);
    if (plan === undefined) return failed('rejected', 'INVALID_PLAN', 'not-created');
    const { selected: { observed }, claim: { anchor: root }, signal } = plan;
    const inspection = context(signal);
    let stage: OwnedStage | undefined;
    let handle: StageHandle | undefined;
    let closeUnconfirmed = false;
    let phase: Issue = 'SOURCE_CHANGED';
    try {
      checkPermission(plan);
      const destination = await inspectPersistencePath(root, observed.path, observed.source, inspection);
      if (!samePersistenceSource(observed, destination)) throw new ReplacementFailure('SOURCE_CHANGED');
      const original = destination.inspection.leaf;
      const profile = host.qualify(destination, plan.claim.lease !== undefined);
      if (profile === undefined || !ordinaryWritable(original, profile)) {
        throw new ReplacementFailure('UNSUPPORTED_METADATA');
      }

      const directory = observed.path.split('/').slice(0, -1);
      const reservedPaths = new Set(plan.sources.map(({ observed }) => observed.path.toLowerCase()));
      if (plan.claim.lease !== undefined) await plan.claim.lease.verify();
      for (let candidate = 0; candidate < maxCandidates; candidate += 1) {
        const name = host.randomName();
        if (!/^\.studio-save-[0-9a-f]{32}\.tmp$/.test(name)) throw new ReplacementFailure('STAGE_CREATE_FAILED');
        const relativePath = [...directory, name].join('/');
        if (reservedPaths.has(relativePath.toLowerCase())) continue;
        const parent = await verifyPersistenceParent(root, observed, inspection);
        checkPermission(plan);
        phase = 'STAGE_CREATE_FAILED';
        const absolutePath = join(parent.path, name);
        try {
          handle = await host.openStage(absolutePath, 'wx+', 0o600);
        } catch (error) {
          if (errorCode(error) === 'EEXIST') continue;
          throw error;
        }
        stage = { relativePath, absolutePath };
        break;
      }
      if (stage === undefined || handle === undefined) throw new ReplacementFailure('STAGE_COLLISIONS');

      phase = 'STAGE_IDENTITY_UNCERTAIN';
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile() || !hasIdentity(opened) || opened.nlink !== 1n || opened.dev !== root.identity.dev) {
        throw new ReplacementFailure(phase);
      }
      stage.identity = opened;
      await verifyPersistenceParent(root, observed, inspection);
      const initial = await inspectPersistencePath(root, stage.relativePath, observed.source, inspection);
      if (profile.verifyDirectories?.(initial) === false) {
        throw new ReplacementFailure('UNSUPPORTED_METADATA');
      }
      requireStageMetadata(stage, opened, original, profile, true);
      if (opened.size !== 0n || !sameMetadata(opened, initial.inspection.leaf) || !samePersistenceParent(observed, initial)) {
        throw new ReplacementFailure(phase);
      }

      phase = 'WRITE_FAILED';
      await writeStage(handle, plan);
      phase = 'UNSUPPORTED_METADATA';
      if (profile.ordinaryMode === 'posix' && originalMode(original) !== 0o600n) {
        await handle.chmod(Number(originalMode(original)));
      }
      phase = 'STAGE_READBACK_FAILED';
      const full = await handle.stat({ bigint: true });
      requireStageMetadata(stage, full, original, profile, false);
      if (full.size !== BigInt(plan.outputEvidence.length)) throw new ReplacementFailure(phase);
      await readbackStage(handle, plan);
      if (!sameMetadata(full, await handle.stat({ bigint: true }))) throw new ReplacementFailure(phase);
      checkAbort(signal, observed.source);
      phase = 'FILE_SYNC_FAILED';
      await handle.sync();
      phase = 'STAGE_CLOSE_UNCONFIRMED';
      const closing = handle;
      handle = undefined;
      closeUnconfirmed = true;
      await closing.close();
      closeUnconfirmed = false;
      phase = 'STAGE_IDENTITY_UNCERTAIN';
      const staged = await inspectPersistencePath(root, stage.relativePath, observed.source, inspection);
      if (!sameMetadata(full, staged.inspection.leaf)) throw new ReplacementFailure(phase);
      checkPermission(plan);
      const token: PreparedWorkspaceFile = Object.freeze({ [preparedBrand]: true });
      prepared.set(token, {
        plan: {
          claim: plan.claim, signal, sources: plan.sources, proposedUnchanged: plan.proposedUnchanged,
          selected: plan.selected, outputEvidence: plan.outputEvidence, proposedRevision: plan.proposedRevision,
        },
        stage, staged, profile, inspection,
      });
      return { status: 'prepared', prepared: token };
    } catch (error) {
      if (handle !== undefined) {
        try {
          await handle.close();
        } catch {
          closeUnconfirmed = true;
        }
      }
      const cleaned = await cleanup(plan, stage);
      if (signal?.aborted) return failed('aborted', 'ABORTED', cleaned, closeUnconfirmed);
      const code = rejectionCode(plan, error, phase);
      return failed(stage === undefined ? 'rejected' : 'failed-before-replacement', code, cleaned, closeUnconfirmed, error);
    }
  }

  function claimPrepared(token: PreparedWorkspaceFile): PreparedStage | undefined {
    const record = prepared.get(token);
    prepared.delete(token);
    return record;
  }

  async function discardPreparedWorkspaceFile(token: PreparedWorkspaceFile): Promise<Unreplaced> {
    const record = claimPrepared(token);
    if (record === undefined) return failed('rejected', 'INVALID_PLAN', 'not-created');
    return failed('failed-before-replacement', 'DISCARDED', await cleanup(record.plan, record.stage));
  }

  async function observeRejectedRename(record: PreparedStage): Promise<boolean> {
    const { plan, stage, staged } = record;
    const { claim: { anchor }, selected: { observed } } = plan;
    const allowance = context();
    try {
      await verifySourceBytes(plan, plan.selected, allowance);
      const sample = await readConfinedFile(anchor, stage.relativePath, observed.source, allowance);
      const destination = await inspectPersistencePath(anchor, observed.path, observed.source, allowance);
      const currentStage = await inspectPersistencePath(anchor, stage.relativePath, observed.source, allowance);
      await verifyPersistenceParent(anchor, observed, allowance);
      return samePersistenceSource(observed, destination) && samePersistenceSource(staged, currentStage)
        && samePersistenceSource(staged, sample.evidence) && matchesBytes(sample.bytes, plan.outputEvidence);
    } catch {
      return false;
    }
  }

  async function replacePreparedWorkspaceFile(token: PreparedWorkspaceFile): Promise<ReplacementOutcome> {
    const record = claimPrepared(token);
    if (record === undefined) return failed('rejected', 'INVALID_PLAN', 'not-created');
    const { plan, stage, staged, profile, inspection } = record;
    const { claim: { anchor }, selected: { observed }, signal } = plan;
    let phase: Issue = 'SOURCE_CHANGED';
    try {
      checkPermission(plan);
      const revalidation = context(signal);
      for (const source of plan.sources) await verifySourceBytes(plan, source, revalidation);
      await verifySourcePaths(plan, revalidation);
      const destination = await inspectPersistencePath(anchor, observed.path, observed.source, inspection);
      if (!samePersistenceSource(observed, destination)) throw new ReplacementFailure('SOURCE_CHANGED');
      const currentProfile = host.qualify(destination, plan.claim.lease !== undefined);
      if (currentProfile === undefined || profile.ordinaryMode !== currentProfile.ordinaryMode
        || profile.directorySync !== currentProfile.directorySync) throw new ReplacementFailure('UNSUPPORTED_METADATA');
      phase = 'STAGE_IDENTITY_UNCERTAIN';
      const currentStage = await inspectPersistencePath(anchor, stage.relativePath, observed.source, inspection);
      if (!samePersistenceSource(staged, currentStage)) throw new ReplacementFailure(phase);
      requireStageMetadata(stage, currentStage.inspection.leaf, destination.inspection.leaf, currentProfile, false);
      await verifyPersistenceParent(anchor, observed, inspection);
      if (plan.claim.lease !== undefined) await plan.claim.lease.verify();
      checkPermission(plan);
      plan.claim.beforeDispatch?.();
    } catch (error) {
      const cleaned = await cleanup(plan, stage);
      if (signal?.aborted) return failed('aborted', 'ABORTED', cleaned);
      const code = rejectionCode(plan, error, phase);
      return failed('failed-before-replacement', code, cleaned, false, error);
    }

    // No awaited work between the last authority check and the sole rename dispatch.
    try {
      await host.rename(stage.absolutePath, observed.inspection.canonical);
    } catch (error) {
      const intact = await observeRejectedRename(record);
      return {
        status: intact ? 'rename-rejected-observed-intact' : 'indeterminate',
        code: intact ? 'RENAME_REJECTED' : 'REPLACEMENT_UNCERTAIN',
        ioCode: errorCode(error), cleanup: await cleanup(plan, stage),
        cancellationRequestedAfterDispatch: signal?.aborted === true,
      };
    }

    // A successful rename ends ownership of the old stage pathname permanently.
    const replacement = staged.inspection.leaf;
    const post = context();
    const directorySync = await synchronizeParent(plan, profile, post);
    const warnings: Issue[] = [];
    if (directorySync.state === 'failed') warnings.push('DIRECTORY_SYNC_FAILED');
    if (directorySync.closeUnconfirmed) warnings.push('DIRECTORY_CLOSE_UNCONFIRMED');
    try {
      const { bytes, evidence } = await readConfinedFile(anchor, observed.path, observed.source, post);
      await verifyPersistenceParent(anchor, observed, post);
      if (!matchesReplacementSource(observed, replacement, evidence) || !matchesBytes(bytes, plan.outputEvidence)) {
        throw new ReplacementFailure('DESTINATION_VERIFICATION_FAILED');
      }
    } catch {
      warnings.push('DESTINATION_VERIFICATION_FAILED');
    }
    const verification: ReplacementVerification = Object.freeze({ [verificationBrand]: true });
    verifications.set(verification, {
      root: plan.claim.root, plannedRevision: plan.proposedRevision, selected: plan.outputEvidence, replacementIdentity: replacement,
      original: observed, unchanged: plan.proposedUnchanged,
    });
    return {
      status: warnings.length > 0 ? 'replaced-with-warning' : 'replacement-confirmed',
      fileSync: 'completed', directorySync: directorySync.state, warnings, verification,
      destinationVerified: !warnings.includes('DESTINATION_VERIFICATION_FAILED'),
      cleanup: 'consumed', cancellationRequestedAfterDispatch: signal?.aborted === true,
    };
  }

  return { stageWorkspaceSave, replacePreparedWorkspaceFile, discardPreparedWorkspaceFile };
}

/** Default-deny authority. Only the private test harness instantiates a qualified host. */
export function randomStageName(): string {
  return `.studio-save-${randomBytes(16).toString('hex')}.tmp`;
}

const ordinaryProfile: QualifiedMetadata = {
  ordinaryMode, directorySync, unsupportedDirectorySync: directorySyncUnavailable,
  verifyDirectories: ({ inspection }) => ordinaryDirectory(inspection.root) && inspection.ancestors.every(ordinaryDirectory),
  inspectStage: (_path, stat) => ordinaryDefinition(stat),
};

export const replacementPrimitives = createReplacementPrimitives({
  qualify(destination, coordinated) {
    if (!coordinated || ordinaryProfile.verifyDirectories?.(destination) !== true
      || !ordinaryDefinition(destination.inspection.leaf)) return undefined;
    return ordinaryProfile;
  },
  randomName: randomStageName,
  openStage: open,
  openDirectory: open,
  rename,
  unlink,
});

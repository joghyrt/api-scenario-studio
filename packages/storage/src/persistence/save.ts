import { isRootChange } from '../diagnostics.js';
import { samePersistenceSource } from '../fs/confined.js';
import type { SourceEvidence } from '../fs/confined.js';
import { getReplacementEvidence, matchesReplacementSource, replacementPrimitives } from '../fs/replacement.js';
import type { AuthorizedWorkspaceRoot, WorkspaceLoadOptions } from '../fs/root.js';
import { reloadWorkspaceForVerification } from '../load.js';
import type { WorkspaceLoadResult } from '../load.js';
import type { WorkspaceSnapshot } from '../snapshot.js';
import { writeAuthorization } from './authorization.js';
import type { WorkspaceWriteGrant, WriteAuthorization } from './authorization.js';
import { createPlanner } from './plan.js';
import type { EditorPlanning, WorkspaceSaveDraft } from './plan.js';
import { byteEvidence, sameBytes } from './source-evidence.js';
import type { ByteEvidence } from './source-evidence.js';

type VerificationIssue = 'MISSING_REPLACEMENT_EVIDENCE' | 'DESTINATION_SAMPLE_FAILED' | 'RELOAD_FAILED'
  | 'REVISION_MISMATCH' | 'SELECTED_BYTES_MISMATCH' | 'REPLACEMENT_IDENTITY_MISMATCH' | 'UNCHANGED_SOURCE_MISMATCH';

type SaveVerification =
  | { readonly status: 'verified'; readonly snapshot: WorkspaceSnapshot }
  | {
      readonly status: 'failed';
      readonly issues: readonly VerificationIssue[];
      readonly loadStatus?: Exclude<WorkspaceLoadResult['status'], 'loaded'>;
      readonly rootChanged?: true;
    };

type ReplacementEvidence = NonNullable<ReturnType<typeof getReplacementEvidence>>;
type ReloadSource = ByteEvidence & { readonly observed: SourceEvidence };

function sameSlot(expected: SourceEvidence, current: SourceEvidence): boolean {
  return expected.source.kind === current.source.kind
    && ('index' in expected.source ? 'index' in current.source && expected.source.index === current.source.index : true);
}

async function verifyReplacement(
  evidence: ReplacementEvidence, destinationVerified: boolean, editor: EditorPlanning | undefined,
): Promise<SaveVerification> {
  const issues: VerificationIssue[] = destinationVerified ? [] : ['DESTINATION_SAMPLE_FAILED'];
  const sources = new Map<string, ReloadSource>();
  const loaded = await reloadWorkspaceForVerification(evidence.root, ({ bytes, evidence: observed }) => {
    sources.set(observed.path, { ...byteEvidence(bytes), observed });
  });
  if (loaded.status !== 'loaded') {
    return {
      status: 'failed', issues: [...issues, 'RELOAD_FAILED'], loadStatus: loaded.status,
      ...(editor !== undefined && loaded.diagnostics.some(isRootChange) && { rootChanged: true }),
    };
  }
  if (loaded.snapshot.revision !== evidence.plannedRevision) issues.push('REVISION_MISMATCH');
  const selected = sources.get(evidence.original.path);
  if (selected === undefined || !sameBytes(evidence.selected, selected)) issues.push('SELECTED_BYTES_MISMATCH');
  if (selected === undefined || !sameSlot(evidence.original, selected.observed)
    || !matchesReplacementSource(evidence.original, evidence.replacementIdentity, selected.observed)) {
    issues.push('REPLACEMENT_IDENTITY_MISMATCH');
  }
  if (sources.size !== evidence.unchanged.length + 1 || evidence.unchanged.some((expected) => {
    const current = sources.get(expected.observed.path);
    return current === undefined || !sameSlot(expected.observed, current.observed)
      || !samePersistenceSource(expected.observed, current.observed) || !sameBytes(expected, current);
  })) issues.push('UNCHANGED_SOURCE_MISMATCH');

  if (issues.length !== 0 || selected === undefined) return { status: 'failed', issues };
  editor?.verified(loaded.snapshot, { length: selected.length, sha256: selected.sha256 });
  return { status: 'verified', snapshot: loaded.snapshot };
}

/** Storage-only composition. Controlled tests supply an isolated authority or replacement host. */
function createSaver(authority: WriteAuthorization, primitives: typeof replacementPrimitives) {
  const planWorkspaceSave = createPlanner(authority);

  return async function saveWorkspace(
    root: AuthorizedWorkspaceRoot, grant: WorkspaceWriteGrant, draft: unknown, options: WorkspaceLoadOptions,
    editor?: EditorPlanning,
  ) {
    const operationOptions = { ...options };
    const planned = await planWorkspaceSave(root, grant, draft, operationOptions, editor);
    if (planned.status === 'unchanged') {
      const { selection, ...unchanged } = planned;
      if (selection !== undefined) editor?.verified(selection.snapshot, selection.selected);
      return { ...unchanged, cleanup: 'not-created' as const };
    }
    if (planned.status !== 'planned') return { ...planned, cleanup: 'not-created' as const };
    const staged = await primitives.stageWorkspaceSave(planned.plan);
    if (staged.status !== 'prepared') return staged;
    const replaced = await primitives.replacePreparedWorkspaceFile(staged.prepared);
    if (!('verification' in replaced)) return replaced;

    // A settled successful rename is historical fact. Caller cancellation is advisory from here.
    const { verification: token, ...replacement } = replaced;
    const evidence = getReplacementEvidence(token);
    const verification: SaveVerification = evidence === undefined
      ? { status: 'failed', issues: ['MISSING_REPLACEMENT_EVIDENCE'] }
      : await verifyReplacement(evidence, replacement.destinationVerified, editor);
    return {
      ...replacement,
      status: verification.status === 'failed' ? 'replaced-with-warning' as const : replacement.status,
      verification,
      cancellationRequestedAfterDispatch: replacement.cancellationRequestedAfterDispatch || operationOptions.signal?.aborted === true,
    };
  };
}

export function createEditorSaver(authority: WriteAuthorization, primitives: typeof replacementPrimitives) {
  const save = createSaver(authority, primitives);
  return (root: AuthorizedWorkspaceRoot, grant: WorkspaceWriteGrant, options: WorkspaceLoadOptions,
    editor: EditorPlanning) => save(root, grant, undefined, options, editor);
}

/** Compatibility entry for private ADR-020 regression coverage. */
export function createWorkspaceSaver(authority: WriteAuthorization, primitives: typeof replacementPrimitives) {
  const save = createSaver(authority, primitives);
  return (root: AuthorizedWorkspaceRoot, grant: WorkspaceWriteGrant, draft: WorkspaceSaveDraft, options: WorkspaceLoadOptions = {}) =>
    save(root, grant, draft, options);
}

export const saveWorkspace = createWorkspaceSaver(writeAuthorization, replacementPrimitives);

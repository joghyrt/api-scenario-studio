import type { StorageSource } from './diagnostics.js';
import type { AuthorizedWorkspaceRoot, WorkspaceLoadOptions } from './fs/root.js';
import type { DefinitionTarget } from './persistence/authorization.js';
import { workspaceEditors } from './persistence/editor.js';
import type { Receipt } from './persistence/editor.js';

export type WorkspaceDefinitionTarget = DefinitionTarget;

export interface WorkspaceSaveApproval {
  readonly canonicalRoot: string;
  readonly target: WorkspaceDefinitionTarget;
  readonly text: string;
}

export type WorkspaceSaveResult =
  | {
      readonly status: 'saved' | 'unchanged';
      readonly revision: string;
      readonly directorySync?: 'completed' | 'unavailable' | 'failed';
      readonly warnings?: readonly string[];
    }
  | {
      readonly status: 'validation-failed' | 'conflict' | 'busy' | 'unavailable' | 'io-failure' | 'uncertain';
      readonly reason: string;
      readonly diagnostics?: readonly { readonly source: StorageSource; readonly code: string }[];
      readonly truncated?: boolean;
    };

export interface WorkspaceDefinitionEditor {
  readonly revision: string;
  setDraft(text: string): boolean;
  getDraft(): Readonly<{ text: string; dirty: boolean }> | undefined;
  save(
    approve: (selection: WorkspaceSaveApproval) => boolean | Promise<boolean>, options?: WorkspaceLoadOptions,
  ): Promise<WorkspaceSaveResult>;
  close(): void;
}

function failure(reason: string): Extract<WorkspaceSaveResult, { reason: string }> {
  switch (reason) {
    case 'INVALID_DRAFT':
    case 'IDENTITY_CHANGED':
    case 'TOPOLOGY_CHANGED':
    case 'CANONICAL_LIMIT':
    case 'PROPOSED_WORKSPACE_INVALID':
      return { status: 'validation-failed', reason };
    case 'STALE_REVISION':
    case 'SELECTED_BYTES_CHANGED':
    case 'SOURCE_CHANGED':
    case 'ROOT_CHANGED':
    case 'TARGET_CHANGED':
    case 'EDIT_BASE_CONFLICT':
    case 'OPENING_REVISION_MISMATCH':
    case 'UNRELATED_EDIT_BASE':
    case 'EDIT_BASE_EXPIRED':
    case 'CURRENT_WORKSPACE_INVALID':
      return { status: 'conflict', reason };
    case 'OWNER_BUSY':
    case 'QUEUE_FULL':
    case 'QUEUE_TIMEOUT':
    case 'SNAPSHOT_BUSY':
    case 'SAVE_IN_PROGRESS':
      return { status: 'busy', reason };
    case 'OWNERSHIP_UNCERTAIN':
    case 'OWNERSHIP_LOST':
    case 'MARKER_DIRECTORY_SYNC_FAILED':
    case 'RECONCILIATION_REQUIRED':
    case 'REPLACEMENT_UNCERTAIN':
      return { status: 'uncertain', reason };
    case 'UNSUPPORTED_METADATA':
    case 'UNSUPPORTED_VERSION':
    case 'WRITE_NOT_AUTHORIZED':
    case 'EDITOR_CLOSED':
    case 'INVALID_SUBMISSION':
    case 'CONSENT_EXPIRED':
    case 'ABORTED':
    case 'NO_DRAFT':
      return { status: 'unavailable', reason };
    default:
      return { status: 'io-failure', reason };
  }
}

function failedReceipt(receipt: Receipt): WorkspaceSaveResult {
  if (receipt.status === 'replaced-unverified') return failure('RECONCILIATION_REQUIRED');
  if (receipt.ownership === 'retained' || receipt.ownership === 'uncertain') return failure('OWNERSHIP_UNCERTAIN');
  return {
    ...failure(receipt.code ?? 'INTERNAL_ERROR'),
    ...(receipt.diagnostics !== undefined && { diagnostics: receipt.diagnostics }),
    ...(receipt.truncated !== undefined && { truncated: receipt.truncated }),
  };
}

/** Open one editing workspace in this process. Opening and reading never authorize a save. */
export function openWorkspaceEditing(root: AuthorizedWorkspaceRoot) {
  if (!workspaceEditors.bind(root)) return { status: 'unavailable' as const };
  const editors = new Set<WorkspaceDefinitionEditor>();
  let observeClose: ReturnType<typeof workspaceEditors.beginClose> | undefined;

  return {
    status: 'opened' as const,
    async openDefinition(target: WorkspaceDefinitionTarget, options?: WorkspaceLoadOptions) {
      if (observeClose !== undefined) return { status: 'closed' as const };
      const opened = await workspaceEditors.open(target, options);
      if (opened.status !== 'opened') return opened;
      const { session, definition, text } = opened;
      let { editBase, revision } = opened;
      let closed = false;
      let saving = false;

      const editor: WorkspaceDefinitionEditor = {
        get revision() { return revision; },
        setDraft(draft) { return !closed && workspaceEditors.edit(session, draft) !== undefined; },
        getDraft() {
          const draft = workspaceEditors.draft(session);
          return draft === undefined ? undefined : { text: draft.text, dirty: draft.dirty };
        },
        async save(approve, options) {
          if (closed) return failure('EDITOR_CLOSED');
          if (saving) return failure('SAVE_IN_PROGRESS');
          const draft = workspaceEditors.draft(session);
          if (draft === undefined) return failure('NO_DRAFT');
          if (draft.reviewRequired && !workspaceEditors.reviewDraft(session, draft.generation)) {
            return failure('RECONCILIATION_REQUIRED');
          }
          saving = true;
          try {
            const consent = await workspaceEditors.authorizeSave(session, draft.generation, (selection, captured) =>
              approve({ canonicalRoot: selection.canonicalRoot, target: selection.target, text: captured.text }), options);
            if (consent.status !== 'authorized') {
              if (consent.status === 'busy') return failure('SAVE_IN_PROGRESS');
              if (consent.status === 'root-changed') return failure('ROOT_CHANGED');
              return failure(('code' in consent && consent.code) || (consent.status === 'aborted' ? 'ABORTED' : 'WRITE_NOT_AUTHORIZED'));
            }
            const saved = await workspaceEditors.save(session, consent.consent, {
              generation: draft.generation, expectedRevision: revision, editBase,
            }, options);
            if (saved.status !== 'settled') return failure(saved.code);
            const { receipt } = saved;
            if (receipt.status !== 'unchanged' && receipt.status !== 'replacement-confirmed'
              && receipt.status !== 'replaced-with-warning') return failedReceipt(receipt);
            if (receipt.ownership !== 'released') return failure('OWNERSHIP_UNCERTAIN');
            const accepted = await workspaceEditors.acknowledge(session, receipt.operation);
            if (accepted.status !== 'acknowledged') return failure('RECONCILIATION_REQUIRED');
            ({ editBase, revision } = accepted);
            return {
              status: receipt.status === 'unchanged' ? 'unchanged' : 'saved', revision,
              ...(receipt.directorySync !== undefined && { directorySync: receipt.directorySync }),
              ...(receipt.warnings?.length && { warnings: receipt.warnings }),
            };
          } finally {
            saving = false;
          }
        },
        close() {
          if (closed) return;
          closed = true;
          editors.delete(editor);
          workspaceEditors.close(session);
          workspaceEditors.discard(session);
        },
      };
      editors.add(editor);
      return { status: 'opened' as const, editor, text, definition };
    },
    async refresh(options?: WorkspaceLoadOptions) {
      if (observeClose !== undefined) return { status: 'closed' as const };
      return workspaceEditors.refresh(options);
    },
    close() {
      if (observeClose !== undefined) return observeClose();
      observeClose = workspaceEditors.beginClose();
      for (const editor of editors) editor.close();
      return observeClose();
    },
  };
}

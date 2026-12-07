import type { StorageDiagnostic, StorageSource } from './diagnostics.js';
import type { AuthorizedWorkspaceRoot, WorkspaceLoadOptions } from './fs/root.js';
import type { DefinitionTarget } from './persistence/authorization.js';
import { createWorkspaceEditors, workspaceEditors as defaultEditors } from './persistence/editor.js';
import type { Receipt } from './persistence/editor.js';
import { canonicalEditLimit } from './persistence/plan.js';
import type { WorkspaceSnapshot } from './snapshot.js';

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
      readonly rootChanged?: true;
    };

export type WorkspaceVerifiedSaveOptions = WorkspaceLoadOptions & {
  readonly includeVerifiedSnapshot: true;
  readonly maxCanonicalBytes: number;
};
type SaveFailure = Extract<WorkspaceSaveResult, { reason: string }>;
export type WorkspaceVerifiedSaveResult =
  | (Extract<WorkspaceSaveResult, { revision: string }> & { readonly snapshot: WorkspaceSnapshot })
  | SaveFailure;

export type EditorDraftValidation =
  | { readonly status: 'valid' }
  | {
      readonly status: 'invalid';
      readonly reason: 'INVALID_DRAFT' | 'UNSUPPORTED_VERSION' | 'IDENTITY_CHANGED' | 'TOPOLOGY_CHANGED'
        | 'PROPOSED_WORKSPACE_INVALID' | 'CANONICAL_LIMIT';
      readonly diagnostics: readonly StorageDiagnostic[];
      readonly truncated: boolean;
    }
  | SaveFailure;

export interface WorkspaceDefinitionEditor {
  readonly revision: string;
  setDraft(text: string): boolean;
  getDraft(): Readonly<{ text: string; dirty: boolean }> | undefined;
  validateDraft(text: string, options: WorkspaceLoadOptions & { readonly maxCanonicalBytes: number }): Promise<EditorDraftValidation>;
  save(
    approve: (selection: WorkspaceSaveApproval) => boolean | Promise<boolean>, options: WorkspaceVerifiedSaveOptions,
  ): Promise<WorkspaceVerifiedSaveResult>;
  save(
    approve: (selection: WorkspaceSaveApproval) => boolean | Promise<boolean>, options?: WorkspaceLoadOptions,
  ): Promise<WorkspaceSaveResult>;
  close(): void;
}

function failure(reason: string): Extract<WorkspaceSaveResult, { reason: string }> {
  switch (reason) {
    case 'INVALID_DRAFT':
    case 'UNSUPPORTED_VERSION':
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
    case 'CURRENT_WORKSPACE_UNSUPPORTED_VERSION':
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

function failedReceipt(receipt: Receipt): SaveFailure {
  const rootChanged = receipt.rootChanged || receipt.code === 'ROOT_CHANGED';
  if (receipt.status === 'replaced-unverified') {
    return { ...failure('RECONCILIATION_REQUIRED'), ...(rootChanged && { rootChanged: true }) };
  }
  if (receipt.ownership === 'retained' || receipt.ownership === 'uncertain') {
    return { ...failure('OWNERSHIP_UNCERTAIN'), ...(rootChanged && { rootChanged: true }) };
  }
  const reason = receipt.code === 'UNSUPPORTED_VERSION' && receipt.loadStatus === 'compatibility'
    ? 'CURRENT_WORKSPACE_UNSUPPORTED_VERSION' : receipt.code ?? 'INTERNAL_ERROR';
  return {
    ...failure(reason),
    ...(receipt.diagnostics !== undefined && { diagnostics: receipt.diagnostics }),
    ...(receipt.truncated !== undefined && { truncated: receipt.truncated }),
  };
}

/** Bind one authorized root. Launcher sessions own separate editors under the shared writer registry. */
export function openWorkspaceEditing(root: AuthorizedWorkspaceRoot, options?: { readonly launcherSession: true }) {
  const workspaceEditors = options?.launcherSession === true ? createWorkspaceEditors() : defaultEditors;
  if (!workspaceEditors.bind(root)) return { status: 'unavailable' as const };
  const editors = new Set<WorkspaceDefinitionEditor>();
  let observeClose: ReturnType<typeof workspaceEditors.beginClose> | undefined;

  return {
    status: 'opened' as const,
    async openDefinition(target: WorkspaceDefinitionTarget, options?: WorkspaceLoadOptions & {
      expectedRevision?: string; maxCanonicalBytes?: number;
    }) {
      if (observeClose !== undefined) return { status: 'closed' as const };
      const opened = await workspaceEditors.open(target, options);
      if (opened.status !== 'opened') return opened;
      const { session, definition, text } = opened;
      let { editBase, revision } = opened;
      let closed = false;
      let saving = false;

      type Approve = (selection: WorkspaceSaveApproval) => boolean | Promise<boolean>;
      function save(approve: Approve, options: WorkspaceVerifiedSaveOptions): Promise<WorkspaceVerifiedSaveResult>;
      function save(approve: Approve, options?: WorkspaceLoadOptions): Promise<WorkspaceSaveResult>;
      async function save(approve: Approve, options?: WorkspaceLoadOptions & {
        includeVerifiedSnapshot?: true; maxCanonicalBytes?: number;
      }): Promise<WorkspaceSaveResult | WorkspaceVerifiedSaveResult> {
        canonicalEditLimit(options?.maxCanonicalBytes);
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
            ...(options?.includeVerifiedSnapshot === true && { snapshot: accepted.snapshot }),
            ...(receipt.directorySync !== undefined && { directorySync: receipt.directorySync }),
            ...(receipt.warnings?.length && { warnings: receipt.warnings }),
          };
        } finally {
          saving = false;
        }
      }

      const editor: WorkspaceDefinitionEditor = {
        get revision() { return revision; },
        setDraft(draft) { return !closed && workspaceEditors.edit(session, draft) !== undefined; },
        getDraft() {
          const draft = workspaceEditors.draft(session);
          return draft === undefined ? undefined : { text: draft.text, dirty: draft.dirty };
        },
        async validateDraft(text, options) {
          const result = await workspaceEditors.validate(session, text, options);
          if (result.status === 'valid') return result;
          switch (result.code) {
            case 'INVALID_DRAFT':
            case 'UNSUPPORTED_VERSION':
            case 'IDENTITY_CHANGED':
            case 'TOPOLOGY_CHANGED':
            case 'PROPOSED_WORKSPACE_INVALID':
            case 'CANONICAL_LIMIT':
              if ('diagnostics' in result) return {
                status: 'invalid', reason: result.code, diagnostics: result.diagnostics, truncated: result.truncated,
              };
              break;
          }
          return failure(result.code);
        },
        save,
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

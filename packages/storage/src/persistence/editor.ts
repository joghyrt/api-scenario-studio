import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { isRootChange, StorageFailure } from '../diagnostics.js';
import type { StorageDiagnostic } from '../diagnostics.js';
import { serializeCanonicalJson } from '../canonical/serializer.js';
import { replacementPrimitives } from '../fs/replacement.js';
import { requireAnchor, verifyRoot } from '../fs/root.js';
import type { AuthorizedWorkspaceRoot, WorkspaceLoadOptions } from '../fs/root.js';
import { acquireWriterMarker } from '../fs/writer-marker.js';
import type { MarkerFailureCode, MarkerRelease } from '../fs/writer-marker.js';
import { loadWorkspace } from '../load.js';
import type { WorkspaceSnapshot } from '../snapshot.js';
import { copyTarget, createWriteAuthorization } from './authorization.js';
import type { DefinitionTarget, WorkspaceWriteGrant, WriteApproval } from './authorization.js';
import { acquireEditorOpening } from './editor-opening.js';
import { EditorPreconditionFailure, readEditorRequest } from './editor-preconditions.js';
import type { EditorPreconditionCode } from './editor-preconditions.js';
import { canonicalEditLimit, inspectEditorDraft, withinDraftLimits } from './plan.js';
import { createEditorSaver } from './save.js';
import type { ByteEvidence } from './source-evidence.js';
import { writerRegistry } from './writer-coordinator.js';
import type { AdmissionCode, WriterBinding, WriterRegistry } from './writer-coordinator.js';

const sessionBrand: unique symbol = Symbol('EditorSession');
const baseBrand: unique symbol = Symbol('EditorOpeningBase');
const generationBrand: unique symbol = Symbol('EditorDraftGeneration');
const consentBrand: unique symbol = Symbol('EditorWriteConsent');
const editorLimit = 4;
const receiptLimit = 16;
const editBaseLifetime = 86_400_000;
const consentLifetime = 30_000;
const activeLimit = 120_000;

export type EditorSession = { readonly [sessionBrand]: true };
export type EditorOpeningBase = { readonly [baseBrand]: true };
export type EditorDraftGeneration = { readonly [generationBrand]: true };
export type EditorWriteConsent = { readonly [consentBrand]: true };
export interface EditorSaveRequest {
  readonly generation: EditorDraftGeneration;
  readonly expectedRevision: string;
  readonly editBase: EditorOpeningBase;
}

interface Base extends ByteEvidence {
  readonly token: EditorOpeningBase;
  readonly revision: string;
  readonly created: number;
}

type Draft = Readonly<{ generation: EditorDraftGeneration; text: string }>;
type Submission = {
  readonly draft: Draft;
  readonly cancellation: AbortController;
  approval?: { readonly consent: EditorWriteConsent; readonly issued: number };
  grant?: WorkspaceWriteGrant;
  saving?: true;
  discarded?: true;
};
type Editor = {
  // The exact session key owns this record. The authorized root capability identifies its immutable anchor.
  readonly root: AuthorizedWorkspaceRoot;
  readonly target: DefinitionTarget;
  base: Base | undefined;
  pending: { readonly base: Base; readonly operation: object; readonly generation: EditorDraftGeneration } | undefined;
  draft?: Draft;
  saved?: EditorDraftGeneration;
  review?: boolean;
  closed?: boolean;
  submission: Submission | undefined;
};

type SaveResult = Awaited<ReturnType<ReturnType<typeof createEditorSaver>>>;
type SaveCode = Extract<SaveResult, { code: string }>['code'] | AdmissionCode | MarkerFailureCode;
type SafeDiagnostic = Readonly<{ source: StorageDiagnostic['source']; code: string }>;
export type Receipt = Readonly<{
  operation: object;
  generation: EditorDraftGeneration;
  status: SaveResult['status'] | 'busy' | 'replaced-unverified';
  cleanup: SaveResult['cleanup'];
  code?: SaveCode;
  change?: 'formatting-only' | 'logical';
  revision?: string;
  diagnostics?: readonly SafeDiagnostic[];
  truncated?: boolean;
  verificationIssues?: readonly string[];
  loadStatus?: string;
  warnings?: readonly string[];
  directorySync?: 'completed' | 'unavailable' | 'failed';
  fileSync?: 'completed';
  cancellationRequestedAfterDispatch?: boolean;
  closeUnconfirmed?: boolean;
  rootChanged?: true;
  ownership?: MarkerRelease;
}>;

function elapsed(now: number, since: number, limit: number): boolean {
  const age = now - since;
  return !Number.isFinite(age) || age < 0 || age >= limit;
}

function safeDiagnostics(items: readonly StorageDiagnostic[]): readonly SafeDiagnostic[] {
  return Object.freeze(items.map((item) => Object.freeze({
    source: Object.freeze({ ...item.source }), code: item.stage === 'storage' ? item.code : item.diagnostic.code,
  })));
}

function receiptFor(
  result: SaveResult, generation: EditorDraftGeneration, change: Receipt['change'], verified: WorkspaceSnapshot | undefined,
): Receipt {
  return Object.freeze({
    operation: Object.freeze({}), generation, cleanup: result.cleanup,
    status: 'code' in result && result.code === 'SNAPSHOT_BUSY' ? 'busy'
      : 'verification' in result && result.verification.status === 'failed' ? 'replaced-unverified' : result.status,
    ...('code' in result && { code: result.code }),
    ...('diagnostics' in result && { diagnostics: safeDiagnostics(result.diagnostics), truncated: result.truncated }),
    ...('currentStatus' in result && result.currentStatus !== undefined && { loadStatus: result.currentStatus }),
    ...('warnings' in result && {
      warnings: Object.freeze([...result.warnings]), directorySync: result.directorySync, fileSync: result.fileSync,
    }),
    ...('verification' in result && result.verification.status === 'failed' && {
      verificationIssues: Object.freeze([...result.verification.issues]),
      ...(result.verification.loadStatus !== undefined && { loadStatus: result.verification.loadStatus }),
      ...(result.verification.rootChanged && { rootChanged: true as const }),
    }),
    ...('cancellationRequestedAfterDispatch' in result && {
      cancellationRequestedAfterDispatch: result.cancellationRequestedAfterDispatch,
    }),
    ...('closeUnconfirmed' in result && { closeUnconfirmed: result.closeUnconfirmed }),
    ...(verified !== undefined && { revision: verified.revision }),
    ...(change !== undefined && { change }),
  });
}

/** Storage-private manager. The default instance serves one workspace; tests isolate clocks and qualified hosts. */
export function createEditorManager(
  now: () => number, primitives: typeof replacementPrimitives,
  acquireMarker: typeof acquireWriterMarker = acquireWriterMarker, registry: WriterRegistry = writerRegistry,
) {
  const authority = createWriteAuthorization(now);
  const execute = createEditorSaver(authority, primitives);
  const editors = new Map<EditorSession, Editor>();
  const history: { readonly created: number; readonly receipt: Receipt }[] = [];
  let root: AuthorizedWorkspaceRoot | undefined;
  let binding: WriterBinding | undefined;
  let closing: WriterBinding | undefined;
  let snapshot: WorkspaceSnapshot | undefined;
  let candidate: { readonly operation: object; readonly snapshot: WorkspaceSnapshot } | undefined;
  let reserved = false;
  let workspaceState: 'ready' | 'needs-refresh' | 'root-changed' = 'ready';
  let quarantined = false;

  function makeBase(revision: string, selected: ByteEvidence, created = now()): Base {
    return { ...selected, revision, created, token: Object.freeze({ [baseBrand]: true }) };
  }

  function releaseSubmission(editor: Editor): void {
    if (editor.submission?.grant !== undefined) authority.revoke(editor.submission.grant);
    editor.submission = undefined;
  }

  function releaseClosed(session: EditorSession, editor: Editor): void {
    if (editor.closed && editor.draft === undefined && editor.submission === undefined) editors.delete(session);
  }

  function invalidate(editor: Editor): void {
    if (editor.pending !== undefined && candidate?.operation === editor.pending.operation) candidate = undefined;
    editor.base = undefined;
    editor.pending = undefined;
  }

  function invalidateWorkspace(state: typeof workspaceState): void {
    workspaceState = state;
    for (const editor of editors.values()) invalidate(editor);
  }

  function routingFailure(editor: Editor): EditorPreconditionCode | undefined {
    if (editor.closed || root === undefined) return 'EDITOR_CLOSED';
    if (editor.root !== root || workspaceState === 'root-changed') return 'ROOT_CHANGED';
    if (quarantined || binding?.recoveryRequired() || workspaceState === 'needs-refresh' || editor.pending !== undefined) {
      return 'RECONCILIATION_REQUIRED';
    }
    return undefined;
  }

  function currentFailure(editor: Editor): EditorPreconditionCode | undefined {
    const routing = routingFailure(editor);
    if (routing !== undefined) return routing;
    if (editor.base === undefined) return 'UNRELATED_EDIT_BASE';
    if (elapsed(now(), editor.base.created, editBaseLifetime)) return 'EDIT_BASE_EXPIRED';
    return undefined;
  }

  function reserve(): boolean {
    // The current accepted snapshot uses one slot. Only one acquisition can publish into the second.
    if (reserved) return false;
    reserved = true;
    return true;
  }

  function closeEditor(session: EditorSession, editor: Editor): void {
    editor.closed = true;
    invalidate(editor);
    editor.submission?.cancellation.abort();
    if (editor.submission?.approval !== undefined && !editor.submission.saving) releaseSubmission(editor);
    releaseClosed(session, editor);
  }

  function trimHistory(): void {
    const time = now();
    while (history[0] !== undefined && elapsed(time, history[0].created, editBaseLifetime)) history.shift();
  }

  function remember(receipt: Receipt): Receipt {
    trimHistory();
    if (history.length === receiptLimit) history.shift();
    history.push({ receipt, created: now() });
    return receipt;
  }

  function recordLoadFailure(result: Exclude<Awaited<ReturnType<typeof loadWorkspace>>, { status: 'loaded' }>) {
    if (result.diagnostics.some(isRootChange)) {
      invalidateWorkspace('root-changed');
      return { status: 'root-changed' as const };
    }
    return { status: result.status, diagnostics: safeDiagnostics(result.diagnostics), truncated: result.truncated };
  }

  function quarantineEditors(): void {
    quarantined = true;
    for (const editor of editors.values()) invalidate(editor);
  }

  function rejectedSave(generation: EditorDraftGeneration, code: SaveCode): Receipt {
    const status = code === 'ABORTED' ? 'aborted'
      : code === 'OWNER_BUSY' || code === 'SNAPSHOT_BUSY' || code === 'QUEUE_FULL' || code === 'QUEUE_TIMEOUT' ? 'busy' : 'rejected';
    return Object.freeze({ operation: Object.freeze({}), generation, status, code, cleanup: 'not-created' });
  }

  function beginClose() {
    closing = binding ?? closing;
    binding = undefined;
    root = undefined;
    snapshot = undefined;
    candidate = undefined;
    history.length = 0;
    for (const [session, editor] of editors) closeEditor(session, editor);
    const draining = closing;
    return () => draining?.close() ?? Promise.resolve('closed' as const);
  }

  return {
    bind(authorized: AuthorizedWorkspaceRoot): boolean {
      if (root !== undefined || reserved || closing?.draining()) return false;
      try { binding = registry.bind(authorized); } catch { return false; }
      if (binding === undefined) return false;
      closing = undefined;
      root = authorized;
      workspaceState = 'ready';
      return true;
    },

    beginClose,
    closeWorkspace: () => beginClose()(),

    close(session: EditorSession): void {
      const editor = editors.get(session);
      if (editor !== undefined) closeEditor(session, editor);
    },

    async open(requested: DefinitionTarget, options: WorkspaceLoadOptions & {
      expectedRevision?: string; maxCanonicalBytes?: number;
    } = {}) {
      const target = copyTarget(requested);
      const current = root;
      if (current === undefined) return { status: 'closed' as const };
      if (workspaceState === 'root-changed') return { status: 'root-changed' as const };
      if (quarantined || binding?.recoveryRequired() || workspaceState === 'needs-refresh') return { status: 'reconciliation-required' as const };
      if (target === undefined) return { status: 'target-changed' as const };
      if (options.expectedRevision !== undefined && options.expectedRevision !== snapshot?.revision) {
        return { status: 'revision-mismatch' as const };
      }
      if (editors.size >= editorLimit || !reserve()) return { status: 'busy' as const };
      try {
        const result = await acquireEditorOpening(current, target, options);
        if (root !== current) return { status: 'closed' as const };
        if (result.status !== 'opened') return recordLoadFailure(result);
        const opened = result.opening;
        if (opened === undefined) return { status: 'target-changed' as const };
        if (options.expectedRevision !== undefined && options.expectedRevision !== opened.snapshot.revision) {
          workspaceState = 'needs-refresh';
          return { status: 'revision-mismatch' as const };
        }
        if (options.maxCanonicalBytes !== undefined && opened.selected.length > canonicalEditLimit(options.maxCanonicalBytes)) {
          return { status: 'edit-size-limit' as const };
        }
        const definition = target.kind === 'manifest' ? opened.snapshot.manifest
          : target.kind === 'service' ? opened.snapshot.getService(target.id) : opened.snapshot.getScenario(target.id);
        if (definition === undefined) return { status: 'target-changed' as const };
        if (options.maxCanonicalBytes !== undefined) {
          const canonical = serializeCanonicalJson(definition);
          if (!canonical.ok || canonical.byteLength > options.maxCanonicalBytes) return { status: 'edit-size-limit' as const };
        }
        const session: EditorSession = Object.freeze({ [sessionBrand]: true });
        const base = makeBase(opened.snapshot.revision, opened.selected);
        editors.set(session, { root: current, target, base, pending: undefined, submission: undefined });
        if (options.expectedRevision === undefined) {
          candidate = undefined;
          snapshot = opened.snapshot;
        }
        return { status: 'opened' as const, session, editBase: base.token, revision: base.revision, text: opened.text, definition };
      } finally {
        reserved = false;
      }
    },

    async refresh(options: WorkspaceLoadOptions = {}) {
      const current = root;
      if (current === undefined) return { status: 'closed' as const };
      if (workspaceState === 'root-changed') return { status: 'root-changed' as const };
      if (!reserve()) return { status: 'busy' as const };
      try {
        const result = await loadWorkspace(current, options);
        if (root !== current) return { status: 'closed' as const };
        if (result.status !== 'loaded') return recordLoadFailure(result);
        if (snapshot?.revision !== result.snapshot.revision) {
          for (const editor of editors.values()) invalidate(editor);
        }
        candidate = undefined;
        snapshot = result.snapshot;
        workspaceState = 'ready';
        return { status: 'loaded' as const, snapshot, recoveryRequired: quarantined || binding?.recoveryRequired() === true };
      } finally {
        reserved = false;
      }
    },

    async validate(session: EditorSession, text: string, options: WorkspaceLoadOptions & { maxCanonicalBytes: number }) {
      const editor = editors.get(session);
      if (editor === undefined) return { status: 'blocked' as const, code: 'EDITOR_CLOSED' };
      const code = currentFailure(editor);
      const base = editor.base;
      if (code !== undefined || base === undefined) return { status: 'blocked' as const, code: code ?? 'UNRELATED_EDIT_BASE' };
      const limit = canonicalEditLimit(options.maxCanonicalBytes);
      if (!reserve()) return { status: 'blocked' as const, code: 'SNAPSHOT_BUSY' };
      try {
        const result = await inspectEditorDraft(editor.root, editor.target, text, base, options, limit);
        return editor.closed ? { status: 'blocked' as const, code: 'EDITOR_CLOSED' } : result;
      } finally {
        reserved = false;
      }
    },

    edit(session: EditorSession, text: unknown): EditorDraftGeneration | undefined {
      const editor = editors.get(session);
      if (editor === undefined || !withinDraftLimits(text)) return undefined;
      if (currentFailure(editor) !== undefined && editor.pending === undefined) return undefined;
      const generation: EditorDraftGeneration = Object.freeze({ [generationBrand]: true });
      editor.draft = { generation, text };
      return generation;
    },

    draft(session: EditorSession) {
      const editor = editors.get(session);
      if (editor?.draft === undefined) return undefined;
      return { ...editor.draft, dirty: editor.draft.generation !== editor.saved, reviewRequired: editor.review === true };
    },

    discard(session: EditorSession): void {
      const editor = editors.get(session);
      if (editor === undefined) return;
      delete editor.draft;
      delete editor.saved;
      delete editor.review;
      if (editor.submission?.approval !== undefined && !editor.submission.saving) releaseSubmission(editor);
      else if (editor.submission !== undefined && !editor.submission.saving) editor.submission.discarded = true;
      releaseClosed(session, editor);
    },

    reviewDraft(session: EditorSession, generation: EditorDraftGeneration): boolean {
      const editor = editors.get(session);
      if (editor === undefined || currentFailure(editor) !== undefined || editor.draft?.generation !== generation) return false;
      delete editor.review;
      return true;
    },

    async authorizeSave(
      session: EditorSession, generation: EditorDraftGeneration,
      approve: (selection: WriteApproval, draft: Draft) => boolean | Promise<boolean>, options: WorkspaceLoadOptions = {},
    ) {
      const editor = editors.get(session);
      if (editor === undefined) return { status: 'rejected' as const, code: 'EDITOR_CLOSED' as const };
      const code = currentFailure(editor);
      if (code !== undefined) return { status: 'rejected' as const, code };
      if (editor.review || editor.draft?.generation !== generation) {
        return { status: 'rejected' as const, code: 'INVALID_SUBMISSION' as const };
      }
      const prior = editor.submission?.approval;
      if (prior !== undefined && !editor.submission?.saving && elapsed(now(), prior.issued, consentLifetime)) releaseSubmission(editor);
      if (editor.submission !== undefined) return { status: 'busy' as const };
      const submission: Submission = { draft: Object.freeze({ ...editor.draft }), cancellation: new AbortController() };
      editor.submission = submission;
      try {
        const signal = options.signal === undefined ? submission.cancellation.signal
          : AbortSignal.any([options.signal, submission.cancellation.signal]);
        let issued = now();
        const approval = await authority.consentForEditor(editor.root, editor.target, async (selection) => {
          const accepted = await approve(selection, submission.draft);
          issued = now();
          return accepted;
        }, { signal });
        if (approval.status === 'root-changed' && !editor.closed) invalidateWorkspace('root-changed');
        if (approval.status !== 'approved') return { status: approval.status };
        const failure = currentFailure(editor);
        if (failure !== undefined || submission.discarded) {
          return { status: 'rejected' as const, code: failure ?? 'INVALID_SUBMISSION' };
        }
        const consent: EditorWriteConsent = Object.freeze({ [consentBrand]: true });
        submission.approval = { consent, issued };
        return { status: 'authorized' as const, consent };
      } finally {
        if (submission.approval === undefined) releaseSubmission(editor);
        releaseClosed(session, editor);
      }
    },

    revokeSave(session: EditorSession, consent: EditorWriteConsent): void {
      const editor = editors.get(session);
      if (editor?.submission?.approval?.consent !== consent || editor.submission === undefined) return;
      if (editor.submission.saving) {
        if (editor.submission.grant !== undefined) authority.revoke(editor.submission.grant);
        editor.submission.cancellation.abort();
      }
      else releaseSubmission(editor);
    },

    async save(session: EditorSession, consent: EditorWriteConsent, request: EditorSaveRequest,
      options: WorkspaceLoadOptions & { maxCanonicalBytes?: number } = {}) {
      const editor = editors.get(session);
      const writer = binding;
      if (editor === undefined || editor.closed || writer === undefined) {
        return { status: 'rejected' as const, code: 'EDITOR_CLOSED' as const };
      }
      const submission = editor.submission;
      const approval = submission?.approval;
      if (submission === undefined || approval?.consent !== consent || submission.saving) {
        return { status: 'rejected' as const, code: 'WRITE_NOT_AUTHORIZED' as const };
      }
      submission.saving = true;
      const { generation, text } = submission.draft;
      const signal = options.signal === undefined ? submission.cancellation.signal
        : AbortSignal.any([options.signal, submission.cancellation.signal]);

      const approvalIssued = approval.issued;

      function publish(receipt: Receipt): Receipt {
        return binding === writer ? remember(receipt) : receipt;
      }
      const editorRoot = editor.root;

      try {
        if (signal.aborted) return { status: 'settled' as const, receipt: publish(rejectedSave(generation, 'ABORTED')) };
        const { expectedRevision, editBase } = readEditorRequest(request, generation);
        const acceptedBase = editor.base;
        const eligible = (): EditorPreconditionCode | undefined => {
          const routing = routingFailure(editor);
          if (routing !== undefined) return routing;
          if (acceptedBase === undefined || acceptedBase.token !== editBase || editor.base !== acceptedBase) {
            return 'UNRELATED_EDIT_BASE';
          }
          if (elapsed(now(), acceptedBase.created, editBaseLifetime)) return 'EDIT_BASE_EXPIRED';
          if (acceptedBase.revision !== expectedRevision) return 'OPENING_REVISION_MISMATCH';
          return elapsed(now(), approvalIssued, consentLifetime) ? 'CONSENT_EXPIRED' : undefined;
        };
        const blocked = eligible();
        if (blocked !== undefined || acceptedBase === undefined) {
          return { status: 'settled' as const, receipt: publish(rejectedSave(generation, blocked ?? 'UNRELATED_EDIT_BASE')) };
        }
        const queuedUntil = Math.min(approval.issued + consentLifetime, acceptedBase.created + editBaseLifetime);
        const coordinated = await writer.run(signal, queuedUntil, eligible, async (cancel, quarantine) => {
          if (!reserve()) return publish(rejectedSave(generation, 'SNAPSHOT_BUSY'));
          const active = new AbortController();
          const operationSignal = AbortSignal.any([cancel, active.signal]);
          const started = now();
          const timer = setTimeout(() => active.abort(), activeLimit);
          try {
            const acquired = await acquireMarker(editorRoot, operationSignal);
            if (acquired.status === 'rejected') {
              if (acquired.code === 'ROOT_CHANGED' && binding === writer) invalidateWorkspace('root-changed');
              if (acquired.code === 'OWNERSHIP_UNCERTAIN' || acquired.code === 'MARKER_DIRECTORY_SYNC_FAILED') {
                quarantine();
                quarantineEditors();
              }
              return publish(rejectedSave(generation, acquired.code));
            }
            const { lease } = acquired;
            let retain = false;
            let receipt: Receipt | undefined;
            let verified: { snapshot: WorkspaceSnapshot; selected: ByteEvidence; created: number } | undefined;
            let ownership: MarkerRelease;
            try {
              if (elapsed(now(), started, activeLimit)) active.abort();
              const failure = operationSignal.aborted ? 'ABORTED' : eligible();
              if (failure !== undefined) {
                receipt = rejectedSave(generation, failure);
              } else {
                const grant = authority.issueForEditor(editorRoot, editor.target, lease);
                submission.grant = grant;
                let change: Receipt['change'];
                const result = await execute(editorRoot, grant, { signal: operationSignal }, {
                  target: editor.target, text, lease,
                  ...(options.maxCanonicalBytes !== undefined && { maxCanonicalBytes: options.maxCanonicalBytes }),
                  check() {
                    if (elapsed(now(), started, activeLimit)) active.abort();
                    if (operationSignal.aborted) throw new EditorPreconditionFailure('ABORTED');
                    const code = currentFailure(editor);
                    if (code !== undefined) throw new EditorPreconditionFailure(code);
                  },
                  opening: () => acceptedBase,
                  beforeDispatch() { clearTimeout(timer); },
                  verified(result, selected) { verified = { snapshot: result, selected, created: now() }; },
                  planned(representation) { change = representation; },
                });
                receipt = receiptFor(result, generation, change, verified?.snapshot);
                retain = receipt.cleanup === 'ownership-uncertain' || receipt.cleanup === 'unlink-failed'
                  || receipt.closeUnconfirmed === true;
                if (retain) quarantineEditors();
                if (binding === writer) {
                  if (receipt.code === 'ROOT_CHANGED' || receipt.rootChanged) invalidateWorkspace('root-changed');
                  else if (receipt.status === 'replaced-unverified' || receipt.status === 'indeterminate'
                    || receipt.code === 'STALE_REVISION' || receipt.code === 'TARGET_CHANGED' || receipt.code === 'UNSUPPORTED_VERSION'
                    || receipt.code === 'CURRENT_WORKSPACE_INVALID' || receipt.code === 'SOURCE_CHANGED'
                    || receipt.code === 'STAGE_IDENTITY_UNCERTAIN') invalidateWorkspace('needs-refresh');
                  else if (receipt.code === 'SELECTED_BYTES_CHANGED') invalidate(editor);
                }
              }
            } finally {
              ownership = await lease.release(retain || receipt === undefined);
              if (ownership !== 'released') {
                quarantine();
                quarantineEditors();
              }
            }
            if (ownership === 'released' && binding === writer && verified !== undefined && receipt !== undefined) {
              invalidate(editor);
              if (!editor.closed && !quarantined) {
                const base = makeBase(verified.snapshot.revision, verified.selected, verified.created);
                candidate = { operation: receipt.operation, snapshot: verified.snapshot };
                editor.pending = { base, operation: receipt.operation, generation };
              }
            }
            return publish(Object.freeze({
              ...receipt, ownership,
              ...(receipt.cancellationRequestedAfterDispatch !== undefined && {
                cancellationRequestedAfterDispatch: receipt.cancellationRequestedAfterDispatch || operationSignal.aborted,
              }),
            }));
          } finally {
            clearTimeout(timer);
            reserved = false;
          }
        });
        return { status: 'settled' as const, receipt: coordinated.status === 'settled'
          ? coordinated.value : publish(rejectedSave(generation, coordinated.code)) };
      } catch (error) {
        const code = error instanceof EditorPreconditionFailure ? error.code : 'INTERNAL_ERROR';
        return { status: 'settled' as const, receipt: publish(rejectedSave(generation, code)) };
      } finally {
        releaseSubmission(editor);
        releaseClosed(session, editor);
      }
    },

    async acknowledge(session: EditorSession, operation: object) {
      const editor = editors.get(session);
      const pending = editor?.pending;
      const accepted = candidate;
      if (editor === undefined || pending === undefined || pending.operation !== operation || quarantined
        || accepted?.operation !== operation || binding?.recoveryRequired() || workspaceState !== 'ready' || !reserve()) {
        if (editor !== undefined && pending?.operation === operation) invalidate(editor);
        return { status: 'unavailable' as const };
      }
      try {
        await verifyRoot(requireAnchor(editor.root), undefined);
        if (editor.pending !== pending || candidate !== accepted || workspaceState !== 'ready'
          || quarantined || binding?.recoveryRequired()) return { status: 'unavailable' as const };
        if (elapsed(now(), pending.base.created, editBaseLifetime)) return { status: 'expired' as const };
        snapshot = accepted.snapshot;
        editor.base = pending.base;
        if (editor.draft?.generation === pending.generation) editor.saved = pending.generation;
        else if (editor.draft !== undefined) editor.review = true;
        return { status: 'acknowledged' as const, editBase: pending.base.token, revision: pending.base.revision, snapshot };
      } catch (error) {
        if (root === editor.root && !editor.closed && error instanceof StorageFailure && isRootChange(error.diagnostic)) {
          invalidateWorkspace('root-changed');
        }
        return { status: 'unavailable' as const };
      } finally {
        if (candidate === accepted) candidate = undefined;
        if (editor.pending === pending) editor.pending = undefined;
        reserved = false;
      }
    },

    receipts(): readonly Receipt[] {
      trimHistory();
      return history.map(({ receipt }) => receipt);
    },
  };
}

export function createWorkspaceEditors(): ReturnType<typeof createEditorManager> {
  return createEditorManager(() => performance.now(), replacementPrimitives);
}

export const workspaceEditors = createWorkspaceEditors();

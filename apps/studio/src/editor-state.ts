import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftCheck, EditingOverview, EditorOpening, SaveReceipt } from '@api-scenario-studio/control-server';
import { describe, opaqueId } from './client.js';
import type { DefinitionTarget, StudioClient } from './client.js';
import type { DesktopDeparture } from './desktop.js';
import type { DraftSource } from './draft-source.js';
import { editText } from './edit-text.js';

type Submission = { readonly attempt: string; readonly text: string; readonly generation: number };
type EditorState = EditorOpening & DraftSource & {
  readonly target: DefinitionTarget;
  readonly saved: string;
  readonly generation: number;
  readonly check?: DraftCheck | undefined;
  readonly notice?: string | undefined;
  readonly operation?: 'validating' | 'saving' | 'reviewing' | undefined;
  readonly submission?: Submission | undefined;
  readonly saveUncertain?: boolean | undefined;
  readonly conflict?: boolean | undefined;
  readonly current?: { readonly revision: string; readonly text: string; readonly opened: boolean } | undefined;
  readonly previous?: DraftSource | undefined;
  readonly selectedChild?: string | undefined;
};

const reviewCodes = new Set([
  'STALE_REVISION',
  'SELECTED_BYTES_CHANGED',
  'EDIT_BASE_EXPIRED',
  'TARGET_CHANGED',
  'WORKSPACE_CHANGED',
  'WORKSPACE_VERSION',
  'ROOT_CHANGED',
  'RECONCILIATION_REQUIRED',
  'ATTEMPT_CAPACITY',
]);

function hasDraft(draft: EditorState | undefined) {
  return draft !== undefined && (draft.text !== draft.saved || draft.previous !== undefined || draft.submission !== undefined);
}

export function useEditor(client: StudioClient | undefined, updateWorkspace: (workspace: EditingOverview) => void) {
  const [draft, setDraft] = useState<EditorState>();
  const latest = useRef<EditorState>(undefined);
  const [kernel, setKernel] = useState<{ busy: boolean; issue?: string; readOnly?: boolean }>({ busy: false });
  const opening = useRef(false);
  const [activated, setActivated] = useState(false);
  const dirty = hasDraft(draft);
  useEffect(() => {
    if (!dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  const departure = useCallback((): DesktopDeparture => {
    const active = latest.current;
    if (active?.operation === 'saving' || (active?.operation === 'reviewing' && active.submission !== undefined)) return 'saving';
    if (active?.submission !== undefined || active?.saveUncertain === true) return 'uncertain';
    return hasDraft(active) ? 'draft' : 'clean';
  }, []);

  function apply(next: EditorState | undefined) {
    latest.current = next;
    setDraft(next);
  }
  function revise(id: string, changes: Partial<EditorState>) {
    if (latest.current?.editorId === id) apply({ ...latest.current, ...changes });
  }
  function change(source: DraftSource) {
    const active = latest.current;
    if (active === undefined || active.text === source.text) return;
    apply({ ...active, text: source.text, fieldRanges: source.fieldRanges, generation: active.generation + 1, check: undefined });
  }
  function updateOverview() {
    if (client !== undefined) void client.workspace().then(updateWorkspace).catch(() => undefined);
  }
  function selectChild(selectedChild: string) {
    const active = latest.current;
    if (active !== undefined) revise(active.editorId, { selectedChild });
  }

  async function begin(target: DefinitionTarget, revision: string, activate: boolean) {
    if (client === undefined || opening.current || latest.current !== undefined) return;
    opening.current = true;
    setKernel({ busy: true });
    try {
      const base = await client.openEditor(target, revision, activate);
      setActivated(true);
      apply({ ...base, target, saved: base.text, generation: 0 });
      setKernel({ busy: false });
    }
    catch (error) {
      const failure = describe(error);
      setKernel({ busy: false, issue: failure.message, readOnly: failure.code === 'EDIT_SIZE_LIMIT' });
      if (reviewCodes.has(failure.code ?? '')) updateOverview();
    }
    finally { opening.current = false; }
  }
  function discard() {
    const active = latest.current;
    if (active?.operation !== undefined) return false;
    if (client !== undefined && active !== undefined) client.closeEditor(active.editorId).catch(() => undefined);
    apply(undefined);
    setKernel({ busy: false });
    return true;
  }
  async function validate() {
    const active = latest.current;
    if (client === undefined || active === undefined || active.operation !== undefined) return;
    revise(active.editorId, { operation: 'validating', notice: undefined });
    try {
      const result = await client.validateDraft(active, active.text);
      if (latest.current?.generation === active.generation) revise(active.editorId, { check: result });
    }
    catch (error) {
      const failure = describe(error);
      if (latest.current?.generation === active.generation) revise(active.editorId, {
        notice: failure.message,
        ...(reviewCodes.has(failure.code ?? '') && { conflict: true, current: undefined }),
      });
      if (reviewCodes.has(failure.code ?? '')) updateOverview();
    }
    finally { revise(active.editorId, { operation: undefined }); }
  }
  function acknowledge(active: EditorState, result: SaveReceipt, sent: Submission) {
    if (result.status === 'saved' || result.status === 'unchanged') {
      revise(active.editorId, {
        submission: undefined,
        saveUncertain: undefined,
        ...(!active.conflict && {
          saved: sent.text,
          revision: result.revision,
          current: undefined,
          previous: undefined,
        }),
        notice: result.warnings.length > 0 ? editText.savedWarning
          : result.status === 'saved' ? editText.saved : editText.unchanged,
      });
      updateOverview();
    }
    else if (result.status === 'rejected' || result.status === 'uncertain') {
      revise(active.editorId, {
        submission: undefined,
        saveUncertain: result.status === 'uncertain',
        conflict: result.status === 'uncertain' || reviewCodes.has(result.error.code),
        current: undefined,
        notice: result.error.message,
      });
      updateOverview();
    }
    else revise(active.editorId, { notice: editText.pending });
  }
  async function save() {
    const active = latest.current;
    if (client === undefined || active === undefined || active.operation !== undefined || active.conflict || active.submission !== undefined) return;
    const sent = { attempt: opaqueId(), text: active.text, generation: active.generation };
    revise(active.editorId, { operation: 'saving', submission: sent, notice: undefined, check: undefined });
    try {
      acknowledge(active, await client.saveDraft(active.target, active, sent.attempt, sent.text), sent);
    }
    catch (error) {
      const failure = describe(error);
      if (failure.code === undefined || failure.code === 'SAVE_OUTCOME_UNCERTAIN') {
        revise(active.editorId, { notice: editText.unknown });
        updateOverview();
      }
      else {
        revise(active.editorId, {
          notice: failure.message,
          submission: undefined,
          conflict: reviewCodes.has(failure.code),
          current: undefined,
          check: latest.current?.generation !== sent.generation || (failure.diagnostics.length === 0 && !failure.truncated) ? undefined : {
            status: 'invalid',
            diagnostics: failure.diagnostics,
            truncated: failure.truncated,
          },
        });
        if (reviewCodes.has(failure.code)) updateOverview();
      }
    }
    finally { revise(active.editorId, { operation: undefined }); }
  }
  async function receipt() {
    const active = latest.current;
    if (client === undefined || active?.submission === undefined || active.operation !== undefined) return;
    revise(active.editorId, { operation: 'reviewing' });
    try {
      acknowledge(active, await client.receipt(active.editorId, active.submission.attempt), active.submission);
    }
    catch (error) {
      const failure = describe(error);
      const missing = failure.code === 'ATTEMPT_NOT_FOUND' || failure.code === 'EDITOR_NOT_FOUND';
      revise(active.editorId, {
        notice: missing ? editText.unknownReview : editText.unknown,
        ...(missing && { conflict: true }),
      });
    }
    finally { revise(active.editorId, { operation: undefined }); }
  }
  async function review() {
    const active = latest.current;
    if (client === undefined || active === undefined || active.operation !== undefined) return;
    revise(active.editorId, { operation: 'reviewing', conflict: true, current: undefined });
    try {
      const refreshed = await client.refresh();
      updateWorkspace(refreshed);
      const current = await client.definitionSource(active.target);
      if (refreshed.freshness !== 'verified' || current.revision !== refreshed.revision) {
        revise(active.editorId, { notice: editText.reviewUnavailable });
      }
      else revise(active.editorId, { current: { ...current, opened: false }, notice: editText.reviewed });
    }
    catch (error) { revise(active.editorId, { notice: describe(error).message }); updateOverview(); }
    finally { revise(active.editorId, { operation: undefined }); }
  }
  async function reopen() {
    const active = latest.current;
    if (client === undefined || active?.current === undefined || active.current.opened || active.operation !== undefined) return;
    const connected = client;
    revise(active.editorId, { operation: 'reviewing', current: undefined });
    try {
      let base: EditorOpening;
      try { base = await connected.openEditor(active.target, active.current.revision, false); }
      catch (error) {
        if (describe(error).code !== 'STALE_REVISION') throw error;
        const refreshed = await connected.refresh();
        updateWorkspace(refreshed);
        base = await connected.openEditor(active.target, refreshed.revision, false);
      }
      const local = latest.current ?? active;
      apply({
        ...base,
        target: active.target,
        saved: base.text,
        text: local.text,
        fieldRanges: local.fieldRanges,
        selectedChild: local.selectedChild,
        saveUncertain: local.saveUncertain === true || local.submission !== undefined,
        generation: local.generation + 1,
        conflict: true,
        current: { text: base.text, revision: base.revision, opened: true },
        notice: editText.reopened,
      });
      void connected.closeEditor(active.editorId).catch(() => undefined);
    }
    catch (error) {
      revise(active.editorId, { notice: describe(error).message });
      updateOverview();
    }
    finally { revise(active.editorId, { operation: undefined }); }
  }

  function acceptBase(retainDraft: boolean) {
    const active = latest.current;
    if (active?.current?.opened !== true || active.operation !== undefined) return;
    apply({
      ...active,
      conflict: false,
      saveUncertain: undefined,
      check: undefined,
      generation: active.generation + 1,
      ...(retainDraft ? { current: undefined, notice: editText.retained } : {
        current: undefined,
        text: active.current.text,
        fieldRanges: undefined,
        previous: { text: active.text, fieldRanges: active.fieldRanges },
        notice: editText.reapplyReady,
      }),
    });
  }

  return { draft, dirty, departure, kernel, activated, begin, change, selectChild, discard, validate, save, receipt, review, reopen, acceptBase };
}

export type StudioEditor = ReturnType<typeof useEditor>;

import { useEffect, useRef, useState } from 'react';
import type { DraftCheck, EditingOverview, EditorOpening, SaveReceipt } from '@api-scenario-studio/control-server';
import { describe, opaqueId } from './client.js';
import type { DefinitionTarget, StudioClient } from './client.js';
import { editText } from './edit-text.js';

type Submission = { readonly attempt: string; readonly text: string; readonly generation: number };
type EditorState = EditorOpening & {
  readonly target: DefinitionTarget;
  readonly saved: string;
  readonly generation: number;
  readonly check?: DraftCheck | undefined;
  readonly notice?: string | undefined;
  readonly operation?: 'validating' | 'saving' | 'reviewing' | undefined;
  readonly submission?: Submission | undefined;
  readonly conflict?: boolean | undefined;
  readonly current?: string | undefined;
};

const reviewCodes = new Set([
  'STALE_REVISION',
  'SELECTED_BYTES_CHANGED',
  'EDIT_BASE_EXPIRED',
  'TARGET_CHANGED',
  'WORKSPACE_CHANGED',
  'ROOT_CHANGED',
  'RECONCILIATION_REQUIRED',
  'ATTEMPT_CAPACITY',
]);

export function useEditor(client: StudioClient | undefined, updateWorkspace: (workspace: EditingOverview) => void) {
  const [draft, setDraft] = useState<EditorState>();
  const latest = useRef<EditorState>(undefined);
  const [kernel, setKernel] = useState<{ busy: boolean; issue?: string; readOnly?: boolean }>({ busy: false });
  const opening = useRef(false);
  const [activated, setActivated] = useState(false);
  const dirty = draft !== undefined && (draft.text !== draft.saved || draft.submission !== undefined);
  useEffect(() => {
    if (!dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  function apply(next: EditorState | undefined) {
    latest.current = next;
    setDraft(next);
  }
  function revise(id: string, changes: Partial<EditorState>) {
    if (latest.current?.editorId === id) apply({ ...latest.current, ...changes });
  }
  function change(text: string) {
    const active = latest.current;
    if (active === undefined || active.text === text) return;
    apply({ ...active, text, generation: active.generation + 1, check: undefined });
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
        ...(reviewCodes.has(failure.code ?? '') && { conflict: true }),
      });
    }
    finally { revise(active.editorId, { operation: undefined }); }
  }
  function acknowledge(active: EditorState, result: SaveReceipt, sent: Submission) {
    if (result.status === 'saved' || result.status === 'unchanged') {
      revise(active.editorId, {
        saved: sent.text,
        revision: result.revision,
        submission: undefined,
        conflict: false,
        current: undefined,
        notice: result.warnings.length > 0 ? editText.savedWarning
          : result.status === 'saved' ? editText.saved : editText.unchanged,
      });
      if (client !== undefined) void client.workspace().then(updateWorkspace).catch(() => undefined);
    }
    else if (result.status === 'rejected' || result.status === 'uncertain') {
      revise(active.editorId, {
        submission: undefined,
        conflict: result.status === 'uncertain' || reviewCodes.has(result.error.code),
        notice: result.error.message,
      });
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
      }
      else {
        revise(active.editorId, {
          notice: failure.message,
          submission: undefined,
          conflict: reviewCodes.has(failure.code),
          check: failure.diagnostics.length === 0 ? undefined : {
            status: 'invalid',
            diagnostics: failure.diagnostics,
            truncated: false,
          },
        });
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
      revise(active.editorId, {
        notice: failure.code === 'ATTEMPT_NOT_FOUND' ? editText.unknownReview : editText.unknown,
        ...(failure.code === 'ATTEMPT_NOT_FOUND' && { conflict: true }),
      });
    }
    finally { revise(active.editorId, { operation: undefined }); }
  }
  async function review() {
    const active = latest.current;
    if (client === undefined || active === undefined || active.operation !== undefined) return;
    revise(active.editorId, { operation: 'reviewing', conflict: true });
    try {
      const refreshed = await client.refresh();
      updateWorkspace(refreshed);
      revise(active.editorId, { current: await client.definitionSource(active.target), notice: editText.reviewed });
    }
    catch (error) { revise(active.editorId, { notice: describe(error).message }); }
    finally { revise(active.editorId, { operation: undefined }); }
  }
  async function reopen(revision: string) {
    const active = latest.current;
    if (client === undefined || active?.current === undefined || active.operation !== undefined) return;
    revise(active.editorId, { operation: 'reviewing' });
    try {
      await client.closeEditor(active.editorId);
      const base = await client.openEditor(active.target, revision, false);
      const text = latest.current?.text ?? active.text;
      apply({ ...base, target: active.target, saved: base.text, text, generation: active.generation + 1, notice: editText.reopened });
    }
    catch (error) { revise(active.editorId, { notice: describe(error).message }); }
    finally { revise(active.editorId, { operation: undefined }); }
  }

  return { draft, dirty, kernel, activated, begin, change, discard, validate, save, receipt, review, reopen };
}

export type StudioEditor = ReturnType<typeof useEditor>;

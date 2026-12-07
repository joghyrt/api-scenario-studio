import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ControlDiagnostic, EditingOverview } from '@api-scenario-studio/control-server';
import type { DefinitionTarget } from './client.js';
import { describe } from './client.js';
import { DefinitionFields } from './editor-fields.js';
import type { StudioEditor } from './editor-state.js';
import { editText } from './edit-text.js';

export function EditorView({ target, title, workspace, editor, returnToDraft, children }: {
  target: DefinitionTarget;
  title: string;
  workspace: EditingOverview;
  editor: StudioEditor;
  returnToDraft: () => void;
  children?: ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string>();
  const rawDetails = useRef<HTMLDetailsElement>(null);
  const rawDraft = useRef<HTMLTextAreaElement>(null);
  const diagnosticList = useRef<HTMLDivElement>(null);
  const activation = useRef<HTMLDialogElement>(null);
  const draft = editor.draft;
  const invalid = draft?.check?.status === 'invalid';
  useEffect(() => {
    if (invalid) diagnosticList.current?.focus();
  }, [invalid, draft?.check]);
  useEffect(() => {
    if (confirm && activation.current?.open === false) activation.current.showModal();
  }, [confirm]);

  function focusRaw(item?: ControlDiagnostic) {
    if (rawDetails.current !== null) rawDetails.current.open = true;
    const field = rawDraft.current;
    if (field === null) return;
    field.focus();
    if (item?.location?.kind === 'text' && draft !== undefined) {
      const { line, column } = item.location;
      const lines = draft.text.split(/\r\n|\n|\r/u);
      const offset = lines.slice(0, line - 1).reduce((length, part) => length + part.length + 1, column - 1);
      field.setSelectionRange(offset, offset);
    }
    else field.select();
  }
  async function copy() {
    if (draft === undefined) return;
    try {
      await navigator.clipboard.writeText(draft.text);
      setCopied(true);
    }
    catch { focusRaw(); }
  }

  const active = draft?.target.kind === target.kind && draft.target.id === target.id;
  const bytes = active ? new TextEncoder().encode(draft.text).byteLength : 0;
  function perform(action: () => Promise<unknown>) {
    setProblem(undefined);
    action().catch((error: unknown) => setProblem(describe(error).message));
  }
  return <div className="workspace-view edit-view">
    <header className="page-heading">
      <p className="eyebrow">{editText.heading}</p>
      <h1>{title}</h1>
      <code className="muted">{target.id}</code>
    </header>
    <p className="edit-revision">{editText.revision} <code>{workspace.revision}</code></p>
    {children}
    {problem !== undefined && <p role="alert">{problem}</p>}
    {workspace.ownedListeners.filter((listener) => listener.serviceId === target.id && target.kind === 'services')
      .map((listener) => <p className="edit-revision" key={listener.id}>
        {editText.listenerRevision} <code>{listener.revision}</code>
      </p>)}
    {!active ? <div className="panel panel-body edit-stack">
      {draft !== undefined ? <>
        <p>{editText.kept}</p>
        <button className="button" type="button" onClick={returnToDraft}>{editText.returnDraft}</button>
      </> : <>
        {editor.kernel.issue !== undefined && <p role="alert">{editor.kernel.readOnly ? editText.oversize : editor.kernel.issue}</p>}
        <button className="button primary" type="button"
          disabled={editor.kernel.busy || editor.kernel.readOnly === true || workspace.editing !== 'available'}
          onClick={() => editor.activated ? perform(() => editor.begin(target, workspace.revision, false)) : setConfirm(true)}>
          {editor.activated ? editText.open : editText.activate}
        </button>
      </>}
    </div> : <>
      <section className="panel panel-body edit-stack" aria-label={editText.heading}>
        <div className="edit-actions">
          <span className={`pill ${editor.dirty ? 'warning' : 'success'}`}>{editor.dirty ? editText.dirty : editText.clean}</span>
          <button type="button" className="button" disabled={draft.operation !== undefined || bytes > 1024 * 1024}
            onClick={() => perform(editor.validate)}>{editText.validate}</button>
          <button type="button" className="button primary"
            disabled={draft.operation !== undefined || draft.conflict || draft.submission !== undefined || !editor.dirty || bytes > 1024 * 1024}
            onClick={() => perform(editor.save)}>{editText.save}</button>
          <button type="button" className="button" disabled={draft.operation !== undefined}
            onClick={() => { editor.discard(); }}>{editText.discard}</button>
          <button type="button" className="button" onClick={() => perform(copy)}>{editText.copy}</button>
        </div>
        {copied && <p role="status">{editText.copied}</p>}
        {bytes > 1024 * 1024 && <p role="alert">{editText.tooLarge}</p>}
        {draft.notice !== undefined && <p role={draft.conflict || draft.submission !== undefined ? 'alert' : 'status'}>{draft.notice}</p>}
        {draft.check?.status === 'valid' && <p role="status">{editText.valid}</p>}
        {invalid && <div ref={diagnosticList} className="error" tabIndex={-1} aria-label={editText.diagnostics}>
          <h2>{editText.diagnostics}</h2>
          <ul>{draft.check?.diagnostics.map((item, index) => <li key={index}>
            <button type="button" className="button quiet" onClick={() => focusRaw(item)}>
              {item.location?.kind === 'field' ? item.location.pointer || item.source : item.source}
            </button> {item.message}
          </li>)}</ul>
          {draft.check?.truncated === true && <p>{editText.omitted}</p>}
        </div>}
        {(draft.conflict || draft.submission !== undefined) && <div className="edit-actions">
          {draft.submission !== undefined && <button className="button" type="button" disabled={draft.operation !== undefined}
            onClick={() => perform(editor.receipt)}>{editText.receipt}</button>}
          <button className="button" type="button" disabled={draft.operation !== undefined}
            onClick={() => perform(editor.review)}>{editText.review}</button>
        </div>}
        {draft.current !== undefined && <div className="review-grid">
          <section><h2>{editText.current}</h2><pre>{draft.current}</pre></section>
          <section><h2>{editText.draft}</h2><pre>{draft.text}</pre></section>
          <button type="button" className="button" disabled={draft.operation !== undefined || workspace.editing !== 'available'}
            onClick={() => perform(() => editor.reopen(workspace.revision))}>{editText.reopen}</button>
        </div>}
        <DefinitionFields source={draft.text} change={editor.change} services={workspace.services} isService={target.kind === 'services'} />
        <details ref={rawDetails}>
          <summary>{editText.raw}</summary>
          <label className="edit-field">
            <textarea aria-label={editText.raw} ref={rawDraft} rows={14} spellCheck={false} value={draft.text}
              onChange={(event) => editor.change(event.currentTarget.value)} />
          </label>
        </details>
      </section>
    </>}
    {confirm && <dialog ref={activation} className="edit-dialog" onClose={() => setConfirm(false)}>
      <h2>{editText.activationTitle}</h2>
      <p>{editText.activationFolder}</p><p>{editText.activationWindows}</p><p>{editText.activationExcluded}</p>
      <p>{editText.activationChecks}</p>
      <div className="edit-actions">
        <button type="button" className="button primary" onClick={() => {
          setConfirm(false);
          perform(() => editor.begin(target, workspace.revision, true));
        }}>{editText.activate}</button>
        <button type="button" className="button" onClick={() => setConfirm(false)}>{editText.cancel}</button>
      </div>
    </dialog>}
  </div>;
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { EditingOverview, ServiceSummary, WorkspaceOverview } from '@api-scenario-studio/control-server';
import { connect, describe, launchToken } from './client.js';
import type { DefinitionTarget, StudioClient, StudioError } from './client.js';
import { useEditor } from './editor-state.js';
import { EditorView } from './editor-view.js';
import { editText } from './edit-text.js';
import { useRuns } from './run-state.js';
import { describeRun, RunForm, RunsView, SavedSteps } from './run-view.js';
import { runText } from './run-text.js';
import { ServiceView } from './service.js';
import { text } from './text.js';
import { desktop, DesktopLauncher, DesktopLicenses, useDesktopSettings } from './desktop.js';
import './studio.css';

type View = { kind: 'overview' | 'services' | 'scenarios' | 'runs' } | { kind: 'service' | 'scenario'; id: string }
  | { kind: 'edit'; target: DefinitionTarget };
const token = launchToken();
const root = document.getElementById('root');
if (root === null) throw new Error('Studio root is missing.');

function BrandMark() {
  return <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <rect x="3" y="4" width="9" height="9" rx="2" />
    <rect x="16" y="15" width="9" height="9" rx="2" />
    <path d="M12 8.5h8.5V15M17 11.5l3.5 3.5 3.5-3.5" />
  </svg>;
}

function WorkspaceView({ workspace, view, open }: {
  workspace: WorkspaceOverview;
  view: 'overview' | 'services';
  open: (id: string) => void;
}) {
  return <>
    <div className="page-heading">
      <p className="eyebrow">{text.workspace}</p>
      <h1>{view === 'overview' ? workspace.manifest.name : text.services}</h1>
      <p className="muted">{workspace.manifest.id}</p>
    </div>
    {view === 'overview' && <>
      <dl className="metrics">
        <div><dt>{text.services}</dt><dd>{workspace.services.length}</dd></div>
        <div><dt>{text.scenarios}</dt><dd>{workspace.scenarios.length}</dd></div>
        <div><dt>{text.fixtures}</dt><dd>{workspace.fixtureCount}</dd></div>
      </dl>
      <dl className="metadata panel">
        <div><dt>{text.schema}</dt><dd>v{workspace.manifest.schemaVersion}</dd></div>
        <div><dt>{text.revision}</dt><dd><code>{workspace.revision}</code></dd></div>
      </dl>
    </>}
    <section className="panel" aria-label={text.services}>
      <h2 className="panel-heading">{text.services}</h2>
      {workspace.services.length === 0 && <p className="panel-body muted">{text.empty}</p>}
      <ul className="collection">
        {workspace.services.map((service) => <li key={service.id}>
          <button className="service-link" type="button" onClick={() => open(service.id)}>
            <span><strong>{service.name}</strong><code>{service.id}</code></span>
            <span className="subtle">{service.ruleCount} {text.rules.toLowerCase()} <span aria-hidden="true">→</span></span>
          </button>
        </li>)}
      </ul>
    </section>
  </>;
}

function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const [view, setView] = useState<View>({ kind: 'overview' });
  const [client, setClient] = useState<StudioClient>();
  const [workspace, setWorkspace] = useState<EditingOverview>();
  const [problem, setProblem] = useState<StudioError>();
  const [refreshProblem, setRefreshProblem] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [leaveFor, setLeaveFor] = useState<View>();
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLElement>(null);
  const editor = useEditor(client, setWorkspace);
  const runs = useRuns(client);
  const settings = useDesktopSettings();
  const appearance = desktop === undefined || settings.theme === 'system' ? theme : settings.theme;
  const desktopHome = desktop !== undefined && token === null;

  useEffect(() => { document.documentElement.dataset.theme = appearance; }, [appearance]);
  useLayoutEffect(() => desktop?.onDeparture(editor.departure), [editor.departure]);
  useEffect(() => {
    if (desktop === undefined) return;
    const preference = window.matchMedia('(prefers-color-scheme: light)');
    const update = () => setTheme(preference.matches ? 'light' : 'dark');
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (leaveFor !== undefined && leaveDialog.current?.open === false) leaveDialog.current.showModal();
  }, [leaveFor]);
  function load(active: StudioClient) {
    setProblem(undefined);
    setWorkspace(undefined);
    active.workspace().then((value) => {
      setWorkspace(value);
      setDisconnected(false);
    }).catch((error: unknown) => setProblem(describe(error)));
  }
  useEffect(() => {
    if (token === null) return;
    connect(token).then((active) => {
      setClient(active);
      load(active);
    }).catch((error: unknown) => setProblem(describe(error)));
  }, []);

  function navigate(next: View) {
    if (view.kind === 'edit') {
      if (editor.dirty) {
        setLeaveFor(next);
        return;
      }
      if (!editor.discard()) return;
    }
    show(next);
  }
  function show(next: View) {
    setLeaveFor(undefined);
    setView(next);
    main.current?.focus();
  }
  function edit(target: DefinitionTarget) { navigate({ kind: 'edit', target }); }

  function refreshWorkspace(active: StudioClient, reconcile = false) {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshProblem(undefined);
    void (reconcile ? active.refresh() : active.workspace()).then((value) => {
      setWorkspace(value);
      setProblem(undefined);
      setDisconnected(false);
    }).catch((error: unknown) => {
      const failure = describe(error);
      setRefreshProblem(failure.message);
      setDisconnected(failure.message === text.disconnected);
      if (reconcile) void active.workspace().then(setWorkspace).catch(() => undefined);
    }).finally(() => setRefreshing(false));
  }

  function open(id: string) { navigate({ kind: 'service', id }); }
  function openRuns() { show({ kind: 'runs' }); }
  const scenarioId = view.kind === 'scenario' ? view.id
    : view.kind === 'edit' && view.target.kind === 'scenarios' ? view.target.id : undefined;
  const scenario = workspace?.scenarios.find(({ id }) => id === scenarioId);
  const services: readonly ServiceSummary[] = workspace?.services ?? [];
  const session = token === null || disconnected || problem?.message === text.disconnected ? text.offline
    : problem !== undefined ? text.connectionError : workspace === undefined ? text.connecting : text.local;

  return <>
    <a className="skip" href="#workspace-main">{text.skip}</a>
    <header className="topbar">
      <div className="brand"><BrandMark /><span>{text.title}</span></div>
      {workspace !== undefined && <span className="breadcrumbs">{workspace.manifest.name}</span>}
      {!desktopHome && <span className={`pill local ${session === text.local ? 'success' : ''}`} role="status">{session}</span>}
      {desktop === undefined
        ? <button className="button theme" type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          <span aria-hidden="true">{theme === 'dark' ? '☼' : '◐'}</span> {theme === 'dark' ? text.light : text.dark}
        </button>
        : <button className="button theme" type="button" onClick={() => settings.settings.current?.showModal()}>{text.desktop.settings}</button>}
    </header>
    <div className={desktopHome ? 'shell desktop-home' : 'shell'}>
      {!desktopHome && <aside className="sidebar">
        <div className="sidebar-workspace">
          <p className="eyebrow">{text.workspace}</p>
          <strong>{workspace?.manifest.name ?? text.title}</strong>
        </div>
        <nav aria-label={text.workspace}>
          <button type="button" className="nav-item" aria-current={view.kind === 'overview' ? 'page' : undefined}
            onClick={() => navigate({ kind: 'overview' })}>{text.overview}</button>
          <button type="button" className="nav-item" aria-current={view.kind === 'services' ? 'page' : undefined}
            onClick={() => navigate({ kind: 'services' })}>{text.services}</button>
          <button type="button" className="nav-item" aria-current={view.kind === 'scenarios' ? 'page' : undefined}
            onClick={() => navigate({ kind: 'scenarios' })}>{text.scenarios}</button>
          <button type="button" className="nav-item" aria-current={view.kind === 'runs' ? 'page' : undefined}
            onClick={() => navigate({ kind: 'runs' })}>{runText.runs}</button>
          {editor.draft !== undefined && view.kind !== 'edit' &&
            <button type="button" className="nav-item" onClick={() => {
              if (editor.draft !== undefined) edit(editor.draft.target);
            }}>{editText.returnDraft}</button>}
          {services.length > 0 && <p className="eyebrow nav-label">{text.services}</p>}
          {services.map((service) => <button key={service.id} type="button" className="nav-item service-nav"
            aria-current={view.kind === 'service' && view.id === service.id ? 'page' : undefined}
            onClick={() => open(service.id)}><span aria-hidden="true">◇</span>{service.name}</button>)}
        </nav>
        <button type="button" className="button quiet workspace-refresh" disabled={client === undefined || refreshing}
          onClick={() => { if (client !== undefined) refreshWorkspace(client, true); }}>{editText.refresh}</button>
        {desktop === undefined
          ? <a className="licenses muted" href="/third-party-licenses.txt" target="_blank" rel="noopener noreferrer">{text.licenses}</a>
          : <DesktopLicenses />}
      </aside>}
      <main id="workspace-main" tabIndex={-1} ref={main}>
        {desktop !== undefined && <dialog ref={settings.settings} className="edit-dialog" aria-label={text.desktop.settings}>
          <h2>{text.desktop.settings}</h2>
          <label>
            {text.desktop.appearance}
            <select value={settings.theme} onChange={(event) => {
              const { value } = event.currentTarget;
              if (value === 'system' || value === 'light' || value === 'dark') settings.choose(value);
            }}>
              <option value="system">{text.desktop.system}</option>
              <option value="light">{text.light}</option>
              <option value="dark">{text.dark}</option>
            </select>
          </label>
          <button className="button" type="button" onClick={() => settings.settings.current?.close()}>{text.desktop.done}</button>
        </dialog>}
        {runs.error !== undefined && <p className="state-card" role="alert">{runs.error}</p>}
        {runs.unavailable !== undefined && <p className="state-card" role="status">{runs.unavailable}</p>}
        {runs.unknown && <div className="state-card" role="alert"><p>{runText.unknown}</p>
          <button type="button" className="button" onClick={runs.check}>{runText.check}</button>
        </div>}
        {refreshProblem !== undefined && <p className="state-card" role="alert">{refreshProblem}</p>}
        {workspace !== undefined && workspace.freshness !== 'verified' && <p className="state-card" role="status">
          {workspace.freshness === 'root-changed' ? editText.rootChanged : editText.stale}
        </p>}
        {leaveFor !== undefined && <dialog ref={leaveDialog} className="edit-dialog" aria-label={editText.leave}
          onClose={() => setLeaveFor(undefined)}>
          <h2>{editText.leave}</h2><p>{editText.discardDetail}</p>
          <div className="edit-actions">
            <button type="button" className="button" onClick={() => { leaveDialog.current?.close(); show(leaveFor); }}>{editText.keep}</button>
            <button type="button" className="button" disabled={editor.draft?.operation !== undefined}
              onClick={() => { if (editor.discard()) { leaveDialog.current?.close(); show(leaveFor); } }}>{editText.discard}</button>
            <button type="button" className="button" onClick={() => leaveDialog.current?.close()}>{editText.stay}</button>
          </div>
        </dialog>}
        {token === null ? (desktop === undefined
          ? <div className="state-card"><h1>{text.disconnected}</h1><p>{text.launch}</p></div>
          : <DesktopLauncher />)
          : problem !== undefined ? <div className="state-card" role="alert">
            <h1>{problem.message === text.disconnected ? text.disconnected : text.unavailable}</h1>
            {problem.message !== text.disconnected && <p>{problem.message}</p>}
            <ul>{problem.diagnostics.map(({ source, code, message }, index) =>
              <li key={`${source}-${String(index)}`}><code>{source} · {code}</code> {message}</li>)}</ul>
            {client !== undefined
              ? <button className="button" type="button" onClick={() => load(client)}>{text.retry}</button>
              : <p>{text.launch}</p>}
          </div>
            : workspace === undefined || client === undefined ? <p className="state-card" role="status">{text.loading}</p>
              : view.kind === 'service' ? <ServiceView key={`${view.id}/${workspace.revision}`} id={view.id} client={client}
                onDisconnected={setDisconnected} onEdit={() => edit({ kind: 'services', id: view.id })}
                listenerRevision={workspace.ownedListeners.find(({ serviceId }) => serviceId === view.id)?.revision}
                onListenerChange={() => refreshWorkspace(client)} />
                : view.kind === 'edit' ? <EditorView target={view.target} workspace={workspace} editor={editor}
                  title={workspace[view.target.kind].find(({ id }) => id === view.target.id)?.name ?? view.target.id}
                  returnToDraft={() => { if (editor.draft !== undefined) show({ kind: 'edit', target: editor.draft.target }); }}>
                  {scenario !== undefined && <RunForm key={scenario.id} scenario={scenario} workspace={workspace}
                    dirty={editor.draft?.target.kind === 'scenarios' && editor.draft.target.id === scenario.id && editor.dirty}
                    runs={runs} openRuns={openRuns} />}
                </EditorView>
                  : view.kind === 'runs' ? <RunsView runs={runs} workspace={workspace} client={client} />
                    : view.kind === 'scenario' ? <div className="workspace-view">
                      {scenario === undefined ? <p>{runText.unavailable}</p> : <>
                        <header className="page-heading row">
                          <div><h1>{scenario.name}</h1><code>{scenario.id}</code></div>
                          <button type="button" className="button" onClick={() => edit({ kind: 'scenarios', id: scenario.id })}>
                            {editText.edit}
                          </button>
                        </header>
                        <RunForm key={scenario.id} scenario={scenario} workspace={workspace}
                          dirty={editor.draft?.target.kind === 'scenarios' && editor.draft.target.id === scenario.id && editor.dirty}
                          runs={runs} openRuns={openRuns} />
                        <SavedSteps key={`${scenario.id}-${workspace.revision}`} client={client} scenarioId={scenario.id} revision={workspace.revision} />
                      </>}
                    </div>
                      : view.kind === 'scenarios' ? <div className="workspace-view">
                        <header className="page-heading"><h1>{text.scenarios}</h1></header>
                        <section className="panel" aria-label={text.scenarios}>
                          {workspace.scenarios.length === 0 && <p className="panel-body">{editText.scenariosEmpty}</p>}
                          <ul className="collection">{workspace.scenarios.map((scenario) => {
                            const latest = runs.records.find((run) => run.scenarioId === scenario.id);
                            return <li key={scenario.id}>
                              <button className="service-link" type="button" onClick={() => navigate({ kind: 'scenario', id: scenario.id })}>
                                <span><strong>{scenario.name}</strong><code>{scenario.id}</code></span>
                                <span className="muted">{scenario.stepCount} {editText.stepCount}
                                  {latest !== undefined && <small className="latest-run">{runText.lastRun} · {describeRun(latest)}</small>}
                                </span>
                              </button>
                            </li>;
                          })}</ul>
                        </section>
                      </div>
                        : <div className="workspace-view"><WorkspaceView workspace={workspace} view={view.kind} open={open} />
                          {workspace.ownedListeners.filter((listener) => !workspace.services.some(({ id }) => id === listener.serviceId))
                            .map((listener) => <div key={listener.id} className="listener panel">
                              <strong>{listener.serviceId}</strong><code>{listener.revision}</code>
                              <button type="button" className="button" onClick={() => {
                                void client.stopOwned(listener.id).then(() => refreshWorkspace(client)).catch((error: unknown) =>
                                  setRefreshProblem(describe(error).message));
                              }}>{text.stop}</button>
                            </div>)}
                        </div>}
      </main>
    </div>
  </>;
}

createRoot(root).render(<App />);

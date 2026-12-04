import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ServiceSummary, WorkspaceOverview } from '@api-scenario-studio/control-server';
import { connect, describe, launchToken } from './client.js';
import type { StudioClient, StudioError } from './client.js';
import { ServiceView } from './service.js';
import { text } from './text.js';
import './studio.css';

type View = { kind: 'overview' | 'services' } | { kind: 'service'; id: string };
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
    <p className="scope">{text.scope}</p>
  </>;
}

function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const [view, setView] = useState<View>({ kind: 'overview' });
  const [client, setClient] = useState<StudioClient>();
  const [workspace, setWorkspace] = useState<WorkspaceOverview>();
  const [problem, setProblem] = useState<StudioError>();
  const [disconnected, setDisconnected] = useState(false);
  const main = useRef<HTMLElement>(null);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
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
    setView(next);
    main.current?.focus();
  }

  function open(id: string) { navigate({ kind: 'service', id }); }
  const services: readonly ServiceSummary[] = workspace?.services ?? [];
  const session = token === null || disconnected || problem?.message === text.disconnected ? text.offline
    : problem !== undefined ? text.connectionError : workspace === undefined ? text.connecting : text.local;

  return <>
    <a className="skip" href="#workspace-main">{text.skip}</a>
    <header className="topbar">
      <div className="brand"><BrandMark /><span>{text.title}</span></div>
      {workspace !== undefined && <span className="breadcrumbs">{workspace.manifest.name}</span>}
      <span className={`pill local ${session === text.local ? 'success' : ''}`} role="status">{session}</span>
      <button className="button theme" type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
        <span aria-hidden="true">{theme === 'dark' ? '☼' : '◐'}</span> {theme === 'dark' ? text.light : text.dark}
      </button>
    </header>
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-workspace">
          <p className="eyebrow">{text.workspace}</p>
          <strong>{workspace?.manifest.name ?? text.title}</strong>
          <span className="muted">{text.readOnly}</span>
        </div>
        <nav aria-label={text.workspace}>
          <button type="button" className="nav-item" aria-current={view.kind === 'overview' ? 'page' : undefined}
            onClick={() => navigate({ kind: 'overview' })}>{text.overview}</button>
          <button type="button" className="nav-item" aria-current={view.kind === 'services' ? 'page' : undefined}
            onClick={() => navigate({ kind: 'services' })}>{text.services}</button>
          {services.length > 0 && <p className="eyebrow nav-label">{text.services}</p>}
          {services.map((service) => <button key={service.id} type="button" className="nav-item service-nav"
            aria-current={view.kind === 'service' && view.id === service.id ? 'page' : undefined}
            onClick={() => open(service.id)}><span aria-hidden="true">◇</span>{service.name}</button>)}
        </nav>
        <a className="licenses muted" href="/third-party-licenses.txt" target="_blank" rel="noopener noreferrer">{text.licenses}</a>
      </aside>
      <main id="workspace-main" tabIndex={-1} ref={main}>
        {token === null ? <div className="state-card"><h1>{text.disconnected}</h1><p>{text.launch}</p></div>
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
              : view.kind === 'service' ? <ServiceView key={view.id} id={view.id} client={client}
                onDisconnected={setDisconnected} />
                : <div className="workspace-view"><WorkspaceView workspace={workspace} view={view.kind} open={open} /></div>}
      </main>
    </div>
  </>;
}

createRoot(root).render(<App />);

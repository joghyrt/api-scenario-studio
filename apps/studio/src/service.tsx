import { useEffect, useRef, useState } from 'react';
import type { ProbeResult, ServiceDetails, ServiceRequests } from '@api-scenario-studio/control-server';
import { describe } from './client.js';
import type { StudioClient, StudioError } from './client.js';
import { editText } from './edit-text.js';
import { text } from './text.js';

type RequestRecord = ServiceRequests['requests'][number];

function Inspector({ requests, selected, response, refresh, refreshDisabled, select }: {
  requests: readonly RequestRecord[];
  selected: string | undefined;
  response: ProbeResult | undefined;
  refresh: () => void;
  refreshDisabled: boolean;
  select: (id: string) => void;
}) {
  const record = requests.find(({ correlationId }) => correlationId === selected) ?? requests.at(-1);
  const preview = response?.correlationId === record?.correlationId ? response : undefined;
  return <aside className="inspector" id="request-inspector" tabIndex={-1} aria-label={text.inspector}>
    <div className="inspector-head"><h2>{text.inspector}</h2>
      <button className="button quiet" type="button" onClick={refresh} disabled={refreshDisabled}
        aria-label={text.refresh} title={text.refresh}>↻</button>
    </div>
    {requests.length === 0 && <p className="muted">{text.noRequests}</p>}
    {record !== undefined && <>
      <div className="trace-result">
        <span className={`pill ${record.status !== null && record.status < 400 ? 'success' : 'warning'}`}>
          {record.status === null ? text.closed : `HTTP ${String(record.status)}`}
        </span>
        <strong>{record.method} {record.route}</strong>
      </div>
      <dl className="trace-details">
        <div><dt>{text.matched}</dt><dd><code>{record.matchedRuleId ?? text.noMatch}</code></dd></div>
        {record.noMatchReason !== undefined && <div><dt>{text.result}</dt><dd><code>{record.noMatchReason}</code></dd></div>}
        {record.sequencePosition !== undefined && <div><dt>{text.sequence}</dt><dd>{record.sequencePosition + 1}</dd></div>}
        <div><dt>{text.correlation}</dt><dd><code>{record.correlationId}</code></dd></div>
        <div><dt>{text.elapsed}</dt><dd>{record.durationMs.toFixed(1)} ms</dd></div>
      </dl>
    </>}
    {preview !== undefined && <section>
      <h3>{text.response}</h3>
      <pre aria-label={text.response}>{preview.body}</pre>
    </section>}
    {requests.length > 1 && <ul className="collection trace-list">
      {requests.toReversed().map((entry) => <li key={entry.correlationId}>
        <button type="button" className="trace-row"
          aria-pressed={record?.correlationId === entry.correlationId} onClick={() => select(entry.correlationId)}>
          <strong>{entry.method} {entry.status ?? text.closed}</strong>
          <code>{entry.correlationId}</code>
        </button>
      </li>)}
    </ul>}
  </aside>;
}

export function ServiceView({ id, client, onDisconnected, onEdit, listenerRevision, onListenerChange }: {
  id: string;
  client: StudioClient;
  onDisconnected: (disconnected: boolean) => void;
  onEdit: () => void;
  listenerRevision: string | undefined;
  onListenerChange: () => void;
}) {
  const [detail, setDetail] = useState<ServiceDetails>();
  const [current, setCurrent] = useState<ServiceRequests>();
  const [problem, setProblem] = useState<StudioError>();
  const [pollProblem, setPollProblem] = useState<StudioError>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedRule, setSelectedRule] = useState<string>();
  const [selectedTrace, setSelectedTrace] = useState<string>();
  const [preview, setPreview] = useState<ProbeResult>();
  const [busy, setBusy] = useState(false);
  const [inheritedAction, setInheritedAction] = useState(() => client.pendingServiceAction(id) !== undefined);
  const lifetime = useRef<AbortController>(null);
  const pollRead = useRef<AbortController>(null);
  const action = useRef(false);

  useEffect(() => {
    const abort = new AbortController();
    lifetime.current = abort;
    const settled = () => { if (!abort.signal.aborted) setInheritedAction(false); };
    Promise.resolve(client.pendingServiceAction(id)).then(settled, settled);
    return () => abort.abort();
  }, [client, id]);

  useEffect(() => {
    const abort = new AbortController();
    client.service(id, abort.signal).then((value) => {
      if (abort.signal.aborted) return;
      onDisconnected(false);
      setDetail(value);
    }).catch((error: unknown) => {
      if (abort.signal.aborted) return;
      const failure = describe(error);
      onDisconnected(failure.message === text.disconnected);
      setProblem(failure);
    });
    return () => abort.abort();
  }, [client, id, loadAttempt, onDisconnected]);

  useEffect(() => {
    if (detail === undefined || busy) return;
    const abort = new AbortController();
    pollRead.current = abort;
    let timer: ReturnType<typeof setTimeout>;
    function poll() {
      if (abort.signal.aborted) return;
      client.history(id, abort.signal).then((next) => {
        if (abort.signal.aborted) return;
        acceptHistory(next);
        onDisconnected(false);
        setPollProblem(undefined);
      }).catch((error: unknown) => {
        if (abort.signal.aborted) return;
        const failure = describe(error);
        onDisconnected(failure.message === text.disconnected);
        setPollProblem(failure);
      }).finally(() => {
        if (!abort.signal.aborted) timer = setTimeout(poll, 1_500);
      });
    }
    poll();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [client, id, detail, busy, inheritedAction, onDisconnected]);

  const rule = detail?.definition.rules.find((item) => item.id === selectedRule) ?? detail?.definition.rules[0];
  const listener = current?.listener;
  const history = current?.requests ?? [];
  const transitioning = listener?.state === 'starting' || listener?.state === 'stopping';
  const isRunning = listener?.state === 'running';
  const locked = busy || inheritedAction || transitioning;
  const unavailable = locked || listener === undefined || pollProblem !== undefined;
  const select = (correlationId: string) => setSelectedTrace(correlationId);

  function acceptHistory(next: ServiceRequests, result?: ProbeResult) {
    setCurrent(next);
    const hasRecord = (id: string) => next.listener.state === 'running'
      && next.requests.some(({ correlationId }) => correlationId === id);
    setPreview((previous) => {
      const candidate = result ?? previous;
      return candidate !== undefined && hasRecord(candidate.correlationId) ? candidate : undefined;
    });
    setSelectedTrace((previous) => {
      const candidate = result?.correlationId ?? previous;
      return candidate !== undefined && hasRecord(candidate) ? candidate : undefined;
    });
  }

  function perform(task?: () => Promise<ProbeResult | undefined>) {
    const signal = lifetime.current?.signal;
    if (signal === undefined || signal.aborted || action.current || client.pendingServiceAction(id) !== undefined) return;
    action.current = true;
    pollRead.current?.abort();
    setBusy(true);
    setProblem(undefined);
    let readingHistory = task === undefined;
    const operation = task === undefined ? Promise.resolve(undefined) : task();
    operation.then(async (result) => {
      if (signal.aborted) return;
      readingHistory = true;
      const next = await client.history(id, signal);
      if (signal.aborted) return;
      acceptHistory(next, result);
      onDisconnected(false);
      setPollProblem(undefined);
    }).catch((error: unknown) => {
      if (signal.aborted) return;
      const failure = describe(error);
      onDisconnected(failure.message === text.disconnected);
      if (readingHistory) setPollProblem(failure);
      else setProblem(failure);
    }).finally(() => {
      action.current = false;
      if (!signal.aborted) setBusy(false);
    });
  }

  if (detail === undefined) {
    return <div className="state-card">
      <p role={problem === undefined ? 'status' : 'alert'}>{problem?.message ?? text.loadingService}</p>
      {problem !== undefined && <button className="button" type="button" onClick={() => {
        setProblem(undefined);
        setLoadAttempt((attempt) => attempt + 1);
      }}>{text.retry}</button>}
    </div>;
  }

  return <div className="service-layout">
    <div className="service-content">
      <div className="page-heading row">
        <div><p className="eyebrow">{text.service}</p><h1>{detail.name}</h1><code className="muted">{detail.id}</code></div>
        <div className="edit-actions">
          <button type="button" className="button" onClick={onEdit}>{editText.edit}</button>
          <button className={`button ${isRunning ? '' : 'primary'}`} type="button" disabled={unavailable}
            onClick={() => perform(async () => {
              await client.lifecycle(id, isRunning ? 'stop' : 'start');
              onListenerChange();
              return undefined;
            })}>{isRunning ? text.stop : text.start}</button>
        </div>
      </div>
      <div className="listener panel" role="status">
        <span className={`pill ${isRunning ? 'success' : ''}`}><i aria-hidden="true" />
          {listener === undefined ? text.checkingListener : text[listener.state]}</span>
        <code>{isRunning ? listener.url : detail.definition.listen.port === 0 ? text.automaticPort : detail.definition.listen.port}</code>
        {isRunning && listenerRevision !== undefined &&
          <p className="listener-revision">{editText.listenerRevision} <span className="revision-value">{listenerRevision}</span></p>}
        {(busy || inheritedAction) && <span className="muted">{text.working}</span>}
      </div>
      {(pollProblem ?? problem) !== undefined && <div>
        <p className="error" role="alert">{(pollProblem ?? problem)?.message}</p>
        {pollProblem !== undefined && <button className="button" type="button" disabled={busy || inheritedAction}
          onClick={() => perform()}>{text.retry}</button>}
      </div>}
      {preview !== undefined && <p className="recent-response">
        <span className={`pill ${preview.status < 400 ? 'success' : 'warning'}`}>HTTP {preview.status}</span>
        <a href="#request-inspector">{text.viewRequest}</a>
      </p>}
      <section className="panel endpoints">
        <h2 className="panel-heading">{text.endpoints}<span className="count">{detail.ruleCount}</span></h2>
        {detail.ruleCount === 0 && <p className="panel-body muted">{text.noRules}</p>}
        <ul className="collection">
          {detail.definition.rules.map((entry) => <li key={entry.id}>
            <button type="button" className="rule-row" aria-pressed={rule?.id === entry.id} onClick={() => setSelectedRule(entry.id)}>
              <span className={`method ${entry.match.method === 'GET' ? 'get' : 'other'}`}>{entry.match.method}</span>
              <span className="rule-identity"><code>{entry.match.path}</code><span>{entry.id}</span></span>
              <span className="rule-priority">{entry.enabled === false ? text.disabled : `${text.priority} ${String(entry.priority)}`}</span>
            </button>
          </li>)}
        </ul>
      </section>
      {rule !== undefined && <section className="panel definition">
        <div className="panel-heading row">
          <h2>{text.ruleDefinition}</h2>
          <button className="button primary" type="button"
            disabled={unavailable || !isRunning || !detail.probeRuleIds.includes(rule.id)}
            onClick={() => perform(() => client.probe(id, rule.id))}>{text.run} <span aria-hidden="true">→</span></button>
        </div>
        <div className="panel-body">
          <p className="muted">{text.probeHint}</p>
          <pre>{JSON.stringify(rule, (key, value: unknown) =>
            ['body', 'bodyTemplate', 'headers', 'headerTemplates'].includes(key) ? undefined : value, 2)}</pre>
        </div>
      </section>}
    </div>
    <Inspector requests={history} selected={selectedTrace} response={preview}
      refresh={() => perform()} refreshDisabled={locked} select={select} />
  </div>;
}

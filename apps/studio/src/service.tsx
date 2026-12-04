import { useEffect, useState } from 'react';
import type { ListenerStatus, ProbeResult, ServiceDetails, ServiceRequests } from '@api-scenario-studio/control-server';
import { describe } from './client.js';
import type { StudioClient, StudioError } from './client.js';
import { text } from './text.js';

type RequestRecord = ServiceRequests['requests'][number];

function Inspector({ requests, selected, response, refresh, select }: {
  requests: readonly RequestRecord[];
  selected: string | undefined;
  response: ProbeResult | undefined;
  refresh: () => void;
  select: (id: string) => void;
}) {
  const record = requests.find(({ correlationId }) => correlationId === selected) ?? requests.at(-1);
  const preview = response?.correlationId === record?.correlationId ? response : undefined;
  return <aside className="inspector" id="request-inspector" tabIndex={-1} aria-label={text.inspector}>
    <div className="inspector-head"><h2>{text.inspector}</h2>
      <button className="button quiet" type="button" onClick={refresh} aria-label={text.refresh} title={text.refresh}>↻</button>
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
      {preview.truncated && <p className="muted">{text.truncated}</p>}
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

export function ServiceView({ id, client }: { id: string; client: StudioClient }) {
  const [detail, setDetail] = useState<ServiceDetails>();
  const [listener, setListener] = useState<ListenerStatus>({ state: 'stopped' });
  const [history, setHistory] = useState<readonly RequestRecord[]>([]);
  const [problem, setProblem] = useState<StudioError>();
  const [selectedRule, setSelectedRule] = useState<string>();
  const [selectedTrace, setSelectedTrace] = useState<string>();
  const [preview, setPreview] = useState<ProbeResult>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    client.service(id, abort.signal).then((value) => {
      setDetail(value);
      setListener(value.listener);
    }).catch((error: unknown) => { if (!abort.signal.aborted) setProblem(describe(error)); });
    return () => abort.abort();
  }, [client, id]);

  useEffect(() => {
    if (listener.state !== 'running') return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    function poll() {
      client.history(id, abort.signal).then(({ requests }) => {
        if (abort.signal.aborted) return;
        setHistory(requests);
        timer = setTimeout(poll, 1_500);
      }).catch((error: unknown) => { if (!abort.signal.aborted) setProblem(describe(error)); });
    }
    poll();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [client, id, listener.state]);

  const rule = detail?.definition.rules.find((item) => item.id === selectedRule) ?? detail?.definition.rules[0];
  const isRunning = listener.state === 'running';
  const select = (correlationId: string) => setSelectedTrace(correlationId);

  function perform(task: () => Promise<void>) {
    setBusy(true);
    setProblem(undefined);
    task().catch((error: unknown) => setProblem(describe(error))).finally(() => setBusy(false));
  }

  function refresh() {
    perform(async () => {
      const current = await client.history(id);
      setHistory(current.requests);
      setListener(current.listener);
    });
  }

  if (detail === undefined) {
    return <p className="state-card" role={problem === undefined ? 'status' : 'alert'}>{problem?.message ?? text.loadingService}</p>;
  }

  return <div className="service-layout">
    <div className="service-content">
      <div className="page-heading row">
        <div><p className="eyebrow">{text.service}</p><h1>{detail.name}</h1><code className="muted">{detail.id}</code></div>
        <button className={`button ${isRunning ? '' : 'primary'}`} type="button" disabled={busy}
          onClick={() => perform(async () => {
            const next = await client.lifecycle(id, isRunning ? 'stop' : 'start');
            setListener(next);
            if (next.state !== 'running') {
              setHistory([]);
              setPreview(undefined);
              setSelectedTrace(undefined);
            }
          })}>{isRunning ? text.stop : text.start}</button>
      </div>
      <div className="listener panel" role="status">
        <span className={`pill ${isRunning ? 'success' : ''}`}><i aria-hidden="true" />{text[listener.state]}</span>
        <code>{isRunning ? listener.url : detail.definition.listen.port === 0 ? text.automaticPort : detail.definition.listen.port}</code>
        {busy && <span className="muted">{text.working}</span>}
      </div>
      {problem !== undefined && <p className="error" role="alert">{problem.message}</p>}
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
            disabled={busy || !isRunning || !detail.probeRuleIds.includes(rule.id)}
            onClick={() => perform(async () => {
              const result = await client.probe(id, rule.id);
              const records = await client.history(id);
              setPreview(result);
              setHistory(records.requests);
              select(result.correlationId);
            })}>{text.run} <span aria-hidden="true">→</span></button>
        </div>
        <div className="panel-body">
          <p className="muted">{text.probeHint}</p>
          <pre>{JSON.stringify(rule, null, 2)}</pre>
        </div>
      </section>}
    </div>
    <Inspector requests={history} selected={selectedTrace} response={preview}
      refresh={refresh} select={select} />
  </div>;
}

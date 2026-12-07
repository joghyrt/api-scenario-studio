import { useEffect, useRef, useState } from 'react';
import type {
  EditingOverview,
  OutcomeList,
  RunAssertion,
  RunCapture,
  RunDetail,
  RunStep,
  RunSummary,
  ScenarioDefinitionView,
  SettledRunDetail,
} from '@api-scenario-studio/control-server';
import { describe } from './client.js';
import type { StudioClient } from './client.js';
import type { RunControls } from './run-state.js';
import { runText } from './run-text.js';
import { text } from './text.js';

type Scenario = EditingOverview['scenarios'][number];

export function RunForm({ scenario, workspace, runs, dirty, openRuns }: {
  scenario: Scenario;
  workspace: EditingOverview;
  runs: RunControls;
  dirty: boolean;
  openRuns: () => void;
}) {
  const [seed, setSeed] = useState('');
  const [logicalStart, setTime] = useState('');
  const [invalid, setInvalid] = useState(false);
  return <form className="panel panel-body edit-stack" onSubmit={(event) => {
    event.preventDefault();
    const seedValue = seed === '' ? undefined : Number(seed);
    if (seedValue !== undefined && (!/^\d+$/u.test(seed) || !Number.isInteger(seedValue) || seedValue > 0xffffffff)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    void runs.start({
      input: {
        scenarioId: scenario.id,
        revision: workspace.revision,
        ...(seedValue !== undefined && { seed: seedValue }),
        ...(logicalStart !== '' && { logicalStart }),
      },
    }).then((admitted) => { if (admitted) openRuns(); }).catch(() => undefined);
  }}>
    <dl className="run-facts"><div><dt>{runText.savedRevision}</dt><dd><code>{workspace.revision}</code></dd></div></dl>
    <label className="edit-field">{runText.seed}
      <input inputMode="numeric" value={seed} placeholder={String(workspace.runDefaults.seed ?? 0)}
        onChange={(event) => { setSeed(event.currentTarget.value); setInvalid(false); }} />
    </label>
    <label className="edit-field">{runText.clock}
      <input value={logicalStart} placeholder={workspace.runDefaults.logicalStart ?? '1970-01-01T00:00:00.000Z'}
        onChange={(event) => setTime(event.currentTarget.value)} />
    </label>
    <p className="muted">{runText.clockHint}</p>
    {invalid && <p role="alert">{runText.badSeed}</p>}
    {dirty && <p className="muted">{runText.savedNote}</p>}
    <button className="button primary" type="submit"
      disabled={runs.pending || workspace.freshness !== 'verified'}>{dirty ? runText.saved : runText.run}</button>
  </form>;
}

export function describeRun(run: RunSummary): string {
  if (run.phase !== 'settled') return runText.phase[run.phase];
  if (run.outcome.status === 'infrastructure_error' && run.outcome.code === 'CLEANUP_FAILED') return runText.cleanup;
  return runText.outcome[run.outcome.status];
}

export function SavedSteps({ client, scenarioId, revision }: {
  client: StudioClient;
  scenarioId: string;
  revision: string;
}) {
  const [detail, setDetail] = useState<ScenarioDefinitionView>();
  const [issue, setIssue] = useState<string>();
  useEffect(() => {
    const read = new AbortController();
    void client.scenario(scenarioId, read.signal).then((value) => {
      if (!read.signal.aborted) setDetail(value);
    }).catch((failure: unknown) => {
      if (!read.signal.aborted) setIssue(describe(failure).message);
    });
    return () => read.abort();
  }, [client, scenarioId, revision]);
  return <section className="panel" aria-label={runText.savedSteps}>
    <h2 className="panel-heading">{runText.savedSteps}</h2>
    {issue !== undefined ? <p role="alert" className="panel-body">{issue}</p>
      : detail === undefined ? <p className="panel-body">{text.loading}</p>
        : <ol className="saved-step-list">
          {detail.definition.steps.map(({ id, request }) => <li key={id}>
            <strong>{id}</strong> <code>{request.method} {request.path ?? runText.template}</code>
            <span className="muted">{request.serviceId}</span>
          </li>)}
        </ol>}
  </section>;
}

function elapsed(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function counts(outcomes: { readonly passed: number; readonly evaluated: number } | undefined): string {
  return outcomes === undefined ? runText.unavailable : `${String(outcomes.passed)} / ${String(outcomes.evaluated)}`;
}

function list<T extends RunAssertion | RunCapture>(label: string, value: OutcomeList<T> | undefined) {
  if (value === undefined) return <p>{label} · {runText.unavailable}</p>;
  return <div>
    <strong>{label} · {counts(value)}</strong>
    {value.firstFailure !== undefined && <p>{runText.firstFailure} {value.firstFailure.index} · {value.firstFailure.code}</p>}
    {value.omitted > 0 && <p>{value.omitted} {runText.omitted}</p>}
    <ul>{value.items.map((item) => <li key={item.index}>
      {item.index} · {item.status === 'passed' ? runText.outcome.passed : item.code}
    </li>)}</ul>
  </div>;
}

function StepInspector({ item }: { item: RunStep }) {
  const decision = 'decision' in item ? item.decision : undefined;
  const diagnostic = 'templateDiagnostic' in item ? item.templateDiagnostic
    : decision?.kind === 'engine_error' ? decision.templateDiagnostic : undefined;
  const hasCaptures = 'captures' in item && item.captures !== undefined;
  return <section className="panel panel-body edit-stack" aria-label={runText.decision}>
    <h3>{item.stepId}</h3>
    <dl className="run-facts">
      <div><dt>{runText.stepOutcome}</dt><dd>{runText.outcome[item.status]} {'code' in item && <code>{item.code}</code>}</dd></div>
      <div><dt>{runText.decision}</dt><dd>{decision?.kind ?? runText.unavailable}</dd></div>
      {decision !== undefined && <div><dt>{text.correlation}</dt><dd><code>{decision.correlationId}</code></dd></div>}
      {decision !== undefined && 'matchedRuleId' in decision && decision.matchedRuleId !== undefined &&
        <div><dt>{text.matched}</dt><dd><code>{decision.matchedRuleId}</code></dd></div>}
      {decision?.kind === 'matched' && decision.sequencePosition !== undefined &&
        <div><dt>{text.sequence}</dt><dd>{decision.sequencePosition}</dd></div>}
      {decision?.kind === 'no_match' && <div><dt>{text.noMatch}</dt><dd><code>{decision.reason}</code></dd></div>}
      {decision?.kind === 'matched' && decision.configuredEffectCounts !== undefined &&
        <div><dt>{runText.configured}</dt><dd>{Object.entries(decision.configuredEffectCounts)
          .map(([op, count]) => `${op} ${String(count)}`).join(', ') || '0'}</dd></div>}
      {hasCaptures && <div><dt>{runText.captureStaged}</dt><dd>{counts(item.captures)} ·
        {item.captureBatch === 'committed' ? runText.batchCommitted : runText.batchNotCommitted}</dd></div>}
      {diagnostic !== undefined && <div>
        <dt>{diagnostic.category === 'HTTP_ADMISSION' ? runText.participating : runText.template}</dt>
        <dd><code>{diagnostic.category}</code> · {diagnostic.location.field}
          {diagnostic.location.component !== undefined && `.${diagnostic.location.component}[${String(diagnostic.location.index)}]`}</dd>
      </div>}
    </dl>
    <details>
      <summary>{runText.details}</summary>
      {list(runText.assertions, 'assertions' in item ? item.assertions : undefined)}
      {list(runText.captureStaged, hasCaptures ? item.captures : undefined)}
    </details>
  </section>;
}

function Result({ run, workspace, runs }: { run: SettledRunDetail; workspace: EditingOverview; runs: RunControls }) {
  const [step, setStep] = useState<string>();
  const [copied, setCopied] = useState(false);
  const fingerprint = useRef<HTMLElement>(null);
  const { replay, outcome } = run;
  const currentStep = run.steps.find(({ stepId }) => stepId === step) ?? run.steps[0];
  const mismatch = workspace.revision !== run.revision;
  function copy(value: string) {
    void navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => {
      const code = fingerprint.current;
      if (code === null) return;
      const range = document.createRange();
      range.selectNodeContents(code);
      code.focus();
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  }
  return <>
    <section className="panel panel-body edit-stack">
      <h2>{runText.timeline}</h2>
      {'code' in outcome && <p><code>{outcome.code}</code>
        {'originalOutcome' in outcome && <> · {runText.original} {runText.outcome[outcome.originalOutcome.status]}
          {'code' in outcome.originalOutcome && <code> {outcome.originalOutcome.code}</code>}</>}</p>}
      <div className="run-timeline" role="group" aria-label={runText.timeline}>
        <div className="run-row run-head"><span>{runText.step}</span><span>{runText.observed}</span><span>{runText.assertions}</span></div>
        {run.steps.map((item) => <button key={item.stepId} className="run-row run-step" type="button"
          aria-pressed={currentStep?.stepId === item.stepId} onClick={() => setStep(item.stepId)}>
          <span><strong>{item.stepId}</strong><small>{runText.outcome[item.status]}</small></span>
          <span>{'observedStatus' in item ? item.observedStatus ?? runText.unavailable : runText.unavailable}</span>
          <span>{counts('assertions' in item ? item.assertions : undefined)}</span>
        </button>)}
      </div>
    </section>
    {currentStep !== undefined && <StepInspector item={currentStep} />}
    <section className="panel panel-body edit-stack">
      <h2>{runText.fingerprint}</h2>
      <dl className="run-facts">
        <div><dt>{runText.scenario}</dt><dd><code>{run.scenarioId}</code></dd></div>
        <div><dt>{runText.savedRevision}</dt><dd><code>{run.revision}</code></dd></div>
        <div><dt>{runText.profile}</dt><dd>{replay.profileVersion}</dd></div>
        <div><dt>{runText.execution}</dt><dd>{run.executionVersion}</dd></div>
        <div><dt>{runText.resolvedSeed}</dt><dd>{replay.identity?.seed ?? runText.unavailable}</dd></div>
        <div><dt>{runText.resolvedClock}</dt><dd>{replay.identity?.logicalStart ?? runText.unavailable}</dd></div>
        <div><dt>{runText.eligibility}</dt><dd>{replay.eligible ? runText.eligible : replay.reason}</dd></div>
      </dl>
      {replay.eligible && <>
        <code tabIndex={0} ref={fingerprint}>{replay.fingerprint}</code>
        <div className="edit-actions">
          <button type="button" className="button" onClick={() => copy(replay.fingerprint)}>{runText.copy}</button>
          <button type="button" className="button" disabled={runs.pending || mismatch || workspace.freshness !== 'verified'}
            onClick={() => { runs.start({ repeat: run.id }).catch(() => undefined); }}>{runText.repeat}</button>
        </div>
        {copied && <p role="status">{runText.copied}</p>}
        {mismatch && <p>{runText.repeatStale} <code>{workspace.revision}</code></p>}
      </>}
    </section>
  </>;
}

function settled(detail: RunDetail | undefined): SettledRunDetail | undefined {
  return detail?.phase === 'settled' && 'replay' in detail ? detail : undefined;
}

function comparable(step: RunStep) {
  const decision = 'decision' in step ? step.decision : undefined;
  const metadata = decision === undefined ? undefined : [
    decision.kind,
    'matchedRuleId' in decision ? decision.matchedRuleId : undefined,
    decision.kind === 'matched' ? decision.sequencePosition : undefined,
    decision.kind === 'engine_error' ? decision.code : undefined,
    decision.kind === 'no_match' ? decision.reason : undefined,
  ];
  return [
    step.status,
    'code' in step ? step.code : undefined,
    'observedStatus' in step ? step.observedStatus : undefined,
    metadata,
    'assertions' in step ? step.assertions : undefined,
    'captures' in step ? step.captures : undefined,
    'captureBatch' in step ? step.captureBatch : undefined,
  ];
}

function Compare({ first, second }: { first: SettledRunDetail; second: SettledRunDetail }) {
  const a = first.replay;
  const b = second.replay;
  const left = a.identity;
  const right = b.identity;
  const compatible = left !== undefined && right !== undefined && a.profileVersion === b.profileVersion
    && left.executionVersion === right.executionVersion && left.scenarioId === right.scenarioId && left.revision === right.revision
    && left.seed === right.seed && left.logicalStart === right.logicalStart;
  const differs = compatible && a.eligible && b.eligible && a.fingerprint !== b.fingerprint;
  const outcome = !compatible ? runText.incompatible : !a.eligible || !b.eligible ? runText.observational
    : differs ? runText.different : runText.identical;
  const rows = new Map<string, { first?: RunStep; second?: RunStep }>();
  for (const step of first.steps) rows.set(step.stepId, { first: step });
  for (const step of second.steps) rows.set(step.stepId, { ...rows.get(step.stepId), second: step });
  const changed = [...rows].filter(([, pair]) => pair.first === undefined || pair.second === undefined
    || JSON.stringify(comparable(pair.first)) !== JSON.stringify(comparable(pair.second)));
  const orderChanged = first.steps.length !== second.steps.length
    || first.steps.some((step, index) => step.stepId !== second.steps[index]?.stepId);
  const omitted = [...first.steps, ...second.steps].reduce((count, item) => count
    + ('assertions' in item ? item.assertions.omitted : 0) + ('captures' in item ? item.captures?.omitted ?? 0 : 0), 0);
  return <div className="edit-stack">
    <p role="status">{outcome}</p>
    {orderChanged && <p>{runText.orderChanged}</p>}
    {omitted > 0 && <p>{omitted} {runText.omitted}</p>}
    {differs && changed.length === 0 && !orderChanged && <p>{runText.cannotLocalize}</p>}
    <details>
      <summary>{runText.changed} ({changed.length})</summary>
      <ul>{changed.map(([id, pair]) => <li key={id}><strong>{id}</strong> ·
        {pair.first === undefined ? runText.absent : runText.outcome[pair.first.status]} →
        {pair.second === undefined ? runText.absent : runText.outcome[pair.second.status]}
        <div className="comparison-columns">
          {[pair.first, pair.second].map((step, index) => step === undefined ? null : <StepInspector key={index} item={step} />)}
        </div>
      </li>)}</ul>
    </details>
  </div>;
}

export function RunsView({ runs, client, workspace }: { runs: RunControls; client: StudioClient; workspace: EditingOverview }) {
  const [compare, setCompare] = useState('');
  const [second, setSecond] = useState<SettledRunDetail>();
  const allowed = runs.records.some(({ id, phase }) => id === compare && phase === 'settled');
  const first = settled(runs.detail);
  useEffect(() => {
    if (!allowed || compare === runs.selected) return;
    const read = new AbortController();
    void client.run(compare, read.signal).then((value) => {
      if (!read.signal.aborted) setSecond(settled(value));
    }).catch(() => {
      if (!read.signal.aborted) setSecond(undefined);
    });
    return () => read.abort();
  }, [client, compare, allowed, runs.selected]);
  const selected = runs.selectedSummary ?? runs.detail;
  return <div className="workspace-view runs-view">
    <header className="page-heading"><h1>{runText.runs}</h1></header>
    <div className="runs-layout">
      <section className="panel run-directory" aria-label={runText.runs}>
        {runs.records.length === 0 && <p className="panel-body">{runText.empty}</p>}
        <ul className="collection">{runs.records.map((run) => <li key={run.id}>
          <button type="button" className="service-link run-link" aria-pressed={runs.selected === run.id} onClick={() => runs.select(run.id)}>
            <span><strong>{workspace.scenarios.find(({ id }) => id === run.scenarioId)?.name ?? run.scenarioId}</strong>
              <code>{run.id.slice(0, 8)} · {run.revision.slice(0, 8)}</code></span>
            <span>{describeRun(run)}<small>{elapsed(run.elapsedMs)}</small></span>
          </button>
        </li>)}</ul>
      </section>
      <div className="run-main">
        {runs.expired && <p role="status">{runText.expired}</p>}
        {!runs.expired && (selected === undefined ? <p>{runText.select}</p> : <section className="panel panel-body edit-stack">
          <h2>{runText.result} · {describeRun(selected)}</h2>
          <dl className="run-facts">
            <div><dt>{runText.scenario}</dt><dd>{selected.scenarioId}</dd></div>
            <div><dt>{runText.duration}</dt><dd>{elapsed(selected.elapsedMs)}</dd></div>
          </dl>
          {selected.phase !== 'settled' &&
            <button type="button" className="button" disabled={selected.phase === 'cancelling'}
              onClick={() => { runs.cancel(selected.id).catch(() => undefined); }}>{runText.cancel}</button>}
        </section>)}
        {first !== undefined && <>
          <Result key={first.id} run={first} workspace={workspace} runs={runs} />
          <section className="panel panel-body edit-stack" aria-label={runText.compare}>
            <h2>{runText.compare}</h2>
            <label className="edit-field">{runText.compareWith}
              <select aria-label={runText.compareWith} value={allowed && compare !== first.id ? compare : ''}
                onChange={(event) => { setSecond(undefined); setCompare(event.currentTarget.value); }}>
                <option value="">{runText.noComparison}</option>
                {runs.records.filter(({ id, phase }) => id !== first.id && phase === 'settled').map(({ id, scenarioId }) =>
                  <option value={id} key={id}>{scenarioId} · {id.slice(0, 8)}</option>)}
              </select>
            </label>
            {!allowed && compare !== '' && <p>{runText.expired}</p>}
            {allowed && second?.id === compare && second.id !== first.id && <Compare first={first} second={second} />}
          </section>
        </>}
      </div>
    </div>
  </div>;
}

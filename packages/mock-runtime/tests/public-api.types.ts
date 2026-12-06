import {
  openMockContext, runScenario, SCENARIO_EXECUTION_VERSION, SCENARIO_REPLAY_VERSION, SCENARIO_RESULT_VERSION, startMockListener,
} from '@api-scenario-studio/mock-runtime';
import type {
  MockListener, MockListenerView, NoMatchReason, ReplayIdentity, RequestRecord, RuntimeErrorCode, ScenarioResult,
  ScenarioRunOptions, ScenarioTerminal, TemplateDiagnostic, TemplateLocation,
} from '@api-scenario-studio/mock-runtime';
import type { WorkspaceSnapshot } from '@api-scenario-studio/storage';

async function serveCatalog(snapshot: WorkspaceSnapshot): Promise<string | undefined> {
  const service = snapshot.getService('catalog');
  if (service === undefined) return undefined;
  const listener: MockListener = await startMockListener(service);
  const url: string = listener.url;
  const reset: boolean = listener.resetSequences();
  const records: readonly RequestRecord[] = listener.recentRequests();
  const reason: NoMatchReason | undefined = records[0]?.noMatchReason;
  await listener.close();
  return reset || reason === 'SEQUENCE_EXHAUSTED' ? url : undefined;
}

declare const snapshot: WorkspaceSnapshot;
const fixtureListener: MockListener = await startMockListener(snapshot, 'catalog');
await fixtureListener.close();
// @ts-expect-error The snapshot overload requires a service identifier.
startMockListener(snapshot);
// @ts-expect-error A lookup may fail and must be checked before passing the selection to the runtime.
startMockListener(snapshot.getService('missing'));

declare const listener: MockListener;
declare const record: RequestRecord;
// @ts-expect-error The recent-record snapshot is read-only.
listener.recentRequests().push(record);
// @ts-expect-error Inspector records are immutable.
record.status = 200;
// @ts-expect-error Request values are not part of the inspector's public contract.
void record.body;

const opened = await openMockContext(snapshot, { serviceIds: ['payments'], signal: new AbortController().signal });
if (opened.status === 'opened') {
  const view: MockListenerView | undefined = opened.context.getListener('payments');
  void view?.recentRequests().dropped;
  void opened.context.reset().status;
  await opened.context.close();
  // @ts-expect-error A listener view does not own its listener lifetime.
  await view?.close();
  // @ts-expect-error A listener view cannot access runtime state.
  void view?.state;
} else {
  void opened.code;
  // @ts-expect-error Failure never exposes a partially initialized context.
  void opened.context;
}

const options: ScenarioRunOptions = {
  signal: new AbortController().signal, seed: 42, logicalStart: '2026-01-01T00:00:00.000Z',
  expectedRevision: snapshot.revision, expectedExecutionVersion: SCENARIO_EXECUTION_VERSION,
};
const run: ScenarioResult = await runScenario(snapshot, 'checkout-recovery', options);
const format: 1 = SCENARIO_RESULT_VERSION;
const profile: 1 = SCENARIO_REPLAY_VERSION;
void (run.formatVersion === format && run.replay.profileVersion === profile);
if (run.replay.eligible) {
  const identity: ReplayIdentity = run.replay.identity;
  const fingerprint: string = run.replay.fingerprint;
  // @ts-expect-error Only the aggregate fingerprint is public.
  void run.replay.stateDigest;
} else {
  void run.replay.reason;
  // @ts-expect-error Observational outcomes carry no fingerprint.
  void run.replay.fingerprint;
}
if (run.status === 'infrastructure_error') {
  const failure: RuntimeErrorCode = run.code;
  void failure;
  if (run.code === 'CLEANUP_FAILED') {
    const original: ScenarioTerminal = run.originalOutcome;
    void original;
  }
}
if (run.status === 'timed_out') {
  const timeout: 'STEP_TIMEOUT' | 'RUN_TIMEOUT' = run.code;
  void timeout;
  // @ts-expect-error Only cleanup failures preserve secondary terminal metadata.
  void run.originalOutcome;
}
if (run.status === 'passed') {
  // @ts-expect-error A passed run does not have a terminal error code.
  void run.code;
}
for (const step of run.steps) {
  if (step.status === 'passed') {
    void step.decision.correlationId;
    void step.observedStatus;
    // @ts-expect-error A step result never exposes the raw response body.
    void step.body;
    // @ts-expect-error A capture outcome never exposes the captured value.
    void step.captures?.[0]?.value;
  }
  if (step.status === 'skipped') {
    // @ts-expect-error A skipped step has no assertions.
    void step.assertions;
  }
  if (step.status === 'request_render_failed' && step.templateDiagnostic !== undefined) {
    const diagnostic: TemplateDiagnostic = step.templateDiagnostic;
    const location: TemplateLocation = diagnostic.location;
    if (location.component === 'query') {
      const field: 'targetTemplate' = location.field;
      const index: number = location.index;
      void (field && index);
    }
    // @ts-expect-error Diagnostics do not expose a lookup pointer.
    void location.pointer;
  }
  if ('decision' in step && step.decision?.kind === 'engine_error') {
    const diagnostic: TemplateDiagnostic | undefined = step.decision.templateDiagnostic;
    void diagnostic?.category;
  }
}
// @ts-expect-error Indexed target locations require a numeric position.
const missingIndex: TemplateLocation = { field: 'targetTemplate', component: 'segment' };
// @ts-expect-error Header occurrences cannot identify a body template.
const wrongComponent: TemplateLocation = { field: 'bodyTemplate', component: 'occurrence', index: 0 };
// @ts-expect-error Header occurrence indexes are numeric.
const stringIndex: TemplateLocation = { field: 'headerTemplates', component: 'occurrence', index: '0' };
// @ts-expect-error Arbitrary errors cannot become public template diagnostic categories.
const unsafeDiagnostic: TemplateDiagnostic = { category: 'PRIVATE_ERROR', location: { field: 'bodyTemplate' } };
// @ts-expect-error Runner input pins the whole admitted Storage snapshot.
void runScenario(snapshot.getScenario('checkout-recovery'), 'checkout-recovery');
// @ts-expect-error CLI text is parsed before the numeric API receives it.
void runScenario(snapshot, 'checkout-recovery', { seed: '42' });
// @ts-expect-error Logical start is a UTC timestamp string.
void runScenario(snapshot, 'checkout-recovery', { logicalStart: new Date() });

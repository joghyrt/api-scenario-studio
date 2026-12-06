import { openMockContext, runScenario, startMockListener } from '@api-scenario-studio/mock-runtime';
import type {
  MockListener, MockListenerView, NoMatchReason, RequestRecord, RuntimeErrorCode, ScenarioResult,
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

const run: ScenarioResult = await runScenario(snapshot, 'checkout-recovery', { signal: new AbortController().signal });
if (run.status === 'infrastructure_error') {
  const failure: RuntimeErrorCode = run.code;
  void failure;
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
  }
  if (step.status === 'skipped') {
    // @ts-expect-error A skipped step has no assertions.
    void step.assertions;
  }
}
// @ts-expect-error Runner input pins the whole admitted Storage snapshot.
void runScenario(snapshot.getScenario('checkout-recovery'), 'checkout-recovery');

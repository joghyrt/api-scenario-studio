import { openMockContext, startMockListener } from '@api-scenario-studio/mock-runtime';
import type { MockListener, MockListenerView, NoMatchReason, RequestRecord } from '@api-scenario-studio/mock-runtime';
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
// @ts-expect-error The public runtime accepts a narrowed service definition, not an entire workspace.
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

import { startMockListener } from '@api-scenario-studio/mock-runtime';
import type { MockListener } from '@api-scenario-studio/mock-runtime';
import type { WorkspaceSnapshot } from '@api-scenario-studio/storage';

async function serveCatalog(snapshot: WorkspaceSnapshot): Promise<string | undefined> {
  const service = snapshot.getService('catalog');
  if (service === undefined) return undefined;
  const listener: MockListener = await startMockListener(service);
  const url: string = listener.url;
  await listener.close();
  return url;
}

declare const snapshot: WorkspaceSnapshot;
// @ts-expect-error The public runtime accepts a narrowed service definition, not an entire workspace.
startMockListener(snapshot);
// @ts-expect-error A lookup may fail and must be checked before passing the selection to the runtime.
startMockListener(snapshot.getService('missing'));

import { startControlServer } from '@api-scenario-studio/control-server';
import type {
  ControlSession,
  EditorOpening,
  ListenerStatus,
  RunDetail,
  RunStep,
  SaveReceipt,
  ServiceDetails,
  StudioAssets,
} from '@api-scenario-studio/control-server';

const assets: StudioAssets = { html: '', javascript: '', stylesheet: '', licenses: '' };
const server = await startControlServer('synthetic-checkout', assets);
const origin: string = server.origin;
const closed: Promise<void> = server.close();
const desktopServer = await startControlServer('synthetic-checkout', assets, { requireCanonicalRoot: true });
const initialWorkspaceName: string | undefined = desktopServer.initialWorkspaceName;

function listenerAddress(listener: ListenerStatus): string | undefined {
  if (listener.state === 'running') return listener.url;
  return undefined;
}

function firstRule(service: ServiceDetails): string | undefined {
  return service.definition.rules[0]?.id;
}

// @ts-expect-error A running listener exposes its assigned loopback address.
const missingAddress: ListenerStatus = { state: 'running' };
// @ts-expect-error A stopped listener has no live address.
const staleAddress: ListenerStatus = { state: 'stopped', url: 'http://127.0.0.1:10101' };
// @ts-expect-error The session contract requires an independent CSRF token.
const missingCsrf: ControlSession = { sessionToken: 'synthetic' };
// @ts-expect-error The control listener accepts a selected workspace path and owns its port.
await startControlServer({ workspace: 'synthetic-checkout', port: 0 });
// @ts-expect-error Canonical root selection is an explicit boolean option.
await startControlServer('synthetic-checkout', assets, { requireCanonicalRoot: 'selected' });
// @ts-expect-error The initial workspace name is a read-only observation and may be absent.
desktopServer.initialWorkspaceName = 'replacement';

function savedRevision(receipt: SaveReceipt): string | undefined {
  return receipt.status === 'saved' || receipt.status === 'unchanged' ? receipt.revision : undefined;
}

// @ts-expect-error Opening text is required even when a verified definition is available independently.
const opening: EditorOpening = { editorId: 'opaque', revision: 'revision' };
// @ts-expect-error A pending receipt does not acknowledge a revision.
const pending: SaveReceipt = { attemptId: 'opaque', status: 'pending', revision: 'revision' };

function firstCaptureFailure(step: RunStep) {
  return step.status === 'capture_failed' ? step.captures.firstFailure?.code : undefined;
}

function fingerprint(run: RunDetail) {
  if (run.phase === 'settled' && 'replay' in run && run.replay.eligible) return run.replay.fingerprint;
  return undefined;
}

// @ts-expect-error Skipped steps include no observed HTTP response.
const skipped: RunStep = { stepId: 'other', status: 'skipped', observedStatus: 200 };

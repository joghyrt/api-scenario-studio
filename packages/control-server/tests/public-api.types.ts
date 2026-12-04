import { startControlServer } from '@api-scenario-studio/control-server';
import type { ControlSession, ListenerStatus, ServiceDetails, StudioAssets } from '@api-scenario-studio/control-server';

const assets: StudioAssets = { html: '', javascript: '', stylesheet: '', licenses: '' };
const server = await startControlServer('synthetic-checkout', assets);
const origin: string = server.origin;
const closed: Promise<void> = server.close();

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

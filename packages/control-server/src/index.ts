import fastify from 'fastify';
import type { FastifyReply } from 'fastify';
import { startMockListener, UnsupportedServiceError } from '@api-scenario-studio/mock-runtime';
import type { MockListener } from '@api-scenario-studio/mock-runtime';
import { authorizeWorkspaceRoot, loadWorkspace } from '@api-scenario-studio/storage';
import type { StorageDiagnostic, WorkspaceLoadResult } from '@api-scenario-studio/storage';
import type {
  ControlDiagnostic,
  ListenerStatus,
  ServiceDetails,
  ServiceRequests,
  ServiceSummary,
  WorkspaceOverview,
} from './api.js';
import { createSecurity, fail, host, maxHeaderBytes } from './security.js';
import { probeListener, probePath } from './probe.js';

export type {
  ControlDiagnostic,
  ControlError,
  ControlSession,
  ListenerStatus,
  ProbeResult,
  ServiceDetails,
  ServiceRequests,
  ServiceSummary,
  WorkspaceOverview,
} from './api.js';

export interface StudioAssets {
  readonly html: string;
  readonly javascript: string;
  readonly stylesheet: string;
  readonly licenses: string;
}

export interface ControlServer {
  readonly origin: string;
  readonly launchUrl: string;
  close(): Promise<void>;
}

function diagnostic(entry: StorageDiagnostic): ControlDiagnostic {
  const { code, message } = entry.stage === 'storage' ? entry : entry.diagnostic;
  const source = 'index' in entry.source ? `${entry.source.kind}[${String(entry.source.index)}]` : entry.source.kind;
  return { source, code, message };
}

async function openWorkspace(path: string): Promise<WorkspaceLoadResult> {
  const authorized = await authorizeWorkspaceRoot(path, () => true);
  if (authorized.status !== 'authorized') return authorized;
  return loadWorkspace(authorized.root);
}

export async function startControlServer(workspacePath: string, assets?: StudioAssets): Promise<ControlServer> {
  const workspace = await openWorkspace(workspacePath);
  const security = createSecurity();
  const app = fastify({
    logger: false,
    trustProxy: false,
    bodyLimit: security.maxBodyBytes,
    connectionTimeout: 5_000,
    requestTimeout: 5_000,
    keepAliveTimeout: 2_000,
    forceCloseConnections: true,
    exposeHeadRoutes: false,
    http: { maxHeaderSize: maxHeaderBytes, headersTimeout: 5_000, connectionsCheckingInterval: 1_000 },
  });
  app.server.maxConnections = 64;
  app.server.maxHeadersCount = 0; // Inspect the complete field list under the native byte ceiling.

  const listeners = new Map<string, MockListener>();
  const transitions = new Map<string, 'starting' | 'stopping'>();
  const pending = new Set<Promise<void>>();
  const probes = new Map<string, AbortController>();
  let closing: Promise<void> | undefined;

  function status(id: string): ListenerStatus {
    const transition = transitions.get(id);
    if (transition !== undefined) return { state: transition };
    const listener = listeners.get(id);
    return listener === undefined ? { state: 'stopped' } : { state: 'running', url: listener.url };
  }

  function workspaceFailure(reply: FastifyReply): FastifyReply {
    if (workspace.status === 'loaded') throw new Error('Expected an unavailable workspace.');
    return fail(reply, workspace.status === 'internal-error' ? 500 : 422, workspace.status === 'compatibility' ? 'WORKSPACE_VERSION' : 'WORKSPACE_UNAVAILABLE', 'Studio could not open this workspace. Check the diagnostics and restart with a valid workspace.', workspace.diagnostics.map(diagnostic));
  }

  function service(id: string) {
    return workspace.status === 'loaded' ? workspace.snapshot.getService(id) : undefined;
  }

  function missingService(reply: FastifyReply): FastifyReply {
    if (workspace.status !== 'loaded') return workspaceFailure(reply);
    return fail(reply, 404, 'SERVICE_NOT_FOUND', 'This service is absent from the opened workspace.');
  }

  function summary(definition: ServiceDetails['definition']): ServiceSummary {
    return { id: definition.id, name: definition.name, ruleCount: definition.rules.length, listener: status(definition.id) };
  }

  async function changeListener(id: string, action: 'start' | 'stop', reply: FastifyReply): Promise<FastifyReply> {
    if (workspace.status !== 'loaded') return workspaceFailure(reply);
    const definition = workspace.snapshot.getService(id);
    if (definition === undefined) return missingService(reply);
    if (closing !== undefined) return fail(reply, 503, 'CONTROL_CLOSING', 'Studio is shutting down.');
    if (transitions.has(id) || probes.has(id)) return fail(reply, 409, 'SERVICE_BUSY', 'A listener action is already running.');
    const listener = listeners.get(id);
    if ((action === 'start') === (listener !== undefined)) return reply.send(status(id));

    transitions.set(id, action === 'start' ? 'starting' : 'stopping');
    const operation = listener === undefined
      ? startMockListener(workspace.snapshot, id).then((opened) => { listeners.set(id, opened); })
      : listener.close().then(() => { listeners.delete(id); });
    pending.add(operation);
    try {
      await operation;
    } catch (error) {
      if (error instanceof UnsupportedServiceError) {
        return fail(reply, 422, 'SERVICE_UNSUPPORTED', error.message);
      }
      return fail(reply, 503, 'LISTENER_UNAVAILABLE', 'The mock listener could not change state. Check its configured loopback port.');
    } finally {
      pending.delete(operation);
      transitions.delete(id);
    }
    return reply.send(status(id));
  }

  app.addHook('onRequest', (request, reply, done) => {
    if (security.authorize(request, reply) === undefined) done();
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof Error && 'statusCode' in error
      && typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500) {
      fail(reply, error.statusCode, 'CONTROL_REQUEST', 'Studio could not read this request.');
      return;
    }
    fail(reply, 500, 'CONTROL_ERROR', 'Studio could not complete this request.');
  });
  app.setNotFoundHandler((_request, reply) => {
    fail(reply, 404, 'CONTROL_NOT_FOUND', 'This Studio path does not exist.');
  });

  if (assets !== undefined) {
    const routes = [
      ['/', 'text/html; charset=utf-8', assets.html],
      ['/assets/studio.js', 'text/javascript; charset=utf-8', assets.javascript],
      ['/assets/studio.css', 'text/css; charset=utf-8', assets.stylesheet],
      ['/third-party-licenses.txt', 'text/plain; charset=utf-8', assets.licenses],
    ] as const;
    for (const [path, contentType, content] of routes) {
      app.get(path, (_request, reply) => reply.type(contentType).send(content));
    }
  }

  app.post(security.sessionPath, security.exchange);
  app.get('/api/v1/health', () => ({ status: 'ready', apiVersion: 1 }));
  app.get('/api/v1/workspace', (_request, reply) => {
    if (workspace.status !== 'loaded') return workspaceFailure(reply);
    const { manifest, revision, services, scenarios } = workspace.snapshot;
    const overview: WorkspaceOverview = {
      manifest: { id: manifest.id, name: manifest.name, schemaVersion: manifest.schemaVersion },
      revision,
      services: services.map(summary),
      scenarios: scenarios.map(({ id, name, steps }) => ({ id, name, stepCount: steps.length })),
      fixtureCount: manifest.fixtures?.length ?? 0,
    };
    return reply.send(overview);
  });
  app.get<{ Params: { id: string } }>('/api/v1/services/:id', ({ params }, reply) => {
    const definition = service(params.id);
    if (definition === undefined) return missingService(reply);
    const probeRuleIds = definition.rules.filter((rule) => probePath(rule) !== undefined).map(({ id }) => id);
    const result: ServiceDetails = { ...summary(definition), definition, probeRuleIds };
    return reply.send(result);
  });
  app.get<{ Params: { id: string } }>('/api/v1/services/:id/requests', ({ params }, reply) => {
    const { id } = params;
    if (service(id) === undefined) return missingService(reply);
    const result: ServiceRequests = { listener: status(id), requests: listeners.get(id)?.recentRequests() ?? [] };
    return reply.send(result);
  });
  app.post<{ Params: { id: string } }>('/api/v1/services/:id/start', ({ params }, reply) => changeListener(params.id, 'start', reply));
  app.post<{ Params: { id: string } }>('/api/v1/services/:id/stop', ({ params }, reply) => changeListener(params.id, 'stop', reply));
  app.post<{ Params: { id: string; rule: string } }>('/api/v1/services/:id/requests/:rule', async ({ params }, reply) => {
    const definition = service(params.id);
    if (definition === undefined) return missingService(reply);
    const rule = definition.rules.find(({ id }) => id === params.rule);
    const path = rule === undefined ? undefined : probePath(rule);
    if (path === undefined) return fail(reply, 422, 'PROBE_UNAVAILABLE', 'Choose an enabled rule with a literal GET endpoint.');
    const listener = listeners.get(params.id);
    if (closing !== undefined || transitions.has(params.id) || listener === undefined || probes.has(params.id)) {
      return fail(reply, 409, 'SERVICE_BUSY', 'Start the listener and wait for any active request to finish.');
    }

    const abort = new AbortController();
    probes.set(params.id, abort);
    try {
      return reply.send(await probeListener(listener.url, path, AbortSignal.any([abort.signal, AbortSignal.timeout(12_000)])));
    } catch {
      return fail(reply, 502, 'PROBE_FAILED', 'The mock did not return a response. Check whether it is running and try again.');
    } finally {
      probes.delete(params.id);
    }
  });

  try {
    await app.listen({ host, port: 0 });
  } catch (error) {
    await app.close();
    throw error;
  }
  const address = app.server.address();
  if (address === null || typeof address === 'string') {
    await app.close();
    throw new Error('Studio requires an IPv4 loopback listener.');
  }
  const origin = `http://${host}:${String(address.port)}`;

  return {
    origin,
    launchUrl: `${origin}/#bootstrap=${security.launchToken}`,
    close() {
      closing ??= (async () => {
        for (const probe of probes.values()) probe.abort();
        const control = await Promise.allSettled([app.close()]);
        await Promise.allSettled(pending);
        const mocks = await Promise.allSettled([...listeners.values()].map((listener) => listener.close()));
        listeners.clear();
        const failures = [...control, ...mocks]
          .filter((result) => result.status === 'rejected')
          .map(({ reason }): unknown => reason);
        if (failures.length > 0) throw new AggregateError(failures, 'Studio listeners failed to shut down.');
      })();
      return closing;
    },
  };
}

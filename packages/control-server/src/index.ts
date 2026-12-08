import fastify from 'fastify';
import type { FastifyReply } from 'fastify';
import { startMockListener, UnsupportedServiceError } from '@api-scenario-studio/mock-runtime';
import type { MockListener } from '@api-scenario-studio/mock-runtime';
import type {
  EditingOverview,
  ListenerStatus,
  OwnedListener,
  ServiceDetails,
  ServiceRequests,
  ServiceSummary,
} from './api.js';
import { isHandle, newHandle, registerEditors, serializeDefinition } from './editors.js';
import { probeListener, probePath } from './probe.js';
import { registerRuns } from './runs.js';
import { createSecurity, fail, host, maxHeaderBytes } from './security.js';
import { createWorkspace } from './workspace.js';
import type { SnapshotLease } from './workspace.js';

export type {
  ControlDiagnostic,
  ControlError,
  ControlSession,
  Definition,
  DraftCheck,
  EditingOverview,
  EditorOpening,
  ListenerStatus,
  OwnedListener,
  ProbeResult,
  SaveReceipt,
  ScenarioDefinitionView,
  ServiceDetails,
  ServiceRequests,
  ServiceSummary,
  WorkspaceOverview,
} from './api.js';
export type {
  OutcomeList,
  RunAssertion,
  RunCapture,
  RunControlFailure,
  RunDetail,
  RunIdentity,
  RunList,
  RunReplay,
  RunRequest,
  RunStep,
  RunSummary,
  RunTemplateDiagnostic,
  RunTerminal,
  SafeDecision,
  ScenarioList,
  SettledRunDetail,
} from './run-api.js';

export interface StudioAssets {
  readonly html: string;
  readonly javascript: string;
  readonly stylesheet: string;
  readonly licenses: string;
}

export interface ControlServer {
  readonly origin: string;
  readonly launchUrl: string;
  readonly initialWorkspaceName?: string;
  close(): Promise<void>;
}

interface Listener {
  readonly id: string;
  readonly serviceId: string;
  readonly lease: SnapshotLease;
  listener?: MockListener;
  opening?: Promise<void>;
  stopping?: Promise<void>;
  probe?: { readonly abort: AbortController; readonly result: ReturnType<typeof probeListener> };
}

function status(owned: Listener | undefined): ListenerStatus {
  if (owned?.stopping !== undefined) return { state: 'stopping' };
  if (owned?.listener !== undefined) return { state: 'running', url: owned.listener.url };
  return { state: owned === undefined ? 'stopped' : 'starting' };
}

function describe(owned: Listener, listener = status(owned)): OwnedListener {
  return { id: owned.id, serviceId: owned.serviceId, revision: owned.lease.snapshot.revision, listener };
}

export async function startControlServer(workspacePath: string, assets?: StudioAssets, options?: { readonly requireCanonicalRoot?: boolean }): Promise<ControlServer> {
  const workspace = await createWorkspace(workspacePath, options?.requireCanonicalRoot);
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

  const listeners = new Map<string, Listener>();
  let closing: Promise<void> | undefined;

  function missingService(reply: FastifyReply): FastifyReply {
    if (workspace.current === undefined) return workspace.failure(reply);
    return fail(reply, 404, 'SERVICE_NOT_FOUND', 'This service is absent from the opened workspace.');
  }

  function summary(definition: ServiceDetails['definition']): ServiceSummary {
    return { id: definition.id, name: definition.name, ruleCount: definition.rules.length, listener: status(listeners.get(definition.id)) };
  }

  function overview(reply: FastifyReply): FastifyReply {
    if (workspace.current === undefined) return workspace.failure(reply);
    const { manifest, revision, services, scenarios } = workspace.current;
    const result: EditingOverview = {
      manifest: { id: manifest.id, name: manifest.name, schemaVersion: manifest.schemaVersion },
      revision,
      services: services.map(summary),
      scenarios: scenarios.map(({ id, name, steps }) => ({ id, name, stepCount: steps.length })),
      fixtureCount: manifest.fixtures?.length ?? 0,
      runDefaults: {
        ...(manifest.defaults?.seed !== undefined && { seed: manifest.defaults.seed }),
        ...(manifest.defaults?.logicalStart !== undefined && { logicalStart: manifest.defaults.logicalStart }),
      },
      ownedListeners: [...listeners.values()].map((owned) => describe(owned)),
      ...workspace.presentation(),
    };
    return reply.type('application/json; charset=utf-8').send(serializeDefinition(result));
  }

  function release(owned: Listener): void {
    listeners.delete(owned.serviceId);
    owned.lease.release();
  }

  async function startListener(id: string, reply: FastifyReply): Promise<FastifyReply> {
    if (workspace.current?.getService(id) === undefined) return missingService(reply);
    const current = listeners.get(id);
    if (current?.opening !== undefined || current?.stopping !== undefined || current?.probe !== undefined) {
      return fail(reply, 409, 'SERVICE_BUSY', 'A listener action is already running.');
    }
    if (current !== undefined) return reply.send(status(current));
    const lease = workspace.pin(reply);
    if (lease === undefined) return reply;
    const owned: Listener = { id: newHandle(), serviceId: id, lease };
    listeners.set(id, owned);
    owned.opening = startMockListener(lease.snapshot, id).then((opened) => { owned.listener = opened; });
    try {
      await owned.opening;
      return workspace.closing ? workspace.blocked(reply) : reply.send(status(owned));
    }
    catch (error) {
      release(owned);
      if (error instanceof UnsupportedServiceError) return fail(reply, 422, 'SERVICE_UNSUPPORTED', error.message);
      return fail(reply, 503, 'LISTENER_UNAVAILABLE', 'The mock listener could not start. Check its configured loopback port.');
    }
    finally {
      delete owned.opening;
    }
  }

  async function stopListener(owned: Listener): Promise<void> {
    if (owned.stopping === undefined) {
      owned.stopping = (async () => {
        owned.probe?.abort.abort();
        await Promise.allSettled([owned.opening, owned.probe?.result]);
        await owned.listener?.close();
        release(owned);
      })();
    }
    try {
      await owned.stopping;
    }
    finally {
      delete owned.stopping;
    }
  }

  async function respondStop(owned: Listener, reply: FastifyReply, byHandle: boolean): Promise<FastifyReply> {
    try {
      await stopListener(owned);
      const stopped = { state: 'stopped' } as const;
      return reply.send(byHandle ? describe(owned, stopped) : stopped);
    }
    catch {
      return fail(reply, 503, 'LISTENER_UNAVAILABLE', 'The mock listener could not shut down.');
    }
  }

  app.addHook('onRequest', (request, reply, done) => {
    if (security.authorize(request, reply) !== undefined) return;
    if (workspace.closing && request.method !== 'GET' && request.method !== 'HEAD') {
      security.releaseBody(request);
      workspace.blocked(reply);
      return;
    }
    done();
  });
  security.attachBodyHooks(app);
  app.setErrorHandler((error, request, reply) => {
    if (request.routeOptions.config.bodyPolicy !== undefined && error instanceof Error && 'code' in error) {
      if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        fail(reply, 413, 'CONTROL_BODY_LIMIT', 'This Control API request exceeds its size limit.');
        return;
      }
      if (error.code === 'INVALID_UTF8' || error.code === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH') {
        fail(reply, 400, 'INVALID_REQUEST', 'Studio could not read this UTF-8 request.');
        return;
      }
    }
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
  app.get('/api/v1/workspace', (_request, reply) => overview(reply));
  app.post('/api/v1/workspace/refresh', async (_request, reply) => {
    const releasePublication = workspace.reserve(reply, true);
    if (releasePublication === undefined) return reply;
    try {
      if (await workspace.load()) return overview(reply);
      return workspace.closing ? workspace.blocked(reply) : workspace.refreshFailure(reply);
    }
    finally {
      releasePublication();
    }
  });
  app.get<{ Params: { id: string } }>('/api/v1/services/:id', ({ params }, reply) => {
    const definition = workspace.current?.getService(params.id);
    if (definition === undefined) return missingService(reply);
    const owned = listeners.get(params.id);
    const pinned = owned?.lease.snapshot.getService(params.id) ?? definition;
    const probeRuleIds = pinned.rules.filter((rule) => probePath(rule) !== undefined).map(({ id }) => id);
    const fields = JSON.stringify({ ...summary(definition), probeRuleIds });
    return reply.type('application/json; charset=utf-8')
      .send(`${fields.slice(0, -1)},"definition":${serializeDefinition(definition)}}`);
  });
  app.get<{ Params: { id: string } }>('/api/v1/services/:id/requests', ({ params }, reply) => {
    const owned = listeners.get(params.id);
    if (owned === undefined && workspace.current?.getService(params.id) === undefined) return missingService(reply);
    const result: ServiceRequests = { listener: status(owned), requests: owned?.listener?.recentRequests() ?? [] };
    return reply.send(result);
  });
  app.post<{ Params: { id: string } }>('/api/v1/services/:id/start', ({ params }, reply) => startListener(params.id, reply));
  app.post<{ Params: { id: string } }>('/api/v1/services/:id/stop', ({ params }, reply) => {
    const owned = listeners.get(params.id);
    if (owned !== undefined) return respondStop(owned, reply, false);
    if (workspace.current?.getService(params.id) === undefined) return missingService(reply);
    return reply.send(status(undefined));
  });
  app.post<{ Params: { id: string } }>('/api/v1/listeners/:id/stop', ({ params }, reply) => {
    if (!isHandle(params.id)) return fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid listener identifier.');
    const owned = [...listeners.values()].find(({ id }) => id === params.id);
    if (owned === undefined) return fail(reply, 404, 'LISTENER_NOT_FOUND', 'This listener is no longer owned by Studio.');
    return respondStop(owned, reply, true);
  });
  app.post<{ Params: { id: string; rule: string } }>('/api/v1/services/:id/requests/:rule', async ({ params }, reply) => {
    const owned = listeners.get(params.id);
    const definition = owned?.lease.snapshot.getService(params.id) ?? workspace.current?.getService(params.id);
    if (definition === undefined) return missingService(reply);
    const rule = definition.rules.find(({ id }) => id === params.rule);
    const path = rule === undefined ? undefined : probePath(rule);
    if (path === undefined) return fail(reply, 422, 'PROBE_UNAVAILABLE', 'Choose an enabled rule with a literal GET endpoint.');
    if (owned?.listener === undefined || owned.opening !== undefined || owned.stopping !== undefined || owned.probe !== undefined) {
      return fail(reply, 409, 'SERVICE_BUSY', 'Start the listener and wait for any active request to finish.');
    }

    const abort = new AbortController();
    const result = probeListener(owned.listener.url, path, AbortSignal.any([abort.signal, AbortSignal.timeout(12_000)]));
    owned.probe = { abort, result };
    try {
      return reply.send(await result);
    }
    catch {
      return fail(reply, 502, 'PROBE_FAILED', 'The mock did not return a response. Check whether it is running and try again.');
    }
    finally {
      delete owned.probe;
    }
  });

  const editors = registerEditors(app, workspace, security);
  const runs = registerRuns(app, workspace);

  function close(): Promise<void> {
    closing ??= (async () => {
      editors.stop();
      const storage = workspace.close();
      const executions = runs.close();
      for (const { probe } of listeners.values()) probe?.abort.abort();
      const operations = [app.close(), storage, executions, ...[...listeners.values()].map(stopListener)];
      const results = await Promise.allSettled(operations);
      for (const owned of listeners.values()) release(owned);
      workspace.release();
      editors.release();
      const failures = results.filter((result) => result.status === 'rejected').map(({ reason }): unknown => reason);
      if (failures.length > 0) throw new AggregateError(failures, 'Studio listeners or Storage failed to shut down.');
    })();
    return closing;
  }

  try {
    await app.listen({ host, port: 0 });
    const address = app.server.address();
    if (address === null || typeof address === 'string') throw new Error('Studio requires an IPv4 loopback listener.');
    const origin = `http://${host}:${String(address.port)}`;
    const name = workspace.current?.manifest.name;
    return { origin, launchUrl: `${origin}/#bootstrap=${security.launchToken}`, close, ...(name === undefined ? {} : { initialWorkspaceName: name }) };
  }
  catch (error) {
    await close();
    throw error;
  }
}

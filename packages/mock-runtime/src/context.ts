import type { ServiceDefinition } from '@api-scenario-studio/model';
import type { DeepReadonly, WorkspaceSnapshot } from '@api-scenario-studio/storage';
import type { ContextJournal, ContextOpenOptions, ContextOpenResult, MockContext, MockListener } from './contracts.js';
import { journal } from './journal.js';
import { CleanupFailure, MAX_STATE_BYTES, MAX_TEMPLATE_PREFLIGHT_WORK, reserve, RuntimeFailure, WorkBudget } from './limits.js';
import { listen } from './listener.js';
import type { ListenerConfiguration, OwnedListener, RunListenerOptions } from './listener.js';
import { prepareRules, UnsupportedServiceError } from './rules.js';
import { copyState } from './state.js';
import { fixtureNamespace } from './templates.js';

type Service = DeepReadonly<ServiceDefinition>;

async function closeAll(listeners: Iterable<OwnedListener>): Promise<void> {
  const results = await Promise.allSettled(Array.from(listeners, (listener) => listener.close()));
  const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason as unknown] : []);
  if (errors.length > 0) throw new AggregateError(errors, 'Mock listeners could not be closed.');
}

interface OwnedContext {
  readonly context: MockContext;
  getListener(serviceId: string): OwnedListener | undefined;
  recentDecisions(): { entries: ContextDecision[]; dropped: number };
}

interface ContextDecision {
  readonly record: ContextJournal['entries'][number];
  readonly commitOrder: number | undefined;
}

interface OwnedContextOptions {
  readonly signal?: AbortSignal;
  readonly preflight?: WorkBudget;
  readonly run?: RunListenerOptions;
}

export async function openOwnedContext(
  snapshot: WorkspaceSnapshot | undefined, services: readonly Service[], options: OwnedContextOptions = {},
): Promise<OwnedContext> {
  const { signal, run, preflight = new WorkBudget(MAX_TEMPLATE_PREFLIGHT_WORK) } = options;
  signal?.throwIfAborted();
  // Admission counts reserved slots before any bind, including simultaneous opens.
  const reservation = reserve(services.length, 0, run !== undefined);
  const listeners = new Map<string, OwnedListener>();
  const recent = journal<ContextDecision>(1_000);
  let accepting = false;
  let commitOrder = 0;
  let initialBytes = 0;
  let stateBytes = 0;
  let closing: Promise<void> | undefined;
  try {
    const fixture = snapshot === undefined ? {} : fixtureNamespace(snapshot.fixtures);
    const configurations = services.map((service): [string, ListenerConfiguration] => {
      const initial = copyState(service.initialState ?? {});
      initialBytes += initial.bytes;
      if (initialBytes > MAX_STATE_BYTES) throw new RuntimeFailure('RESOURCE_LIMIT');
      return [service.id, { rules: prepareRules(service, preflight, snapshot !== undefined),
        initial, port: run === undefined ? service.listen.port : 0 }];
    });
    reservation.checkState(initialBytes);
    reservation.publishState(initialBytes);
    stateBytes = initialBytes;
    for (const [serviceId, configuration] of configurations) {
      run?.checkAdmission();
      const listener = await listen(configuration, {
        fixture,
        ...(run === undefined ? {} : { run }),
        accepting: () => accepting,
        checkState: (delta) => { reservation.checkState(stateBytes + delta); },
        commit(delta) {
          stateBytes += delta;
          reservation.publishState(stateBytes);
          commitOrder = commitOrder === Number.MAX_SAFE_INTEGER ? 1 : commitOrder + 1;
          return commitOrder;
        },
        record(entry, order) {
          recent.add(Object.freeze({ record: Object.freeze({ ...entry, serviceId }), commitOrder: order }));
        },
      }, signal);
      listeners.set(serviceId, listener);
    }
    signal?.throwIfAborted();
    accepting = true;
  } catch (error) {
    try {
      await closeAll(listeners.values());
    } catch {
      throw error instanceof CleanupFailure ? error : new CleanupFailure(error);
    } finally {
      reservation.release();
    }
    throw error;
  }

  const context: MockContext = {
    revision: snapshot?.revision ?? '',
    getListener: (serviceId) => listeners.get(serviceId)?.view,
    recentRequests() {
      const { entries, dropped } = recent.recent();
      return { entries: entries.map(({ record }) => record), dropped };
    },
    reset() {
      if (!accepting) return { status: 'closed' };
      if (run !== undefined || Array.from(listeners.values()).some((listener) => !listener.idle())) return { status: 'busy' };
      try {
        reservation.checkState(initialBytes);
      } catch {
        return { status: 'infrastructure_error', code: 'RESOURCE_LIMIT' };
      }
      for (const listener of listeners.values()) listener.reset();
      recent.clear();
      commitOrder = 0;
      reservation.publishState(initialBytes);
      stateBytes = initialBytes;
      return { status: 'reset' };
    },
    close() {
      accepting = false;
      closing ??= closeAll(listeners.values()).finally(() => {
        listeners.clear();
        reservation.release();
      });
      return closing;
    },
  };
  return {
    context: Object.freeze(context),
    getListener: (serviceId) => listeners.get(serviceId),
    recentDecisions: recent.recent,
  };
}

export async function openMockContext(snapshot: WorkspaceSnapshot, options?: ContextOpenOptions): Promise<ContextOpenResult> {
  const { signal, serviceIds } = options ?? {};
  if (signal?.aborted) return { status: 'cancelled', code: 'CANCELLED' };
  let services = snapshot.services;
  if (serviceIds !== undefined) {
    const selected = new Map<string, Service>();
    for (const id of serviceIds) {
      if (selected.has(id)) return { status: 'invalid', code: 'DUPLICATE_SERVICE' };
      const service = snapshot.getService(id);
      if (service === undefined) return { status: 'invalid', code: 'UNKNOWN_SERVICE' };
      selected.set(id, service);
    }
    services = [...selected.values()];
  }
  try {
    const { context } = await openOwnedContext(snapshot, services, signal === undefined ? {} : { signal });
    return { status: 'opened', context };
  } catch (error) {
    if (signal?.aborted) return { status: 'cancelled', code: 'CANCELLED' };
    if (error instanceof RuntimeFailure && error.code === 'RESOURCE_LIMIT') {
      return { status: 'infrastructure_error', code: 'RESOURCE_LIMIT' };
    }
    if (error instanceof UnsupportedServiceError || error instanceof RuntimeFailure) {
      return { status: 'invalid', code: 'UNSUPPORTED_CAPABILITY' };
    }
    return { status: 'infrastructure_error', code: 'LISTENER_START_FAILED' };
  }
}

/** Start a loopback listener for a service, using pinned fixtures when a snapshot is supplied. */
export function startMockListener(service: Service): Promise<MockListener>;
export function startMockListener(snapshot: WorkspaceSnapshot, serviceId: string): Promise<MockListener>;
export async function startMockListener(selection: Service | WorkspaceSnapshot, serviceId?: string): Promise<MockListener> {
  const snapshot = 'getService' in selection ? selection : undefined;
  const service = 'getService' in selection ? selection.getService(serviceId ?? '') : selection;
  if (service === undefined) throw new UnsupportedServiceError('', 'The service is absent from the opened workspace.');
  const owned = await openOwnedContext(snapshot, [service]);
  const listener = owned.getListener(service.id);
  if (listener === undefined) {
    await owned.context.close();
    throw new Error('Expected the admitted mock listener.');
  }
  return {
    url: listener.view.url,
    recentRequests: () => listener.view.recentRequests().entries,
    resetSequences: listener.resetSequences,
    close: owned.context.close,
  };
}

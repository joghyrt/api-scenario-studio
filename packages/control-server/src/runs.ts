import { Buffer } from 'node:buffer';
import { setImmediate } from 'node:timers/promises';
import { isWorkspaceLogicalStart, isWorkspaceSeed } from '@api-scenario-studio/model';
import { runScenario, SCENARIO_EXECUTION_VERSION, SCENARIO_REPLAY_VERSION } from '@api-scenario-studio/mock-runtime';
import { parseJsonText } from '@api-scenario-studio/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isHandle, newHandle } from './editors.js';
import type { ActiveRunSummary, RunReplay, RunRequest, RunSummary, ScenarioList } from './run-api.js';
import { projectRun } from './run-projection.js';
import { controlError, fail, field, runLimit, useBodyParser } from './security.js';
import type { ControlWorkspace } from './workspace.js';

const retention = 30 * 60 * 1000;
const retainedBytes = 4 * 1024 * 1024;
const maxSettled = 16;
const maxActive = 4;
const allowedOptions = new Set(['scenarioId', 'revision', 'seed', 'logicalStart']);
const revisionPattern = /^[0-9a-f]{64}$/u;
const identifierPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const uuidShape = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

interface Active {
  readonly id: string;
  readonly requestId: string;
  readonly request: RunRequest;
  readonly start: number;
  readonly abort: AbortController;
  finished: Promise<void>;
  cancelling: boolean;
}
interface Settled {
  readonly time: number;
  readonly summary: Extract<RunSummary, { phase: 'settled' }>;
  readonly text: string;
  readonly bytes: number;
  readonly replay?: RunReplay;
}

function runRequest(text: unknown): RunRequest | 'invalid-json' | 'invalid-options' {
  if (typeof text !== 'string') return 'invalid-json';
  const parsed = parseJsonText(text);
  if (!parsed.ok) return 'invalid-json';
  const value = parsed.value;
  if (value === null || Array.isArray(value) || typeof value !== 'object'
    || Object.keys(value).some((key) => !allowedOptions.has(key))) return 'invalid-options';
  const { scenarioId, revision, seed, logicalStart } = value;
  if (typeof scenarioId !== 'string' || scenarioId.length > 64 || scenarioId === 'prototype' || scenarioId === 'constructor'
    || !(uuidShape.test(scenarioId) ? uuid.test(scenarioId) : identifierPattern.test(scenarioId))
    || typeof revision !== 'string' || !revisionPattern.test(revision) || (seed !== undefined && !isWorkspaceSeed(seed))
    || (logicalStart !== undefined && !isWorkspaceLogicalStart(logicalStart))) return 'invalid-options';
  return {
    scenarioId,
    revision,
    ...(seed !== undefined && { seed }),
    ...(logicalStart !== undefined && { logicalStart }),
  };
}

function summary(record: Active): ActiveRunSummary {
  return {
    id: record.id,
    requestId: record.requestId,
    scenarioId: record.request.scenarioId,
    revision: record.request.revision,
    elapsedMs: Math.round(performance.now() - record.start),
    phase: record.cancelling ? 'cancelling' : 'running',
  };
}

export function registerRuns(app: FastifyInstance, workspace: ControlWorkspace) {
  const records = new Map<string, Active | Settled>();
  const settled = new Map<string, Settled>();
  const requestKeys = new Map<string, { readonly id: string; readonly operation: string }>();
  let bytes = 0;
  let activeCount = 0;
  let closing = false;
  const cleanupFailures: string[] = [];

  function sweep(): void {
    const now = performance.now();
    for (const [id, record] of settled) {
      if (settled.size <= maxSettled && bytes <= retainedBytes && now - record.time < retention) break;
      settled.delete(id);
      records.delete(id);
      requestKeys.delete(record.summary.requestId);
      bytes -= record.bytes;
    }
  }
  const timer = setInterval(sweep, 60_000);
  timer.unref();

  function admit(id: string, operation: string, input: RunRequest, reply: FastifyReply) {
    if (closing) return workspace.blocked(reply);
    const lease = workspace.pin(reply);
    if (lease === undefined) return reply;
    const { snapshot } = lease;
    if (activeCount >= maxActive) {
      lease.release();
      return fail(reply, 429, 'RUN_CAPACITY', 'Wait for an active run to finish.');
    }
    if (input.revision !== snapshot.revision) {
      lease.release();
      const replay = operation.startsWith('replay:');
      return reply.code(409).send({
        error: controlError(replay ? 'REPLAY_REVISION_MISMATCH' : 'RUN_REVISION_MISMATCH', 'The requested revision differs from the current verified revision.', {
          revisionConflict: { expected: input.revision, current: snapshot.revision },
        }),
      });
    }
    if (snapshot.getScenario(input.scenarioId) === undefined) {
      lease.release();
      return fail(reply, 404, 'DEFINITION_NOT_FOUND', 'This scenario is absent from the opened workspace.');
    }
    const runId = newHandle();
    const abort = new AbortController();
    const record: Active = {
      id: runId,
      requestId: id,
      request: input,
      start: performance.now(),
      abort,
      cancelling: false,
      finished: Promise.resolve(),
    };
    activeCount += 1;
    records.set(runId, record);
    requestKeys.set(id, { id: runId, operation });
    record.finished = (async () => {
      await setImmediate();
      let completed: Settled;
      try {
        const result = await runScenario(lease.snapshot, input.scenarioId, {
          expectedRevision: input.revision,
          expectedExecutionVersion: SCENARIO_EXECUTION_VERSION,
          signal: abort.signal,
          ...(input.seed !== undefined && { seed: input.seed }),
          ...(input.logicalStart !== undefined && { logicalStart: input.logicalStart }),
        });
        if (closing && result.status === 'infrastructure_error' && result.code === 'CLEANUP_FAILED') {
          cleanupFailures.push(runId);
        }
        const meta = summary(record);
        const { detail, text, bytes: size } = projectRun(meta, result, lease.snapshot);
        completed = {
          time: performance.now(),
          summary: { ...meta, phase: 'settled', outcome: detail.outcome },
          text,
          bytes: size,
          replay: detail.replay,
        };
      }
      catch {
        const failure = { ...summary(record), phase: 'settled', outcome: { status: 'control_error', code: 'RUN_RESULT_UNAVAILABLE' } } as const;
        const text = JSON.stringify(failure);
        completed = { time: performance.now(), summary: failure, text, bytes: Buffer.byteLength(text) };
      }
      finally {
        activeCount -= 1;
        lease.release();
      }
      if (closing) return;
      records.set(runId, completed);
      settled.set(runId, completed);
      bytes += completed.bytes;
      sweep();
    })();
    return reply.code(202).send(summary(record));
  }

  function reconcile(id: string, operation: string, reply: FastifyReply) {
    sweep();
    const admitted = requestKeys.get(id);
    if (admitted === undefined) return undefined;
    if (admitted.operation !== operation) return fail(reply, 409, 'RUN_REQUEST_CONFLICT', 'This identifier belongs to a different run action.');
    const record = records.get(admitted.id);
    if (record === undefined) throw new Error('Retained request lost its run.');
    return 'summary' in record ? reply.send(record.summary) : reply.code(202).send(summary(record));
  }

  function find(id: string, reply: FastifyReply) {
    if (!isHandle(id)) {
      fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid run identifier.');
      return undefined;
    }
    sweep();
    const record = records.get(id);
    if (record === undefined) fail(reply, 404, 'RUN_NOT_FOUND', 'This run is no longer available.');
    return record;
  }

  function key(request: FastifyRequest, reply: FastifyReply) {
    const value = field(request, 'x-studio-run-request');
    if (!isHandle(value)) {
      fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid run request identifier.');
      return undefined;
    }
    return value;
  }

  app.get('/api/v1/scenarios', (_request, reply) => {
    const snapshot = workspace.current;
    if (snapshot === undefined) return workspace.failure(reply);
    const list: ScenarioList = {
      revision: snapshot.revision,
      scenarios: snapshot.scenarios.map(({ id, name, steps }) => ({ id, name, stepCount: steps.length })),
    };
    return reply.send(list);
  });
  app.register((scope, _opts, done) => {
    useBodyParser(scope);
    scope.post('/api/v1/runs', { bodyLimit: runLimit, config: { bodyPolicy: 'run' } }, (request, reply) => {
      const id = key(request, reply);
      if (id === undefined) return reply;
      const input = runRequest(request.body);
      if (input === 'invalid-json') return fail(reply, 400, 'INVALID_REQUEST', 'Submit one valid JSON run request.');
      if (input === 'invalid-options') return fail(reply, 422, 'INVALID_RUN_OPTIONS', 'Review the scenario, revision, seed and logical time.');
      const operation = JSON.stringify([input.scenarioId, input.revision, input.seed, input.logicalStart]);
      return reconcile(id, operation, reply) ?? admit(id, operation, input, reply);
    });
    done();
  });
  app.get('/api/v1/runs', (_request, reply) => {
    sweep();
    return reply.send({
      runs: [...records.values()].reverse().map((record) => 'summary' in record ? record.summary : summary(record)),
    });
  });
  app.get<{ Params: { id: string } }>('/api/v1/runs/:id', ({ params }, reply) => {
    const record = find(params.id, reply);
    if (record === undefined) return reply;
    return 'summary' in record ? reply.type('application/json; charset=utf-8').send(record.text) : reply.send(summary(record));
  });
  app.post<{ Params: { id: string } }>('/api/v1/runs/:id/cancel', ({ params }, reply) => {
    const record = find(params.id, reply);
    if (record === undefined) return reply;
    if ('summary' in record) return reply.send(record.summary);
    if (!record.cancelling) {
      record.cancelling = true;
      record.abort.abort();
    }
    return reply.code(202).send(summary(record));
  });
  app.post<{ Params: { id: string } }>('/api/v1/runs/:id/replay', (request, reply) => {
    const id = key(request, reply);
    if (id === undefined) return reply;
    const source = request.params.id;
    if (!isHandle(source)) return fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid replay source identifier.');
    const operation = `replay:${source}`;
    const prior = reconcile(id, operation, reply);
    if (prior !== undefined) return prior;
    const previous = find(source, reply);
    if (previous === undefined) return reply;
    const replay = 'summary' in previous ? previous.replay : undefined;
    if (replay?.eligible !== true) return fail(reply, 409, 'REPLAY_INELIGIBLE', 'This run is unavailable for exact repeat.');
    if (replay.profileVersion !== SCENARIO_REPLAY_VERSION) {
      return fail(reply, 409, 'REPLAY_PROFILE_MISMATCH', 'The replay profile is unavailable in this launcher.');
    }
    if (replay.identity.executionVersion !== SCENARIO_EXECUTION_VERSION) {
      return fail(reply, 409, 'REPLAY_EXECUTION_VERSION_MISMATCH', 'The execution version is unavailable in this launcher.');
    }
    return admit(id, operation, replay.identity, reply);
  });

  return {
    async close(): Promise<void> {
      closing = true;
      clearInterval(timer);
      const pending: Promise<void>[] = [];
      for (const record of records.values()) {
        if ('finished' in record) {
          record.abort.abort();
          pending.push(record.finished);
        }
      }
      await Promise.all(pending);
      records.clear();
      settled.clear();
      requestKeys.clear();
      if (cleanupFailures.length > 0) throw new Error('One or more scenario contexts failed to shut down.');
    },
  };
}

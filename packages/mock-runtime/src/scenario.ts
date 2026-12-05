import { performance } from 'node:perf_hooks';
import type { ServiceDefinition } from '@api-scenario-studio/model';
import type { DeepReadonly, WorkspaceSnapshot } from '@api-scenario-studio/storage';
import { openOwnedContext } from './context.js';
import type { ScenarioDecision, ScenarioResult, ScenarioRunOptions, ScenarioStepResult } from './contracts.js';
import { RuntimeFailure } from './limits.js';
import type { OwnedListener } from './listener.js';
import { UnsupportedServiceError } from './rules.js';
import { evaluateAssertions, exchange, InvalidScenario, prepareStep } from './scenario-http.js';
import type { PreparedStep } from './scenario-http.js';

const maxSteps = 200;
const maxRunMs = 600_000;

function deadline(ms: number) {
  const end = performance.now() + ms;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ms);
  return {
    signal: abort.signal,
    expired: () => abort.signal.aborted || performance.now() >= end,
    close: () => { clearTimeout(timer); },
  };
}

type Deadline = ReturnType<typeof deadline>;
type Terminal =
  | { readonly status: 'passed' | 'assertion_failed' }
  | Pick<Extract<ScenarioResult, { status: 'invalid' }>, 'status' | 'code'>
  | Pick<Extract<ScenarioResult, { status: 'infrastructure_error' }>, 'status' | 'code'>
  | Pick<Extract<ScenarioResult, { status: 'cancelled' }>, 'status' | 'code'>;

function interruption(userSignal: AbortSignal | undefined, run: Deadline) {
  if (userSignal?.aborted) return { status: 'cancelled', code: 'CANCELLED' } as const;
  if (run.expired()) return { status: 'infrastructure_error', code: 'RUN_TIMEOUT' } as const;
  return undefined;
}

async function executeStep(
  listener: OwnedListener, step: PreparedStep, run: Deadline, runSignal: AbortSignal, userSignal?: AbortSignal,
): Promise<ScenarioStepResult> {
  const timeout = deadline(step.timeoutMs);
  const signal = AbortSignal.any([runSignal, timeout.signal]);
  const observation: { observedStatus?: number; decision?: ScenarioDecision } = {};
  const reportFailure = () => {
    const interrupted = interruption(userSignal, run);
    if (interrupted !== undefined) return interrupted;
    return timeout.expired() ? { status: 'infrastructure_error', code: 'STEP_TIMEOUT' } as const : undefined;
  };
  const base = { stepId: step.id };
  try {
    const response = await exchange(listener, step, signal, observation);
    const stopped = reportFailure();
    if (stopped !== undefined) return { ...base, ...observation, ...stopped };
    const { decision } = observation;
    const ids = response.headers.get('x-correlation-id');
    if (decision === undefined || ids?.length !== 1 || ids[0] !== decision.correlationId) {
      return { ...base, observedStatus: response.status, status: 'infrastructure_error', code: 'DECISION_UNAVAILABLE' };
    }
    if (decision.kind === 'engine_error' || decision.kind === 'request_error') {
      return {
        ...base, observedStatus: response.status, decision, status: 'infrastructure_error',
        code: decision.kind === 'engine_error' ? decision.code : 'HTTP_FAILED',
      };
    }
    const assertions = evaluateAssertions(step.assertions, response);
    const expired = reportFailure();
    if (expired !== undefined) return { ...base, ...observation, ...expired };
    return {
      ...base, observedStatus: response.status, decision, assertions,
      status: assertions.some((assertion) => assertion.status === 'failed') ? 'assertion_failed' : 'passed',
    };
  } catch (error) {
    return {
      ...base, ...observation, ...(reportFailure() ?? {
        status: 'infrastructure_error', code: error instanceof RuntimeFailure ? error.code : 'HTTP_FAILED',
      }),
    };
  } finally {
    timeout.close();
  }
}

/** Execute one static scenario against a single immutable Storage snapshot. */
export async function runScenario(
  snapshot: WorkspaceSnapshot, scenarioId: string, options?: ScenarioRunOptions,
): Promise<ScenarioResult> {
  const { signal: userSignal } = options ?? {};
  const scenario = snapshot.getScenario(scenarioId);
  const steps: ScenarioStepResult[] = [];
  const report = { revision: snapshot.revision, scenarioId: scenario?.id ?? scenarioId, steps };
  const skipRemaining = () => {
    for (const step of scenario?.steps.slice(steps.length) ?? []) steps.push({ stepId: step.id, status: 'skipped' });
  };
  if (userSignal?.aborted) {
    skipRemaining();
    return { ...report, status: 'cancelled', code: 'CANCELLED' };
  }
  if (scenario === undefined) return { ...report, status: 'invalid', code: 'SCENARIO_NOT_FOUND' };

  const run = deadline(maxRunMs);
  const runSignal = userSignal === undefined ? run.signal : AbortSignal.any([run.signal, userSignal]);
  let owned: Awaited<ReturnType<typeof openOwnedContext>> | undefined;
  let terminal: Terminal = { status: 'passed' };
  try {
    if (scenario.continueOnFailure === true) throw new InvalidScenario('UNSUPPORTED_CAPABILITY');
    if (scenario.steps.length > maxSteps) throw new InvalidScenario('INVALID_REQUEST');
    const prepared = scenario.steps.map(prepareStep);
    const services = new Map<string, DeepReadonly<ServiceDefinition>>();
    for (const { serviceId } of prepared) {
      if (services.has(serviceId)) continue;
      const service = snapshot.getService(serviceId);
      if (service === undefined) throw new InvalidScenario('UNKNOWN_SERVICE');
      services.set(serviceId, service);
    }
    if (run.expired()) throw new Error('Run deadline reached during preflight');
    owned = await openOwnedContext(snapshot.revision, [...services.values()], true, runSignal);
    for (const step of prepared) {
      const stopped = interruption(userSignal, run);
      if (stopped !== undefined) {
        terminal = stopped;
        break;
      }
      const listener = owned.getListener(step.serviceId);
      if (listener === undefined) throw new Error('Missing admitted scenario listener');
      const result = await executeStep(listener, step, run, runSignal, userSignal);
      steps.push(result);
      if (result.status === 'passed') continue;
      if (result.status === 'assertion_failed') terminal = { status: result.status };
      else if (result.status === 'infrastructure_error') terminal = { status: result.status, code: result.code };
      else if (result.status === 'cancelled') terminal = { status: result.status, code: result.code };
      break;
    }
  } catch (error) {
    const stopped = interruption(userSignal, run);
    if (stopped !== undefined) terminal = stopped;
    else if (error instanceof InvalidScenario) terminal = { status: 'invalid', code: error.code };
    else if (error instanceof UnsupportedServiceError) terminal = { status: 'invalid', code: 'UNSUPPORTED_CAPABILITY' };
    else if (error instanceof RuntimeFailure) terminal = { status: 'infrastructure_error', code: error.code };
    else terminal = { status: 'infrastructure_error', code: 'LISTENER_START_FAILED' };
  } finally {
    try {
      await owned?.context.close();
      terminal = interruption(userSignal, run) ?? terminal;
    } catch {
      terminal = { status: 'infrastructure_error', code: 'LISTENER_START_FAILED' };
    } finally {
      run.close();
    }
  }
  skipRemaining();
  return { ...report, ...terminal };
}

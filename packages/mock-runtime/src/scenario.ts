import { performance } from 'node:perf_hooks';
import { isWorkspaceLogicalStart, isWorkspaceSeed } from '@api-scenario-studio/model';
import type { ServiceDefinition } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue, WorkspaceSnapshot } from '@api-scenario-studio/storage';
import { CaptureStore } from './captures.js';
import { openOwnedContext } from './context.js';
import { SCENARIO_EXECUTION_VERSION, SCENARIO_REPLAY_VERSION, SCENARIO_RESULT_VERSION } from './contracts.js';
import type {
  CaptureErrorCode, ReplayIdentity, ScenarioDecision, ScenarioResult, ScenarioRunOptions, ScenarioStepResult, ScenarioTerminal,
} from './contracts.js';
import { CleanupFailure, MAX_TEMPLATE_PREFLIGHT_WORK, RuntimeFailure, WorkBudget } from './limits.js';
import type { DecisionEvidence, OwnedListener } from './listener.js';
import { ReplayTranscript } from './replay.js';
import { UnsupportedServiceError } from './rules.js';
import { evaluateAssertions, exchange, InvalidScenario, prepareStep, renderStep, responseJson } from './scenario-http.js';
import type { PreparedStep } from './scenario-http.js';
import { fixtureNamespace, TemplateFailure } from './templates.js';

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
type FinishedStep = Exclude<ScenarioStepResult, { status: 'skipped' }>;

function resolveIdentity(snapshot: WorkspaceSnapshot, scenarioId: string, options?: ScenarioRunOptions): ReplayIdentity {
  const { seed, logicalStart, expectedRevision, expectedExecutionVersion } = options ?? {};
  if ((seed !== undefined && !isWorkspaceSeed(seed)) ||
      (logicalStart !== undefined && !isWorkspaceLogicalStart(logicalStart)) ||
      (expectedRevision !== undefined && (typeof expectedRevision !== 'string' || !/^[0-9a-f]{64}$/.test(expectedRevision))) ||
      (expectedExecutionVersion !== undefined && (!Number.isSafeInteger(expectedExecutionVersion) || expectedExecutionVersion < 1))) {
    throw new InvalidScenario('INVALID_RUN_OPTIONS');
  }
  if (expectedRevision !== undefined && expectedRevision !== snapshot.revision) {
    throw new InvalidScenario('REPLAY_REVISION_MISMATCH');
  }
  if (expectedExecutionVersion !== undefined && expectedExecutionVersion !== SCENARIO_EXECUTION_VERSION) {
    throw new InvalidScenario('REPLAY_EXECUTION_VERSION_MISMATCH');
  }
  const resolvedSeed = seed ?? snapshot.manifest.defaults?.seed ?? 0;
  return {
    revision: snapshot.revision, scenarioId, executionVersion: SCENARIO_EXECUTION_VERSION,
    seed: resolvedSeed === 0 ? 0 : resolvedSeed,
    logicalStart: logicalStart ?? snapshot.manifest.defaults?.logicalStart ?? '1970-01-01T00:00:00.000Z',
  };
}

function interruption(userSignal: AbortSignal | undefined, run: Deadline) {
  if (userSignal?.aborted) return { status: 'cancelled', code: 'CANCELLED' } as const;
  if (run.expired()) return { status: 'timed_out', code: 'RUN_TIMEOUT' } as const;
  return undefined;
}

async function executeStep(
  listener: OwnedListener, step: PreparedStep, fixtures: ReadonlyJsonValue, captures: CaptureStore,
  replay: ReplayTranscript, run: Deadline, runSignal: AbortSignal, userSignal?: AbortSignal,
): Promise<FinishedStep> {
  const timeout = deadline(step.timeoutMs);
  const signal = AbortSignal.any([runSignal, timeout.signal]);
  const observation: { observedStatus?: number; decision?: ScenarioDecision } = {};
  const reportFailure = () => {
    const interrupted = interruption(userSignal, run);
    if (interrupted !== undefined) return interrupted;
    return timeout.expired() ? { status: 'timed_out', code: 'STEP_TIMEOUT' } as const : undefined;
  };
  const base = { stepId: step.id };
  const work = new WorkBudget();
  try {
    let outgoing: ReturnType<typeof renderStep>;
    try {
      outgoing = renderStep(step, { fixture: fixtures, run: captures.values }, work);
    } catch (error) {
      const code = error instanceof TemplateFailure ? error.code
        : error instanceof RuntimeFailure && error.code === 'WORK_LIMIT' ? 'WORK_LIMIT' : 'RESOURCE_LIMIT';
      if (!(error instanceof RuntimeFailure || error instanceof TemplateFailure)) throw error;
      const { templateDiagnostic } = error;
      const failed = { ...base, status: 'request_render_failed', code,
        ...(templateDiagnostic === undefined ? {} : { templateDiagnostic }) } as const;
      replay.observe(failed, work);
      return { ...base, ...(reportFailure() ?? failed) };
    }
    const beforeDispatch = reportFailure();
    if (beforeDispatch !== undefined) return { ...base, ...beforeDispatch };
    let commit: DecisionEvidence | undefined;
    const response = await exchange(listener, outgoing, signal, observation, (evidence) => { commit = evidence; });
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
    const json = responseJson(response, work);
    const assertions = evaluateAssertions(step.assertions, response, work, json);
    const expired = reportFailure();
    if (expired !== undefined) return { ...base, ...observation, ...expired };
    const checked = { ...base, observedStatus: response.status, decision, assertions };
    const correlationAssertion = step.assertions.slice(0, assertions.length)
      .some((assertion) => assertion.kind === 'header' && assertion.predicate.name === 'x-correlation-id');
    const finish = (result: FinishedStep, values?: ReadonlyJsonValue): FinishedStep => {
      replay.observe(result, work, {
        request: outgoing, response, commit, responseJson: json, ...(values === undefined ? {} : { captures: values }),
      }, correlationAssertion);
      const stopped = reportFailure();
      return stopped === undefined ? result : { ...base, ...observation, ...stopped };
    };
    if (assertions.some((assertion) => assertion.status === 'failed')) return finish({ ...checked, status: 'assertion_failed' });
    if (step.captures.length === 0) return finish({ ...checked, status: 'passed' });
    const failCapture = (code: CaptureErrorCode) =>
      finish({ ...checked, status: 'capture_failed', code, captures: [{ index: 0, status: 'failed', code }] });
    let parsed: ReturnType<typeof json>;
    try {
      parsed = json();
    } catch (error) {
      if (error instanceof RuntimeFailure && error.code === 'WORK_LIMIT') return failCapture(error.code);
      throw error;
    }
    if ('code' in parsed) return failCapture(parsed.code);
    const batch = captures.stage(step.captures, parsed.value, work);
    const beforePublish = reportFailure();
    if (beforePublish !== undefined) return { ...base, ...observation, ...beforePublish };
    if (!batch.ok) return finish({ ...checked, status: 'capture_failed', code: batch.code, captures: batch.outcomes });
    const result = finish({ ...checked, status: 'passed', captures: batch.outcomes }, batch.values);
    if (result.status === 'passed') batch.publish();
    return result;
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

/** Execute one scenario against a single immutable Storage snapshot. */
export async function runScenario(
  snapshot: WorkspaceSnapshot, scenarioId: string, options?: ScenarioRunOptions,
): Promise<ScenarioResult> {
  return runScenarioWithPreflight(snapshot, scenarioId, new WorkBudget(MAX_TEMPLATE_PREFLIGHT_WORK), options);
}

export async function runScenarioWithPreflight(
  snapshot: WorkspaceSnapshot, scenarioId: string, preflight: WorkBudget, options?: ScenarioRunOptions,
): Promise<ScenarioResult> {
  const { signal: userSignal } = options ?? {};
  const scenario = snapshot.getScenario(scenarioId);
  const steps: ScenarioStepResult[] = [];
  const report = {
    formatVersion: SCENARIO_RESULT_VERSION, executionVersion: SCENARIO_EXECUTION_VERSION,
    revision: snapshot.revision, scenarioId: scenario?.id ?? (/^[a-zA-Z0-9-]{1,64}$/.test(scenarioId) ? scenarioId : ''), steps,
  } as const;
  let replay: ReplayTranscript | undefined;
  const skipRemaining = () => {
    for (const step of scenario?.steps.slice(steps.length) ?? []) {
      const skipped = { stepId: step.id, status: 'skipped' } as const;
      steps.push(skipped);
      replay?.observe(skipped, new WorkBudget());
    }
  };
  if (userSignal?.aborted) {
    skipRemaining();
    return { ...report, status: 'cancelled', code: 'CANCELLED',
      replay: { profileVersion: SCENARIO_REPLAY_VERSION, eligible: false, reason: 'OBSERVATIONAL_OUTCOME' } };
  }
  if (scenario === undefined) {
    return { ...report, status: 'invalid', code: 'SCENARIO_NOT_FOUND',
      replay: { profileVersion: SCENARIO_REPLAY_VERSION, eligible: false, reason: 'INVALID_RUN' } };
  }

  const run = deadline(maxRunMs);
  const runSignal = userSignal === undefined ? run.signal : AbortSignal.any([run.signal, userSignal]);
  let owned: Awaited<ReturnType<typeof openOwnedContext>> | undefined;
  let terminal: ScenarioTerminal = { status: 'passed' };
  let cleanupFailed = false;
  try {
    const identity = resolveIdentity(snapshot, scenario.id, options);
    replay = new ReplayTranscript(identity);
    if (scenario.continueOnFailure === true) throw new InvalidScenario('UNSUPPORTED_CAPABILITY');
    if (scenario.steps.length > maxSteps) throw new InvalidScenario('INVALID_REQUEST');
    const prepared = scenario.steps.map((step) => prepareStep(step, preflight));
    const fixtures = fixtureNamespace(snapshot.fixtures);
    const captures = new CaptureStore();
    const services = new Map<string, DeepReadonly<ServiceDefinition>>();
    for (const { serviceId } of prepared) {
      if (services.has(serviceId)) continue;
      const service = snapshot.getService(serviceId);
      if (service === undefined) throw new InvalidScenario('UNKNOWN_SERVICE');
      services.set(serviceId, service);
    }
    const checkAdmission = () => {
      if (interruption(userSignal, run) !== undefined) throw new Error('Run interrupted during preflight.');
    };
    checkAdmission();
    owned = await openOwnedContext(snapshot, [...services.values()], {
      signal: runSignal, preflight,
      run: { captureValues: () => captures.values, logicalDate: new Date(identity.logicalStart).toUTCString(), checkAdmission },
    });
    for (const step of prepared) {
      const stopped = interruption(userSignal, run);
      if (stopped !== undefined) {
        terminal = stopped;
        break;
      }
      const listener = owned.getListener(step.serviceId);
      if (listener === undefined) throw new Error('Missing admitted scenario listener');
      const result = await executeStep(listener, step, fixtures, captures, replay, run, runSignal, userSignal);
      steps.push(result);
      if (result.status === 'passed') continue;
      if (result.status === 'assertion_failed') terminal = { status: result.status };
      else if (result.status === 'capture_failed') terminal = { status: result.status, code: result.code };
      else if (result.status === 'request_render_failed') terminal = { status: result.status, code: result.code };
      else if (result.status === 'infrastructure_error') terminal = { status: result.status, code: result.code };
      else if (result.status === 'cancelled') terminal = { status: result.status, code: result.code };
      else if (result.status === 'timed_out') terminal = { status: result.status, code: result.code };
      break;
    }
  } catch (error) {
    cleanupFailed = error instanceof CleanupFailure;
    const original = error instanceof CleanupFailure ? error.original : error;
    const stopped = interruption(userSignal, run);
    if (stopped !== undefined) terminal = stopped;
    else if (original instanceof InvalidScenario) terminal = { status: 'invalid', code: original.code };
    else if (original instanceof UnsupportedServiceError) terminal = { status: 'invalid', code: 'UNSUPPORTED_CAPABILITY' };
    else if (original instanceof RuntimeFailure) terminal = { status: 'infrastructure_error', code: original.code };
    else terminal = { status: 'infrastructure_error', code: 'LISTENER_START_FAILED' };
  } finally {
    try {
      await owned?.context.close();
      terminal = interruption(userSignal, run) ?? terminal;
    } catch {
      cleanupFailed = true;
    } finally {
      run.close();
    }
  }
  skipRemaining();
  if (cleanupFailed) {
    return { ...report, status: 'infrastructure_error', code: 'CLEANUP_FAILED', originalOutcome: terminal,
      replay: { profileVersion: SCENARIO_REPLAY_VERSION, eligible: false, reason: 'OBSERVATIONAL_OUTCOME',
        ...(replay === undefined ? {} : { identity: replay.identity }) } };
  }
  return { ...report, ...terminal, replay: replay?.finish(terminal) ?? {
    profileVersion: SCENARIO_REPLAY_VERSION, eligible: false,
    reason: terminal.status === 'invalid' ? 'INVALID_RUN' : 'OBSERVATIONAL_OUTCOME',
  } };
}

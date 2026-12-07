import { Buffer } from 'node:buffer';
import type {
  ReplayIdentity,
  ScenarioDecision,
  ScenarioReplay,
  ScenarioResult,
  ScenarioStepResult,
  ScenarioTerminal,
  TemplateDiagnostic,
} from '@api-scenario-studio/mock-runtime';
import type { WorkspaceSnapshot } from '@api-scenario-studio/storage';
import type {
  ActiveRunSummary,
  OutcomeList,
  RunAssertion,
  RunCapture,
  RunIdentity,
  RunReplay,
  RunStep,
  RunTemplateDiagnostic,
  RunTerminal,
  SafeDecision,
  SettledRunDetail,
  TerminalOutcome,
} from './run-api.js';

export const resultLimit = 256 * 1024;
export const outcomeLimit = 32 * 1024;
const mandatoryLimit = resultLimit - outcomeLimit;

function template({ category, location }: TemplateDiagnostic): RunTemplateDiagnostic {
  const { field, component, index } = location;
  if (component === 'occurrence') return { category, location: { field, component, index } };
  if (component !== undefined) return { category, location: { field, component, index } };
  return { category, location: { field } };
}

function summarize<T extends RunAssertion | RunCapture>(outcomes: readonly T[], budget: { left: number }): OutcomeList<T> {
  const items: T[] = [];
  let firstFailure: Extract<T, { status: 'failed' }> | undefined;
  let passed = 0;
  function isFailure(item: T): item is Extract<T, { status: 'failed' }> { return item.status === 'failed'; }
  for (const outcome of outcomes) {
    if (outcome.status === 'passed') passed += 1;
    else if (firstFailure === undefined && isFailure(outcome)) firstFailure = outcome;
    const bytes = Buffer.byteLength(JSON.stringify(outcome)) + Number(items.length > 0);
    if (budget.left >= bytes) {
      budget.left -= bytes;
      items.push(outcome);
    }
    else budget.left = 0;
  }
  return {
    evaluated: outcomes.length,
    passed,
    items,
    omitted: outcomes.length - items.length,
    ...(firstFailure !== undefined && { firstFailure }),
  };
}

function decision(input: ScenarioDecision, service: ReturnType<WorkspaceSnapshot['getService']>): SafeDecision {
  const { kind, correlationId } = input;
  switch (kind) {
    case 'matched': {
      const { matchedRuleId, sequencePosition } = input;
      const rule = service?.rules.find(({ id }) => id === matchedRuleId);
      const counts: Partial<Record<'set' | 'increment' | 'remove', number>> = {};
      for (const effect of rule?.effects ?? []) {
        counts[effect.op] = (counts[effect.op] ?? 0) + 1;
      }
      return {
        kind,
        correlationId,
        matchedRuleId,
        ...(sequencePosition !== undefined && { sequencePosition }),
        ...(rule !== undefined && { configuredEffectCounts: counts }),
      };
    }
    case 'engine_error':
      return {
        kind,
        correlationId,
        code: input.code,
        ...(input.matchedRuleId !== undefined && { matchedRuleId: input.matchedRuleId }),
        ...(input.templateDiagnostic !== undefined && { templateDiagnostic: template(input.templateDiagnostic) }),
      };
    case 'no_match': return { kind, correlationId, reason: input.reason };
    case 'request_error': return { kind, correlationId };
  }
}

function step(input: ScenarioStepResult, service: ReturnType<WorkspaceSnapshot['getService']>, budget: { left: number }): RunStep {
  const { status, stepId } = input;
  switch (status) {
    case 'passed':
    case 'assertion_failed':
    case 'capture_failed': {
      const assertions = input.assertions.map((item): RunAssertion => item.status === 'passed'
        ? { index: item.index, status: 'passed' } : { index: item.index, status: 'failed', code: item.code });
      const observed = {
        stepId,
        observedStatus: input.observedStatus,
        decision: decision(input.decision, service),
        assertions: summarize(assertions, budget),
      };
      if (status === 'assertion_failed') return { ...observed, status };
      if (input.captures === undefined) {
        if (status === 'capture_failed') throw new Error('Missing capture outcomes.');
        return { ...observed, status };
      }
      const captures = summarize(input.captures.map((item): RunCapture => item.status === 'passed'
        ? { index: item.index, status: 'passed' } : { index: item.index, status: 'failed', code: item.code }), budget);
      return input.status === 'capture_failed'
        ? { ...observed, status: input.status, code: input.code, captures, captureBatch: 'not-committed' }
        : { ...observed, status: 'passed', captures, captureBatch: 'committed' };
    }
    case 'request_render_failed':
      return {
        stepId,
        status,
        code: input.code,
        ...(input.templateDiagnostic !== undefined && { templateDiagnostic: template(input.templateDiagnostic) }),
      };
    case 'infrastructure_error':
    case 'timed_out':
    case 'cancelled': {
      const observed = {
        stepId,
        ...(input.observedStatus !== undefined && { observedStatus: input.observedStatus }),
        ...(input.decision !== undefined && { decision: decision(input.decision, service) }),
      };
      if (input.status === 'infrastructure_error') return { ...observed, status: input.status, code: input.code };
      if (input.status === 'timed_out') return { ...observed, status: input.status, code: input.code };
      return { ...observed, status: 'cancelled', code: input.code };
    }
    case 'skipped': return { stepId, status };
  }
}

function terminal(input: ScenarioTerminal): TerminalOutcome {
  switch (input.status) {
    case 'passed':
    case 'assertion_failed': return { status: input.status };
    case 'capture_failed': return { status: input.status, code: input.code };
    case 'request_render_failed': return { status: input.status, code: input.code };
    case 'invalid': return { status: input.status, code: input.code };
    case 'infrastructure_error': return { status: input.status, code: input.code };
    case 'timed_out': return { status: input.status, code: input.code };
    case 'cancelled': return { status: input.status, code: input.code };
  }
}

function replay(input: ScenarioReplay): RunReplay {
  function identity({ scenarioId, revision, seed, logicalStart, executionVersion }: ReplayIdentity): RunIdentity {
    return { scenarioId, revision, seed, logicalStart, executionVersion };
  }
  const { profileVersion } = input;
  if (input.eligible) {
    return { profileVersion, eligible: true, identity: identity(input.identity), fingerprint: input.fingerprint };
  }
  return {
    profileVersion,
    eligible: false,
    reason: input.reason,
    ...(input.identity !== undefined && { identity: identity(input.identity) }),
  };
}

export function projectRun(meta: ActiveRunSummary, result: ScenarioResult, snapshot: WorkspaceSnapshot, detailLimit = outcomeLimit) {
  if (result.revision !== meta.revision || result.scenarioId !== meta.scenarioId
    || result.formatVersion !== 1 || result.executionVersion !== 1 || result.steps.length > 200) {
    throw new Error('Runner result is incompatible with the admitted record.');
  }
  const scenario = snapshot.getScenario(meta.scenarioId);
  const budget = { left: detailLimit };
  const outcome: RunTerminal = 'originalOutcome' in result
    ? { status: result.status, code: result.code, originalOutcome: terminal(result.originalOutcome) }
    : terminal(result);
  const detail: SettledRunDetail = {
    id: meta.id,
    requestId: meta.requestId,
    scenarioId: meta.scenarioId,
    revision: meta.revision,
    elapsedMs: meta.elapsedMs,
    phase: 'settled',
    outcome,
    formatVersion: result.formatVersion,
    executionVersion: result.executionVersion,
    replay: replay(result.replay),
    steps: result.steps.map((value, index) => {
      const id = scenario?.steps[index]?.request.serviceId;
      return step(value, id === undefined ? undefined : snapshot.getService(id), budget);
    }),
  };
  const text = JSON.stringify(detail);
  const bytes = Buffer.byteLength(text);
  if (bytes > resultLimit || bytes - (detailLimit - budget.left) > mandatoryLimit) {
    throw new Error('Run projection exceeds the retention limit.');
  }
  return { detail, text, bytes };
}

import type {
  AssertionOutcome,
  CaptureOutcome,
  ScenarioDecision,
  ScenarioReplay,
  ScenarioStepResult,
  ScenarioTerminal,
  TemplateDiagnostic,
} from '@api-scenario-studio/mock-runtime';

type Code<U, S> = Extract<U, { status: S }> extends { code: infer C } ? C : never;

export type TerminalOutcome =
  | { readonly status: 'passed' | 'assertion_failed' }
  | { readonly status: 'capture_failed'; readonly code: Code<ScenarioTerminal, 'capture_failed'> }
  | { readonly status: 'request_render_failed'; readonly code: Code<ScenarioTerminal, 'request_render_failed'> }
  | { readonly status: 'invalid'; readonly code: Code<ScenarioTerminal, 'invalid'> }
  | { readonly status: 'infrastructure_error'; readonly code: Code<ScenarioTerminal, 'infrastructure_error'> }
  | { readonly status: 'timed_out'; readonly code: Code<ScenarioTerminal, 'timed_out'> }
  | { readonly status: 'cancelled'; readonly code: 'CANCELLED' };

export type RunTerminal = TerminalOutcome
  | { readonly status: 'infrastructure_error'; readonly code: 'CLEANUP_FAILED'; readonly originalOutcome: TerminalOutcome };
export type RunControlFailure = { readonly status: 'control_error'; readonly code: 'RUN_RESULT_UNAVAILABLE' };
export type RunIdentity = {
  readonly scenarioId: string;
  readonly revision: string;
  readonly seed: number;
  readonly logicalStart: string;
  readonly executionVersion: 1;
};
export type RunReplay = { readonly profileVersion: 1 } & (
  | { readonly eligible: true; readonly identity: RunIdentity; readonly fingerprint: string }
  | { readonly eligible: false; readonly identity?: RunIdentity; readonly reason: Extract<ScenarioReplay, { eligible: false }>['reason'] }
);
export interface RunRequest {
  readonly scenarioId: string;
  readonly revision: string;
  readonly seed?: number;
  readonly logicalStart?: string;
}
interface RunMetadata {
  readonly id: string;
  readonly requestId: string;
  readonly scenarioId: string;
  readonly revision: string;
  readonly elapsedMs: number;
}
export type ActiveRunSummary = RunMetadata & { readonly phase: 'running' | 'cancelling' };
export type RunSummary = ActiveRunSummary | (RunMetadata & {
  readonly phase: 'settled';
  readonly outcome: RunTerminal | RunControlFailure;
});
export interface RunList {
  readonly runs: readonly RunSummary[];
}
export interface ScenarioList {
  readonly revision: string;
  readonly scenarios: readonly { readonly id: string; readonly name: string; readonly stepCount: number }[];
}

type IndexedOutcome<C> =
  | { readonly index: number; readonly status: 'passed' }
  | { readonly index: number; readonly status: 'failed'; readonly code: C };
export type RunAssertion = IndexedOutcome<Code<AssertionOutcome, 'failed'>>;
export type RunCapture = IndexedOutcome<Code<CaptureOutcome, 'failed'>>;
export interface OutcomeList<T> {
  readonly evaluated: number;
  readonly passed: number;
  readonly items: readonly T[];
  readonly omitted: number;
  readonly firstFailure?: Extract<T, { status: 'failed' }>;
}

export type RunTemplateDiagnostic = {
  readonly category: TemplateDiagnostic['category'];
  readonly location:
    | { readonly field: 'targetTemplate' | 'headerTemplates' | 'bodyTemplate'; readonly component?: never; readonly index?: never }
    | { readonly field: 'targetTemplate'; readonly component: 'segment' | 'query'; readonly index: number }
    | { readonly field: 'headerTemplates'; readonly component: 'occurrence'; readonly index: number };
};
export type SafeDecision = { readonly correlationId: string } & (
  | {
    readonly kind: 'matched';
    readonly matchedRuleId: string;
    readonly sequencePosition?: number;
    readonly configuredEffectCounts?: Readonly<Partial<Record<'set' | 'increment' | 'remove', number>>>;
  }
  | { readonly kind: 'no_match'; readonly reason: Extract<ScenarioDecision, { kind: 'no_match' }>['reason'] }
  | { readonly kind: 'request_error' }
  | {
    readonly kind: 'engine_error';
    readonly code: Extract<ScenarioDecision, { kind: 'engine_error' }>['code'];
    readonly matchedRuleId?: string;
    readonly templateDiagnostic?: RunTemplateDiagnostic;
  }
);

interface Observation {
  readonly observedStatus?: number;
  readonly decision?: SafeDecision;
}
interface EvaluatedStep {
  readonly observedStatus: number;
  readonly decision: SafeDecision;
  readonly assertions: OutcomeList<RunAssertion>;
}
interface CaptureBatch {
  readonly captures: OutcomeList<RunCapture>;
  readonly captureBatch: 'committed' | 'not-committed';
}

export type RunStep = { readonly stepId: string } & (
  | ({ readonly status: 'passed' } & EvaluatedStep & (CaptureBatch | { readonly captures?: never; readonly captureBatch?: never }))
  | ({ readonly status: 'assertion_failed' } & EvaluatedStep)
  | ({ readonly status: 'capture_failed'; readonly code: Code<ScenarioStepResult, 'capture_failed'> } & EvaluatedStep & CaptureBatch)
  | { readonly status: 'request_render_failed'; readonly code: Code<ScenarioStepResult, 'request_render_failed'>; readonly templateDiagnostic?: RunTemplateDiagnostic }
  | (Observation & { readonly status: 'infrastructure_error'; readonly code: Code<ScenarioStepResult, 'infrastructure_error'> })
  | (Observation & { readonly status: 'timed_out'; readonly code: Code<ScenarioStepResult, 'timed_out'> })
  | (Observation & { readonly status: 'cancelled'; readonly code: 'CANCELLED' })
  | { readonly status: 'skipped' }
);
export type SettledRunDetail = RunMetadata & {
  readonly phase: 'settled';
  readonly outcome: RunTerminal;
  readonly formatVersion: 1;
  readonly executionVersion: 1;
  readonly replay: RunReplay;
  readonly steps: readonly RunStep[];
};
export type RunDetail = ActiveRunSummary | SettledRunDetail
  | (RunMetadata & { readonly phase: 'settled'; readonly outcome: RunControlFailure });

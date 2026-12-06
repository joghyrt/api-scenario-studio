import type { NoMatchReason } from './rules.js';

type InvalidContextCode = 'UNKNOWN_SERVICE' | 'DUPLICATE_SERVICE' | 'UNSUPPORTED_CAPABILITY';
export type EngineErrorCode = 'RESOURCE_LIMIT' | 'WORK_LIMIT' | 'STATE_EFFECT_FAILED'
  | 'RESPONSE_PREPARATION_FAILED' | 'RESPONSE_RENDER_FAILED';

export type RuntimeErrorCode = InvalidContextCode | EngineErrorCode | 'LISTENER_START_FAILED' | 'CANCELLED'
  | 'SCENARIO_NOT_FOUND' | 'INVALID_REQUEST' | 'STEP_TIMEOUT' | 'RUN_TIMEOUT' | 'HTTP_FAILED' | 'DECISION_UNAVAILABLE'
  | 'INVALID_RUN_OPTIONS' | 'REPLAY_REVISION_MISMATCH' | 'REPLAY_EXECUTION_VERSION_MISMATCH' | 'CLEANUP_FAILED'
  | CaptureErrorCode | RequestRenderCode;

export interface RequestDecision {
  readonly route?: string;
  readonly matchedRuleId?: string;
  readonly sequencePosition?: number;
  readonly noMatchReason?: NoMatchReason;
  readonly engineError?: EngineErrorCode;
  readonly templateDiagnostic?: TemplateDiagnostic;
}

export interface RequestRecord extends RequestDecision {
  readonly correlationId: string;
  readonly method: string;
  /** Null if the connection closed before a response was sent. */
  readonly status: number | null;
  readonly durationMs: number;
  readonly delivery: 'completed' | 'interrupted';
}

export interface ListenerJournal {
  readonly entries: readonly RequestRecord[];
  readonly dropped: number;
}

export interface ContextJournal {
  readonly entries: readonly (RequestRecord & { readonly serviceId: string })[];
  readonly dropped: number;
}

export interface MockListenerView {
  readonly url: string;
  recentRequests(): ListenerJournal;
}

export interface MockListener {
  readonly url: string;
  /** Completed requests in completion order, oldest first. */
  recentRequests(): readonly RequestRecord[];
  /** Return false while a request is active or the listener is closing. */
  resetSequences(): boolean;
  close(this: void): Promise<void>;
}

export interface MockContext {
  readonly revision: string;
  getListener(serviceId: string): MockListenerView | undefined;
  recentRequests(): ContextJournal;
  reset(): { readonly status: 'reset' | 'busy' | 'closed' }
    | { readonly status: 'infrastructure_error'; readonly code: 'RESOURCE_LIMIT' };
  close(this: void): Promise<void>;
}

export interface ContextOpenOptions {
  readonly serviceIds?: readonly string[];
  readonly signal?: AbortSignal;
}

export type ContextOpenResult =
  | { readonly status: 'opened'; readonly context: MockContext }
  | { readonly status: 'invalid'; readonly code: InvalidContextCode }
  | { readonly status: 'infrastructure_error'; readonly code: 'RESOURCE_LIMIT' | 'LISTENER_START_FAILED' }
  | { readonly status: 'cancelled'; readonly code: 'CANCELLED' };

export type ScenarioDecision =
  | { readonly kind: 'matched'; readonly correlationId: string; readonly matchedRuleId: string; readonly sequencePosition?: number }
  | { readonly kind: 'no_match'; readonly correlationId: string; readonly reason: NoMatchReason }
  | { readonly kind: 'engine_error'; readonly correlationId: string; readonly code: EngineErrorCode;
      readonly matchedRuleId?: string; readonly templateDiagnostic?: TemplateDiagnostic }
  | { readonly kind: 'request_error'; readonly correlationId: string };

export type AssertionOutcome =
  | { readonly status: 'passed'; readonly index: number }
  | { readonly status: 'failed'; readonly index: number; readonly code:
    'PREDICATE_MISMATCH' | 'JSON_BODY_MISSING' | 'JSON_BODY_UNSUPPORTED' | 'JSON_BODY_INVALID' };

export type CaptureErrorCode = 'CAPTURE_POINTER_MISSING' | 'CAPTURE_LIMIT' | 'WORK_LIMIT'
  | 'JSON_BODY_MISSING' | 'JSON_BODY_UNSUPPORTED' | 'JSON_BODY_INVALID';
export type CaptureOutcome =
  | { readonly status: 'passed'; readonly index: number }
  | { readonly status: 'failed'; readonly index: number; readonly code: CaptureErrorCode };
export type RequestRenderCode = 'LOOKUP_MISSING' | 'INTERPOLATION_TYPE' | 'HTTP_ADMISSION' | 'RESOURCE_LIMIT' | 'WORK_LIMIT';

export type TemplateLocation =
  | { readonly field: 'targetTemplate' | 'headerTemplates' | 'bodyTemplate'; readonly component?: never; readonly index?: never }
  | { readonly field: 'targetTemplate'; readonly component: 'segment' | 'query'; readonly index: number }
  | { readonly field: 'headerTemplates'; readonly component: 'occurrence'; readonly index: number };

export interface TemplateDiagnostic {
  readonly category: RequestRenderCode;
  readonly location: TemplateLocation;
}

type ScenarioInfrastructureCode = EngineErrorCode | 'LISTENER_START_FAILED'
  | 'HTTP_FAILED' | 'DECISION_UNAVAILABLE';
type ScenarioTimeoutCode = 'STEP_TIMEOUT' | 'RUN_TIMEOUT';

interface ScenarioObservation {
  readonly observedStatus?: number;
  readonly decision?: ScenarioDecision;
}

export type ScenarioStepResult = { readonly stepId: string } & (
  | ({ readonly status: 'passed' | 'assertion_failed'; readonly assertions: readonly AssertionOutcome[];
      readonly captures?: readonly CaptureOutcome[];
      readonly observedStatus: number; readonly decision: ScenarioDecision })
  | { readonly status: 'capture_failed'; readonly code: CaptureErrorCode; readonly captures: readonly CaptureOutcome[];
      readonly observedStatus: number; readonly decision: ScenarioDecision; readonly assertions: readonly AssertionOutcome[] }
  | { readonly status: 'request_render_failed'; readonly code: RequestRenderCode; readonly templateDiagnostic?: TemplateDiagnostic }
  | (ScenarioObservation & { readonly status: 'infrastructure_error'; readonly code: ScenarioInfrastructureCode })
  | (ScenarioObservation & { readonly status: 'timed_out'; readonly code: ScenarioTimeoutCode })
  | (ScenarioObservation & { readonly status: 'cancelled'; readonly code: 'CANCELLED' })
  | { readonly status: 'skipped' }
);

export const SCENARIO_RESULT_VERSION = 1;
export const SCENARIO_EXECUTION_VERSION = 1;
export const SCENARIO_REPLAY_VERSION = 1;

export interface ReplayIdentity {
  readonly revision: string;
  readonly scenarioId: string;
  readonly seed: number;
  readonly logicalStart: string;
  readonly executionVersion: typeof SCENARIO_EXECUTION_VERSION;
}

export type ScenarioReplay = { readonly profileVersion: typeof SCENARIO_REPLAY_VERSION } & (
  | { readonly eligible: true; readonly identity: ReplayIdentity; readonly fingerprint: string }
  | { readonly eligible: false; readonly identity?: ReplayIdentity; readonly reason:
    'INVALID_RUN' | 'OBSERVATIONAL_OUTCOME' | 'VOLATILE_CORRELATION' | 'NORMALIZATION_LIMIT' }
);

export type ScenarioTerminal =
  | { readonly status: 'passed' }
  | { readonly status: 'assertion_failed' }
  | { readonly status: 'capture_failed'; readonly code: CaptureErrorCode }
  | { readonly status: 'request_render_failed'; readonly code: RequestRenderCode }
  | { readonly status: 'invalid'; readonly code: 'SCENARIO_NOT_FOUND' | 'UNKNOWN_SERVICE' | 'UNSUPPORTED_CAPABILITY'
    | 'INVALID_REQUEST' | 'INVALID_RUN_OPTIONS' | 'REPLAY_REVISION_MISMATCH' | 'REPLAY_EXECUTION_VERSION_MISMATCH' }
  | { readonly status: 'infrastructure_error'; readonly code: ScenarioInfrastructureCode }
  | { readonly status: 'cancelled'; readonly code: 'CANCELLED' }
  | { readonly status: 'timed_out'; readonly code: ScenarioTimeoutCode };

export type ScenarioResult = {
  readonly formatVersion: typeof SCENARIO_RESULT_VERSION;
  readonly executionVersion: typeof SCENARIO_EXECUTION_VERSION;
  readonly revision: string;
  readonly scenarioId: string;
  readonly steps: readonly ScenarioStepResult[];
  readonly replay: ScenarioReplay;
} & (
  | ScenarioTerminal
  | { readonly status: 'infrastructure_error'; readonly code: 'CLEANUP_FAILED'; readonly originalOutcome: ScenarioTerminal }
);

export interface ScenarioRunOptions {
  readonly signal?: AbortSignal;
  readonly seed?: number;
  readonly logicalStart?: string;
  readonly expectedRevision?: string;
  readonly expectedExecutionVersion?: number;
}

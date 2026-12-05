import type { NoMatchReason } from './rules.js';

type InvalidContextCode = 'UNKNOWN_SERVICE' | 'DUPLICATE_SERVICE' | 'UNSUPPORTED_CAPABILITY';
export type EngineErrorCode = 'RESOURCE_LIMIT' | 'WORK_LIMIT' | 'STATE_EFFECT_FAILED' | 'RESPONSE_PREPARATION_FAILED';

export type RuntimeErrorCode = InvalidContextCode | EngineErrorCode | 'LISTENER_START_FAILED' | 'CANCELLED'
  | 'SCENARIO_NOT_FOUND' | 'INVALID_REQUEST' | 'STEP_TIMEOUT' | 'RUN_TIMEOUT' | 'HTTP_FAILED' | 'DECISION_UNAVAILABLE';

export interface RequestDecision {
  readonly route?: string;
  readonly matchedRuleId?: string;
  readonly sequencePosition?: number;
  readonly noMatchReason?: NoMatchReason;
  readonly engineError?: EngineErrorCode;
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

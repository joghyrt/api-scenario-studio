import type { JsonValue } from './json.js';

export type HeaderValue = string | readonly string[];
export type HeaderMap = Readonly<Record<string, HeaderValue>>;

export interface ResponseDefinition {
  readonly status: number;
  readonly headers?: HeaderMap;
  readonly body?: JsonValue;
  readonly delayMs?: number;
}

export type SequencePolicy = 'repeatLast' | 'cycle' | 'exhaust';

export interface ResponseSequence {
  readonly policy: SequencePolicy;
  readonly responses: readonly ResponseDefinition[];
}

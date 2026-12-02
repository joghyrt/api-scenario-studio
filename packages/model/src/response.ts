import type { BodyFields, HeaderTemplates } from './template.js';

export type HeaderValue = string | readonly string[];
export type HeaderMap = Readonly<Record<string, HeaderValue>>;

export type ResponseDefinition = BodyFields & {
  readonly status: number;
  readonly headers?: HeaderMap;
  readonly headerTemplates?: HeaderTemplates;
  readonly delayMs?: number;
};

export type SequencePolicy = 'repeatLast' | 'cycle' | 'exhaust';

export interface ResponseSequence {
  readonly policy: SequencePolicy;
  readonly responses: readonly ResponseDefinition[];
}

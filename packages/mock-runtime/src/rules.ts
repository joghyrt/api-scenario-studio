import { METHODS } from 'node:http';
import type { SequencePolicy, ServiceDefinition } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { prepareResponse } from './http-message.js';
import type { PreparedResponse } from './http-message.js';
import { matchesBody, matchRequestHead, prepareMatch } from './matching.js';
import type { PreparedMatch, RequestMismatch } from './matching.js';
import type { RequestTarget } from './request-target.js';

export class UnsupportedServiceError extends Error {
  constructor(serviceId: string, detail: string) {
    super(`Service "${serviceId}" is unsupported in M2.2. ${detail}`);
    this.name = 'UnsupportedServiceError';
  }
}

interface PreparedRule {
  readonly id: string;
  readonly priority: number;
  readonly route: string;
  readonly match: PreparedMatch;
  readonly responses: readonly PreparedResponse[];
  readonly policy: SequencePolicy | undefined;
}

export function prepareRules(service: DeepReadonly<ServiceDefinition>): readonly PreparedRule[] {
  const unsupported = (detail: string) => new UnsupportedServiceError(service.id, detail);
  if (service.initialState !== undefined) throw unsupported('Initial state requires stateful execution.');

  const rules: PreparedRule[] = [];
  for (const rule of service.rules) {
    if (rule.enabled === false) continue;
    const refuse = (detail: string) => unsupported(`Rule "${rule.id}" ${detail}`);
    const match = prepareMatch(structuredClone(rule.match));
    if (match.method !== 'ANY' && (!METHODS.includes(match.method) || match.method === 'CONNECT')) {
      throw refuse('requires an unsupported HTTP method.');
    }
    if (rule.match.state !== undefined) throw refuse('requires unsupported state predicates.');
    if (rule.effects !== undefined) throw refuse('requires unsupported state effects.');
    const responses = rule.response === undefined ? rule.sequence.responses : [rule.response];
    rules.push({
      id: rule.id, route: rule.match.path, priority: rule.priority, match,
      responses: responses.map((response) => prepareResponse(response, refuse)),
      policy: rule.sequence?.policy,
    });
  }
  return rules.sort((left, right) => right.priority - left.priority);
}

export type NoMatchReason = RequestMismatch | 'BODY_MISMATCH' | 'SEQUENCE_EXHAUSTED' | 'NO_ENABLED_RULES';

const mismatchDepth: Record<NoMatchReason, number> = {
  NO_ENABLED_RULES: 0,
  PATH_MISMATCH: 1,
  METHOD_MISMATCH: 2,
  HEADER_MISMATCH: 3,
  QUERY_MISMATCH: 4,
  BODY_MISMATCH: 5,
  SEQUENCE_EXHAUSTED: 6,
};

interface InvalidBody {
  readonly ok: false;
  readonly status: 400 | 413 | 415;
  readonly code: string;
}

export type RequestBody = { readonly ok: true; readonly value: ReadonlyJsonValue | undefined } | InvalidBody;

interface SelectedResponse {
  readonly kind: 'response';
  readonly route: string;
  readonly ruleId: string;
  readonly response: PreparedResponse;
  readonly sequencePosition?: number;
}

type Selection = SelectedResponse
  | { readonly kind: 'no-match'; readonly reason: NoMatchReason }
  | { readonly kind: 'invalid-body'; readonly error: InvalidBody };

export function selectResponse(
  rules: readonly PreparedRule[], positions: Map<string, number>, method: string, target: RequestTarget,
  headers: ReadonlyMap<string, readonly string[]>, readBody: () => RequestBody,
): Selection {
  let reason: NoMatchReason = 'NO_ENABLED_RULES';
  let body: RequestBody | undefined;
  const note = (candidate: NoMatchReason) => {
    if (mismatchDepth[candidate] > mismatchDepth[reason]) reason = candidate;
  };
  for (const { id, route, match, responses, policy } of rules) {
    const mismatch = matchRequestHead(match, method, target, headers);
    if (mismatch !== undefined) {
      note(mismatch);
      continue;
    }

    const position = positions.get(id) ?? 0;
    const response = responses[position];
    if (response === undefined) {
      note('SEQUENCE_EXHAUSTED');
      continue;
    }
    if (match.body.length > 0) {
      body ??= readBody();
      if (!body.ok) return { kind: 'invalid-body', error: body };
      if (!matchesBody(match, body.value)) {
        note('BODY_MISMATCH');
        continue;
      }
    }

    const selected = { kind: 'response', ruleId: id, route, response } as const;
    if (policy === undefined) return selected;
    // Reserve the entry in the same synchronous turn as matching, before any response delay.
    const next = position + 1;
    if (policy === 'repeatLast') positions.set(id, Math.min(next, responses.length - 1));
    else if (policy === 'cycle') positions.set(id, next % responses.length);
    else positions.set(id, next);
    return { ...selected, sequencePosition: next };
  }
  return { kind: 'no-match', reason };
}

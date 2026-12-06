import { METHODS } from 'node:http';
import type { SequencePolicy, ServiceDefinition, StateEffect } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { matchesJson } from './json-predicate.js';
import { MAX_EFFECTS } from './limits.js';
import type { WorkBudget } from './limits.js';
import { matchesBody, matchRequestHead, prepareMatch } from './matching.js';
import type { PreparedMatch, RequestMismatch } from './matching.js';
import type { RequestTarget } from './request-target.js';
import { prepareResponsePlan } from './response.js';
import type { ResponsePlan } from './response.js';

export class UnsupportedServiceError extends Error {
  constructor(serviceId: string, detail: string) {
    super(`Service "${serviceId}" is unsupported by the mock runtime. ${detail}`);
    this.name = 'UnsupportedServiceError';
  }
}

export interface PreparedRule {
  readonly id: string;
  readonly priority: number;
  readonly route: string;
  readonly match: PreparedMatch;
  readonly responses: readonly ResponsePlan[];
  readonly policy: SequencePolicy | undefined;
  readonly effects: readonly DeepReadonly<StateEffect>[];
}

export function prepareRules(
  service: DeepReadonly<ServiceDefinition>, budget: WorkBudget, pinned: boolean,
): readonly PreparedRule[] {
  const unsupported = (detail: string) => new UnsupportedServiceError(service.id, detail);
  const rules: PreparedRule[] = [];
  for (const rule of service.rules) {
    if (rule.enabled === false) continue;
    const refuse = (detail: string) => unsupported(`Rule "${rule.id}" ${detail}`);
    const match = prepareMatch(structuredClone(rule.match));
    if (match.method !== 'ANY' && (!METHODS.includes(match.method) || match.method === 'CONNECT')) {
      throw refuse('requires an unsupported HTTP method.');
    }
    if ((rule.effects?.length ?? 0) > MAX_EFFECTS) throw refuse('exceeds the 256 effect limit.');
    const responses = rule.response === undefined ? rule.sequence.responses : [rule.response];
    rules.push({
      id: rule.id, route: rule.match.path, priority: rule.priority, match,
      responses: responses.map((response) => prepareResponsePlan(response, budget, pinned, refuse)),
      policy: rule.sequence?.policy,
      effects: structuredClone(rule.effects ?? []),
    });
  }
  return rules.sort((left, right) => right.priority - left.priority);
}

export type NoMatchReason = RequestMismatch | 'BODY_MISMATCH' | 'STATE_MISMATCH' | 'SEQUENCE_EXHAUSTED' | 'NO_ENABLED_RULES';

const mismatchDepth: Record<NoMatchReason, number> = {
  NO_ENABLED_RULES: 0,
  PATH_MISMATCH: 1,
  METHOD_MISMATCH: 2,
  HEADER_MISMATCH: 3,
  QUERY_MISMATCH: 4,
  BODY_MISMATCH: 5,
  STATE_MISMATCH: 6,
  SEQUENCE_EXHAUSTED: 7,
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
  readonly response: ResponsePlan;
  readonly match: PreparedMatch;
  readonly sequencePosition?: number;
  readonly nextPosition?: number;
  readonly effects: readonly DeepReadonly<StateEffect>[];
}

type Selection = SelectedResponse
  | { readonly kind: 'no-match'; readonly reason: NoMatchReason }
  | { readonly kind: 'invalid-body'; readonly error: InvalidBody };

export function selectResponse(
  rules: readonly PreparedRule[], positions: ReadonlyMap<string, number>, method: string, target: RequestTarget,
  headers: ReadonlyMap<string, readonly string[]>, readBody: () => RequestBody, state: ReadonlyJsonValue,
  budget: WorkBudget,
): Selection {
  let reason: NoMatchReason = 'NO_ENABLED_RULES';
  let body: RequestBody | undefined;
  const note = (candidate: NoMatchReason) => {
    if (mismatchDepth[candidate] > mismatchDepth[reason]) reason = candidate;
  };
  for (const { id, route, match, responses, policy, effects } of rules) {
    budget.spend();
    const mismatch = matchRequestHead(match, method, target, headers, budget);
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
      if (!matchesBody(match, body.value, budget)) {
        note('BODY_MISMATCH');
        continue;
      }
    }
    if (!matchesJson(match.state, state, budget)) {
      note('STATE_MISMATCH');
      continue;
    }
    const selected = { kind: 'response', ruleId: id, route, response, effects, match } as const;
    if (policy === undefined) return selected;
    const next = position + 1;
    const nextPosition = policy === 'repeatLast' ? Math.min(next, responses.length - 1)
      : policy === 'cycle' ? next % responses.length : next;
    return { ...selected, sequencePosition: next, nextPosition };
  }
  return { kind: 'no-match', reason };
}

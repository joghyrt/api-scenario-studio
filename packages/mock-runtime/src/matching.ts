import type { MatchDefinition, NamedPredicate } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { matchesJson, matchesNamed, preparePredicate } from './json-predicate.js';
import type { PreparedPredicate } from './json-predicate.js';
import { WorkBudget } from './limits.js';
import type { RequestTarget } from './request-target.js';

export interface PreparedMatch {
  readonly method: string;
  readonly segments: readonly string[];
  readonly headers: readonly NamedPredicate[];
  readonly query: readonly NamedPredicate[];
  readonly body: readonly PreparedPredicate[];
  readonly state: readonly PreparedPredicate[];
}

export function prepareMatch(match: DeepReadonly<MatchDefinition>): PreparedMatch {
  return {
    method: match.method.toUpperCase(),
    segments: match.path.slice(1).split('/'),
    headers: match.headers?.map((predicate) => ({ ...predicate, name: predicate.name.toLowerCase() })) ?? [],
    query: match.query ?? [],
    body: match.body?.map(preparePredicate) ?? [],
    state: match.state?.map(preparePredicate) ?? [],
  };
}

export type RequestMismatch = 'PATH_MISMATCH' | 'METHOD_MISMATCH' | 'HEADER_MISMATCH' | 'QUERY_MISMATCH';

export function matchRequestHead(
  match: PreparedMatch, method: string, target: RequestTarget, headers: ReadonlyMap<string, readonly string[]>,
  budget = new WorkBudget(),
): RequestMismatch | undefined {
  if (match.segments.length !== target.segments.length || !match.segments.every((pattern, index) => {
    budget.spend();
    const segment = target.segments[index];
    if (segment === undefined) return false;
    budget.bulk(Math.min(pattern.length, segment.raw.length));
    return pattern.startsWith('{') ? segment.decoded !== '' : pattern === segment.raw;
  })) return 'PATH_MISMATCH';
  if (match.method !== 'ANY' && method !== match.method) return 'METHOD_MISMATCH';
  if (!matchesNamed(match.headers, headers, budget)) return 'HEADER_MISMATCH';
  if (!matchesNamed(match.query, target.query, budget)) return 'QUERY_MISMATCH';
  return undefined;
}

export function matchesBody(match: PreparedMatch, body: ReadonlyJsonValue | undefined, budget = new WorkBudget()): boolean {
  return matchesJson(match.body, body, budget);
}

export function matchedVariables(match: PreparedMatch, target: RequestTarget, work: WorkBudget): ReadonlyJsonValue {
  const variables: Record<string, string> = {};
  for (const [index, pattern] of match.segments.entries()) {
    work.spend();
    const segment = target.segments[index];
    if (pattern.startsWith('{') && segment !== undefined) {
      work.bulk(pattern.length + segment.decoded.length);
      Object.defineProperty(variables, pattern.slice(1, -1), { value: segment.decoded, enumerable: true });
    }
  }
  return variables;
}

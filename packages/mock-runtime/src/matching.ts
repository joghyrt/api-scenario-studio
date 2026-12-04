import type { MatchDefinition, NamedPredicate, ValuePredicate } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import type { RequestTarget } from './request-target.js';

type JsonPredicate = ValuePredicate<ReadonlyJsonValue>;

export interface PreparedMatch {
  readonly method: string;
  readonly segments: readonly string[];
  readonly headers: readonly NamedPredicate[];
  readonly query: readonly NamedPredicate[];
  readonly body: readonly { readonly tokens: readonly string[]; readonly predicate: JsonPredicate }[];
}

export function prepareMatch(match: DeepReadonly<MatchDefinition>): PreparedMatch {
  return {
    method: match.method.toUpperCase(),
    segments: match.path.slice(1).split('/'),
    headers: match.headers?.map((predicate) => ({ ...predicate, name: predicate.name.toLowerCase() })) ?? [],
    query: match.query ?? [],
    body: match.body?.map((predicate) => ({
      tokens: predicate.pointer === '' ? [] : predicate.pointer.slice(1).split('/').map((token) =>
        token.replaceAll('~1', '/').replaceAll('~0', '~')),
      predicate,
    })) ?? [],
  };
}

function isArray(value: ReadonlyJsonValue): value is readonly ReadonlyJsonValue[] {
  return Array.isArray(value);
}

const arrayIndex = /^(?:0|[1-9][0-9]*)$/;

function lookup(value: ReadonlyJsonValue | undefined, tokens: readonly string[]): ReadonlyJsonValue | undefined {
  for (const token of tokens) {
    if (value === undefined || value === null || typeof value !== 'object') return undefined;
    if (isArray(value)) {
      if (token.length > String(value.length).length || !arrayIndex.test(token)) return undefined;
      const index = Number(token);
      value = index < value.length ? value[index] : undefined;
    } else {
      value = Object.hasOwn(value, token) ? value[token] : undefined;
    }
  }
  return value;
}

function equals(left: ReadonlyJsonValue | undefined, right: ReadonlyJsonValue | undefined): boolean {
  if (left === right) return true;
  if (left === undefined || left === null || typeof left !== 'object' ||
      right === undefined || right === null || typeof right !== 'object') return false;
  if (isArray(left)) {
    return isArray(right) && left.length === right.length && left.every((element, index) => equals(element, right[index]));
  }
  if (isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && equals(left[key], right[key]));
}

function matchesValue(value: ReadonlyJsonValue | undefined, predicate: JsonPredicate): boolean {
  if (value === undefined) return false;
  switch (predicate.op) {
    case 'exists': return true;
    case 'eq': return equals(value, predicate.value);
    case 'contains': return typeof value === 'string' && value.includes(predicate.value);
    case 'oneOf': return predicate.value.some((candidate) => equals(value, candidate));
  }
}

function matchesNamed(predicates: readonly NamedPredicate[], values: ReadonlyMap<string, readonly string[]>): boolean {
  return predicates.every((predicate) => values.get(predicate.name)?.some((value) => matchesValue(value, predicate)) ?? false);
}

export type RequestMismatch = 'PATH_MISMATCH' | 'METHOD_MISMATCH' | 'HEADER_MISMATCH' | 'QUERY_MISMATCH';

export function matchRequestHead(
  match: PreparedMatch, method: string, target: RequestTarget, headers: ReadonlyMap<string, readonly string[]>,
): RequestMismatch | undefined {
  if (match.segments.length !== target.segments.length || !match.segments.every((pattern, index) => {
    const segment = target.segments[index];
    return segment !== undefined && (pattern.startsWith('{') ? segment.decoded !== '' : pattern === segment.raw);
  })) return 'PATH_MISMATCH';
  if (match.method !== 'ANY' && method !== match.method) return 'METHOD_MISMATCH';
  if (!matchesNamed(match.headers, headers)) return 'HEADER_MISMATCH';
  if (!matchesNamed(match.query, target.query)) return 'QUERY_MISMATCH';
  return undefined;
}

export function matchesBody(match: PreparedMatch, body: ReadonlyJsonValue | undefined): boolean {
  return match.body.every(({ tokens, predicate }) => matchesValue(lookup(body, tokens), predicate));
}

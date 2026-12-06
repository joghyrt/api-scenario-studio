import type { NamedPredicate, PointerPredicate, ValuePredicate } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';
import { isUnsafeKey } from './request-target.js';

type JsonPredicate = ValuePredicate<ReadonlyJsonValue>;

export interface PreparedPredicate {
  readonly tokens: readonly string[];
  readonly predicate: JsonPredicate;
}

export function pointerTokens(pointer: string): readonly string[] {
  if (pointer === '') return [];
  if (pointer.length > 4096 || !pointer.startsWith('/') || /~(?![01])/.test(pointer)) {
    throw new RuntimeFailure('STATE_EFFECT_FAILED');
  }
  const tokens = pointer.slice(1).split('/').map((token) => token.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (tokens.length > 64 || tokens.some(isUnsafeKey)) throw new RuntimeFailure('STATE_EFFECT_FAILED');
  return tokens;
}

export function preparePredicate(predicate: DeepReadonly<PointerPredicate>): PreparedPredicate {
  return { tokens: pointerTokens(predicate.pointer), predicate };
}

export function isArray(value: ReadonlyJsonValue): value is readonly ReadonlyJsonValue[] {
  return Array.isArray(value);
}

const arrayIndex = /^(?:0|[1-9][0-9]*)$/;

export function existingIndex(token: string, length: number): number | undefined {
  if (token.length > String(length).length || !arrayIndex.test(token)) return undefined;
  const index = Number(token);
  return index < length ? index : undefined;
}

export function lookup(
  value: ReadonlyJsonValue | undefined, tokens: readonly string[], budget: WorkBudget,
): ReadonlyJsonValue | undefined {
  for (const token of tokens) {
    budget.spend();
    budget.bulk(token.length);
    if (value === undefined || value === null || typeof value !== 'object') return undefined;
    if (isArray(value)) {
      const index = existingIndex(token, value.length);
      value = index === undefined ? undefined : value[index];
    } else {
      value = Object.hasOwn(value, token) ? value[token] : undefined;
    }
  }
  return value;
}

function equals(
  left: ReadonlyJsonValue | undefined, right: ReadonlyJsonValue | undefined, budget: WorkBudget,
): boolean {
  budget.spend();
  if (typeof left === 'string' && typeof right === 'string') budget.bulk(Math.min(left.length, right.length));
  if (left === right) return true;
  if (left === undefined || left === null || typeof left !== 'object' ||
      right === undefined || right === null || typeof right !== 'object') return false;
  if (isArray(left)) {
    return isArray(right) && left.length === right.length &&
      left.every((element, index) => equals(element, right[index], budget));
  }
  if (isArray(right)) return false;
  const keys = Object.keys(left);
  const rightKeys = Object.keys(right);
  budget.spend(keys.length + rightKeys.length);
  return keys.length === rightKeys.length && keys.every((key) => {
    budget.bulk(key.length);
    return Object.hasOwn(right, key) && equals(left[key], right[key], budget);
  });
}

function matchesValue(value: ReadonlyJsonValue | undefined, predicate: JsonPredicate, budget: WorkBudget): boolean {
  budget.spend();
  if (value === undefined) return false;
  switch (predicate.op) {
    case 'exists': return true;
    case 'eq': return equals(value, predicate.value, budget);
    case 'contains':
      if (typeof value !== 'string' || predicate.value.length > value.length) return false;
      budget.bulk(value.length * Math.max(1, predicate.value.length));
      return value.includes(predicate.value);
    case 'oneOf': return predicate.value.some((candidate) => equals(value, candidate, budget));
  }
}

export function matchesNamed(
  predicates: readonly NamedPredicate[], values: ReadonlyMap<string, readonly string[]>, budget: WorkBudget,
): boolean {
  return predicates.every((predicate) => {
    budget.spend();
    budget.bulk(predicate.name.length);
    return values.get(predicate.name)?.some((value) => matchesValue(value, predicate, budget)) ?? false;
  });
}

export function matchesJson(
  predicates: readonly PreparedPredicate[], value: ReadonlyJsonValue | undefined, budget: WorkBudget,
): boolean {
  return predicates.every(({ tokens, predicate }) => matchesValue(lookup(value, tokens, budget), predicate, budget));
}

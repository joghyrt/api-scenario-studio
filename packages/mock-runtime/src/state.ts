import { Buffer } from 'node:buffer';
import type { JsonObject, JsonValue, StateEffect } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { existingIndex, isArray, pointerTokens } from './json-predicate.js';
import { MAX_JSON_DEPTH, MAX_STATE_BYTES, RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';
import { isUnsafeKey } from './request-target.js';

type Effect = DeepReadonly<StateEffect>;
type StateInput = DeepReadonly<JsonObject>;

/** Measure the exact compact JSON representation, optionally copying during the same walk. */
function inspect(value: ReadonlyJsonValue, copy: boolean, budget?: WorkBudget): { value: JsonValue; bytes: number } {
  let bytes = 0;
  const add = (count: number) => {
    bytes += count;
    if (bytes > MAX_STATE_BYTES) throw new RuntimeFailure('RESOURCE_LIMIT');
  };
  const addString = (text: string) => {
    if (text.length > MAX_STATE_BYTES - bytes) throw new RuntimeFailure('RESOURCE_LIMIT');
    budget?.bulk(text.length);
    add(Buffer.byteLength(JSON.stringify(text)));
  };
  const visit = (item: ReadonlyJsonValue, depth: number): JsonValue => {
    budget?.spend();
    if (depth > MAX_JSON_DEPTH) throw new RuntimeFailure('RESOURCE_LIMIT');
    if (typeof item === 'string') {
      addString(item);
      return item;
    }
    if (item === null || typeof item === 'boolean' || typeof item === 'number') {
      if (typeof item === 'number' && !Number.isFinite(item)) throw new RuntimeFailure('STATE_EFFECT_FAILED');
      add(String(item).length);
      return item;
    }
    if (typeof item !== 'object') throw new RuntimeFailure('STATE_EFFECT_FAILED');
    add(2);
    if (isArray(item)) {
      const array: JsonValue[] = [];
      add(Math.max(0, item.length - 1));
      for (const entry of item) {
        const child = visit(entry, depth + 1);
        if (copy) array.push(child);
      }
      return array;
    }
    const prototype: unknown = Object.getPrototypeOf(item);
    if (prototype !== Object.prototype && prototype !== null) throw new RuntimeFailure('STATE_EFFECT_FAILED');
    const object: JsonObject = {};
    let first = true;
    for (const key of Object.keys(item)) {
      if (isUnsafeKey(key)) throw new RuntimeFailure('STATE_EFFECT_FAILED');
      add(first ? 1 : 2);
      first = false;
      addString(key);
      const entry = item[key];
      if (entry === undefined) throw new RuntimeFailure('STATE_EFFECT_FAILED');
      const child = visit(entry, depth + 1);
      if (copy) object[key] = child;
    }
    return object;
  };
  return { value: visit(value, 0), bytes };
}

function objectRoot(value: JsonValue): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RuntimeFailure('STATE_EFFECT_FAILED');
  }
  return value;
}

export interface State {
  readonly value: JsonObject;
  readonly bytes: number;
}

export function copyState(value: StateInput, budget?: WorkBudget): State {
  const inspected = inspect(value, true, budget);
  return { value: objectRoot(inspected.value), bytes: inspected.bytes };
}

function apply(root: JsonObject, effect: Effect, budget: WorkBudget): JsonObject {
  budget.bulk(effect.pointer.length);
  const tokens = pointerTokens(effect.pointer);
  if (tokens.length === 0) {
    if (effect.op !== 'set') throw new RuntimeFailure('STATE_EFFECT_FAILED');
    return objectRoot(inspect(effect.value, true, budget).value);
  }
  let container: JsonValue | undefined = root;
  for (const [index, token] of tokens.entries()) {
    budget.spend();
    if (container === undefined || container === null || typeof container !== 'object') break;
    const arrayKey: number | undefined = Array.isArray(container) ? existingIndex(token, container.length) : undefined;
    if (Array.isArray(container) && arrayKey === undefined) break;
    const key: number | string = arrayKey ?? token;
    const existing: JsonValue | undefined = Object.hasOwn(container, key)
      ? Array.isArray(container) ? container[Number(key)] : container[token]
      : undefined;
    if (index < tokens.length - 1) {
      container = existing;
      continue;
    }
    if (effect.op === 'remove') {
      if (existing === undefined) break;
      if (Array.isArray(container)) {
        if (arrayKey === undefined) break;
        budget.spend(container.length - arrayKey);
        container.splice(arrayKey, 1);
      } else {
        delete container[token];
      }
      return root;
    }
    let replacement: JsonValue;
    if (effect.op === 'set') {
      replacement = inspect(effect.value, true, budget).value;
    } else {
      if (typeof existing !== 'number' || !Number.isFinite(effect.value) ||
          !Number.isFinite(existing + effect.value)) break;
      replacement = existing + effect.value;
    }
    if (Array.isArray(container)) {
      if (arrayKey === undefined) break;
      container[arrayKey] = replacement;
    } else {
      container[token] = replacement;
    }
    return root;
  }
  throw new RuntimeFailure('STATE_EFFECT_FAILED');
}

export function planState(
  original: State, effects: readonly Effect[], budget: WorkBudget, checkBytes: (bytes: number) => void,
): State {
  if (effects.length === 0) return original;
  let { value, bytes } = copyState(original.value, budget);
  for (const effect of effects) {
    budget.spend();
    value = apply(value, effect, budget);
    bytes = inspect(value, false, budget).bytes;
    checkBytes(bytes);
  }
  return { value, bytes };
}

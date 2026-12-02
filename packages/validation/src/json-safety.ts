import type { JsonArray, JsonObject, JsonValue } from '@api-scenario-studio/model';
import { diagnostic, redact } from './diagnostics.js';
import type { ValidationDiagnosticCode } from './diagnostics.js';
import { childPath, JSON_PATH } from './paths.js';
import type { PathCursor } from './paths.js';
import { failure, success } from './result.js';
import type { ValidationFailure, ValidationResult } from './result.js';

const MAX_DEPTH = 64;
const MAX_VALUES = 200_001;
const MAX_EDGES = 200_000;
const MAX_CODE_UNITS = 1_048_576;
const MAX_BYTES = 5_242_880;
const unsafeNames = new Set(['__proto__', 'constructor', 'prototype']);

export function isUnsafeName(value: string): boolean {
  return unsafeNames.has(value);
}

type Container = JsonArray | JsonObject;
interface Frame {
  readonly source: object;
  readonly output: Container;
  readonly keys: readonly PropertyKey[] | undefined;
  readonly size: number;
  readonly cursor: PathCursor;
  next: number;
}

function rejected(code: ValidationDiagnosticCode, cursor: PathCursor): ValidationFailure {
  return failure(diagnostic(code, cursor.location));
}

export function jsonStringBytes(text: string, remaining: number): number {
  let bytes = 2;
  for (let index = 0; index < text.length && bytes <= remaining; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 34 || code === 92 || code === 8 || code === 9 || code === 10 || code === 12 || code === 13) {
      bytes += 2;
    } else if (code < 32) {
      bytes += 6;
    } else if (code < 128) {
      bytes += 1;
    } else if (code < 2048) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      const next = text.charCodeAt(index + 1);
      if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 6;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function ownData(descriptor: PropertyDescriptor | undefined): descriptor is PropertyDescriptor {
  return descriptor !== undefined && descriptor.enumerable === true && Object.hasOwn(descriptor, 'value');
}

function descriptor(source: object, key: PropertyKey): PropertyDescriptor | undefined {
  try {
    return Object.getOwnPropertyDescriptor(source, key);
  } catch {
    return undefined;
  }
}

function inspectContainer(source: object): { keys: readonly PropertyKey[] | undefined; size: number } | undefined {
  try {
    const prototype: unknown = Object.getPrototypeOf(source);
    if (Array.isArray(source)) {
      if (prototype !== Array.prototype) return undefined;
      const length = descriptor(source, 'length');
      const size: unknown = length?.value;
      if (typeof size !== 'number' || length?.enumerable !== false || length.configurable !== false) return undefined;
      return { keys: undefined, size };
    }

    if (prototype !== null && prototype !== Object.prototype) return undefined;
    const keys = Reflect.ownKeys(source);
    return { keys, size: keys.length };
  } catch {
    return undefined;
  }
}

function ownKeyCount(source: object): number | undefined {
  try {
    return Reflect.ownKeys(source).length;
  } catch {
    return undefined;
  }
}

export function inspectJson(input: unknown, root: PathCursor): ValidationResult<JsonValue> {
  const stack: Frame[] = [];
  const seen = new WeakSet<object>();
  const ancestors = new WeakSet<object>();
  let cursor = root;
  let value = input;
  let rootCopy: JsonValue = null;
  let key = '';
  let edges = 0;
  let values = 0;
  let bytes = 0;

  for (;;) {
    values += 1;
    if (stack.length > MAX_DEPTH || values > MAX_VALUES) {
      return rejected('RESOURCE_LIMIT_EXCEEDED', cursor);
    }

    const parent = stack.at(-1);
    let output: JsonValue;
    let frame: Frame | undefined;
    switch (typeof value) {
      case 'boolean':
        output = value;
        bytes += value ? 4 : 5;
        break;
      case 'number':
        if (!Number.isFinite(value)) return rejected('INVALID_JSON_VALUE', cursor);
        output = value;
        bytes += String(value).length;
        break;
      case 'string':
        if (value.length > MAX_CODE_UNITS) return rejected('RESOURCE_LIMIT_EXCEEDED', cursor);
        output = value;
        bytes += jsonStringBytes(value, MAX_BYTES - bytes);
        break;
      case 'object': {
        if (value === null) {
          output = null;
          bytes += 4;
          break;
        }
        // Both repeated identities are invalid; active ancestors identify cycles.
        if (ancestors.has(value) || seen.has(value)) return rejected('INVALID_JSON_VALUE', cursor);
        const collection = inspectContainer(value);
        if (collection === undefined) return rejected('INVALID_JSON_VALUE', cursor);
        const { keys, size } = collection;
        edges += size;
        if (edges > MAX_EDGES) return rejected('RESOURCE_LIMIT_EXCEEDED', cursor);
        const container: Container = keys === undefined ? [] : Object.create(null) as JsonObject;
        if (keys === undefined && ownKeyCount(value) !== size + 1) {
          return failure(diagnostic('INVALID_JSON_VALUE', redact(cursor.location)));
        }
        bytes += 2 + Math.max(size - 1, 0);
        seen.add(value);
        ancestors.add(value);
        frame = { source: value, output: container, keys, size, cursor, next: 0 };
        output = container;
        break;
      }
      default:
        return rejected('INVALID_JSON_VALUE', cursor);
    }

    if (bytes > MAX_BYTES) return rejected('RESOURCE_LIMIT_EXCEEDED', cursor);
    if (parent === undefined) rootCopy = output;
    else if (Array.isArray(parent.output)) parent.output.push(output);
    else parent.output[key] = output;

    if (frame !== undefined) stack.push(frame);
    let next = stack.at(-1);
    while (next !== undefined && next.next === next.size) {
      ancestors.delete(next.source);
      stack.pop();
      next = stack.at(-1);
    }

    if (next === undefined) return success(rootCopy);
    const rawKey = next.keys === undefined ? String(next.next) : next.keys[next.next];
    next.next += 1;
    if (typeof rawKey !== 'string') {
      return failure(diagnostic('INVALID_JSON_VALUE', redact(next.cursor.location)));
    }
    if (rawKey.length > MAX_CODE_UNITS) {
      return failure(diagnostic('RESOURCE_LIMIT_EXCEEDED', redact(next.cursor.location)));
    }
    key = rawKey;
    cursor = childPath(next.cursor, key, next.keys === undefined);
    if (isUnsafeName(key)) return rejected('UNSAFE_PROPERTY', cursor);
    if (next.keys !== undefined) {
      bytes += jsonStringBytes(key, MAX_BYTES - bytes - 1) + 1;
      if (bytes > MAX_BYTES) return rejected('RESOURCE_LIMIT_EXCEEDED', cursor);
    }
    const property = descriptor(next.source, key);
    if (!ownData(property)) return rejected('INVALID_JSON_VALUE', cursor);
    value = property.value;
  }
}

export function validateJsonValue(input: unknown): ValidationResult<JsonValue> {
  return inspectJson(input, JSON_PATH);
}

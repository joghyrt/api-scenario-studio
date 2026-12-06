import type { JsonObject, JsonValue } from '@api-scenario-studio/model';
import type { ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { isArray } from './json-predicate.js';
import { MAX_JSON_DEPTH, RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';

export function utf8Width(code: number): number {
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  return code < 0x10000 ? 3 : 4;
}

/** Count and optionally copy admitted JSON before allocating its serialized representation. */
export class JsonOutput {
  bytes = 0;

  constructor(readonly limit: number, readonly work: WorkBudget, readonly canonical = false) {}

  add(bytes: number): void {
    this.bytes += bytes;
    if (this.bytes > this.limit) throw new RuntimeFailure('RESOURCE_LIMIT');
  }

  string(value: string): void {
    this.add(value.length + 2);
    this.work.bulk(value.length);
    for (const char of value) {
      const code = char.codePointAt(0) ?? 0;
      if (code < 32) this.add('\b\t\n\f\r'.includes(char) ? 1 : 5);
      else if (char === '"' || char === '\\') this.add(1);
      else if (code >= 0xd800 && code <= 0xdfff) this.add(5);
      else this.add(utf8Width(code) - char.length);
    }
  }

  visit(depth: number): void {
    this.work.spend();
    if (depth > MAX_JSON_DEPTH) throw new RuntimeFailure('RESOURCE_LIMIT');
  }

  scan(value: ReadonlyJsonValue, depth: number, copy: true): JsonValue;
  scan(value: ReadonlyJsonValue, depth: number, copy: false): void;
  scan(value: ReadonlyJsonValue, depth: number, copy: boolean): JsonValue | undefined {
    this.visit(depth);
    if (typeof value === 'string') this.string(value);
    else if (value === null || typeof value !== 'object') this.add(String(value).length);
    else if (isArray(value)) {
      this.add(2 + Math.max(0, value.length - 1));
      const result: JsonValue[] = [];
      for (const child of value) {
        if (copy) result.push(this.scan(child, depth + 1, true));
        else this.scan(child, depth + 1, false);
      }
      return result;
    } else {
      this.add(2);
      const result: JsonObject = {};
      let first = true;
      const keys = Object.keys(value);
      if (this.canonical && keys.length > 1) {
        let longest = 0;
        for (const key of keys) longest = Math.max(longest, key.length);
        const comparisons = keys.length * Math.ceil(Math.log2(keys.length));
        this.work.spend(comparisons);
        this.work.bulk(comparisons * longest);
      }
      for (const key of keys) {
        const child = value[key];
        if (child === undefined) continue;
        this.add(first ? 1 : 2);
        this.string(key);
        first = false;
        if (copy) Object.defineProperty(result, key, {
          value: this.scan(child, depth + 1, true), enumerable: true, writable: true, configurable: true,
        });
        else this.scan(child, depth + 1, false);
      }
      return result;
    }
    return value;
  }
}

import type { JsonObject } from '@api-scenario-studio/model';
import type { ReadonlyJsonValue } from '@api-scenario-studio/storage';
import type { CaptureErrorCode, CaptureOutcome } from './contracts.js';
import { JsonOutput } from './json-output.js';
import { lookup } from './json-predicate.js';
import { MAX_CAPTURES, MAX_CAPTURE_BYTES, RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';

export interface PreparedCapture {
  readonly name: string;
  readonly tokens: readonly string[];
}

type CaptureBatch = { readonly ok: true; readonly outcomes: readonly CaptureOutcome[];
  readonly publish: () => void; readonly values: ReadonlyJsonValue }
  | { readonly ok: false; readonly outcomes: readonly CaptureOutcome[]; readonly code: CaptureErrorCode };

/** A run owns this store. Failed staging cannot modify the published namespace. */
export class CaptureStore {
  #values: JsonObject = {};
  #bytes = 2;
  #count = 0;

  get values(): ReadonlyJsonValue {
    return this.#values;
  }

  stage(declarations: readonly PreparedCapture[], json: ReadonlyJsonValue, work: WorkBudget): CaptureBatch {
    const outcomes: CaptureOutcome[] = [];
    const output = new JsonOutput(MAX_CAPTURE_BYTES - this.#bytes, work);
    const entries = new Map<string, ReadonlyJsonValue>();
    for (const [index, { name, tokens }] of declarations.entries()) {
      const fail = (code: CaptureErrorCode): CaptureBatch => {
        outcomes.push({ index, status: 'failed', code });
        return { ok: false, code, outcomes };
      };
      try {
        work.spend();
        if (this.#count + index >= MAX_CAPTURES || Object.hasOwn(this.#values, name) || entries.has(name)) {
          return fail('CAPTURE_LIMIT');
        }
        const value = lookup(json, tokens, work);
        if (value === undefined) return fail('CAPTURE_POINTER_MISSING');
        output.add(this.#count + index === 0 ? 1 : 2);
        output.string(name);
        entries.set(name, output.scan(value, 1, true));
        outcomes.push({ index, status: 'passed' });
      } catch (error) {
        if (!(error instanceof RuntimeFailure)) throw error;
        return fail(error.code === 'WORK_LIMIT' ? 'WORK_LIMIT' : 'CAPTURE_LIMIT');
      }
    }
    return {
      ok: true, outcomes, values: Object.fromEntries(entries),
      publish: () => {
        for (const [name, value] of entries) Object.defineProperty(this.#values, name, { value, enumerable: true });
        this.#bytes += output.bytes;
        this.#count += entries.size;
      },
    };
  }
}

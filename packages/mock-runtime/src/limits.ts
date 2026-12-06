import type { EngineErrorCode, TemplateDiagnostic } from './contracts.js';

export const MAX_STATE_BYTES = 1_048_576;
export const MAX_JSON_DEPTH = 64;
export const MAX_EFFECTS = 256;
export const MAX_REQUEST_WORK = 1_000_000;
export const MAX_TEMPLATE_PREFLIGHT_WORK = 10_000_000;
export const MAX_CAPTURES = 1_024;
export const MAX_CAPTURE_BYTES = 1_048_576;

export class RuntimeFailure extends Error {
  constructor(readonly code: EngineErrorCode, readonly templateDiagnostic?: TemplateDiagnostic) {
    super(code);
  }
}

export class CleanupFailure extends Error {
  constructor(readonly original: unknown) {
    super('CLEANUP_FAILED');
  }
}

export class WorkBudget {
  #remaining: number;

  constructor(limit = MAX_REQUEST_WORK) {
    this.#remaining = limit;
  }

  spend(units = 1): void {
    this.#remaining -= units;
    if (this.#remaining < 0) throw new RuntimeFailure('WORK_LIMIT');
  }

  bulk(length: number): void {
    this.spend(Math.ceil(length / 64));
  }
}

const totals = { contexts: 0, runs: 0, listeners: 0, bytes: 0 };
const maxAggregateBytes = 32 * MAX_STATE_BYTES;

export interface Reservation {
  checkState(bytes: number): void;
  publishState(bytes: number): void;
  release(): void;
}

export function reserve(listeners: number, initialBytes: number, run: boolean): Reservation {
  const runs = Number(run);
  if (totals.contexts >= 100 || totals.runs + runs > 4 || totals.listeners + listeners > 20 ||
      initialBytes > MAX_STATE_BYTES || totals.bytes + initialBytes > maxAggregateBytes) {
    throw new RuntimeFailure('RESOURCE_LIMIT');
  }
  totals.contexts += 1;
  totals.runs += runs;
  totals.listeners += listeners;
  totals.bytes += initialBytes;
  let ownedBytes = initialBytes;
  let released = false;
  return {
    checkState(bytes) {
      if (bytes > MAX_STATE_BYTES || totals.bytes - ownedBytes + bytes > maxAggregateBytes) {
        throw new RuntimeFailure('RESOURCE_LIMIT');
      }
    },
    publishState(bytes) {
      totals.bytes += bytes - ownedBytes;
      ownedBytes = bytes;
    },
    release() {
      if (released) return;
      released = true;
      totals.contexts -= 1;
      totals.runs -= runs;
      totals.listeners -= listeners;
      totals.bytes -= ownedBytes;
    },
  };
}

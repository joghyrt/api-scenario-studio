import type { ValidationDiagnostic } from './diagnostics.js';

export type ValidationFailure = {
  readonly ok: false;
  readonly diagnostics: readonly [ValidationDiagnostic, ...ValidationDiagnostic[]];
  readonly truncated: boolean;
};

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T; readonly diagnostics: readonly []; readonly truncated: false }
  | ValidationFailure;

export function success<T>(value: T): ValidationResult<T> {
  return { ok: true, value, diagnostics: [], truncated: false };
}

export function failure(diagnostic: ValidationDiagnostic): ValidationFailure {
  return { ok: false, diagnostics: [diagnostic], truncated: false };
}

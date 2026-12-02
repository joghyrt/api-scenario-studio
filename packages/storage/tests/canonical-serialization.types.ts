import type { JsonValue } from '@api-scenario-studio/model';
import { serializeCanonicalJson } from '@api-scenario-studio/storage';
import type {
  CanonicalSerializationDiagnostic,
  CanonicalSerializationDiagnosticCode,
  CanonicalSerializationResult,
  WorkspaceSnapshot,
} from '@api-scenario-studio/storage';
import type { ValidationDiagnostic } from '@api-scenario-studio/validation';

function consume(input: unknown, mutable: JsonValue, snapshot: WorkspaceSnapshot): void {
  const result: CanonicalSerializationResult = serializeCanonicalJson(input);
  const mutableResult: CanonicalSerializationResult = serializeCanonicalJson(mutable);
  const manifestResult: CanonicalSerializationResult = serializeCanonicalJson(snapshot.manifest);
  const serviceResult: CanonicalSerializationResult = serializeCanonicalJson(snapshot.services[0]);
  const scenarioResult: CanonicalSerializationResult = serializeCanonicalJson(snapshot.scenarios[0]);
  if (result.ok) {
    const text: string = result.text;
    const byteLength: number = result.byteLength;
    // @ts-expect-error Success has no diagnostics.
    const issues = result.diagnostics;
    // @ts-expect-error Canonical text is readonly.
    result.text = '';
    // @ts-expect-error The measured byte length is readonly.
    result.byteLength = 0;
    // @ts-expect-error Successful output uses portable text and length, with no host byte object.
    const bytes = result.bytes;
  } else {
    const diagnostic: CanonicalSerializationDiagnostic = result.diagnostics[0];
    const code: CanonicalSerializationDiagnosticCode = diagnostic.code;
    const severity: 'error' = diagnostic.severity;
    const message: string = diagnostic.message;
    const truncated: boolean = result.truncated;
    if (diagnostic.code === 'INVALID_JSON_INPUT' || diagnostic.code === 'JSON_INPUT_LIMIT_EXCEEDED') {
      const nested: ValidationDiagnostic = diagnostic.validationDiagnostics[0];
    }
    if (diagnostic.code === 'CANONICAL_OUTPUT_LIMIT_EXCEEDED') {
      const maximum: number = diagnostic.limitBytes;
      // @ts-expect-error Output-limit diagnostics have no nested admission issues.
      const nested = diagnostic.validationDiagnostics;
    }
    // @ts-expect-error A failed serialization has no partial canonical text.
    const text = result.text;
    // @ts-expect-error Callers cannot mutate the diagnostics collection.
    result.diagnostics.pop();
    // @ts-expect-error Diagnostics have no raw exception field.
    const error = diagnostic.cause;
  }
  // @ts-expect-error The public entry point has no caller-controlled trust bypass.
  serializeCanonicalJson(input, { skipValidation: true });
}

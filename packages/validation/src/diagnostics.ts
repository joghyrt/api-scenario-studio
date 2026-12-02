const messages = {
  INVALID_JSON_VALUE: 'Expected an inert JSON tree with supported own data properties.',
  UNSAFE_PROPERTY: 'A property name or lookup token is reserved.',
  RESOURCE_LIMIT_EXCEEDED: 'The value exceeds a validation resource limit.',
  SCHEMA_VERSION_MISSING: 'A schema version is required.',
  SCHEMA_VERSION_INVALID: 'The schema version must be a positive safe integer.',
  SCHEMA_VERSION_UNSUPPORTED_OLDER: 'This schema version is older than the supported version.',
  SCHEMA_VERSION_UNSUPPORTED_NEWER: 'This schema version is newer than the supported version.',
  REQUIRED_PROPERTY_MISSING: 'A required property is missing.',
  UNKNOWN_PROPERTY: 'This record contains an unsupported property.',
  INVALID_TYPE: 'The value has an incorrect type.',
  INVALID_VALUE: 'The value does not meet the schema requirements.',
  RESPONSE_MODE_CONFLICT: 'Specify exactly one response or sequence.',
  TEMPLATE_MODE_CONFLICT: 'The literal and template fields do not meet the required presence rules.',
  INVALID_IDENTIFIER: 'The identifier is invalid.',
  DUPLICATE_IDENTIFIER: 'The identifier occurs more than once in its scope.',
  INVALID_RELATIVE_PATH: 'The relative file reference is invalid.',
  DUPLICATE_REFERENCE: 'The file reference occurs more than once.',
  INVALID_TIMESTAMP: 'The timestamp is invalid.',
  INVALID_HTTP_METHOD: 'The HTTP method is invalid.',
  INVALID_REQUEST_TARGET: 'The request target is invalid.',
  INVALID_JSON_POINTER: 'The JSON Pointer is invalid.',
  INVALID_HEADER: 'The HTTP header declaration is invalid.',
  INVALID_TEMPLATE: 'The template declaration is invalid.',
  INCOMPATIBLE_RESPONSE_BODY: 'The response body is incompatible with its response metadata.',
  DIAGNOSTICS_TRUNCATED: 'Additional diagnostics were omitted.',
} as const;

export type ValidationDiagnosticCode = keyof typeof messages;

export interface ValidationDiagnostic {
  readonly code: ValidationDiagnosticCode;
  readonly path: string;
  readonly pathExact: boolean;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export interface DiagnosticPath {
  readonly path: string;
  readonly pathExact: boolean;
}

export const ROOT_PATH: DiagnosticPath = { path: '', pathExact: true };
const MAX_PATH_LENGTH = 512;
const MAX_DIAGNOSTICS = 32;

export function diagnostic(code: ValidationDiagnosticCode, location = ROOT_PATH): ValidationDiagnostic {
  return { code, ...location, severity: 'error', message: messages[code] };
}

export function redact(location: DiagnosticPath): DiagnosticPath {
  return { path: location.path, pathExact: false };
}

export function appendToken(location: DiagnosticPath, token: string): DiagnosticPath {
  if (!location.pathExact) return location;
  const escaped = token.replaceAll('~', '~0').replaceAll('/', '~1');
  const path = location.path + '/' + escaped;
  return path.length <= MAX_PATH_LENGTH ? { path, pathExact: true } : redact(location);
}

export function retainDiagnostics(
  first: ValidationDiagnostic,
  remainder: Iterable<ValidationDiagnostic>,
  deduplicate = true,
): { diagnostics: [ValidationDiagnostic, ...ValidationDiagnostic[]]; truncated: boolean } {
  const diagnostics: [ValidationDiagnostic, ...ValidationDiagnostic[]] = [first];
  const identity = ({ code, path, pathExact }: ValidationDiagnostic) => `${code}|${pathExact}|${path}`;
  const seen = new Set([identity(first)]);
  for (const issue of remainder) {
    const key = identity(issue);
    if (deduplicate && seen.has(key)) continue;
    if (diagnostics.length === MAX_DIAGNOSTICS) {
      diagnostics[MAX_DIAGNOSTICS - 1] = diagnostic('DIAGNOSTICS_TRUNCATED');
      return { diagnostics, truncated: true };
    }
    diagnostics.push(issue);
    seen.add(key);
  }
  return { diagnostics, truncated: false };
}

import type { JsonValue, ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
import type { ErrorObject, ValidateFunction } from 'ajv/dist/2020.js';
import { diagnostic, redact, retainDiagnostics } from './diagnostics.js';
import type { ValidationDiagnostic } from './diagnostics.js';
import { ValidationInternalError } from './internal-error.js';
import { inspectJson } from './json-safety.js';
import { childPath, DOCUMENT_PATHS } from './paths.js';
import type { PathCursor } from './paths.js';
import { success } from './result.js';
import type { ValidationResult } from './result.js';
import { schemas } from './schema-registry.js';
import { versionFailure } from './schema-version.js';

function instanceLocation(root: PathCursor, value: JsonValue, pointer: string): PathCursor {
  let cursor = root;
  let subject: JsonValue | undefined = value;
  let start = 1;

  while (start <= pointer.length && cursor.location.pathExact) {
    const separator = pointer.indexOf('/', start);
    const end = separator === -1 ? pointer.length : separator;
    if (end - start > 512 || subject === null || typeof subject !== 'object') {
      return { ...cursor, location: redact(cursor.location) };
    }

    const token = pointer.slice(start, end).replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(subject)) {
      if (!/^(?:0|[1-9][0-9]{0,5})$/.test(token) || !Object.hasOwn(subject, token)) {
        return { ...cursor, location: redact(cursor.location) };
      }
      cursor = childPath(cursor, token, true);
      subject = subject[Number(token)];
    } else {
      cursor = childPath(cursor, token, false);
      subject = Object.hasOwn(subject, token) ? subject[token] : undefined;
    }
    start = end + 1;
  }
  return cursor;
}

function issueDiagnostic(
  error: ErrorObject,
  value: JsonValue,
  root: PathCursor,
): ValidationDiagnostic {
  const cursor = instanceLocation(root, value, error.instancePath);
  const { location } = cursor;
  if (error.schemaPath.includes('/responseMode/')) return diagnostic('RESPONSE_MODE_CONFLICT', location);
  if (error.schemaPath.includes('/bodyMode/') || error.schemaPath.includes('/targetMode/')) {
    return diagnostic('TEMPLATE_MODE_CONFLICT', location);
  }

  switch (error.keyword) {
    case 'required': {
      const missing: unknown = error.params.missingProperty;
      return diagnostic('REQUIRED_PROPERTY_MISSING',
        typeof missing === 'string' ? childPath(cursor, missing, false).location : redact(location));
    }
    case 'additionalProperties':
      return diagnostic('UNKNOWN_PROPERTY', redact(location));
    case 'type':
      return diagnostic('INVALID_TYPE', location);
    case 'maxItems':
      return diagnostic('RESOURCE_LIMIT_EXCEEDED', location);
    default:
      return diagnostic('INVALID_VALUE', location);
  }
}

function* structuralDiagnostics(
  errors: readonly ErrorObject[],
  value: JsonValue,
  root: PathCursor,
): Generator<ValidationDiagnostic, undefined> {
  let mapped = false;
  for (const error of errors) {
    // The branch rules validate their discriminator before entering a single case.
    // Ajv adds condition and disjunction summaries after the specific issues.
    if (error.keyword === 'if' || error.keyword === 'anyOf' || error.keyword === 'oneOf') continue;
    mapped = true;
    yield issueDiagnostic(error, value, root);
  }
  const summary = errors[0];
  if (!mapped && summary !== undefined) {
    yield diagnostic('INVALID_VALUE', instanceLocation(root, value, summary.instancePath).location);
  }
}

export function checkedStructure<T>(
  input: unknown,
  root: PathCursor,
  schema: Pick<ValidateFunction<unknown>, 'errors'>,
  check: (data: unknown) => data is T,
): ValidationResult<T> {
  const inspected = inspectJson(input, root);
  if (!inspected.ok) return inspected;
  const { value } = inspected;
  const versionIssue = versionFailure(value);
  if (versionIssue !== undefined) return versionIssue;

  try {
    // Normalize immediately, before the validator can overwrite its error state.
    if (check(value)) return success(value);
    const issues = structuralDiagnostics(schema.errors ?? [], value, root);
    const first = issues.next();
    if (first.done) throw new ValidationInternalError('structure');
    return { ok: false, ...retainDiagnostics(first.value, issues) };
  } catch {
    throw new ValidationInternalError('structure');
  }
}

const matchesWorkspace = (value: unknown): value is WorkspaceManifest => schemas.workspace(value) === true;
const matchesService = (value: unknown): value is ServiceDefinition => schemas.service(value) === true;
const matchesScenario = (value: unknown): value is ScenarioDefinition => schemas.scenario(value) === true;

export function validateWorkspaceStructure(input: unknown): ValidationResult<WorkspaceManifest> {
  return checkedStructure(input, DOCUMENT_PATHS.workspace, schemas.workspace, matchesWorkspace);
}

export function validateServiceStructure(input: unknown): ValidationResult<ServiceDefinition> {
  return checkedStructure(input, DOCUMENT_PATHS.service, schemas.service, matchesService);
}

export function validateScenarioStructure(input: unknown): ValidationResult<ScenarioDefinition> {
  return checkedStructure(input, DOCUMENT_PATHS.scenario, schemas.scenario, matchesScenario);
}

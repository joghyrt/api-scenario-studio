import { isSupportedWorkspaceSchemaVersion, WORKSPACE_SCHEMA_VERSION } from '@api-scenario-studio/model';
import type { JsonValue } from '@api-scenario-studio/model';
import { diagnostic } from './diagnostics.js';
import { failure } from './result.js';
import type { ValidationFailure } from './result.js';

const versionPath = { path: '/schemaVersion', pathExact: true };

export function versionFailure(value: JsonValue): ValidationFailure | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return failure(diagnostic('INVALID_TYPE'));
  }
  if (!Object.hasOwn(value, 'schemaVersion')) {
    return failure(diagnostic('SCHEMA_VERSION_MISSING', versionPath));
  }
  const version = value.schemaVersion;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    return failure(diagnostic('SCHEMA_VERSION_INVALID', versionPath));
  }
  if (isSupportedWorkspaceSchemaVersion(version)) return undefined;
  return failure(diagnostic(
    version < WORKSPACE_SCHEMA_VERSION ? 'SCHEMA_VERSION_UNSUPPORTED_OLDER' : 'SCHEMA_VERSION_UNSUPPORTED_NEWER',
    versionPath,
  ));
}

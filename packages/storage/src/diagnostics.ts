import type { ValidationDiagnostic } from '@api-scenario-studio/validation';
import type { JsonParseDiagnostic } from './json/diagnostics.js';

export type ReferenceKind = 'service' | 'scenario' | 'fixture';
export type ReferenceSource = { readonly kind: ReferenceKind; readonly index: number };
export type DocumentSource = { readonly kind: 'manifest' } | ReferenceSource;
export type StorageSource = { readonly kind: 'root' } | DocumentSource;

const messages = {
  WORKSPACE_ROOT_INVALID: 'Select an existing supported local workspace directory.',
  WORKSPACE_ROOT_NOT_AUTHORIZED: 'Authorize the selected canonical workspace directory before loading.',
  WORKSPACE_MANIFEST_MISSING: 'The workspace manifest studio.json is missing.',
  REFERENCE_NOT_FOUND: 'The referenced workspace document was not found.',
  PATH_OUTSIDE_WORKSPACE: 'The document path is outside the authorized workspace or refers to the manifest.',
  UNSUPPORTED_FILESYSTEM_OBJECT: 'The workspace path uses an unsupported filesystem or object type.',
  SYMLINK_NOT_ALLOWED: 'Links inside the workspace are prohibited.',
  HARD_LINK_NOT_ALLOWED: 'Workspace files must have exactly one hard link.',
  FILE_IDENTITY_MISMATCH: 'The opened document does not match the authorized file identity.',
  DUPLICATE_FILE_IDENTITY: 'More than one workspace source identifies the same file.',
  FILE_READ_FAILED: 'The workspace document could not be opened or read.',
  FILE_CLOSE_FAILED: 'The workspace file handle could not be closed.',
  FILE_CHANGED_DURING_READ: 'A workspace file or containing directory changed during reading.',
  WORKSPACE_CHANGED_DURING_LOAD: 'An authorized workspace path changed or became unavailable during loading.',
  FILE_SIZE_LIMIT_EXCEEDED: 'The workspace file exceeds the raw byte limit.',
  RESOURCE_LIMIT_EXCEEDED: 'The workspace exceeds a loading resource limit.',
  INVALID_UTF8: 'The workspace document must contain valid UTF-8.',
  UTF8_BOM_NOT_ALLOWED: 'Save the workspace document as UTF-8 without a leading byte order mark.',
  UNSAFE_PROPERTY: 'A property name or lookup token is reserved.',
  DUPLICATE_SERVICE_ID: 'The service identifier occurs more than once in the workspace.',
  DUPLICATE_SCENARIO_ID: 'The scenario identifier occurs more than once in the workspace.',
  UNRESOLVED_SERVICE_REFERENCE: 'A scenario request refers to an undeclared service identifier.',
  MISSING_FIXTURE_LOOKUP: 'A fixture lookup requires a declared fixture or an explicit default.',
  DIAGNOSTICS_TRUNCATED: 'Additional workspace diagnostics were omitted.',
  WORKSPACE_LOAD_ABORTED: 'Workspace loading was cancelled.',
  STORAGE_INTERNAL_ERROR: 'An internal error prevented workspace loading.',
} as const;

export type WorkspaceResource = 'references' | 'services' | 'scenarios' | 'fixtures'
  | 'raw-bytes' | 'compact-bytes' | 'values' | 'edges' | 'path-components' | 'rules';

type StorageCode = keyof typeof messages;
type CrossFileCode = 'DUPLICATE_SERVICE_ID' | 'DUPLICATE_SCENARIO_ID' | 'UNRESOLVED_SERVICE_REFERENCE' | 'MISSING_FIXTURE_LOOKUP';
export type SafeLocation = { readonly path: string; readonly pathExact: boolean };
type StorageIssue =
  | { readonly code: Exclude<StorageCode, 'RESOURCE_LIMIT_EXCEEDED' | CrossFileCode>; readonly resource?: never;
    readonly path?: never; readonly pathExact?: never }
  | { readonly code: 'RESOURCE_LIMIT_EXCEEDED'; readonly resource: WorkspaceResource;
    readonly path?: never; readonly pathExact?: never }
  | (SafeLocation & { readonly code: CrossFileCode; readonly resource?: never });

export type StorageDiagnostic =
  | (StorageIssue & {
    readonly stage: 'storage';
    readonly source: StorageSource;
    readonly message: string;
    readonly severity: 'error' | 'warning';
  })
  | {
    readonly stage: 'parser';
    readonly source: DocumentSource;
    readonly diagnostic: JsonParseDiagnostic;
  }
  | {
    readonly stage: 'validation';
    readonly source: DocumentSource;
    readonly diagnostic: ValidationDiagnostic;
    readonly documentTruncated: boolean;
  };

export type FailureStatus = 'invalid' | 'filesystem-error' | 'aborted' | 'internal-error';
export type StorageFailureResult = {
  readonly status: FailureStatus;
  readonly diagnostics: readonly StorageDiagnostic[];
  readonly truncated: boolean;
};

export const rootSource = Object.freeze({ kind: 'root' });
export const manifestSource = Object.freeze({ kind: 'manifest' });

export function isRootChange(diagnostic: StorageDiagnostic): boolean {
  return diagnostic.stage === 'storage' && diagnostic.source.kind === 'root'
    && diagnostic.code === 'WORKSPACE_CHANGED_DURING_LOAD';
}

function issueDiagnostic(issue: StorageIssue, source: StorageSource): StorageDiagnostic {
  return {
    ...issue, source, stage: 'storage', message: messages[issue.code],
    severity: issue.code === 'DIAGNOSTICS_TRUNCATED' ? 'warning' : 'error',
  };
}

export class StorageFailure extends Error {
  readonly diagnostic: StorageDiagnostic;

  constructor(readonly status: FailureStatus, issue: StorageIssue, source: StorageSource) {
    super(messages[issue.code]);
    this.diagnostic = issueDiagnostic(issue, source);
  }
}

export function checkAbort(signal: AbortSignal | undefined, source: StorageSource): void {
  if (signal?.aborted) throw new StorageFailure('aborted', { code: 'WORKSPACE_LOAD_ABORTED' }, source);
}

export class Diagnostics {
  readonly items: StorageDiagnostic[] = [];
  truncated = false;

  add(diagnostic: StorageDiagnostic): void {
    if (this.truncated) return;
    if (this.items.length === 128) {
      this.items[127] = issueDiagnostic({ code: 'DIAGNOSTICS_TRUNCATED' }, rootSource);
      this.truncated = true;
      return;
    }
    this.items.push(diagnostic);
  }

  crossFile(code: CrossFileCode, source: ReferenceSource, location: SafeLocation): void {
    this.add(issueDiagnostic({ code, ...location }, source));
  }

  failure(error: unknown, source: StorageSource): StorageFailureResult {
    const failure = error instanceof StorageFailure
      ? error
      : new StorageFailure('internal-error', { code: 'STORAGE_INTERNAL_ERROR' }, source);
    this.add(failure.diagnostic);
    return { status: failure.status, diagnostics: this.items, truncated: this.truncated };
  }
}

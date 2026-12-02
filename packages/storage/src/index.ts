export { JsonParserInternalError, parseJsonText } from './json/parser.js';
export type { JsonParseDiagnostic, JsonParseDiagnosticCode, JsonParseResult } from './json/diagnostics.js';
export { authorizeWorkspaceRoot } from './fs/root.js';
export type { AuthorizedWorkspaceRoot, RootAuthorizationResult, WorkspaceLoadOptions } from './fs/root.js';
export { loadWorkspace, loadWorkspaceCandidate } from './load.js';
export type {
  CandidateDocument, CompatibilitySource, WorkspaceCandidateResult, WorkspaceCompatibilityResult,
  WorkspaceDocumentCandidate, WorkspaceLoadResult,
} from './load.js';
export type { DeepReadonly, ReadonlyJsonValue, WorkspaceSnapshot, WorkspaceSource } from './snapshot.js';
export type { DocumentSource, StorageDiagnostic, StorageFailureResult, StorageSource, WorkspaceResource } from './diagnostics.js';

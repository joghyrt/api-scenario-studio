import type { RequestRecord } from '@api-scenario-studio/mock-runtime';
import type { ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
import type { DeepReadonly } from '@api-scenario-studio/storage';

export type ListenerStatus = { readonly state: 'stopped' | 'starting' | 'stopping' }
  | { readonly state: 'running'; readonly url: string };

export interface ServiceSummary {
  readonly id: string;
  readonly name: string;
  readonly ruleCount: number;
  readonly listener: ListenerStatus;
}

export interface WorkspaceOverview {
  readonly manifest: Pick<WorkspaceManifest, 'id' | 'name' | 'schemaVersion'>;
  readonly revision: string;
  readonly services: readonly ServiceSummary[];
  readonly scenarios: readonly { readonly id: string; readonly name: string; readonly stepCount: number }[];
  readonly fixtureCount: number;
}

export interface ServiceDetails extends ServiceSummary {
  readonly definition: DeepReadonly<ServiceDefinition>;
  readonly probeRuleIds: readonly string[];
}

export interface ProbeResult {
  readonly status: number;
  readonly correlationId: string;
  /** Redacted JSON, a fixed omission message, or an empty preview. */
  readonly body: string;
  /** Either the source body or the serialized preview exceeded the byte limit. */
  readonly truncated: boolean;
}

export interface ServiceRequests {
  readonly listener: ListenerStatus;
  readonly requests: readonly RequestRecord[];
}

export interface ControlSession {
  readonly sessionToken: string;
  readonly csrfToken: string;
}

export interface ControlDiagnostic {
  readonly source: string;
  readonly code: string;
  readonly message: string;
  readonly location?: { readonly kind: 'field'; readonly pointer: string; readonly exact: boolean }
    | { readonly kind: 'text'; readonly line: number; readonly column: number };
}

export interface ControlError {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly correlationId: string;
    readonly attemptId?: string;
    readonly truncated?: boolean;
    readonly revisionConflict?: { readonly expected: string; readonly current: string };
    readonly details?: readonly ControlDiagnostic[];
  };
}

export interface Definition<T> {
  readonly revision: string;
  readonly definition: DeepReadonly<T>;
}
export type ScenarioDefinitionView = Definition<ScenarioDefinition>;

export interface OwnedListener {
  readonly id: string;
  readonly serviceId: string;
  readonly revision: string;
  readonly listener: ListenerStatus;
}

export interface EditingOverview extends WorkspaceOverview {
  readonly freshness: 'verified' | 'stale' | 'root-changed';
  readonly editing: 'available' | 'refresh-required' | 'reconciliation-required' | 'unavailable';
  readonly runDefaults: { readonly seed?: number; readonly logicalStart?: string };
  readonly ownedListeners: readonly OwnedListener[];
  readonly diagnostics?: readonly ControlDiagnostic[];
  readonly truncated?: boolean;
}

export interface EditorOpening {
  readonly editorId: string;
  readonly revision: string;
  readonly text: string;
}

export interface DraftCheck {
  readonly status: 'valid' | 'invalid';
  readonly diagnostics: readonly ControlDiagnostic[];
  readonly truncated: boolean;
}

export type SaveReceipt =
  | { readonly attemptId: string; readonly status: 'pending' }
  | {
    readonly attemptId: string;
    readonly status: 'saved' | 'unchanged';
    readonly revision: string;
    readonly directorySync?: 'completed' | 'unavailable' | 'failed';
    readonly warnings: readonly ControlDiagnostic[];
  }
  | { readonly attemptId: string; readonly status: 'rejected' | 'uncertain'; readonly error: ControlError['error'] };

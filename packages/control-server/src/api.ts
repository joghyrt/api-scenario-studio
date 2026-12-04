import type { RequestRecord } from '@api-scenario-studio/mock-runtime';
import type { ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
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
  readonly body: string;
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
}

export interface ControlError {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly correlationId: string;
    readonly details?: readonly ControlDiagnostic[];
  };
}

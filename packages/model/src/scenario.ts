import type { JsonObject, JsonValue } from './json.js';
import type { NamedPredicate, PointerPredicate } from './matching.js';
import type { HeaderMap } from './response.js';
import type { WorkspaceSchemaVersion } from './schema-version.js';

export interface ScenarioRequest {
  readonly serviceId: string;
  readonly method: string;
  readonly path: string;
  readonly timeoutMs: number;
  readonly headers?: HeaderMap;
  readonly body?: JsonValue;
}

export interface StatusAssertion {
  readonly kind: 'status';
  readonly equals: number;
}

export type JsonAssertion = { readonly kind: 'json' } &
  Extract<PointerPredicate, { readonly op: 'eq' | 'exists' }>;

export type HeaderAssertion = { readonly kind: 'header' } & NamedPredicate;

export type ScenarioAssertion = StatusAssertion | JsonAssertion | HeaderAssertion;

export interface CaptureDefinition {
  readonly name: string;
  readonly pointer: string;
}

export interface ScenarioStep {
  readonly id: string;
  readonly request: ScenarioRequest;
  readonly assertions: readonly ScenarioAssertion[];
  readonly captures?: readonly CaptureDefinition[];
  readonly extensions?: JsonObject;
}

export interface ScenarioDefinition {
  readonly schemaVersion: WorkspaceSchemaVersion;
  readonly id: string;
  readonly name: string;
  readonly steps: readonly ScenarioStep[];
  readonly continueOnFailure?: boolean;
  readonly extensions?: JsonObject;
}

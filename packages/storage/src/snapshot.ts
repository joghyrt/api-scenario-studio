import type { JsonPrimitive, JsonValue, ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';
import type { WorkspaceIndexes } from './cross-file.js';
import type { DocumentSource } from './diagnostics.js';
import type { WorkspaceDocumentCandidate } from './load.js';

/** Recursive JSON contract used for fixture roots and nested payloads. */
export type ReadonlyJsonValue = JsonPrimitive | readonly ReadonlyJsonValue[] | { readonly [key: string]: ReadonlyJsonValue };

/** Recursively readonly workspace data, preserving arrays, tuples and discriminated unions. */
export type DeepReadonly<T> = [T] extends [JsonValue]
  ? JsonValue extends T ? ReadonlyJsonValue : { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : { readonly [K in keyof T]: DeepReadonly<T[K]> };
export type WorkspaceSource = DocumentSource & { readonly path: string };

export interface WorkspaceSnapshot {
  readonly manifest: DeepReadonly<WorkspaceManifest>;
  readonly services: readonly DeepReadonly<ServiceDefinition>[];
  readonly scenarios: readonly DeepReadonly<ScenarioDefinition>[];
  readonly fixtures: Readonly<Partial<Record<string, ReadonlyJsonValue>>>;
  readonly sources: readonly WorkspaceSource[];
  readonly getService: (id: string) => DeepReadonly<ServiceDefinition> | undefined;
  readonly getScenario: (id: string) => DeepReadonly<ScenarioDefinition> | undefined;
  readonly getFixture: (path: string) => ReadonlyJsonValue | undefined;
}

// Validation owns bounded, acyclic JSON trees. The new snapshot only adds a shallow wrapper.
function freezeOwned(value: unknown): void {
  if (typeof value === 'function') Object.freeze(value);
  if (value === null || typeof value !== 'object') return;
  for (const child of Object.values(value)) freezeOwned(child);
  Object.freeze(value);
}

export function createSnapshot(
  candidate: WorkspaceDocumentCandidate, indexes: WorkspaceIndexes, sources: readonly WorkspaceSource[],
): WorkspaceSnapshot {
  const { services, scenarios, fixtures } = indexes;
  const snapshot: WorkspaceSnapshot = {
    manifest: candidate.manifest,
    services: candidate.services.map(({ value }) => value),
    scenarios: candidate.scenarios.map(({ value }) => value),
    fixtures,
    sources,
    getService: (id) => services.get(id),
    getScenario: (id) => scenarios.get(id),
    getFixture: (path) => Object.hasOwn(fixtures, path) ? fixtures[path] : undefined,
  };
  freezeOwned(snapshot);
  return snapshot;
}

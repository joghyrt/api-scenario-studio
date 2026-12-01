import type { JsonObject } from './json.js';
import type { WorkspaceSchemaVersion } from './schema-version.js';

export interface WorkspaceDefaults {
  readonly seed?: number;
  readonly logicalStart?: string;
}

export interface WorkspaceManifest {
  readonly schemaVersion: WorkspaceSchemaVersion;
  readonly id: string;
  readonly name: string;
  readonly services: readonly string[];
  readonly scenarios: readonly string[];
  readonly fixtures?: readonly string[];
  readonly defaults?: WorkspaceDefaults;
  readonly extensions?: JsonObject;
}

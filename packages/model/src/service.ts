import type { JsonObject } from './json.js';
import type { MatchDefinition } from './matching.js';
import type { ResponseDefinition, ResponseSequence } from './response.js';
import type { WorkspaceSchemaVersion } from './schema-version.js';
import type { StateEffect } from './state.js';

export interface ListenerConfiguration {
  readonly port: number;
}

interface RuleFields {
  readonly id: string;
  readonly priority: number;
  readonly match: MatchDefinition;
  readonly effects?: readonly StateEffect[];
  readonly enabled?: boolean;
  readonly extensions?: JsonObject;
}

export type RuleDefinition = RuleFields & (
  | { readonly response: ResponseDefinition; readonly sequence?: never }
  | { readonly sequence: ResponseSequence; readonly response?: never }
);

export interface ServiceDefinition {
  readonly schemaVersion: WorkspaceSchemaVersion;
  readonly id: string;
  readonly name: string;
  readonly listen: ListenerConfiguration;
  readonly rules: readonly RuleDefinition[];
  readonly initialState?: JsonObject;
  readonly extensions?: JsonObject;
}

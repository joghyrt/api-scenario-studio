import type { JsonValue } from './json.js';

export type ValuePredicate<T> =
  | { readonly op: 'eq'; readonly value: T }
  | { readonly op: 'exists'; readonly value?: never }
  | { readonly op: 'contains'; readonly value: string }
  | { readonly op: 'oneOf'; readonly value: readonly T[] };

export type NamedPredicate = { readonly name: string } & ValuePredicate<string>;
export type PointerPredicate = { readonly pointer: string } & ValuePredicate<JsonValue>;

export interface MatchDefinition {
  readonly method: string;
  readonly path: string;
  readonly headers?: readonly NamedPredicate[];
  readonly query?: readonly NamedPredicate[];
  readonly body?: readonly PointerPredicate[];
  readonly state?: readonly PointerPredicate[];
}

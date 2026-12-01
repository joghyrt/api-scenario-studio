import type { JsonValue } from './json.js';

export type StateEffect =
  | { readonly op: 'set'; readonly pointer: string; readonly value: JsonValue }
  | { readonly op: 'remove'; readonly pointer: string; readonly value?: never }
  | { readonly op: 'increment'; readonly pointer: string; readonly value: number };

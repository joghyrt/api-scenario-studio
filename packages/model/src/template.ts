import type { JsonValue } from './json.js';

export type TemplateSource = 'request.path' | 'request.query' | 'state' | 'fixture' | 'run';

export interface TemplateLookup<T extends JsonValue = JsonValue> {
  readonly kind: 'lookup';
  readonly source: TemplateSource;
  readonly pointer: string;
  readonly default?: T;
}

export type StringTemplatePart = string | TemplateLookup<string>;
export type StringTemplate = readonly [StringTemplatePart, ...StringTemplatePart[]];

export type TemplateNode =
  | { readonly kind: 'literal'; readonly value: JsonValue }
  | TemplateLookup
  | { readonly kind: 'string'; readonly parts: StringTemplate }
  | { readonly kind: 'array'; readonly items: readonly TemplateNode[] }
  | { readonly kind: 'object'; readonly fields: Readonly<Record<string, TemplateNode>> };

export type HeaderTemplate =
  | { readonly kind: 'single'; readonly parts: StringTemplate }
  | { readonly kind: 'repeat'; readonly values: readonly [StringTemplate, ...StringTemplate[]] };

export type HeaderTemplates = Readonly<Record<string, HeaderTemplate>>;

export interface TargetTemplate {
  readonly segments: readonly StringTemplate[];
  readonly trailingSlash?: boolean;
  readonly query?: readonly { readonly name: string; readonly value?: StringTemplate }[];
}

export type BodyFields =
  | { readonly body?: JsonValue; readonly bodyTemplate?: never }
  | { readonly body?: never; readonly bodyTemplate: TemplateNode };

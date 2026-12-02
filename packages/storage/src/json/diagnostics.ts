import type { JsonValue } from '@api-scenario-studio/model';

const messages = {
  JSON_TEXT_LIMIT_EXCEEDED: 'The decoded JSON text exceeds the input length limit.',
  INVALID_JSON_SYNTAX: 'Expected one complete JSON value.',
  DUPLICATE_JSON_KEY: 'A property name occurs more than once in an object.',
  UNSAFE_PROPERTY: 'A property name or lookup token is reserved.',
  INVALID_JSON_VALUE: 'A JSON number exceeds the finite numeric range.',
  RESOURCE_LIMIT_EXCEEDED: 'The value exceeds a validation resource limit.',
} as const;

export type JsonParseDiagnosticCode = keyof typeof messages;

interface JsonParseLocation {
  /** Zero-based UTF-16 code unit offset in the supplied text. */
  readonly offset: number;
  /** One-based line number. CRLF counts as one line break. */
  readonly line: number;
  /** One-based UTF-16 code unit column. */
  readonly column: number;
}

interface DiagnosticFields extends JsonParseLocation {
  readonly message: string;
  readonly severity: 'error';
}

type JsonInputIssue =
  | { readonly code: Exclude<JsonParseDiagnosticCode, 'RESOURCE_LIMIT_EXCEEDED'>; readonly limit?: never }
  | { readonly code: 'RESOURCE_LIMIT_EXCEEDED'; readonly limit: 'depth' | 'values-and-edges' | 'string-length' };

export type JsonParseDiagnostic = DiagnosticFields & JsonInputIssue;

export type JsonParseResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly diagnostic: JsonParseDiagnostic };

export class JsonInputError extends Error {
  constructor(
    readonly offset: number,
    readonly issue: JsonInputIssue,
  ) {
    super(messages[issue.code]);
  }

  toDiagnostic(text: string): JsonParseDiagnostic {
    let line = 1;
    let column = 1;
    for (let index = 0; index < this.offset; index += 1) {
      const code = text.charCodeAt(index);
      if (code === 13) {
        line += 1;
        column = 1;
      } else if (code === 10) {
        if (text.charCodeAt(index - 1) !== 13) line += 1;
        column = 1;
      } else {
        column += 1;
      }
    }
    return { ...this.issue, severity: 'error', message: this.message, offset: this.offset, line, column };
  }
}

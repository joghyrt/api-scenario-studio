import type { JsonValue } from '@api-scenario-studio/model';
import { JsonInputError } from './diagnostics.js';
import type { JsonParseResult } from './diagnostics.js';
import { MAX_SOURCE_BYTES } from './limits.js';

const MAX_DEPTH = 64;
const MAX_VALUES = 200_001; // Every non-root value adds exactly one edge.
const MAX_STRING_LENGTH = 1_048_576;
const unsafeNames = new Set(['__proto__', 'constructor', 'prototype']);

export function isUnsafeJsonKey(name: string): boolean {
  return unsafeNames.has(name);
}

export class JsonParserInternalError extends Error {
  constructor() {
    super('JSON preflight and native parsing disagreed.');
    this.name = 'JsonParserInternalError';
  }
}

function nativeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) throw new JsonParserInternalError();
    throw error;
  }
}

function digit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function hexDigit(code: number): boolean {
  return digit(code) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
}

class JsonPreflight {
  private offset = 0;
  private values = 0;

  constructor(private readonly text: string) {}

  scan(): number {
    this.value(0);
    this.whitespace();
    if (this.offset !== this.text.length) this.syntaxError();
    return this.values;
  }

  private syntaxError(): never {
    throw new JsonInputError(this.offset, { code: 'INVALID_JSON_SYNTAX' });
  }

  private whitespace(): void {
    for (;;) {
      const code = this.text.charCodeAt(this.offset);
      if (code !== 32 && code !== 9 && code !== 10 && code !== 13) return;
      this.offset += 1;
    }
  }

  private take(token: string): boolean {
    if (this.text[this.offset] !== token) return false;
    this.offset += 1;
    return true;
  }

  private expect(token: string): void {
    if (!this.take(token)) this.syntaxError();
  }

  private value(depth: number): void {
    this.whitespace();
    const token = this.text[this.offset];
    if (token === undefined) this.syntaxError();
    if (depth > MAX_DEPTH) {
      throw new JsonInputError(this.offset, { code: 'RESOURCE_LIMIT_EXCEEDED', limit: 'depth' });
    }
    this.values += 1;
    if (this.values > MAX_VALUES) {
      throw new JsonInputError(this.offset, { code: 'RESOURCE_LIMIT_EXCEEDED', limit: 'values-and-edges' });
    }
    switch (token) {
      case '{': this.object(depth); return;
      case '[': this.array(depth); return;
      case '"': this.string(); return;
      case 't': this.literal('true'); return;
      case 'f': this.literal('false'); return;
      case 'n': this.literal('null'); return;
      default: this.number();
    }
  }

  private object(depth: number): void {
    this.expect('{');
    this.whitespace();
    if (this.take('}')) return;
    const keys = new Set<string>();
    do {
      this.whitespace();
      const start = this.offset;
      this.string();
      const key = nativeParse(this.text.slice(start, this.offset));
      if (typeof key !== 'string') throw new JsonParserInternalError();
      if (isUnsafeJsonKey(key)) throw new JsonInputError(start, { code: 'UNSAFE_PROPERTY' });
      if (keys.has(key)) throw new JsonInputError(start, { code: 'DUPLICATE_JSON_KEY' });
      keys.add(key);
      this.whitespace();
      this.expect(':');
      this.value(depth + 1);
      this.whitespace();
    } while (this.take(','));
    this.expect('}');
  }

  private array(depth: number): void {
    this.expect('[');
    this.whitespace();
    if (this.take(']')) return;
    do {
      this.value(depth + 1);
      this.whitespace();
    } while (this.take(','));
    this.expect(']');
  }

  private literal(token: string): void {
    for (const character of token) this.expect(character);
  }

  private string(): void {
    this.expect('"');
    let length = 0;
    while (!this.take('"')) {
      const start = this.offset;
      const code = this.text.charCodeAt(start);
      if (start === this.text.length || code < 32) this.syntaxError();
      this.offset += 1;
      if (code === 92) this.escape();
      length += 1;
      if (length > MAX_STRING_LENGTH) {
        throw new JsonInputError(start, { code: 'RESOURCE_LIMIT_EXCEEDED', limit: 'string-length' });
      }
    }
  }

  private escape(): void {
    if (this.take('u')) {
      for (let index = 0; index < 4; index += 1) {
        if (!hexDigit(this.text.charCodeAt(this.offset))) this.syntaxError();
        this.offset += 1;
      }
      return;
    }
    const escape = this.text[this.offset];
    if (escape === undefined || !'"\\/bfnrt'.includes(escape)) this.syntaxError();
    this.offset += 1;
  }

  private digits(): void {
    if (!digit(this.text.charCodeAt(this.offset))) this.syntaxError();
    do {
      this.offset += 1;
    } while (digit(this.text.charCodeAt(this.offset)));
  }

  private number(): void {
    const start = this.offset;
    this.take('-');
    if (!this.take('0')) this.digits();
    if (this.take('.')) this.digits();
    if (this.take('e') || this.take('E')) {
      if (!this.take('+')) this.take('-');
      this.digits();
    }
    if (!Number.isFinite(Number(this.text.slice(start, this.offset)))) {
      throw new JsonInputError(start, { code: 'INVALID_JSON_VALUE' });
    }
  }
}

type InspectedJson = Extract<JsonParseResult, { ok: false }>
  | { readonly ok: true; readonly value: JsonValue; readonly values: number };

export function inspectJsonText(text: string): InspectedJson {
  if (text.length > MAX_SOURCE_BYTES) {
    const error = new JsonInputError(0, { code: 'JSON_TEXT_LIMIT_EXCEEDED' });
    return { ok: false, diagnostic: error.toDiagnostic(text) };
  }
  let values: number;
  try {
    values = new JsonPreflight(text).scan();
  } catch (error) {
    if (error instanceof JsonInputError) return { ok: false, diagnostic: error.toDiagnostic(text) };
    throw error;
  }

  // The grammar and profile were checked before the native parser built the tree.
  return { ok: true, value: nativeParse(text) as JsonValue, values };
}

/** Parses decoded text with an intrinsic UTF-16 ceiling. Byte admission remains separate. */
export function parseJsonText(text: string): JsonParseResult {
  const inspected = inspectJsonText(text);
  return inspected.ok ? { ok: true, value: inspected.value } : inspected;
}

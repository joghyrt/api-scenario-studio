import type { HeaderMap, HeaderTemplates, JsonValue, NamedPredicate, TemplateNode } from '@api-scenario-studio/model';
import { appendToken, diagnostic, redact } from '../diagnostics.js';
import type { DiagnosticPath, ValidationDiagnostic } from '../diagnostics.js';
import { BODY_BYTES, compactBytes, headerName, HEADER_TEXT, HTTP_TOKEN, scalarText, utf8Bytes } from './primitives.js';
import { bodyTemplateBytes, stringParts } from './templates.js';
import type { TemplateScope } from './templates.js';

const MAX_HEADERS = 128;
const MAX_HEADER_BYTES = 16_384;
const bodyFree = new Set([204, 205, 304]);

interface Message {
  readonly headers?: HeaderMap;
  readonly headerTemplates?: HeaderTemplates;
  readonly body?: JsonValue;
  readonly bodyTemplate?: TemplateNode;
  readonly status?: number;
}

type ContentMode = 'json' | 'text';

function trimOws(value: string): string {
  let start = 0;
  let end = value.length;
  const whitespace = (i: number) => value[i] === ' ' || value[i] === '\t';
  while (start < end && whitespace(start)) start += 1;
  while (end > start && whitespace(end - 1)) end -= 1;
  return value.slice(start, end);
}

function contentMode(value: string): ContentMode | undefined {
  const delimiter = value.indexOf(';');
  const mediaType = trimOws(delimiter === -1 ? value : value.slice(0, delimiter)).toLowerCase();
  if (delimiter !== -1) {
    const parameter = trimOws(value.slice(delimiter + 1)).toLowerCase();
    if (!/^charset[ \t]*=[ \t]*(?:utf-8|"utf-8")$/.test(parameter)) return undefined;
  }
  if (mediaType === 'text/plain') return 'text';
  if (mediaType === 'application/json') return 'json';
  if (mediaType.startsWith('application/') && mediaType.endsWith('+json') &&
    HTTP_TOKEN.test(mediaType.slice('application/'.length, -'+json'.length))) return 'json';
  return undefined;
}

export function* headerPredicateIssues(
  predicate: NamedPredicate,
  at: DiagnosticPath,
): Generator<ValidationDiagnostic, undefined> {
  const invalid = headerName(predicate.name);
  if (invalid !== undefined) yield diagnostic(invalid, appendToken(at, 'name'));
  const position = appendToken(at, 'value');
  if (predicate.op === 'oneOf') {
    for (const [i, candidate] of predicate.value.entries()) {
      if (!HEADER_TEXT.test(candidate)) yield diagnostic('INVALID_HEADER', appendToken(position, String(i)));
    }
  } else if (predicate.op !== 'exists' && !HEADER_TEXT.test(predicate.value)) {
    yield diagnostic('INVALID_HEADER', position);
  }
  return undefined;
}

function* headerIssues(
  message: Message,
  at: DiagnosticPath,
  scope: TemplateScope,
): Generator<ValidationDiagnostic, ContentMode | undefined> {
  const literal = Object.entries(message.headers ?? {});
  const templated = Object.entries(message.headerTemplates ?? {});
  const literalAt = redact(appendToken(at, 'headers'));
  const templateAt = redact(appendToken(at, 'headerTemplates'));
  let count = 0;
  for (const [, value] of literal) count += typeof value === 'string' ? 1 : value.length;
  for (const [, value] of templated) count += value.kind === 'single' ? 1 : value.values.length;
  if (count > MAX_HEADERS) {
    yield diagnostic('RESOURCE_LIMIT_EXCEEDED', at);
    return undefined;
  }

  const seen = new Set<string>();
  const compare = (a: string, b: string) => {
    const left = a.toLowerCase();
    const right = b.toLowerCase();
    return left < right ? -1 : left > right ? 1 : 0;
  };
  let bytes = 2;
  let mode: ContentMode | undefined = 'json';
  const hasBody = message.body !== undefined || message.bodyTemplate !== undefined;
  for (const [key, value] of literal.sort(([a], [b]) => compare(a, b))) {
    const normalized = key.toLowerCase();
    const invalid = headerName(key);
    if (invalid !== undefined) yield diagnostic(invalid, literalAt);
    else if (seen.has(normalized)) yield diagnostic('INVALID_HEADER', literalAt);
    seen.add(normalized);
    const values = typeof value === 'string' ? [value] : value;
    for (const item of values) {
      if (!HEADER_TEXT.test(item)) yield diagnostic('INVALID_HEADER', literalAt);
      else if (invalid === undefined) bytes += key.length + 4 + item.length;
    }
    if (normalized === 'content-type') {
      if (values.length !== 1) {
        mode = undefined;
        yield diagnostic('INVALID_HEADER', literalAt);
      } else if (hasBody) {
        const type = values[0];
        mode = type === undefined ? undefined : contentMode(type);
        if (mode === undefined) yield diagnostic('INVALID_HEADER', literalAt);
      }
    }
  }
  for (const [key, value] of templated.sort(([a], [b]) => compare(a, b))) {
    const normalized = key.toLowerCase();
    const invalid = headerName(key);
    if (invalid !== undefined) yield diagnostic(invalid, templateAt);
    else if (seen.has(normalized) || normalized === 'content-type') yield diagnostic('INVALID_HEADER', templateAt);
    seen.add(normalized);
    const occurrences = value.kind === 'single' ? [value.parts] : value.values;
    for (const parts of occurrences) {
      const { knownBytes } = yield* stringParts(parts, templateAt, scope, 'header');
      if (invalid === undefined) bytes += key.length + 4 + knownBytes;
    }
  }

  if (bytes > MAX_HEADER_BYTES) yield diagnostic('RESOURCE_LIMIT_EXCEEDED', at);
  return mode;
}

export function* messageIssues(message: Message, at: DiagnosticPath, scope: TemplateScope): Generator<ValidationDiagnostic, undefined> {
  const mode = yield* headerIssues(message, at, scope);
  const { body, bodyTemplate, status } = message;
  if (body === undefined && bodyTemplate === undefined) return undefined;
  const position = appendToken(at, bodyTemplate === undefined ? 'body' : 'bodyTemplate');
  if (status !== undefined && bodyFree.has(status)) yield diagnostic('INCOMPATIBLE_RESPONSE_BODY', position);
  let size: number | undefined;
  if (bodyTemplate !== undefined) {
    size = yield* bodyTemplateBytes(bodyTemplate, position, scope, mode);
  } else if (body !== undefined) {
    if (mode === 'text') {
      if (typeof body !== 'string' || !scalarText(body)) {
        yield diagnostic(status === undefined ? 'INVALID_VALUE' : 'INCOMPATIBLE_RESPONSE_BODY', position);
      } else size = utf8Bytes(body);
    } else if (mode === 'json') {
      size = compactBytes(body);
    }
  }
  if (mode !== undefined && size !== undefined && size > BODY_BYTES) yield diagnostic('RESOURCE_LIMIT_EXCEEDED', position);
  return undefined;
}

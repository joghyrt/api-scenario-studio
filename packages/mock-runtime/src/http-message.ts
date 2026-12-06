import { Buffer } from 'node:buffer';
import { STATUS_CODES, validateHeaderName, validateHeaderValue } from 'node:http';
import type { HeaderMap, ResponseDefinition } from '@api-scenario-studio/model';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { isUnsafeKey } from './request-target.js';

export const MAX_BODY_BYTES = 1_048_576;
export const MAX_HEADER_BYTES = 16_384;
export const MAX_HEADER_COUNT = 128;
const defaultContentType = 'application/json; charset=utf-8';
const correlationIdLength = 36;
const reservedHeaders = new Set([
  'connection', 'content-length', 'host', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'x-correlation-id',
]);
const bodyFree = new Set([204, 205, 304]);
const jsonType = /^application\/(?:json|[!#$%&'*+.^_`|~0-9a-z-]+\+json)$/;
const utf8Parameter = /^charset[ \t]*=[ \t]*(?:utf-8|"utf-8")$/;

function trimOws(value: string): string {
  return value.replace(/^[ \t]+|[ \t]+$/g, '');
}

export function contentMode(value: string): 'json' | 'text' | undefined {
  const [type, parameter, ...extra] = value.toLowerCase().split(';');
  if (type === undefined || extra.length > 0 ||
      (parameter !== undefined && !utf8Parameter.test(trimOws(parameter)))) return undefined;
  const mediaType = trimOws(type);
  if (mediaType === 'text/plain') return 'text';
  return jsonType.test(mediaType) ? 'json' : undefined;
}

export function requestHeaders(raw: readonly string[]): Map<string, string[]> | 'too-many' | 'too-large' | 'invalid' {
  if (raw.length > MAX_HEADER_COUNT * 2) return 'too-many';
  const headers = new Map<string, string[]>();
  let bytes = 2; // The final CRLF.
  for (let index = 0; index < raw.length; index += 2) {
    const name = raw[index]?.toLowerCase();
    const value = raw[index + 1];
    if (name === undefined || value === undefined || isUnsafeKey(name)) return 'invalid';
    bytes += name.length + 4 + value.length;
    if (bytes > MAX_HEADER_BYTES) return 'too-large';
    const items = headers.get(name);
    if (items === undefined) headers.set(name, [value]);
    else items.push(value);
  }
  return headers;
}

export interface PreparedResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, readonly string[]>;
  readonly body: string | undefined;
  readonly delayMs: number;
  readonly workBytes: number;
}

export function checkHeaderValue(name: string, value: string): void {
  validateHeaderValue(name, value);
  if (!/^[\t\x20-\x7e]*$/.test(value)) throw new Error('Invalid HTTP header value.');
}

export function staticHeaders(
  definition: HeaderMap | undefined, kind: 'request' | 'response', refuse: (detail: string) => Error,
): Map<string, string[]> {
  const headers = new Map<string, string[]>();
  for (const [name, value] of Object.entries(definition ?? {})) {
    const normalized = name.toLowerCase();
    if (reservedHeaders.has(normalized)) throw refuse(`uses a ${kind} header reserved by the runtime.`);
    const values = typeof value === 'string' ? [value] : [...value];
    try {
      validateHeaderName(normalized);
      for (const item of values) checkHeaderValue(normalized, item);
    } catch {
      throw refuse('has an invalid HTTP header.');
    }
    if (isUnsafeKey(normalized) || headers.has(normalized)) throw refuse('has an unsafe or duplicate HTTP header.');
    if (values.length === 0 || (normalized === 'content-type' && values.length !== 1)) {
      throw refuse('has invalid HTTP header multiplicity.');
    }
    headers.set(normalized, values);
  }

  return headers;
}

export interface HttpBody {
  readonly text: string | undefined;
  readonly length: number;
}

export function bodyMode(
  headers: Map<string, string[]>, refuse: (detail: string) => Error,
): 'json' | 'text' {
  const type = headers.get('content-type')?.[0] ?? defaultContentType;
  const mode = contentMode(type);
  if (mode === undefined) throw refuse('has an unsupported HTTP content type or body.');
  headers.set('content-type', [type]);
  return mode;
}

export function staticBody(
  body: ReadonlyJsonValue | undefined, headers: Map<string, string[]>, refuse: (detail: string) => Error,
): HttpBody {
  if (body === undefined) return { text: undefined, length: 0 };
  const mode = bodyMode(headers, refuse);
  let text: string;
  if (mode === 'json') text = JSON.stringify(body);
  else if (mode === 'text' && typeof body === 'string') text = body;
  else throw refuse('has an unsupported HTTP content type or body.');
  const length = Buffer.byteLength(text);
  if (length > MAX_BODY_BYTES) throw refuse('exceeds the 1 MiB HTTP body limit.');
  return { text, length };
}

export function prepareResponse(
  definition: DeepReadonly<ResponseDefinition>, headers: Map<string, string[]>,
  body: HttpBody, refuse: (detail: string) => Error,
): PreparedResponse {
  const { status, delayMs = 0 } = definition;
  if (!Number.isInteger(status) || status < 200 || status > 599) throw refuse('has an invalid response status.');
  if (bodyFree.has(status) && (definition.body !== undefined || definition.bodyTemplate !== undefined)) {
    throw refuse('has a body on a body-free status.');
  }
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 10_000) throw refuse('exceeds the response delay limit.');
  const { text, length } = body;
  if (status !== 204 && status !== 304) headers.set('content-length', [String(length)]);

  // Budget the largest managed fields Node may generate, plus Date if omitted.
  const managed = new Map([
    ['connection', ['keep-alive']], ['keep-alive', ['timeout=5']],
    ['x-correlation-id', ['0'.repeat(correlationIdLength)]],
  ]);
  if (!headers.has('date')) managed.set('date', ['Thu, 01 Jan 1970 00:00:00 GMT']);
  let count = 0;
  let fieldBytes = 0;
  for (const [name, values] of [...managed, ...headers]) {
    count += values.length;
    for (const value of values) fieldBytes += Buffer.byteLength(value) + name.length;
  }
  const bytes = fieldBytes + count * 4 + 2;
  // The native parser counts reason phrase and field bytes, and rejects at its ceiling.
  const parserBytes = fieldBytes + (STATUS_CODES[status] ?? 'unknown').length;
  if (count > MAX_HEADER_COUNT || bytes > MAX_HEADER_BYTES || parserBytes >= MAX_HEADER_BYTES) {
    throw refuse('exceeds the HTTP response header limits.');
  }
  return { status, headers, body: text, delayMs, workBytes: length + bytes };
}

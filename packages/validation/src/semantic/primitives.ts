import type { JsonValue } from '@api-scenario-studio/model';
import type { ValidationDiagnosticCode } from '../diagnostics.js';
import { isUnsafeName, jsonStringBytes } from '../json-safety.js';

export const BODY_BYTES = 1_048_576;
export const TARGET_BYTES = 8192;
export const HTTP_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
export const HEADER_TEXT = /^[\t\x20-\x7e]*$/;
const uuidShape = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const localName = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const device = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const timestamp = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.[0-9]{3}Z$/;

export function identifier(value: string): ValidationDiagnosticCode | undefined {
  if (isUnsafeName(value)) return 'UNSAFE_PROPERTY';
  if (value.length > 64 || !(uuidShape.test(value) ? uuid.test(value) : slug.test(value))) return 'INVALID_IDENTIFIER';
  return undefined;
}

export function variableName(value: string): ValidationDiagnosticCode | undefined {
  if (isUnsafeName(value)) return 'UNSAFE_PROPERTY';
  if (!localName.test(value)) return 'INVALID_IDENTIFIER';
  return undefined;
}

export function portableReference(value: string): boolean {
  let start = 0;
  for (;;) {
    const end = value.indexOf('/', start);
    const part = value.slice(start, end === -1 ? value.length : end);
    if (!/^[A-Za-z0-9._-]+$/.test(part) || part.endsWith('.') ||
      device.test(part) || part.toLowerCase() === '.studio-local') return false;
    if (end === -1) return true;
    start = end + 1;
  }
}

export function logicalTimestamp(value: string): boolean {
  const match = timestamp.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day >= 1 && day <= (days[month - 1] ?? 0) &&
    Number(match[4]) <= 23 && Number(match[5]) <= 59 && Number(match[6]) <= 59;
}

export function queryName(value: string): ValidationDiagnosticCode | undefined {
  if (isUnsafeName(value)) return 'UNSAFE_PROPERTY';
  if (value === '' || !noControls(value) || !scalarText(value)) return 'INVALID_REQUEST_TARGET';
  return undefined;
}

export function headerName(value: string): ValidationDiagnosticCode | undefined {
  if (!HTTP_TOKEN.test(value)) return 'INVALID_HEADER';
  if (isUnsafeName(value.toLowerCase())) return 'UNSAFE_PROPERTY';
  return undefined;
}

export type PointerResult =
  | { readonly tokens: readonly string[]; readonly issue?: never }
  | { readonly tokens?: never; readonly issue: ValidationDiagnosticCode };

export function pointer(value: string): PointerResult {
  if (value.length > 4096) return { issue: 'RESOURCE_LIMIT_EXCEEDED' };
  if (value === '') return { tokens: [] };
  if (!value.startsWith('/')) return { issue: 'INVALID_JSON_POINTER' };
  const raw = value.slice(1).split('/');
  if (raw.length > 64) return { issue: 'RESOURCE_LIMIT_EXCEEDED' };
  const tokens: string[] = [];
  for (const part of raw) {
    if (/~(?![01])/.test(part)) return { issue: 'INVALID_JSON_POINTER' };
    const token = part.replaceAll('~1', '/').replaceAll('~0', '~');
    if (isUnsafeName(token)) return { issue: 'UNSAFE_PROPERTY' };
    tokens.push(token);
  }
  return { tokens };
}

export function scalarText(value: string): boolean {
  return !/[\uD800-\uDFFF]/u.test(value);
}

export function noControls(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || (code >= 127 && code <= 159)) return false;
  }
  return true;
}

export function utf8Bytes(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.charCodeAt(0);
    bytes += char.length === 2 ? 4 : code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
  }
  return bytes;
}

// This traversal reads the owned JSON tree and stops as soon as the byte budget is exceeded.
export function compactBytes(value: JsonValue, budget = BODY_BYTES): number {
  if (value === null) return 4;
  if (typeof value === 'string') return jsonStringBytes(value, budget);
  if (typeof value !== 'object') return String(value).length;

  let bytes = 2;
  let separator = 0;
  if (Array.isArray(value)) {
    for (const item of value) {
      bytes += separator;
      bytes += compactBytes(item, budget - bytes);
      if (bytes > budget) break;
      separator = 1;
    }
  } else {
    for (const [key, item] of Object.entries(value)) {
      bytes += separator;
      bytes += jsonStringBytes(key, budget - bytes) + 1;
      if (bytes > budget) break;
      bytes += compactBytes(item, budget - bytes);
      if (bytes > budget) break;
      separator = 1;
    }
  }
  return bytes;
}

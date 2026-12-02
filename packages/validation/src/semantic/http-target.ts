import type { ValidationDiagnosticCode } from '../diagnostics.js';
import { noControls, queryName, TARGET_BYTES, variableName } from './primitives.js';

const pathChars = /^[A-Za-z0-9._~!$&'()*+,;=:@%-]+$/;
const queryChars = /^[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/;

function decode(value: string): string | undefined {
  try {
    const decoded = decodeURIComponent(value);
    return noControls(decoded) ? decoded : undefined;
  } catch {
    return undefined;
  }
}

export function pathPart(value: string): boolean {
  return noControls(value) && !value.includes('/') && !value.includes('\\');
}

export function validSegment(value: string): boolean {
  return value !== '' && value !== '.' && value !== '..' && pathPart(value);
}

function pathIssue(value: string, variables?: Set<string>): ValidationDiagnosticCode | undefined {
  if (!value.startsWith('/') || value.startsWith('//')) return 'INVALID_REQUEST_TARGET';
  if (value === '/') return;
  const segments = value.slice(1, value.endsWith('/') ? -1 : undefined).split('/');
  for (const segment of segments) {
    if (variables !== undefined && segment.startsWith('{') && segment.endsWith('}')) {
      const name = segment.slice(1, -1);
      const invalid = variableName(name);
      if (invalid !== undefined) return invalid;
      if (variables.has(name)) return 'DUPLICATE_IDENTIFIER';
      variables.add(name);
      continue;
    }
    const decoded = pathChars.test(segment) ? decode(segment) : undefined;
    if (decoded === undefined || !validSegment(decoded)) return 'INVALID_REQUEST_TARGET';
  }
  return undefined;
}

export function matchPath(value: string, variables: Set<string>): ValidationDiagnosticCode | undefined {
  // A valid stored target is ASCII, so code units and wire bytes agree.
  if (value.length > TARGET_BYTES) return 'RESOURCE_LIMIT_EXCEEDED';
  return pathIssue(value, variables);
}

export function requestTarget(value: string): ValidationDiagnosticCode | undefined {
  if (value.length > TARGET_BYTES) return 'RESOURCE_LIMIT_EXCEEDED';
  const delimiter = value.indexOf('?');
  const path = delimiter === -1 ? value : value.slice(0, delimiter);
  const invalidPath = pathIssue(path);
  if (invalidPath !== undefined || delimiter === -1) return invalidPath;
  const query = value.slice(delimiter + 1);
  if (query === '') return;
  if (!queryChars.test(query)) return 'INVALID_REQUEST_TARGET';
  for (const pair of query.split('&')) {
    const equals = pair.indexOf('=');
    const name = decode(equals === -1 ? pair : pair.slice(0, equals));
    if (name === undefined) return 'INVALID_REQUEST_TARGET';
    const invalidName = queryName(name);
    if (invalidName !== undefined) return invalidName;
    if (equals !== -1 && decode(pair.slice(equals + 1)) === undefined) return 'INVALID_REQUEST_TARGET';
  }
  return undefined;
}

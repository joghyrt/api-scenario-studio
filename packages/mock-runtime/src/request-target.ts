export const MAX_TARGET_LENGTH = 8_192;

export interface RequestTarget {
  readonly segments: readonly { readonly raw: string; readonly decoded: string }[];
  readonly query: ReadonlyMap<string, readonly string[]>;
}

const originForm = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*(?:\?[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*)?$/;
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function isUnsafeKey(name: string): boolean {
  return unsafeKeys.has(name);
}

function hasControls(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || (code >= 127 && code <= 159)) return true;
  }
  return false;
}

export function parseRequestTarget(target: string): RequestTarget | undefined {
  if (target.length > MAX_TARGET_LENGTH || !originForm.test(target)) return undefined;
  const queryStart = target.indexOf('?');
  const path = queryStart === -1 ? target : target.slice(0, queryStart);
  if (path.includes('//')) return undefined;
  const segments = [];
  const query = new Map<string, string[]>();
  try {
    for (const raw of path.slice(1).split('/')) {
      const decoded = decodeURIComponent(raw);
      if (decoded === '.' || decoded === '..' || decoded.includes('/') ||
          decoded.includes('\\') || hasControls(decoded)) return undefined;
      segments.push({ raw, decoded });
    }

    const rawQuery = queryStart === -1 ? '' : target.slice(queryStart + 1);
    if (rawQuery !== '') {
      for (const pair of rawQuery.split('&')) {
        const equals = pair.indexOf('=');
        const name = decodeURIComponent(equals === -1 ? pair : pair.slice(0, equals));
        const value = equals === -1 ? '' : decodeURIComponent(pair.slice(equals + 1));
        if (name === '' || isUnsafeKey(name) || hasControls(name) || hasControls(value)) return undefined;
        const values = query.get(name);
        if (values === undefined) query.set(name, [value]);
        else values.push(value);
      }
    }
  } catch {
    return undefined;
  }
  return { segments, query };
}

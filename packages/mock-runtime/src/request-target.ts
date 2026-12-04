export const MAX_TARGET_LENGTH = 8_192;

const originForm = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*(?:\?[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*)?$/;
function hasControls(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || (code >= 127 && code <= 159)) return true;
  }
  return false;
}

/** Validate escapes and segment boundaries while retaining the original path for comparison. */
export function literalPath(target: string): string | undefined {
  if (target.length > MAX_TARGET_LENGTH || !originForm.test(target)) return undefined;
  const queryStart = target.indexOf('?');
  const path = queryStart === -1 ? target : target.slice(0, queryStart);
  if (path.includes('//')) return undefined;
  try {
    for (const segment of path.split('/')) {
      const decoded = decodeURIComponent(segment);
      if (decoded === '.' || decoded === '..' || decoded.includes('/') ||
          decoded.includes('\\') || hasControls(decoded)) return undefined;
    }
    if (queryStart !== -1 && hasControls(decodeURIComponent(target.slice(queryStart + 1)))) return undefined;
  } catch {
    return undefined;
  }
  return path;
}

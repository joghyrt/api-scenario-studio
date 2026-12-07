const supportedMajor = 22;
const minimumMinor = 21;
export const requiredNodeRange = `>=${supportedMajor}.${minimumMinor}.0 <${supportedMajor + 1}.0.0`;

export function isSupportedNodeVersion(version) {
  if (typeof version !== 'string') {
    return false;
  }

  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
  if (!match || match[0] !== version) {
    return false;
  }

  const [major, minor, patch] = match.slice(1).map(Number);
  return major === supportedMajor
    && Number.isSafeInteger(minor)
    && minor >= minimumMinor
    && Number.isSafeInteger(patch);
}

import { pathToFileURL } from 'node:url';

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

export function checkRuntime(version) {
  if (!isSupportedNodeVersion(version)) {
    const detected = typeof version === 'string' ? JSON.stringify(version) : 'a non-string version';
    console.error(`Detected Node.js ${detected}. This project requires Node.js ${requiredNodeRange}.`);
    console.error('Select a supported Node.js version and run npm run check:runtime again.');
    return 1;
  }

  console.log(`Node.js ${version} satisfies ${requiredNodeRange}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = checkRuntime(process.versions.node);
}

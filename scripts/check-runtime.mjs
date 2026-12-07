import { pathToFileURL } from 'node:url';

import { isSupportedNodeVersion, requiredNodeRange } from '../apps/cli/bin/runtime-version.mjs';

export { isSupportedNodeVersion, requiredNodeRange };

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

import process from 'node:process';
import { isSupportedNodeVersion } from './bin/runtime-version.mjs';

if (!isSupportedNodeVersion(process.versions.node) || !process.connected) {
  process.exitCode = 1;
  if (process.connected) process.disconnect();
} else {
  await import('./dist/worker.js');
}

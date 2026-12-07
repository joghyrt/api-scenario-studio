#!/usr/bin/env node
import process from 'node:process';
import { isSupportedNodeVersion, requiredNodeRange } from './runtime-version.mjs';

const version = process.versions.node;
if (!isSupportedNodeVersion(version)) {
  process.stderr.write('studio: Node.js ' + version + ' is unsupported. Install Node.js ' + requiredNodeRange + ' and rerun studio.\n');
  process.exitCode = 1;
} else {
  await import('../dist/index.js');
}

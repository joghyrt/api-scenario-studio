import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isSupportedNodeVersion, requiredNodeRange } from './check-runtime.mjs';

export function getToolchainIssues({ nodePin, nvmPin, manifest, nodeVersion, npmVersion }) {
  const issues = [];
  const nodeRange = manifest?.engines?.node;
  const npmPin = manifest?.engines?.npm;

  if (nodePin !== nvmPin) {
    issues.push('.node-version and .nvmrc must pin the same Node.js version.');
  }
  if (nodeRange !== requiredNodeRange) {
    issues.push(`package.json engines.node must match the runtime guard (${requiredNodeRange}).`);
  }
  if (!isSupportedNodeVersion(nodePin)) {
    issues.push(`.node-version must pin a Node.js release within ${requiredNodeRange}.`);
  }
  if (nodeVersion !== nodePin) {
    issues.push(`Active Node.js is ${nodeVersion}. Select ${nodePin} from .node-version.`);
  }
  if (typeof npmPin !== 'string' || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(npmPin)
    || manifest.packageManager !== `npm@${npmPin}`) {
    issues.push('package.json engines.npm and packageManager must pin the same exact npm version.');
  } else if (npmVersion !== npmPin) {
    issues.push(`Active npm is ${npmVersion}. Select npm ${npmPin} from package.json.`);
  }

  return issues;
}

function getNpmVersion(npmCli) {
  if (!npmCli || !isAbsolute(npmCli)) {
    throw new Error('npm CLI path is unavailable. Run npm run check:toolchain from the repository root.');
  }

  const result = spawnSync(process.execPath, ['--', npmCli, '--version'], { encoding: 'utf8', timeout: 10_000 });
  if (result.error || result.status !== 0 || !result.stdout.trim()) {
    throw new Error('Could not run the npm CLI version check. Verify npm --version and retry npm run check:toolchain.');
  }
  return result.stdout.trim();
}

export function verifyActiveToolchain(npmCli = process.env.npm_execpath) {
  const readConfig = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').trim();
  const nodePin = readConfig('.node-version');
  const nvmPin = readConfig('.nvmrc');
  const manifest = JSON.parse(readConfig('package.json'));
  const node = process.versions.node;
  const npm = getNpmVersion(npmCli);
  const issues = getToolchainIssues({ nodePin, nvmPin, manifest, nodeVersion: node, npmVersion: npm });
  if (issues.length > 0) throw new Error(issues.join('\n'));
  return { node, npm };
}

function checkToolchain() {
  try {
    const { node, npm } = verifyActiveToolchain();
    console.log(`Development toolchain verified: Node.js ${node}, npm ${npm}.`);
    return 0;
  } catch (error) {
    console.error(`Toolchain verification failed: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = checkToolchain();
}

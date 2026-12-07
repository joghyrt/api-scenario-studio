import assert from 'node:assert/strict';
import { lstatSync, readlinkSync, readdirSync, realpathSync } from 'node:fs';
import { join, posix } from 'node:path';
import process from 'node:process';
import { collectFiles, verifyDigest } from '../../../scripts/release/files.mjs';
import { verifyProductionGraph } from '../../../scripts/release/production.mjs';

const windows = process.platform === 'win32';
const launcher = 'node_modules/.bin/studio';

// Exact npm 10.9.4 cmd-shim output from a genuine Windows install of the
// reviewed archive. Relative targets keep these bytes independent of prefix.
const cmdShimDigests = {
  studio: [
    '8dd2f497b254507addcdb8206b7ad04ed04bcfe092a5de910bcbf5865d6a2391',
    'f76da71c0ba7a542e3c1e05103ff26858983c7eefb33f8d7e2e0bf918eb3bafe',
    '07e754405c59a28a5c66c9a3e7a7e38d803cd106472a4ad3574331e9a6ba3011',
  ],
  pino: [
    '252c9e793329099c4aed418c3de47deb524353c6f5c14c5a0b06a53a838fa432',
    '676d7352daf23ee2bb0105b758dcecb95bf65b4077898c11b7de0ad8c631209e',
    'f8a915e91bc0c84f164c55749d1d625d1b5ecfd128421de696e624f20e160f8e',
  ],
  'safe-regex2': [
    '26430cff409c18c1defe18e0b76c945728c708c105bd18b4ace5256bb50e7a9c',
    '0a49aa84201448ce0191da66731cb142d3359a08d91b33b68180b532079d2457',
    'ef1b4a965eee03911e45b9f4c79714c5720374f868ea974dbbef2ff99691ecb2',
  ],
  semver: [
    '77ef070b2790156c37dd77efd5d0cf54fbff85d9c1adabc890948192cd2b2639',
    '3fa2710c6522669c2253edbd465ccf4c58d0d29e0eff3337d7900cd4e5cec7ac',
    '1e1355d1aaf2a75275f9d884dbcd2f1c713d4ada1782fe8370bc21db6aedbc31',
  ],
};

function binTargets(plan, packagePath) {
  const targets = new Map([[launcher, packagePath + '/bin/studio.mjs']]);
  assert.deepEqual(plan.packageJson.bin, { studio: './bin/studio.mjs' });
  for (const { path, entry } of plan.components.values()) {
    const parent = path.slice(0, path.lastIndexOf('node_modules/') + 'node_modules'.length);
    for (const [name, target] of Object.entries(entry?.bin ?? {})) {
      const shim = packagePath + '/' + parent + '/.bin/' + name;
      assert.ok(!targets.has(shim), 'Conflicting reviewed executable: ' + shim);
      targets.set(shim, packagePath + '/' + path + '/' + target);
    }
  }
  return targets;
}

function verifyShims(prefix, targets, archivePaths) {
  const generated = new Map();
  const directories = new Map();
  for (const dir of new Set([...targets.keys()].map(posix.dirname))) {
    const path = join(prefix, dir);
    assert.ok(lstatSync(path).isDirectory(), 'Expected an ordinary npm shim directory: ' + dir);
    assert.equal(realpathSync(path), path, 'Shim directory resolved through a link: ' + dir);
    directories.set(dir, []);
  }
  for (const [base, target] of targets) {
    assert.ok(archivePaths.has(target), 'Executable target is absent from the archive: ' + target);
    const targetPath = join(prefix, target);
    const stat = lstatSync(targetPath);
    assert.ok(stat.isFile() && stat.nlink === 1, 'Expected an ordinary executable target: ' + target);
    assert.equal(realpathSync(targetPath), targetPath, 'Executable target resolved through a link: ' + target);
    const relativeTarget = posix.relative(posix.dirname(base), target);
    const entries = directories.get(posix.dirname(base));
    if (windows) {
      const hashes = cmdShimDigests[posix.basename(base)];
      assert.ok(hashes, 'Unreviewed Windows shim: ' + base);
      for (const [index, suffix] of ['', '.cmd', '.ps1'].entries()) {
        const path = base + suffix;
        const file = join(prefix, path);
        const sha256 = hashes[index];
        verifyDigest(file, sha256);
        generated.set(path, { path, target, sha256, observedMode: lstatSync(file).mode & 0o7777 });
        entries.push(posix.basename(path));
      }
    } else {
      const file = join(prefix, base);
      assert.ok(lstatSync(file).isSymbolicLink(), 'Expected an npm executable link: ' + base);
      assert.equal(readlinkSync(file), relativeTarget, 'Unexpected npm executable link target: ' + base);
      assert.equal(realpathSync(file), targetPath, 'Executable link escaped its installed target: ' + base);
      assert.equal(stat.mode & 0o7777, 0o755, 'Executable target mode: ' + target);
      generated.set(base, { path: base, target, link: relativeTarget, targetMode: stat.mode & 0o7777 });
      entries.push(posix.basename(base));
    }
  }
  for (const [path, names] of directories) {
    assert.deepEqual(readdirSync(join(prefix, path)).sort(), names.sort(), 'Unexpected executable artifacts in ' + path);
  }
  return generated;
}

export function verifyInstalledFiles(input, { prefix, pkg }) {
  const packagePath = 'node_modules/' + input.plan.packageJson.name;
  assert.deepEqual(verifyProductionGraph(pkg, input.plan), input.graph);
  const expected = new Set(input.files.map(({ path }) => packagePath + '/' + path));
  const targets = binTargets(input.plan, packagePath);
  const executableTargets = new Set(targets.values());
  const generated = verifyShims(prefix, targets, expected);
  const actual = collectFiles(prefix, { skip: (path) => generated.has(path) });
  const installed = actual.filter(({ path }) => path.startsWith(packagePath + '/'));
  const metadata = actual.filter(({ path }) => !path.startsWith(packagePath + '/')).map(({ path, mode }) => {
    assert.ok(['package.json', 'node_modules/.package-lock.json'].includes(path), 'Unexpected installed file: ' + path);
    if (!windows) assert.equal(mode & ~0o644, 0, 'Unexpected installer metadata mode: ' + path);
    return { path, mode };
  });
  const archiveModes = {};
  const installedModes = {};
  assert.equal(installed.length, input.files.length, 'Installed application file count differs from the verified archive');
  for (const [index, { path, sha256, size, mode }] of installed.entries()) {
    const archive = input.files[index];
    assert.deepEqual({ path, sha256, size }, { path: packagePath + '/' + archive.path, sha256: archive.sha256, size: archive.size });
    archiveModes[archive.mode.toString(8)] = (archiveModes[archive.mode.toString(8)] ?? 0) + 1;
    installedModes[mode.toString(8)] = (installedModes[mode.toString(8)] ?? 0) + 1;
    if (!windows) assert.equal(mode, executableTargets.has(path) ? 0o755 : archive.mode, path);
  }
  return {
    examples: collectFiles(join(pkg, 'examples')),
    permissions: {
      archiveModes,
      ...(windows ? { windowsStatModes: installedModes } : { posixModes: installedModes }),
      metadata,
      shims: [...generated.values()],
    },
  };
}

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { writeEvidence } from './release/evidence.mjs';
import { collectFiles, readJson, verifyPackArtifact, verifyPackList } from './release/files.mjs';
import { verifyNpmArchive } from './release/npm-archive.mjs';
import { isolatedEnvironment, processLimits, run, runNpm } from './release/process.mjs';
import { plannedMode, productionPlan, stageProduction } from './release/production.mjs';
import { verifyCycloneDx15 } from './verify-runtime-sbom.mjs';

const root = realpathSync(join(import.meta.dirname, '..'));
const registry = 'https://registry.npmjs.org';
const cleanInstall = ['ci', '--ignore-scripts', '--no-audit', '--no-fund'];
const pack = ['pack', '--json', '--ignore-scripts', '--offline'];
// The larger desktop development graph has exceeded the old cold-cache budget on hosted Windows.
const coldBuildInstallMs = process.platform === 'win32' ? 240_000 : processLimits.buildMs;

function verifyToolchain(cwd, env) {
  runNpm(['run', 'check:runtime'], { cwd, env });
  runNpm(['run', 'check:toolchain'], { cwd, env });
  const { npm, node } = JSON.parse(runNpm(['version', '--json'], { cwd, env }));
  assert.equal(node, process.versions.node);
  return { node, npm };
}

function git(args, env = process.env) {
  return run('git', args, { cwd: root, env });
}

function materializeSource(commit, target, index) {
  mkdirSync(target);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  git(['read-tree', commit], env);
  git(['-c', 'core.autocrlf=false', 'checkout-index', '--all', '--prefix=' + target.split('\\').join('/') + '/'], env);
}

export function createInternalPackage() {
  assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'Commit the intended trusted input before packaging');
  const commit = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', commit + '^{tree}']);
  const cache = join(root, '.cache');
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  assert.ok(lstatSync(cache).isDirectory() && realpathSync(cache) === cache, 'Expected the ordinary ignored packaging output directory');
  const output = mkdtempSync(join(cache, 'm61b-'));
  chmodSync(output, 0o700);
  let work;
  let completed = false;
  try {
    work = mkdtempSync(join(realpathSync(tmpdir()), 'studio-pack-'));
    const build = join(work, 'build');
    const production = join(work, 'prod');
    const stage = join(work, 'package');
    const pending = join(output, 'pending');
    mkdirSync(stage);
    mkdirSync(pending);
    materializeSource(commit, build, join(work, 'build.index'));
    materializeSource(commit, production, join(work, 'prod.index'));

    const plan = productionPlan(build);
    const buildEnv = isolatedEnvironment(join(work, 'build-npm'), registry).env;
    const prodEnv = isolatedEnvironment(join(work, 'prod-npm'), registry).env;
    const toolchain = verifyToolchain(build, buildEnv);
    runNpm(cleanInstall, { cwd: build, env: buildEnv, timeout: coldBuildInstallMs });
    runNpm(['run', 'build', '--', '--force'], { cwd: build, env: buildEnv, timeout: processLimits.buildMs });
    assert.deepEqual(verifyToolchain(production, prodEnv), toolchain);
    runNpm([...cleanInstall, '--omit=dev'], { cwd: production, env: prodEnv, timeout: processLimits.buildMs });
    runNpm(['ls', '--all', '--omit=dev', '--json', '--offline'], { cwd: production, env: prodEnv });
    assert.equal(productionPlan(production).lockSha256, plan.lockSha256);

    const graph = stageProduction(build, production, stage, plan);
    const files = collectFiles(stage, { mode: process.platform === 'win32' ? plannedMode : undefined });
    const packEnv = isolatedEnvironment(join(work, 'pack-npm'), 'http://127.0.0.1:1/').env;
    const npm = { cwd: stage, env: packEnv };
    const dryRun = verifyPackList(JSON.parse(runNpm([...pack, '--dry-run'], npm)), files, plan.packageJson);
    const packed = verifyPackList(JSON.parse(runNpm([...pack, '--pack-destination', pending], npm)), files, plan.packageJson);
    assert.deepEqual(dryRun, packed, 'npm dry-run and pack reports differ');
    const file = plan.packageJson.name + '-' + plan.packageJson.version + '.tgz';
    assert.equal(packed.filename, file);
    const packedPath = join(pending, file);
    const artifact = { file, ...verifyNpmArchive(packedPath, files) };
    verifyPackArtifact(packedPath, packed);
    const manifest = writeEvidence({ output: pending, build, stage, plan, graph, files, artifact, source: { commit, tree }, toolchain });
    verifyCycloneDx15(readJson(join(pending, manifest.runtimeSbom.file)), join(build, 'scripts/release/schemas/cyclonedx-1.5'));

    rmSync(work, { recursive: true, maxRetries: 5 });
    work = undefined;
    const verified = join(output, 'verified');
    renameSync(pending, verified);
    completed = true;
    return { output, verified, artifact: join(verified, file), graph, plan, files, manifest };
  } finally {
    try {
      if (work) rmSync(work, { recursive: true, maxRetries: 5 });
    } finally {
      if (!completed) rmSync(output, { recursive: true, maxRetries: 5 });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { verified, manifest } = createInternalPackage();
    process.stdout.write(JSON.stringify({
      path: verified, artifact: manifest.artifact, fileInventory: manifest.fileInventory, runtimeSbom: manifest.runtimeSbom,
      node: manifest.toolchain.node, npm: manifest.toolchain.npm,
    }, null, 2) + '\n');
  } catch (error) {
    if (Buffer.isBuffer(error.stderr) || typeof error.stderr === 'string') process.stderr.write(error.stderr);
    throw error;
  }
}

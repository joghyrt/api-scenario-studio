import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, mkdtemp, readdir, realpath, rm, chmod, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import builder from 'electron-builder';
import { runtimeInventory } from '../evidence.mjs';
import { collectFiles, jsonBytes, readJson } from '../files.mjs';
import { run } from '../process.mjs';
import { productionPlan, stageProduction } from '../production.mjs';
import { application, artifactNames, builderConfig, targets } from './config.mjs';
import { appImageNotice, distributions, download, extract, nsis, versions } from './distributions.mjs';
import { assembleRelease, writeDesktopEvidence } from './evidence.mjs';

const root = join(import.meta.dirname, '..', '..', '..');
const cache = join(root, '.cache', 'desktop');
const project = readJson(join(root, 'package.json'));
const args = process.argv.slice(2);
const target = { platform: process.platform, arch: process.arch };
const release = args[0] === '--release';
const directoryOnly = args[0] === '--dir';

function git(args) { return run('git', args, { cwd: root }).trim(); }

function sourceIdentity() {
  const commit = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const dirty = git(['status', '--porcelain', '--untracked-files=normal']) !== '';
  if (release || args[0] === '--admit') {
    const { DESKTOP_COMMIT, DESKTOP_TREE, DESKTOP_VERSION, GITHUB_SHA, GITHUB_REF } = process.env;
    assert.match(DESKTOP_COMMIT ?? '', /^[a-f0-9]{40}$/u);
    assert.match(DESKTOP_TREE ?? '', /^[a-f0-9]{40}$/u);
    assert.deepEqual([DESKTOP_COMMIT, DESKTOP_TREE, DESKTOP_VERSION, GITHUB_SHA, GITHUB_REF, dirty],
      [commit, tree, project.version, commit, 'refs/heads/main', false], 'Desktop release source admission failed');
  }
  return { commit, tree, dirty };
}

async function stageDesktop(upstream, staging) {
  const app = join(staging, 'application');
  const backend = join(staging, 'backend');
  const runtime = join(staging, 'runtime');
  const notices = join(staging, 'notices');
  const desktop = join(root, 'apps', 'desktop');
  await Promise.all([app, backend, runtime, notices].map((path) => mkdir(path)));
  const plan = productionPlan(root);
  const graph = stageProduction(root, root, backend, plan);
  await copyFile(join(desktop, 'backend.mjs'), join(backend, 'backend.mjs'));
  await copyFile(join(desktop, 'dist', 'worker.js'), join(backend, 'dist', 'worker.js'));
  for (const file of ['main.js', 'preload.cjs', 'backend.js', 'state.js', 'text.js']) {
    await copyFile(join(desktop, 'dist', file), join(app, file));
  }
  const { name, version, author, homepage, license, description } = project;
  await writeFile(join(app, 'package.json'), jsonBytes({
    name, version, author: author ?? { name: 'API Scenario Studio contributors' }, homepage, license, description,
    private: true, type: 'module', main: 'main.js',
    ...(target.platform === 'linux' && { desktopName: application.appId + '.desktop' }),
  }));
  const [electronArchive, nodeArchive] = await Promise.all([upstream.electron, upstream.node]
    .map((artifact) => download(join(cache, 'upstream'), artifact)));
  extract(electronArchive, notices, ['LICENSE', 'LICENSES.chromium.html']);
  await copyFile(join(notices, 'LICENSE'), join(notices, 'LICENSE.electron.txt'));
  await rm(join(notices, 'LICENSE'));
  extract(nodeArchive, staging, [upstream.nodeRoot + '/' + upstream.nodeBinary, upstream.nodeRoot + '/LICENSE']);
  const binary = join(runtime, target.platform === 'win32' ? 'node.exe' : 'node');
  await copyFile(join(staging, upstream.nodeRoot, upstream.nodeBinary), binary);
  await copyFile(join(staging, upstream.nodeRoot, 'LICENSE'), join(runtime, 'LICENSE.node.txt'));
  if (target.platform !== 'win32') await chmod(binary, 0o755);
  assert.equal(run(binary, ['-p', 'JSON.stringify([process.versions.node,process.platform,process.arch])'],
    { cwd: runtime, env: {} }).trim(), JSON.stringify([versions.node, target.platform, target.arch]));
  const files = collectFiles(backend);
  return { plan, electronArchive, files, inventory: runtimeInventory({ build: root, stage: backend, plan, graph, files }) };
}

async function verifySigning(output, installers) {
  if (target.platform === 'win32') {
    const windows = [
      join(output, installers[0]),
      join(output, 'win-unpacked', 'api-scenario-studio.exe'),
    ];
    for (const file of windows) {
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'if ((Get-AuthenticodeSignature -LiteralPath $env:STUDIO_SIGNED_FILE).Status -ne "Valid") { exit 1 }'],
      { cwd: output, env: { ...process.env, STUDIO_SIGNED_FILE: file } });
    }
  }
  if (target.platform === 'darwin') {
    const folders = (await readdir(output, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^mac(?:-|$)/u.test(entry.name));
    assert.equal(folders.length, 1, 'Expected exactly one packaged macOS application directory');
    const app = join(output, folders[0].name, 'API Scenario Studio.app');
    run('codesign', ['--verify', '--deep', '--strict', app], { cwd: output });
    run('codesign', ['--verify', join(output, installers[0])], { cwd: output });
    run('xcrun', ['stapler', 'validate', app], { cwd: output, timeout: 120_000 });
  }
}

async function verifyPackagedBackend(resources, expectedFiles) {
  const backend = join(resources, 'backend');
  assert.deepEqual(collectFiles(backend), expectedFiles, 'The packaged backend differs from its verified inventory');
  const isolated = await mkdtemp(join(await realpath(tmpdir()), 'studio-desktop-runtime-'));
  try {
    await Promise.all(['backend', 'runtime'].map((name) =>
      cp(join(resources, name), join(isolated, name), { recursive: true, errorOnExist: true, force: false })));
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([name]) => /^(?:SystemRoot|WINDIR|TEMP|TMP|TMPDIR)$/iu.test(name)));
    console.log(run(process.execPath, ['--test', 'tests/integration/desktop.integration.test.mjs'], {
      cwd: root, env: { ...env, STUDIO_DESKTOP_STAGING: isolated }, timeout: 60_000,
    }).trim());
  } finally {
    await rm(isolated, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function packageDesktop() {
  const source = sourceIdentity();
  const upstream = distributions(target.platform, target.arch);
  const builderPackage = readJson(join(root, 'node_modules', 'electron-builder', 'package.json'));
  assert.equal(builderPackage.version, versions.builder);
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(cache, 'build-'));
  const staging = join(work, 'staging');
  const output = join(work, 'package');
  await mkdir(staging);
  try {
    const staged = await stageDesktop(upstream, staging);
    if (target.platform === 'win32' && !directoryOnly) {
      // Builder 26.18.1 can incorrectly quote NSIS arguments through makensis.cmd.
      // Point its supported directory overrides at the pinned bundle's native executable.
      const archive = await download(join(cache, 'upstream'), nsis);
      const nsisDirectory = join(staging, 'nsis');
      await mkdir(nsisDirectory);
      extract(archive, nsisDirectory, ['nsis-bundle/windows', 'nsis-bundle/LICENSE']);
      const bundle = join(nsisDirectory, 'nsis-bundle');
      process.env.ELECTRON_BUILDER_NSIS_DIR = join(bundle, 'windows');
      process.env.ELECTRON_BUILDER_NSIS_RESOURCES_DIR = bundle;
      await copyFile(join(bundle, 'LICENSE'), join(staging, 'notices', 'LICENSE.nsis.txt'));
    }
    if (target.platform === 'linux' && !directoryOnly) {
      const notice = await download(join(cache, 'upstream'), appImageNotice);
      await copyFile(notice, join(staging, 'notices', appImageNotice.file));
    }
    await builder.build({ projectDir: root, publish: 'never', targets: targets(builder.Platform, builder.Arch, directoryOnly),
      config: {
        ...builderConfig({ staging, output, electronArchive: staged.electronArchive,
          icons: join(root, 'apps', 'desktop', 'assets'), release }),
        afterPack: ({ packager, appOutDir }) => verifyPackagedBackend(packager.getResourcesDir(appOutDir), staged.files),
      },
    });
    if (!directoryOnly) {
      const installers = artifactNames(target.platform, target.arch, project.version);
      if (release) await verifySigning(output, installers);
      const artifacts = await writeDesktopEvidence({ output: join(work, 'evidence'), project: output, staging,
        installers, files: staged.files, source,
        target, upstream: { electron: upstream.electron, node: upstream.node }, runtime: staged.inventory,
        lockfileSha256: staged.plan.lockSha256, release, toolchain: { node: process.versions.node, npm: '10.9.4' },
      });
      console.log(JSON.stringify({ work, target, artifacts }));
    } else {
      console.log(JSON.stringify({ work, target, output }));
    }
    if (release && process.env.GITHUB_OUTPUT) {
      await writeFile(process.env.GITHUB_OUTPUT, 'evidence=' + join(work, 'evidence') + '\n', { flag: 'a' });
    }
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (args.length === 0 || (args.length === 1 && (directoryOnly || release))) await packageDesktop();
else if (args.length === 1 && args[0] === '--admit') console.log(JSON.stringify(sourceIdentity()));
else if (args.length === 3 && args[0] === '--assemble') {
  const source = { commit: process.env.DESKTOP_COMMIT, tree: process.env.DESKTOP_TREE, dirty: false };
  assert.match(source.commit ?? '', /^[a-f0-9]{40}$/u);
  assert.match(source.tree ?? '', /^[a-f0-9]{40}$/u);
  await assembleRelease(args[1], args[2], source, process.env.DESKTOP_VERSION);
} else throw new Error('Usage: build.mjs [--dir | --release | --admit | --assemble <target bundles> <output>]');

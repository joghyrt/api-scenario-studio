import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { foundationCheckNames } from '../candidate-admission.mjs';
import { makeRuntimeSbom } from '../evidence.mjs';
import { jsonBytes, readJson, sha256 } from '../files.mjs';
import { run } from '../process.mjs';
import { verifyCycloneDx15 } from '../../verify-runtime-sbom.mjs';
import { application, selectedInstallers } from './config.mjs';
import { appImageNotice, appImageRuntime, distributions, identity, nsis, versions } from './distributions.mjs';
import { redistributionFiles } from './redistribution.mjs';

const targets = [['win32', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64'], ['linux', 'x64']];
const schema = join(import.meta.dirname, '..', 'schemas', 'cyclonedx-1.5');

export function releaseContext(env, mode = env.DESKTOP_RELEASE_MODE) {
  const repository = 'joghyrt/api-scenario-studio';
  const maintainer = 'joghyrt';
  const maintainerId = '26901105';
  const workflow = repository + '/.github/workflows/desktop-release.yml@refs/heads/main';
  assert.ok(mode === 'unsigned-preview' || mode === 'signed', 'Explicit desktop release mode required');
  assert.deepEqual([
    env.DESKTOP_RELEASE_MODE, env.DESKTOP_EXPOSE, env.GITHUB_EVENT_NAME, env.GITHUB_REPOSITORY, env.GITHUB_REF,
    env.GITHUB_REF_PROTECTED, env.GITHUB_ACTOR, env.GITHUB_ACTOR_ID, env.GITHUB_TRIGGERING_ACTOR, env.GITHUB_WORKFLOW_REF,
  ], [mode, 'true', 'workflow_dispatch', repository, 'refs/heads/main', 'true', maintainer, maintainerId, maintainer, workflow],
  'Desktop release authorization failed');
  assert.match(env.GITHUB_RUN_ID ?? '', /^[1-9]\d*$/u);
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^[1-9]\d*$/u);
  if (mode === 'unsigned-preview') assert.equal(env.DESKTOP_VERSION, '0.1.0');
  return { mode, repository, maintainer, maintainerId, workflow, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT };
}

export function verifyReleaseEnvironment(environment) {
  assert.equal(environment.name, 'desktop-release');
  assert.equal(environment.deployment_branch_policy?.protected_branches, true,
    'Configure desktop-release to allow deployments from protected branches');
  assert.ok(environment.protection_rules?.some(({ type, reviewers }) =>
    type === 'required_reviewers' && Array.isArray(reviewers) && reviewers.length > 0),
  'Configure at least one required reviewer for desktop-release');
}

const studioSteps = [
  'Exercise the Control API under the native loader guard',
  'Check Studio CSS and HMR under the native loader guard',
  'Run Studio browser acceptance',
];

export async function verifyDesktopQualification(get, commit) {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  const required = [
    ['ci.yml', new Map(foundationCheckNames.map((name) => [name, name.startsWith('Verify (') ? studioSteps : []]))],
    ['desktop-build.yml', new Map(targets.map(([platform, arch]) => [
      'Package (' + platform + '-' + arch + ')', [platform === 'linux'
        ? 'Exercise the generated Linux DEB'
        : 'Exercise the generated Windows installer or macOS disk image'],
    ]))],
  ];
  return Promise.all(required.map(async ([workflow, checks]) => {
    const query = new URLSearchParams({ branch: 'main', event: 'push', head_sha: commit, per_page: '2' });
    const runs = await get('actions/workflows/' + workflow + '/runs?' + query);
    assert.equal(runs.total_count, 1, 'Expected one protected-main push run for ' + workflow);
    assert.equal(runs.workflow_runs.length, 1);
    const [run] = runs.workflow_runs;
    assert.deepEqual([run.path, run.head_sha, run.head_branch, run.event, run.status, run.conclusion],
      ['.github/workflows/' + workflow, commit, 'main', 'push', 'completed', 'success'],
      'Expected a successful push run on the approved source for ' + workflow);
    assert.ok(Number.isSafeInteger(run.id) && run.id > 0 && Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0);
    const runPath = 'actions/runs/' + run.id;
    const { total_count: count, jobs } = await get(runPath + '/jobs?filter=latest');
    assert.equal(count, checks.size, 'Missing or unexpected jobs for ' + workflow);
    assert.deepEqual(jobs.map(({ name }) => name).sort(), [...checks.keys()].sort(), 'Unexpected jobs for ' + workflow);
    for (const job of jobs) {
      assert.deepEqual([job.run_id, job.head_sha, job.status, job.conclusion], [run.id, commit, 'completed', 'success'],
        'Required job did not pass on the approved source: ' + job.name);
      for (const name of checks.get(job.name)) {
        const steps = job.steps.filter((step) => step.name === name);
        assert.equal(steps.length, 1, 'Missing or duplicate required step in ' + job.name + ': ' + name);
        assert.deepEqual([steps[0].status, steps[0].conclusion], ['completed', 'success'],
          'Required step did not pass in ' + job.name + ': ' + name);
      }
    }
    const current = await get(runPath);
    assert.deepEqual([current.id, current.run_attempt, current.head_sha, current.status, current.conclusion],
      [run.id, run.run_attempt, commit, 'completed', 'success'], 'Qualification run changed during review: ' + workflow);
    return { workflow, run: run.id, attempt: run.run_attempt };
  }));
}

function noticeFiles(platform, installers) {
  return {
    electron: 'LICENSE.electron.txt', chromium: 'LICENSES.chromium.html',
    node: 'LICENSE.node.txt', backend: 'THIRD_PARTY_NOTICES.md', project: 'NOTICE', license: 'LICENSE',
    bundled: 'backend-licenses.tar.gz',
    guide: redistributionFiles.guide, ffmpeg: redistributionFiles.ffmpeg, ffmpegSource: redistributionFiles.ffmpegSource,
    ...(platform === 'win32' && { nsis: 'LICENSE.nsis.txt', stdUtilsSource: redistributionFiles.stdUtilsSource,
      dxc: redistributionFiles.dxc }),
    ...(installers.some((file) => file.endsWith('.AppImage')) && { appImage: appImageNotice.file }),
  };
}

function expectedSignature(platform, mode) {
  if (platform === 'darwin') {
    return mode === 'signed'
      ? { application: 'developer-id', installer: 'developer-id', notarization: 'stapled' }
      : { application: 'ad-hoc', installer: 'unsigned', notarization: 'not-notarized' };
  }
  const signature = platform === 'win32' && mode === 'signed' ? 'authenticode' : 'unsigned';
  return { application: signature, installer: signature, notarization: 'not-applicable' };
}

function platformSbom(sbom, upstream, notices, file) {
  const component = ({ ref, type, name, version, license, notice, archive }) => ({
    type, name, version, 'bom-ref': ref,
    licenses: [{ license: license === undefined ? { name: 'See upstream third-party notices' } : { id: license } }],
    properties: [{ name: 'studio:distribution:notice', value: notice }],
    ...(archive === undefined ? {} : {
      externalReferences: [{ type: 'distribution', url: archive.url,
        hashes: [{ alg: 'SHA-256', content: archive.sha256 }] }],
    }),
  });
  sbom.components.push(
    component({ ref: 'desktop:electron', type: 'framework', name: 'Electron', version: versions.electron,
      license: 'MIT', notice: notices.electron, archive: upstream.electron }),
    component({ ref: 'desktop:chromium', type: 'application', name: 'Chromium', version: versions.chromium,
      notice: notices.chromium }),
    component({ ref: 'desktop:ffmpeg', type: 'library', name: 'FFmpeg (Electron Chromium variant)', version: versions.ffmpeg,
      license: 'LGPL-2.1-or-later', notice: notices.ffmpeg, archive: upstream.ffmpeg }),
    component({ ref: 'desktop:electron-node', type: 'framework', name: 'Node.js (Electron)',
      version: versions.electronNode, license: 'MIT', notice: notices.chromium }),
    component({ ref: 'desktop:backend-node', type: 'framework', name: 'Node.js (backend)',
      version: versions.node, license: 'MIT', notice: notices.node, archive: upstream.node }),
  );
  sbom.dependencies[0].dependsOn.push('desktop:backend-node', 'desktop:electron');
  sbom.dependencies.push(
    { ref: 'desktop:electron', dependsOn: ['desktop:chromium', 'desktop:electron-node'] },
    { ref: 'desktop:chromium', dependsOn: ['desktop:ffmpeg'] },
    ...['desktop:ffmpeg', 'desktop:electron-node', 'desktop:backend-node'].map((ref) => ({ ref, dependsOn: [] })),
  );
  const installerRuntime = file.endsWith('.AppImage') ? {
    ref: 'desktop:appimage', type: 'framework', name: 'AppImage type 2 runtime', version: '20251108',
    license: 'MIT', notice: notices.appImage, archive: appImageRuntime,
  } : file.endsWith('-Setup.exe') ? {
    ref: 'desktop:nsis', type: 'framework', name: 'NSIS installer runtime', version: nsis.version,
    notice: notices.nsis, archive: nsis,
  } : undefined;
  if (installerRuntime !== undefined) {
    sbom.components.push(component(installerRuntime));
    sbom.dependencies[0].dependsOn.push(installerRuntime.ref);
    sbom.dependencies.push({ ref: installerRuntime.ref, dependsOn: [] });
  }
  return sbom;
}

export async function writeDesktopEvidence({ output, installers, staging, project, runtime, files, source, target,
  upstream, lockfileSha256, mode, signature, authorization, runner, toolchain }) {
  await mkdir(output);
  const inventory = jsonBytes({ version: 1, files });
  const fileInventory = { file: 'backend-inventory.json', sha256: sha256(inventory) };
  await writeFile(join(output, fileInventory.file), inventory);
  const notices = noticeFiles(target.platform, installers);
  for (const [file, from] of [[notices.electron, 'notices'], [notices.chromium, 'notices'], [notices.node, 'runtime'],
    [notices.backend, 'backend'], [notices.project, 'backend'], [notices.license, 'backend'],
    ...[notices.guide, notices.ffmpeg, notices.dxc, notices.nsis, notices.appImage]
      .filter((file) => file !== undefined).map((file) => [file, 'notices']),
    ...[notices.ffmpegSource, notices.stdUtilsSource].filter((file) => file !== undefined)
      .map((file) => [file, 'redistribution'])]) {
    await copyFile(join(staging, from, file), join(output, file));
  }
  const licensePaths = new Set([
    ...runtime.installedDependencyPaths.flatMap((component) => component.notices),
    ...runtime.embeddedBrowserComponents.map((component) => component.notices),
  ]);
  for (const file of licensePaths) assert.ok(files.some(({ path }) => path === file), 'Missing bundled notice: ' + file);
  // Use a local archive name so GNU tar does not treat a Windows drive letter as a remote host.
  run('tar', ['-czf', notices.bundled, '-C', join(staging, 'backend'), ...[...licensePaths].sort()], { cwd: output });
  const artifacts = [];
  for (const file of installers) {
    const built = join(project, file);
    const artifact = { file, ...await identity(built) };
    await copyFile(built, join(output, file));
    const sbom = platformSbom(makeRuntimeSbom({ ...runtime, artifact, fileInventory }, files), upstream, notices, file);
    verifyCycloneDx15(sbom, schema);
    const sbomName = file + '.cdx.json';
    const bytes = jsonBytes(sbom);
    await writeFile(join(output, sbomName), bytes);
    artifacts.push({ ...artifact, sbom: { file: sbomName, sha256: sha256(bytes) } });
  }
  const noticeInventory = await Promise.all(Object.values(notices).map(async (file) =>
    ({ file, ...await identity(join(output, file)) })));
  const manifest = { version: 2, application, package: runtime.package, source, target, toolchain, versions,
    lockfileSha256, upstream, mode, signingRequested: mode === 'signed', signature, authorization, runner,
    fileInventory, notices, noticeInventory, artifacts };
  await writeFile(join(output, 'target-manifest.json'), jsonBytes(manifest));
  await writeChecksums(output, ['target-manifest.json', fileInventory.file, ...Object.values(notices),
    ...artifacts.flatMap(({ file, sbom }) => [file, sbom.file])]);
  return artifacts;
}

async function writeChecksums(directory, files) {
  const rows = await Promise.all(files.sort().map(async (file) =>
    (await identity(join(directory, file))).sha256 + '  ' + file + '\n'));
  await writeFile(join(directory, 'SHA256SUMS'), rows.join(''), { flag: 'wx' });
}

export async function assembleRelease(input, output, source, version, authorization, lockfileSha256) {
  const { mode, attempt } = authorization;
  assert.ok(mode === 'unsigned-preview' || mode === 'signed');
  const manifests = [];
  const assets = [];
  const supportingFiles = [];
  output = resolve(output);
  input = resolve(input);
  await mkdir(output);
  for (const [platform, arch] of targets) {
    const target = platform + '-' + arch;
    const bundle = 'desktop-' + attempt + '-' + target;
    const directory = join(input, bundle);
    const manifest = readJson(join(directory, 'target-manifest.json'));
    assert.equal(manifest.version, 2);
    assert.deepEqual(manifest.application, application);
    assert.deepEqual(manifest.source, source, 'Release target source mismatch: ' + target);
    assert.deepEqual(manifest.target, { platform, arch });
    assert.equal(manifest.package.version, version);
    assert.equal(manifest.mode, mode);
    assert.deepEqual(manifest.authorization, authorization, 'Release run or attempt mismatch: ' + target);
    assert.equal(manifest.signingRequested, mode === 'signed');
    assert.deepEqual(manifest.signature, expectedSignature(platform, mode));
    const { electron, node, ffmpeg } = distributions(platform, arch);
    assert.deepEqual(manifest.upstream, { electron, node, ffmpeg });
    assert.deepEqual(manifest.versions, versions);
    assert.deepEqual(manifest.toolchain, { node: '22.21.0', npm: '10.9.4' });
    assert.equal(manifest.lockfileSha256, lockfileSha256);
    assert.equal(manifest.runner.os, { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platform]);
    assert.equal(manifest.runner.arch, arch.toUpperCase());
    const expected = selectedInstallers(platform, arch, version, mode);
    assert.deepEqual(manifest.artifacts.map(({ file }) => file), expected);
    for (const artifact of manifest.artifacts) {
      assert.deepEqual(await identity(join(directory, artifact.file)), { bytes: artifact.bytes, sha256: artifact.sha256 });
      assert.equal(artifact.sbom.file, artifact.file + '.cdx.json');
      assert.equal((await identity(join(directory, artifact.sbom.file))).sha256, artifact.sbom.sha256);
      const sbom = readJson(join(directory, artifact.sbom.file));
      verifyCycloneDx15(sbom, schema);
      assert.deepEqual(sbom.metadata.component.hashes, [{ alg: 'SHA-256', content: artifact.sha256 }]);
      for (const file of [artifact.file, artifact.sbom.file]) {
        await copyFile(join(directory, file), join(output, file));
        assets.push(file);
      }
    }
    const notices = noticeFiles(platform, expected);
    assert.deepEqual(manifest.notices, notices);
    assert.deepEqual(manifest.noticeInventory, await Promise.all(Object.values(notices).map(async (file) =>
      ({ file, ...await identity(join(directory, file)) }))));
    assert.equal(manifest.fileInventory.file, 'backend-inventory.json');
    assert.equal((await identity(join(directory, manifest.fileInventory.file))).sha256, manifest.fileInventory.sha256);
    const smoke = readJson(join(directory, 'installed-smoke.json'));
    assert.deepEqual(smoke.target, manifest.target);
    assert.ok(typeof smoke.operatingSystem === 'string' && smoke.operatingSystem.trim().length > 0);
    assert.ok(typeof smoke.kernel === 'string' && smoke.kernel.trim().length > 0);
    assert.deepEqual(smoke.artifacts, manifest.artifacts.filter(({ file }) =>
      selectedInstallers(platform, arch, version, 'unsigned-preview').includes(file)).map(({ file, sha256 }) =>
      ({ file, sha256, result: 'passed', reinstall: platform !== 'darwin', launch: 'installed',
        ...(platform === 'linux' && { appArmor: 'verified' }) })));
    supportingFiles.push(...['target-manifest.json', 'installed-smoke.json', manifest.fileInventory.file,
      ...Object.values(notices)].map((file) => bundle + '/' + file));
    manifests.push({ target, file: bundle + '/target-manifest.json', runner: manifest.runner, signature: manifest.signature,
      artifacts: manifest.artifacts, notices: manifest.noticeInventory, installedSmoke: smoke });
  }
  const noticeArchive = 'desktop-notices.tar.gz';
  run('tar', ['-czf', noticeArchive, '-C', input, ...supportingFiles], { cwd: output });
  const notesFile = 'release-notes.md';
  if (mode === 'unsigned-preview') {
    const template = await readFile(new URL('../../../docs/release/desktop-release-notes.md', import.meta.url), 'utf8');
    const environments = manifests.map(({ target, installedSmoke }) => {
      const versionLine = installedSmoke.operatingSystem.match(/^PRETTY_NAME="([^"]+)"/mu)?.[1]
        ?? installedSmoke.operatingSystem.replace(/\s*\r?\n\s*/gu, ', ');
      return '- ' + target + ' · ' + versionLine + ' · kernel ' + installedSmoke.kernel;
    }).join('\n');
    const placeholder = '<!-- verified-desktop-environments -->';
    assert.equal(template.split(placeholder).length, 2, 'Expected one verified environments marker');
    await writeFile(join(output, notesFile), template.replace(placeholder, environments));
  } else {
    await writeFile(join(output, notesFile), '# API Scenario Studio ' + version + '\n\nVerify each installer against SHA256SUMS.\n');
  }
  await writeFile(join(output, 'release-manifest.json'), jsonBytes({
    version: 2, application, versionName: version, source, authorization, versions,
    lockfileSha256,
    noticeArchive: { file: noticeArchive, ...await identity(join(output, noticeArchive)) },
    limitations: mode === 'unsigned-preview' ? ['experimental-preview', 'unsigned-windows', 'ad-hoc-macos',
      'not-notarized', 'no-auto-update', 'npm-deferred', 'appimage-deferred', 'rpm-deferred'] : [],
    targets: manifests,
  }));
  await writeChecksums(output, [...assets, noticeArchive, 'release-manifest.json', notesFile]);
}

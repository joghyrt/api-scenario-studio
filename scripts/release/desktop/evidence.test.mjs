import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { jsonBytes, readJson, sha256 } from '../files.mjs';
import { application, selectedInstallers } from './config.mjs';
import { distributions, identity, versions } from './distributions.mjs';
import { assembleRelease, releaseContext, verifyReleaseEnvironment } from './evidence.mjs';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: false };
const lockfile = 'c'.repeat(64);
const env = {
  DESKTOP_RELEASE_MODE: 'unsigned-preview', DESKTOP_EXPOSE: 'true', DESKTOP_VERSION: '0.1.0',
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'joghyrt/api-scenario-studio',
  GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true', GITHUB_ACTOR: 'joghyrt',
  GITHUB_ACTOR_ID: '26901105', GITHUB_TRIGGERING_ACTOR: 'joghyrt', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2',
  GITHUB_WORKFLOW_REF: 'joghyrt/api-scenario-studio/.github/workflows/desktop-release.yml@refs/heads/main',
};

test('desktop release context binds the protected source and maintainer-approved attempt', () => {
  assert.equal(releaseContext(env).attempt, '2');
  for (const change of [{ DESKTOP_EXPOSE: 'false' }, { GITHUB_REF: 'refs/heads/preview' },
    { GITHUB_REF_PROTECTED: 'false' }, { GITHUB_TRIGGERING_ACTOR: 'another-user' },
    { GITHUB_ACTOR_ID: '42' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_RUN_ATTEMPT: '0' },
    { DESKTOP_VERSION: '0.1.1' }, { DESKTOP_RELEASE_MODE: '' }]) {
    assert.throws(() => releaseContext({ ...env, ...change }));
  }
  assert.throws(() => releaseContext(env, 'signed'));
  assert.equal(releaseContext({ ...env, DESKTOP_RELEASE_MODE: 'signed' }, 'signed').mode, 'signed');
});

test('release preflight refuses a missing or unprotected deployment environment', () => {
  const protectedEnvironment = { name: 'desktop-release', deployment_branch_policy: { protected_branches: true },
    protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 123 } }] }] };
  verifyReleaseEnvironment(protectedEnvironment);
  assert.throws(() => verifyReleaseEnvironment({}));
  assert.throws(() => verifyReleaseEnvironment({ ...protectedEnvironment, deployment_branch_policy: null }));
  assert.throws(() => verifyReleaseEnvironment({ ...protectedEnvironment, protection_rules: [] }));
});

async function targetBundle(input, platform, arch) {
  const directory = join(input, 'desktop-2-' + platform + '-' + arch);
  await mkdir(directory);
  const target = { platform, arch };
  const { electron, node, ffmpeg } = distributions(platform, arch);
  const notices = { electron: 'LICENSE.electron.txt', chromium: 'LICENSES.chromium.html',
    node: 'LICENSE.node.txt', backend: 'THIRD_PARTY_NOTICES.md', project: 'NOTICE', license: 'LICENSE',
    bundled: 'backend-licenses.tar.gz', guide: 'DESKTOP-THIRD-PARTY.md', ffmpeg: 'LICENSE.ffmpeg.txt',
    ffmpegSource: 'ffmpeg-corresponding-source.tar.gz',
    ...(platform === 'win32' && { nsis: 'LICENSE.nsis.txt', stdUtilsSource: 'StdUtils.2018-10-27.sources.tbz2',
      dxc: 'LICENSE.dxc.txt' }) };
  const noticeInventory = await Promise.all(Object.values(notices).map(async (file) => {
    await writeFile(join(directory, file), 'Synthetic attribution for ' + file);
    return { file, ...await identity(join(directory, file)) };
  }));
  const artifactFile = selectedInstallers(platform, arch, '0.1.0', 'unsigned-preview')[0];
  await writeFile(join(directory, artifactFile), 'Synthetic installer for ' + platform + '-' + arch);
  const artifact = { file: artifactFile, ...await identity(join(directory, artifactFile)) };
  const bom = jsonBytes({ bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
    metadata: { component: { type: 'application', name: 'test', hashes: [{ alg: 'SHA-256', content: artifact.sha256 }] } } });
  artifact.sbom = { file: artifactFile + '.cdx.json', sha256: sha256(bom) };
  await writeFile(join(directory, artifact.sbom.file), bom);
  const inventory = jsonBytes({ version: 1, files: [] });
  await writeFile(join(directory, 'backend-inventory.json'), inventory);
  const manifest = {
    version: 2, application, source, target, package: { version: '0.1.0' }, versions, upstream: { electron, node, ffmpeg },
    toolchain: { node: '22.21.0', npm: '10.9.4' }, lockfileSha256: lockfile, mode: 'unsigned-preview',
    authorization: releaseContext(env), signingRequested: false,
    runner: { os: { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[platform], arch: arch.toUpperCase() },
    signature: { application: platform === 'darwin' ? 'ad-hoc' : 'unsigned', installer: 'unsigned',
      notarization: platform === 'darwin' ? 'not-notarized' : 'not-applicable' },
    notices, noticeInventory, fileInventory: { file: 'backend-inventory.json', sha256: sha256(inventory) }, artifacts: [artifact],
  };
  const artifactReceipt = { file: artifactFile, sha256: artifact.sha256, result: 'passed',
    reinstall: platform !== 'darwin', launch: 'installed', ...(platform === 'linux' && { appArmor: 'verified' }) };
  const smoke = { target, operatingSystem: 'Synthetic operating system', kernel: 'test', artifacts: [artifactReceipt] };
  await writeFile(join(directory, 'target-manifest.json'), jsonBytes(manifest));
  await writeFile(join(directory, 'installed-smoke.json'), jsonBytes(smoke));
  return { directory, manifest, smoke };
}

test('preview assembly verifies the four installed artifacts and rejects mismatched release evidence', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'studio-release-evidence-'));
  t.after(() => rm(temp, { recursive: true }));
  const input = join(temp, 'targets');
  await mkdir(input);
  const [linux] = await Promise.all([
    targetBundle(input, 'linux', 'x64'), targetBundle(input, 'win32', 'x64'),
    targetBundle(input, 'darwin', 'x64'), targetBundle(input, 'darwin', 'arm64'),
  ]);
  const assemble = (name, authorization = releaseContext(env)) =>
    assembleRelease(input, join(temp, name), source, '0.1.0', authorization, lockfile);
  await assemble('preview');
  const output = join(temp, 'preview');
  const release = readJson(join(output, 'release-manifest.json'));
  assert.equal(release.targets.length, 4);
  assert.deepEqual(release.authorization, releaseContext(env));
  assert.equal(release.targets.find(({ target }) => target === 'linux-x64').artifacts[0].file,
    'API-Scenario-Studio-0.1.0-linux-x64.deb');
  const checksums = (await readFile(join(output, 'SHA256SUMS'), 'utf8')).trimEnd().split('\n');
  assert.equal(checksums.length + 1, (await readdir(output)).length);
  for (const line of checksums) {
    const [sha256, file] = line.split('  ');
    assert.equal((await identity(join(output, file))).sha256, sha256);
  }

  await assert.rejects(assemble('signed', { ...releaseContext(env), mode: 'signed' }));
  const manifestPath = join(linux.directory, 'target-manifest.json');
  const ffmpegSourcePath = join(linux.directory, linux.manifest.notices.ffmpegSource);
  const ffmpegSource = await readFile(ffmpegSourcePath);
  await writeFile(ffmpegSourcePath, Buffer.alloc(ffmpegSource.length));
  await assert.rejects(assemble('changed-ffmpeg-source'), /sha256/u);
  await writeFile(ffmpegSourcePath, ffmpegSource);
  const [artifact] = linux.manifest.artifacts;
  const installerPath = join(linux.directory, artifact.file);
  const installer = await readFile(installerPath);
  await writeFile(installerPath, Buffer.alloc(installer.length));
  await assert.rejects(assemble('changed-installer'));
  await writeFile(installerPath, installer);

  const sbomPath = join(linux.directory, artifact.sbom.file);
  const sbom = await readFile(sbomPath);
  const invalidSbom = jsonBytes({ bomFormat: 'CycloneDX' });
  await writeFile(sbomPath, invalidSbom);
  await writeFile(manifestPath, jsonBytes({ ...linux.manifest,
    artifacts: [{ ...artifact, sbom: { ...artifact.sbom, sha256: sha256(invalidSbom) } }] }));
  await assert.rejects(assemble('invalid-sbom'));
  await writeFile(sbomPath, sbom);
  await writeFile(manifestPath, jsonBytes(linux.manifest));

  const receipt = join(linux.directory, 'installed-smoke.json');
  await writeFile(receipt, jsonBytes({ ...linux.smoke, artifacts: [] }));
  await assert.rejects(assemble('missing-installed-pass'));
  const { appArmor, ...unqualifiedDeb } = linux.smoke.artifacts[0];
  assert.equal(appArmor, 'verified');
  await writeFile(receipt, jsonBytes({ ...linux.smoke, artifacts: [unqualifiedDeb] }));
  await assert.rejects(assemble('missing-apparmor-observation'));
  await writeFile(receipt, jsonBytes(linux.smoke));
  await writeFile(join(linux.directory, 'LICENSE.node.txt'), 'Changed bytes');
  await assert.rejects(assemble('changed-notice'));
});

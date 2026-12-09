import assert from 'node:assert/strict';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeRuntimeSbom } from '../evidence.mjs';
import { jsonBytes, readJson, sha256 } from '../files.mjs';
import { verifyCycloneDx15 } from '../../verify-runtime-sbom.mjs';
import { application, artifactNames } from './config.mjs';
import { appImageNotice, appImageRuntime, identity, nsis, versions } from './distributions.mjs';

const targets = [['win32', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64'], ['linux', 'x64']];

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
    component({ ref: 'desktop:electron-node', type: 'framework', name: 'Node.js (Electron)',
      version: versions.electronNode, license: 'MIT', notice: notices.chromium }),
    component({ ref: 'desktop:backend-node', type: 'framework', name: 'Node.js (backend)',
      version: versions.node, license: 'MIT', notice: notices.node, archive: upstream.node }),
  );
  sbom.dependencies[0].dependsOn.push('desktop:backend-node', 'desktop:electron');
  sbom.dependencies.push(
    { ref: 'desktop:electron', dependsOn: ['desktop:chromium', 'desktop:electron-node'] },
    ...['desktop:chromium', 'desktop:electron-node', 'desktop:backend-node'].map((ref) => ({ ref, dependsOn: [] })),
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
  upstream, lockfileSha256, release, toolchain }) {
  await mkdir(output);
  const inventory = jsonBytes({ version: 1, files });
  const fileInventory = { file: 'backend-inventory.json', sha256: sha256(inventory) };
  await writeFile(join(output, fileInventory.file), inventory);
  const notices = {
    electron: 'LICENSE.electron.txt', chromium: 'LICENSES.chromium.html',
    node: 'LICENSE.node.txt', backend: 'THIRD_PARTY_NOTICES.md', project: 'NOTICE', license: 'LICENSE',
    ...(target.platform === 'win32' && { nsis: 'LICENSE.nsis.txt' }),
    ...(target.platform === 'linux' && { appImage: appImageNotice.file }),
  };
  for (const [file, from] of [[notices.electron, 'notices'], [notices.chromium, 'notices'], [notices.node, 'runtime'],
    [notices.backend, 'backend'], [notices.project, 'backend'], [notices.license, 'backend'],
    ...[notices.nsis, notices.appImage].filter((file) => file !== undefined).map((file) => [file, 'notices'])]) {
    await copyFile(join(staging, from, file), join(output, file));
  }
  const artifacts = [];
  for (const file of installers) {
    const built = join(project, file);
    const artifact = { file, ...await identity(built) };
    await copyFile(built, join(output, file));
    const sbom = platformSbom(makeRuntimeSbom({ ...runtime, artifact, fileInventory }, files), upstream, notices, file);
    verifyCycloneDx15(sbom, join(import.meta.dirname, '..', 'schemas', 'cyclonedx-1.5'));
    const sbomName = file + '.cdx.json';
    const bytes = jsonBytes(sbom);
    await writeFile(join(output, sbomName), bytes);
    artifacts.push({ ...artifact, sbom: { file: sbomName, sha256: sha256(bytes) } });
  }
  const manifest = { version: 1, application, package: runtime.package, source, target, toolchain, versions,
    lockfileSha256, upstream, signingRequested: release, fileInventory, notices, artifacts };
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

export async function assembleRelease(input, output, source, version) {
  const manifests = [];
  const files = [];
  await mkdir(output);
  for (const [platform, arch] of targets) {
    const target = platform + '-' + arch;
    const directory = join(input, 'desktop-' + target);
    const manifest = readJson(join(directory, 'target-manifest.json'));
    assert.deepEqual(manifest.source, source, 'Release target source mismatch: ' + target);
    assert.deepEqual(manifest.target, { platform, arch });
    assert.equal(manifest.package.version, version);
    assert.equal(manifest.signingRequested, true);
    const expected = artifactNames(platform, arch, version);
    assert.deepEqual(manifest.artifacts.map(({ file }) => file), expected);
    await mkdir(join(output, target));
    for (const artifact of manifest.artifacts) {
      assert.deepEqual(await identity(join(directory, artifact.file)), { bytes: artifact.bytes, sha256: artifact.sha256 });
      assert.equal(artifact.sbom.file, artifact.file + '.cdx.json');
      assert.equal((await identity(join(directory, artifact.sbom.file))).sha256, artifact.sbom.sha256);
      for (const file of [artifact.file, artifact.sbom.file]) {
        await copyFile(join(directory, file), join(output, file));
        files.push(file);
      }
    }
    const supporting = ['target-manifest.json', 'backend-inventory.json', 'LICENSE.electron.txt', 'LICENSES.chromium.html',
      'LICENSE.node.txt', 'THIRD_PARTY_NOTICES.md', 'NOTICE', 'LICENSE',
      ...(platform === 'win32' ? ['LICENSE.nsis.txt'] : []),
      ...(platform === 'linux' ? [appImageNotice.file] : [])];
    assert.equal(manifest.fileInventory.file, 'backend-inventory.json');
    assert.equal((await identity(join(directory, manifest.fileInventory.file))).sha256, manifest.fileInventory.sha256);
    for (const file of supporting) {
      await copyFile(join(directory, file), join(output, target, file));
      files.push(target + '/' + file);
    }
    manifests.push({ target, file: target + '/target-manifest.json', artifacts: manifest.artifacts });
  }
  await writeFile(join(output, 'release-manifest.json'), jsonBytes({ version: 1, application, versionName: version, source, targets: manifests }));
  await writeFile(join(output, 'release-notes.md'), [
    '# API Scenario Studio ' + version, '',
    'API Scenario Studio runs mock services and scenarios locally. Open an existing Workspace v1 folder or create a writable example copy from the Workspace menu.', '',
    '- Windows x64: run the graphical Setup executable.',
    '- macOS Apple silicon or Intel: open the matching DMG and drag API Scenario Studio to Applications.',
    '- Linux x64: use the AppImage or the DEB or RPM package appropriate for your distribution.', '',
    'Compare the downloaded file with SHA256SUMS. Workspaces are stored in the folders you choose and remain there when you remove the app.', '',
  ].join('\n'));
  await writeChecksums(output, [...files, 'release-manifest.json', 'release-notes.md']);
}

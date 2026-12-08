import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { run } from '../process.mjs';

export const versions = { electron: '45.6.2', chromium: '156.0.8078.129', electronNode: '24.23.0', node: '22.23.5',
  builder: '26.18.1' };
export const nsis = {
  file: 'nsis-bundle-3.12.tar.gz',
  url: 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%401.2.1/nsis-bundle-3.12.tar.gz',
  sha256: '56997fdefe25e7928a1a68b4583d08b240b66cf660234053b20131a74cc082f4',
};
export const appImageRuntime = {
  file: 'appimage-tools-runtime-20251108.tar.gz',
  url: 'https://github.com/electron-userland/electron-builder-binaries/releases/download/appimage%401.0.3/appimage-tools-runtime-20251108.tar.gz',
  sha256: '84021a78ee214ae6fd33a2d62a92ba25542dd10bc86bf117a9b2d0bba44e7665',
};
export const appImageNotice = {
  file: 'LICENSE.AppImage.txt',
  url: 'https://raw.githubusercontent.com/AppImage/type2-runtime/dd6cebedcbddde9c82f89b011e8e1d40b6e43868/LICENSE',
  sha256: 'aa154fc9070614bbe7921f89db11efd1dba7a1f3a41685958110e2230f9c0ca1',
};

const checksums = {
  'win32-x64': [
    '0aa6bf239dec143cff672ff7e86ff8c1d4ff27b6539f604758d0607403905290',
    '4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3',
  ],
  'darwin-arm64': [
    '6b09fcc666a880fa5431730b71c7cf4c8149b02603c025c2e827bc6f8a54f50d',
    'e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d',
  ],
  'darwin-x64': [
    '04d851fe0c3f832c18ea36088b490e9a61684b0f3e5af38fa6e01ba664fccc0a',
    'c53383238206b9ae4db23c5d8a63645e2e753bec8ab51a49cc81939aa64e9422',
  ],
  'linux-x64': [
    '4beccc1630912fadb849df005f950a19c521d2f4bac5be0627e3c70d665d0203',
    'c54118104acc524633b5abe106bbf44a53126ec8b4e5fa105cb92b5d7de8a1a1',
  ],
};

export function distributions(platform, arch) {
  const hashes = checksums[platform + '-' + arch];
  assert.ok(hashes, 'Unsupported desktop target: ' + platform + '-' + arch);
  const windows = platform === 'win32';
  const electronFile = 'electron-v' + versions.electron + '-' + platform + '-' + arch + '.zip';
  const nodeRoot = 'node-v' + versions.node + '-' + (windows ? 'win' : platform) + '-' + arch;
  const nodeFile = nodeRoot + (windows ? '.zip' : '.tar.gz');
  return {
    electron: { file: electronFile, sha256: hashes[0],
      url: 'https://github.com/electron/electron/releases/download/v' + versions.electron + '/' + electronFile },
    node: { file: nodeFile, sha256: hashes[1], url: 'https://nodejs.org/dist/v' + versions.node + '/' + nodeFile },
    nodeRoot, nodeBinary: windows ? 'node.exe' : 'bin/node',
  };
}

export async function identity(path, maxBytes = 512 * 1024 ** 2) {
  const file = await lstat(path);
  assert.ok(file.isFile() && file.nlink === 1 && file.size > 0 && file.size <= maxBytes, 'Expected a bounded ordinary file');
  const digest = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    assert.ok(bytes <= file.size, 'File grew during verification: ' + path);
    digest.update(chunk);
  }
  assert.equal(bytes, file.size, 'File changed during verification: ' + path);
  return { bytes, sha256: digest.digest('hex') };
}

export async function download(directory, artifact) {
  const path = join(directory, artifact.file);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    assert.equal((await identity(path)).sha256, artifact.sha256, 'Cached distribution hash mismatch: ' + path);
    return path;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temporary = path + '.' + randomUUID() + '.partial';
  try {
    const response = await fetch(artifact.url, { signal: AbortSignal.timeout(240_000) });
    assert.ok(response.ok && response.body !== null && response.url.startsWith('https://'),
      'Could not download ' + artifact.file + ' (HTTP ' + response.status + ')');
    let bytes = 0;
    await pipeline(Readable.fromWeb(response.body), async function* (stream) {
      for await (const chunk of stream) {
        bytes += chunk.length;
        assert.ok(bytes <= 200 * 1024 ** 2, 'Upstream distribution exceeded its byte limit');
        yield chunk;
      }
    }, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
    assert.equal((await identity(temporary)).sha256, artifact.sha256, 'Upstream distribution hash mismatch: ' + artifact.file);
    await rename(temporary, path);
    return path;
  } finally {
    await rm(temporary, { force: true });
  }
}

export function extract(archive, directory, paths) {
  const options = { cwd: directory, timeout: 60_000 };
  if (process.platform === 'linux' && archive.endsWith('.zip')) {
    run('unzip', ['-q', archive, ...paths, '-d', directory], options);
  } else if (process.platform === 'win32') {
    assert.ok(process.env.SystemRoot, 'Windows SystemRoot is required to locate BSD tar');
    run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', directory, ...paths], options);
  } else {
    run('tar', ['-xf', archive, '-C', directory, ...paths], options);
  }
}

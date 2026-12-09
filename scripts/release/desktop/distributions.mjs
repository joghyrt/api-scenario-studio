import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { run } from '../process.mjs';

export const versions = { electron: '45.6.2', chromium: '156.0.8078.129', electronNode: '24.23.0', node: '22.24.0',
  builder: '27.0.0-alpha.17', ffmpeg: '9db86ce5b5b454dfc96c435f9f0723012980c37f' };
export const nsis = {
  version: '3.13',
  file: 'nsis-bundle-3.13.tar.gz',
  url: 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%402.0.4/nsis-bundle-3.13.tar.gz',
  sha256: 'c18e9ad9684cf4c5bbd7b768cbf1b056d40771d7bd9ae1b513346452decf89d2',
};
export const stdUtils = {
  file: 'StdUtils.2018-10-27.sources.tbz2',
  url: 'https://github.com/lordmulder/stdutils/releases/download/1.14/StdUtils.2018-10-27.sources.tbz2',
  sha256: 'c5e3b1a66219bc9564c2ccc1702691327eecf044ad33404ac268d725d22dca49',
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
const appImageLicenseSources = [
  ['musl', 'ifduyue/musl/v1.2.5/COPYRIGHT', 'f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af'],
  ['libfuse', 'libfuse/libfuse/fuse-3.15.0/LGPL2.txt', 'dc626520dcd53a22f727af3ee42c770e56c97a64fe3adb063799d8ab032fe551'],
  ['squashfuse', 'vasi/squashfuse/0.5.2/LICENSE', '9e909cc8a8ba27b1a649c964cf9eda37de911f3138c2b64e6d2f01703904ac13'],
  ['zstd', 'facebook/zstd/v1.5.6/LICENSE', '7055266497633c9025b777c78eb7235af13922117480ed5c674677adc381c9d8'],
  ['zlib', 'madler/zlib/v1.3.1/LICENSE', '845efc77857d485d91fb3e0b884aaa929368c717ae8186b66fe1ed2495753243'],
  ['mimalloc', 'microsoft/mimalloc/v2.1.7/LICENSE', '19c99805e7a44a34b297a75d1edea9985e300066dfc024d5c99d4236d4573b5d'],
];

export async function collectAppImageNotice(directory) {
  const licenses = appImageLicenseSources.map(([name, path, sha256]) => ({
    file: 'LICENSE.' + name + '.txt', url: 'https://raw.githubusercontent.com/' + path, sha256,
  }));
  const parts = await Promise.all([appImageNotice, ...licenses].map(async (license) =>
    Buffer.concat([Buffer.from('\n----- ' + license.file + ' -----\n'), await readFile(await download(directory, license))])));
  const source = 'Runtime source, build instructions and libfuse patch:\n' +
    'https://github.com/AppImage/type2-runtime/tree/dd6cebedcbddde9c82f89b011e8e1d40b6e43868\n' +
    'Original libfuse 3.15.0 source:\nhttps://github.com/libfuse/libfuse/releases/tag/fuse-3.15.0\n';
  return Buffer.concat([Buffer.from(source), ...parts]);
}

const checksums = {
  'win32-x64': [
    '0aa6bf239dec143cff672ff7e86ff8c1d4ff27b6539f604758d0607403905290',
    '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366',
    '8dde8a3897a1fb7b4772043a31ab66426c0b305383882af7c4edfd36c9856099',
  ],
  'darwin-arm64': [
    '6b09fcc666a880fa5431730b71c7cf4c8149b02603c025c2e827bc6f8a54f50d',
    '3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
    'cefd00eca1d9e8bc715c1771fed2ca7c2e2e951324e29004c807f2fb03751794',
  ],
  'darwin-x64': [
    '04d851fe0c3f832c18ea36088b490e9a61684b0f3e5af38fa6e01ba664fccc0a',
    'c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741',
    '820ea4fffdf6ef1c239e2413c6d99ae0953f7b97f6df3cca3f8c8f4d75283748',
  ],
  'linux-x64': [
    '4beccc1630912fadb849df005f950a19c521d2f4bac5be0627e3c70d665d0203',
    '041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463',
    '5d6972eaec97c017a0dde4cb37a88b0ef73b817f7b593423f8628191b07cf44e',
  ],
};

export function distributions(platform, arch) {
  const hashes = checksums[platform + '-' + arch];
  assert.ok(hashes, 'Unsupported desktop target: ' + platform + '-' + arch);
  const windows = platform === 'win32';
  const electronFile = 'electron-v' + versions.electron + '-' + platform + '-' + arch + '.zip';
  const ffmpegFile = electronFile.replace(/^electron-/u, 'ffmpeg-');
  const electronRelease = 'https://github.com/electron/electron/releases/download/v' + versions.electron + '/';
  const nodeRoot = 'node-v' + versions.node + '-' + (windows ? 'win' : platform) + '-' + arch;
  const nodeFile = nodeRoot + (windows ? '.zip' : '.tar.gz');
  return {
    electron: { file: electronFile, sha256: hashes[0], url: electronRelease + electronFile },
    node: { file: nodeFile, sha256: hashes[1], url: 'https://nodejs.org/dist/v' + versions.node + '/' + nodeFile },
    ffmpeg: { file: ffmpegFile, sha256: hashes[2], url: electronRelease + ffmpegFile },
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

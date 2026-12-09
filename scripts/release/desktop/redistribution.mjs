import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { run } from '../process.mjs';
import { download, extract, identity, stdUtils, versions } from './distributions.mjs';

const ffmpegRepository = 'https://chromium.googlesource.com/chromium/third_party/ffmpeg.git';
const electronTag = 'v' + versions.electron;
const electronSource = {
  file: 'electron-source-' + electronTag + '.tar.gz',
  url: 'https://codeload.github.com/electron/electron/tar.gz/refs/tags/' + electronTag,
  sha256: 'd8df881f71270861ee38e175776d72437277125f49a27bf0d25d335da7a2743f',
};
const dxcLicense = {
  file: 'LICENSE.dxc.txt.base64',
  url: 'https://chromium.googlesource.com/external/github.com/microsoft/DirectXShaderCompiler/+/f869e9f3ec345874890bd724d6ecb518a8a522/LICENSE.TXT?format=TEXT',
  sha256: '2f3329b576c05ef3ba86c031cf1c534e9086b97e2eaead1d4f1fb2663fe7fc12',
};

export const redistributionFiles = {
  guide: 'DESKTOP-THIRD-PARTY.md',
  ffmpeg: 'LICENSE.ffmpeg.txt',
  ffmpegSource: 'ffmpeg-corresponding-source.tar.gz',
  stdUtilsSource: stdUtils.file,
  dxc: 'LICENSE.dxc.txt',
};

export function ffmpegLibrary(platform, appDirectory) {
  if (platform === 'darwin') {
    return join(appDirectory, 'Contents', 'Frameworks', 'Electron Framework.framework',
      'Versions', 'A', 'Libraries', 'libffmpeg.dylib');
  }
  return join(appDirectory, platform === 'win32' ? 'ffmpeg.dll' : 'libffmpeg.so');
}

export async function replaceDesktopLibraries(platform, appOutDir, verifiedLibrary) {
  const app = platform === 'darwin' ? join(appOutDir, 'Electron.app') : appOutDir;
  const library = ffmpegLibrary(platform, app);
  await identity(library);
  await copyFile(verifiedLibrary, library);
  assert.deepEqual(await identity(library), await identity(verifiedLibrary));
  if (platform === 'win32') {
    assert.equal((await identity(join(appOutDir, 'dxcompiler.dll'))).sha256,
      '52541c4b81e4c3239cb34c4cf81e5a8094884e5c4d42feb047c6fe5b9990732b',
      'Review the DirectX Shader Compiler license in the updated Electron distribution');
    const sdkLibrary = join(appOutDir, 'd3dcompiler_47.dll');
    assert.equal((await identity(sdkLibrary)).sha256,
      'f5c95e919b4ffa1ac71049cd45b9f986d2965e6888395ca2806337985334fa56',
      'Review the Windows SDK binary in the updated Electron distribution');
    await rm(sdkLibrary);
  }
}

export async function stageRedistribution(upstreamDirectory, staging, platform) {
  const notices = join(staging, 'notices');
  const sources = join(staging, 'redistribution');
  const ffmpeg = join(sources, 'ffmpeg');
  const repository = join(sources, 'ffmpeg-git');
  await mkdir(ffmpeg, { recursive: true });
  await mkdir(repository);
  const sourceGuide = new URL('../../../docs/release/desktop-third-party.md', import.meta.url);
  await Promise.all([
    copyFile(sourceGuide, join(notices, redistributionFiles.guide)),
    copyFile(sourceGuide, join(ffmpeg, 'README.md')),
    download(upstreamDirectory, electronSource).then((path) => copyFile(path, join(ffmpeg, electronSource.file))),
  ]);
  run('git', ['init', '--quiet', '--object-format=sha1'], { cwd: repository });
  run('git', ['-c', 'fetch.fsckObjects=true', 'fetch', '--depth=1', '--no-tags', ffmpegRepository, versions.ffmpeg],
    { cwd: repository, timeout: 180_000 });
  assert.equal(run('git', ['rev-parse', 'FETCH_HEAD'], { cwd: repository }), versions.ffmpeg);
  run('git', ['archive', '--format=tar.gz', '--prefix=ffmpeg/', '--output=' + join(ffmpeg, 'chromium-ffmpeg.tar.gz'),
    versions.ffmpeg], { cwd: repository });
  const license = join(notices, redistributionFiles.ffmpeg);
  extract(join(ffmpeg, 'chromium-ffmpeg.tar.gz'), sources, ['ffmpeg/COPYING.LGPLv2.1']);
  await copyFile(join(sources, 'ffmpeg', 'COPYING.LGPLv2.1'), license);
  run('tar', ['-czf', redistributionFiles.ffmpegSource, '-C', ffmpeg,
    electronSource.file, 'chromium-ffmpeg.tar.gz', 'README.md'], { cwd: sources });
  if (platform === 'win32') {
    const [source, encodedLicense] = await Promise.all([stdUtils, dxcLicense]
      .map((artifact) => download(upstreamDirectory, artifact)));
    await copyFile(source, join(sources, redistributionFiles.stdUtilsSource));
    const decoded = Buffer.from(await readFile(encodedLicense, 'utf8'), 'base64');
    await writeFile(join(notices, redistributionFiles.dxc), decoded);
  }
}

export async function stageFFmpeg(upstreamDirectory, platform, artifact, destination) {
  await mkdir(destination);
  const file = basename(ffmpegLibrary(platform, destination));
  const archive = await download(upstreamDirectory, artifact);
  extract(archive, destination, [file]);
  return join(destination, file);
}

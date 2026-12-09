import { join } from 'node:path';
import process from 'node:process';
import { versions } from './distributions.mjs';

export const application = {
  appId: 'io.github.joghyrt.api-scenario-studio',
  productName: 'API Scenario Studio',
  executableName: 'api-scenario-studio',
};

const builderTargets = { win32: ['nsis'], darwin: ['dmg'], linux: ['AppImage', 'deb', 'rpm'] };

export function artifactNames(platform, arch, version) {
  const base = 'API-Scenario-Studio-' + version + '-' + platform + '-' + arch;
  const formats = platform === 'win32' ? ['-Setup.exe'] : platform === 'darwin' ? ['.dmg'] : ['.AppImage', '.deb', '.rpm'];
  return formats.map((extension) => base + extension);
}

export function selectedInstallers(platform, arch, version, mode) {
  const all = artifactNames(platform, arch, version);
  return mode === 'unsigned-preview' && platform === 'linux' ? all.filter((file) => file.endsWith('.deb')) : all;
}

export function builderConfig({ staging, output, electronArchive, icons, release }) {
  // Builder expands Linux arch macros to target-specific spellings (amd64 or x86_64).
  const artifactName = 'API-Scenario-Studio-${version}-' + process.platform + '-' + process.arch;
  return {
    ...application,
    electronVersion: versions.electron,
    electronDist: electronArchive,
    directories: { app: join(staging, 'application'), output, buildResources: icons },
    asar: true,
    nativeModules: { npmRebuild: false },
    publish: null,
    forceCodeSigning: release && process.platform !== 'linux',
    fileOptions: {
      files: ['package.json', '*.js', 'preload.cjs'],
      extraResources: [
        { from: join(staging, 'backend'), to: 'backend' },
        // Builder excludes a node_modules directory at the root of a file matcher.
        { from: join(staging, 'backend', 'node_modules'), to: 'backend/node_modules' },
        { from: join(staging, 'runtime'), to: 'runtime' },
        { from: join(staging, 'notices'), to: 'notices' },
        { from: join(icons, 'icon.png'), to: 'icon.png' },
      ],
    },
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: process.platform !== 'linux',
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
      resetAdHocDarwinSignature: process.platform === 'darwin' && !release,
    },
    toolsets: { nsis: '2.0.4', appimage: '1.0.3', winCodeSign: '1.1.0', fpm: '2.2.1', sevenZip: '1.1.0' },
    win: { icon: join(icons, 'icon.ico'), ...(!release && { sign: false }), signExts: ['.exe'] },
    nsis: {
      artifactName: artifactName + '-Setup.exe',
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      createDesktopShortcut: false,
      createStartMenuShortcut: true,
      deleteAppDataOnUninstall: false,
      packElevateHelper: false,
      include: join(icons, 'installer.nsh'),
      shortcutName: application.productName,
    },
    mac: {
      icon: join(icons, 'icon.icns'), category: 'public.app-category.developer-tools',
      executableName: application.productName,
      sign: { identity: release ? undefined : '-', hardenedRuntime: release }, notarize: release,
    },
    dmg: { artifactName: artifactName + '.dmg', sign: release },
    linux: {
      category: 'Development', icon: join(icons, 'icon.png'), maintainer: 'API Scenario Studio contributors',
    },
    appImage: { artifactName: artifactName + '.AppImage' },
    deb: { artifactName: artifactName + '.deb' },
    rpm: { artifactName: artifactName + '.rpm' },
  };
}

export function targets(Platform, Arch, directoryOnly, mode) {
  const platform = { win32: Platform.WINDOWS, darwin: Platform.MAC, linux: Platform.LINUX }[process.platform];
  const formats = mode === 'unsigned-preview' && process.platform === 'linux' ? ['deb'] : builderTargets[process.platform];
  return platform.createTarget(directoryOnly ? ['dir'] : formats, Arch[process.arch]);
}

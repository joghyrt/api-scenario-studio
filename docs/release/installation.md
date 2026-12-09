# Install API Scenario Studio 0.1.0

## Desktop installers

The primary channel is graphical installers through GitHub Releases. The public release is pending. Select a package for your operating system and architecture and compare its SHA-256 with the authorized release checksums before opening it.

- Windows x64. Run Setup, use the per-user install option and launch from the Start Menu. The final installer screen offers a desktop shortcut. Remove the app from Installed Apps.
- macOS ARM64 or x64. Open the matching disk image, drag API Scenario Studio to Applications and eject the disk image. Remove the app from Applications.
- Linux x64. Use your distribution's package manager for the DEB or RPM. To use the AppImage, make it executable and launch it on a desktop with the required Electron libraries and sandbox support. Remove it with your package manager or delete the AppImage file.

Open an existing Workspace v1 folder from the Workspace menu or copy a bundled example to a writable destination. The app supplies its own runtime and runs offline. Choose a separate folder for workspaces you want to keep after removing or upgrading the app. [Desktop targets and qualification](../33-m62-desktop-distribution.md)

## Optional internal npm package

This procedure is for restricted internal qualification with a tarball supplied through the approved private handoff. The package supports Node.js `>=22.21.0 <23.0.0`. The internal installer has been qualified with Node.js 22.21.0 and its bundled npm 10.9.4 on Windows x64, Ubuntu x64 and macOS ARM64. The maintained runtime and installer for external distribution await approval.

1. Work as an ordinary user in a directory you own, outside the source checkout. Obtain the expected SHA-256 through the approved handoff and compare it with the local archive before installing. Use `Get-FileHash -Algorithm SHA256` in PowerShell, `sha256sum` on Linux or `shasum -a 256` on macOS. Stop if the values differ.
2. Check `node --version` and `npm --version`. Create a fresh version-specific prefix and a separate empty cache. Run the internal installer from the approved environment with the platform's reviewed containment. The command below illustrates the offline and scripts-disabled flags. Substitute the absolute paths for your own prefix, cache and verified archive.
3. Run the shim from the version you installed. Use `<prefix>/node_modules/.bin/studio` on macOS or Linux and `<prefix>\node_modules\.bin\studio.cmd` on Windows.

```sh
npm install --prefix "<prefix>" --cache "<cache>" --offline --ignore-scripts --omit=dev --no-audit --no-fund --no-package-lock -- "<verified-archive>"
```

On Windows use `npm.cmd` if PowerShell disallows the npm PowerShell shim. For the approved test containment and limits, see the [internal qualification procedure](https://github.com/joghyrt/api-scenario-studio/blob/56b8eec742a557e124f82b44a2cc744bdd8b1f3d/docs/30-m61b-internal-packaging.md#internal-install-qualification).

Keep your workspace outside the prefix. For a replacement, verify the new archive and install it into a fresh sibling prefix with a new cache. Smoke-test the new shim and a disposable copy before switching. If the install fails or is interrupted, keep using the previous working shim. Qualify version-to-version upgrades separately. Uninstall a stopped copy with `npm uninstall --prefix "<prefix>" --cache "<cache>" --offline --ignore-scripts --omit=dev --no-audit --no-fund --no-package-lock api-scenario-studio`. Reinstall to a fresh prefix and cache from verified bytes. Keep any unrelated files outside directories created exclusively for this installation.

After installation, the CLI, mocks and browser UI work offline. Continue with the [quickstart](quickstart.md).

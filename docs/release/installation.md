# Install API Scenario Studio 0.1.0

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

# Install API Scenario Studio 0.1.0

**Experimental Preview.** Windows installers are unsigned. The macOS app has an ad hoc signature and has no Developer ID signature or notarization. Windows and macOS may display additional warnings or restrict execution. Managed devices may block the app. Follow your operating system's standard per-application approval process where available after verifying the download. [Microsoft SmartScreen guidance](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation) · [Apple Gatekeeper guidance](https://support.apple.com/en-us/102445)

## Download and verify

Use the [official repository releases page](https://github.com/joghyrt/api-scenario-studio/releases). Choose the file for your system, then compare its SHA-256 with the corresponding entry in the release's `SHA256SUMS`.

| Platform | File | Checksum command |
|---|---|---|
| Windows x64 | `API-Scenario-Studio-0.1.0-win32-x64-Setup.exe` | `Get-FileHash -Algorithm SHA256 <file>` in PowerShell |
| macOS Apple silicon | `API-Scenario-Studio-0.1.0-darwin-arm64.dmg` | `shasum -a 256 <file>` |
| macOS Intel | `API-Scenario-Studio-0.1.0-darwin-x64.dmg` | `shasum -a 256 <file>` |
| Linux x64 | `API-Scenario-Studio-0.1.0-linux-x64.deb` | `sha256sum <file>` |

The release notes and manifest record the tested OS versions and architectures. Linux qualification targets Ubuntu 24.04 x64 with a graphical session. Other Linux distributions, AppImage and RPM are outside the initial release matrix.

## Install and launch

- **Windows.** Run Setup for your user account. Choose whether to create a desktop shortcut. Launch API Scenario Studio from Start or the desktop shortcut you selected.
- **macOS.** Open the DMG for your Mac, drag API Scenario Studio into Applications and eject the image. Open the copied app from Applications.
- **Linux.** From the directory containing the downloaded file, run `sudo apt install ./API-Scenario-Studio-0.1.0-linux-x64.deb`. Launch API Scenario Studio from your applications menu or run `api-scenario-studio` as your ordinary desktop user.

The app bundles its runtime. You can use it without Node.js, npm, Git, an account or a cloud connection.

## Open or create a workspace

Select **Open workspace** and choose the folder containing `studio.json`, or select the option to create a workspace and choose a new folder. Use a user-owned local directory where you have write access. To try the bundled example, choose **Copy checkout example**, then select a name and location for the writable copy.

In the Checkout example, choose **Scenarios**, open **Checkout recovery** and select **Run scenario**. The steps return HTTP 200, 503 and 200 with four passing assertions. Choose **Catalog** and **Start listener** to run its HTTP mock. Use **Send request** on the enabled GET rule to see the response and inspect the match. Stop the listener when finished.

Select **Edit definition** and activate editing to save changes to existing definitions. Your workspace files stay in the folder you chose. Closing Studio removes session run history and stops the listeners it owns.

## Uninstall or upgrade

- **Windows.** Remove API Scenario Studio from **Settings → Apps → Installed apps**.
- **macOS.** Quit the app and move it from Applications to the Trash.
- **Linux.** Quit the app and run `sudo apt remove api-scenario-studio`.

Uninstalling leaves your workspace folders in place. For a manual upgrade, quit Studio, verify the newer installer, use the same installation steps and reopen your workspace.

Report vulnerabilities through the [security policy](../../SECURITY.md). See the [Apache-2.0 license](../../LICENSE) and the notice archive accompanying the release.

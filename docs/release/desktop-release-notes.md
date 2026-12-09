# API Scenario Studio v0.1.0 — Experimental Preview

API Scenario Studio is a free desktop workbench for building and testing HTTP integrations locally. Define mock responses with rules, state and sequences. Start a mock listener and inspect requests, responses and matching decisions. Run scenarios, review each assertion and compare eligible runs using deterministic replay.

Open an existing Workspace v1 folder, create a workspace or make a writable copy of the bundled Checkout or Typed Replay example. Edit and save existing definitions in Studio. The app runs offline using its bundled runtime. Workspaces stay in the folders you choose.

## Downloads

| Platform | Architecture | Installer |
|---|---|---|
| Windows | x64 | NSIS Setup.exe |
| macOS | Apple silicon (ARM64) | DMG |
| macOS | Intel (x64) | DMG |
| Linux | x64 | DEB |

Download from the [official repository releases page](https://github.com/joghyrt/api-scenario-studio/releases) and verify the installer against `SHA256SUMS`. See the [desktop installation guide](https://github.com/joghyrt/api-scenario-studio/blob/v0.1.0/docs/release/desktop-installation.md).

Download `desktop-notices.tar.gz` alongside the installer for the LGPL license texts and corresponding source of FFmpeg and the Windows StdUtils plug-in. See `DESKTOP-THIRD-PARTY.md` in the archive for the build and replacement instructions.

## Verified environments

<!-- verified-desktop-environments -->

## Preview limitations

- The Windows installer is unsigned. The macOS application has an ad hoc signature and the DMG is unsigned. The app has no Developer ID signature or notarization. Operating system warnings and managed-device restrictions may apply.
- Updates are manual. Install a new version from the official release page.
- Public npm distribution, Linux AppImage and Linux RPM are deferred.
- Run history is session-only. Exact replay requires the current verified revision and a replay-eligible run.
- This preview has limited platform coverage. Manual accessibility qualification is pending.

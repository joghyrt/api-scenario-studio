# Publish desktop Experimental Preview 0.1.0

The target is GitHub pre-release `v0.1.0`, titled **API Scenario Studio v0.1.0**. Public release requires independent acceptance of the final source, a protected merge, exact-binary security and redistribution clearance, maintainer authorization to expose the selected installers, and separate authorization to publish them. In repository settings, configure `desktop-release` with required reviewers and **Protected branches only**. The admission job checks that configuration and independently requires the dispatch to target protected `main`. Artifacts in this public repository are accessible to signed-in GitHub users during retention, so authorize exposure only after clearance.

## Build from the approved protected-main source

Use the reviewed merge commit from protected `main` and its Git tree. Confirm that the protected-main push for that exact commit passed all five Foundation checks and all four mandatory Desktop packaging jobs. The workflow verifies those two runs, the Control and Studio steps on all three platforms, and the required installed smoke step for each desktop target. Independent npm qualification is tracked for future npm distribution.

Electron 45.6.2 remained the latest stable release in the 2026-12-09 vendor review. The Chromium mouse-event and table-layout corrections still require a compatible released build or vendor-backed applicability evidence. The Electron 45 branch backport merged after the published tag. Keep exposure on hold pending that evidence. [Electron stable release](https://releases.electronjs.org/release/v45.6.2) · [Upstream backport](https://github.com/electron/electron/pull/56260)

The maintainer account `joghyrt` can dispatch from GitHub Actions or use the following command after authorizing artifact exposure. `main` must resolve to the approved commit at dispatch. The workflow retains artifacts for seven days.

```sh
repo=joghyrt/api-scenario-studio
commit=<approved-protected-main-commit>
tree=$(git rev-parse "$commit^{tree}")
gh workflow run desktop-release.yml --repo "$repo" --ref main \
  -f mode=unsigned-preview -f commit="$commit" -f tree="$tree" \
  -f version=0.1.0 -f expose_artifacts=true
```

The configured authorized reviewer must approve deployment for the matching invocation in the protected environment. Keep administrator bypass out of the release procedure. Record its run ID and attempt. Every mandatory installer job must pass the installed smoke. Review the build, Foundation and audit results and the exact installed environments and signature states. A retry must rerun all jobs so all target bundles belong to the same attempt.

```sh
run=<successful-workflow-run-id>
attempt=<successful-run-attempt>
gh run view "$run" --repo "$repo" --attempt "$attempt"
gh run download "$run" --repo "$repo" --name "desktop-release-$attempt" --dir verified-desktop
(cd verified-desktop && sha256sum --strict --check SHA256SUMS)
```

Inspect `release-manifest.json` for repository, maintainer, source commit/tree, mode, run and attempt, four installed results, signatures, installer hashes and sizes, SBOM hashes and notice inventory. Compare those values with the approved invocation and bytes before creating a tag. Preserve the target manifests and notice contents in `desktop-notices.tar.gz`. Keep that archive available alongside the installers so recipients can obtain the corresponding FFmpeg and StdUtils source and license texts. [Redistribution guide](desktop-third-party.md)

## Prepare and publish the pre-release

After separate tag and publication approval, confirm with GitHub that `v0.1.0` and the release do not exist. Stop on query errors, an existing tag or an existing release. Create the tag at the approved commit, then check the remote tag resolves to that commit. Run from a checkout where `origin` is the official repository.

```sh
git tag -a v0.1.0 "$commit" -m 'API Scenario Studio v0.1.0'
git push origin refs/tags/v0.1.0
git ls-remote origin 'refs/tags/v0.1.0^{}'
```

Create a draft from the verified directory. The explicit upload list excludes development files and optional Linux formats.

```sh
cd verified-desktop
sha256sum --strict --check SHA256SUMS
gh release create v0.1.0 --repo "$repo" --verify-tag --draft --prerelease \
  --title 'API Scenario Studio v0.1.0' --notes-file release-notes.md \
  API-Scenario-Studio-0.1.0-win32-x64-Setup.exe \
  API-Scenario-Studio-0.1.0-darwin-arm64.dmg \
  API-Scenario-Studio-0.1.0-darwin-x64.dmg \
  API-Scenario-Studio-0.1.0-linux-x64.deb \
  API-Scenario-Studio-0.1.0-win32-x64-Setup.exe.cdx.json \
  API-Scenario-Studio-0.1.0-darwin-arm64.dmg.cdx.json \
  API-Scenario-Studio-0.1.0-darwin-x64.dmg.cdx.json \
  API-Scenario-Studio-0.1.0-linux-x64.deb.cdx.json \
  SHA256SUMS release-manifest.json desktop-notices.tar.gz release-notes.md
```

Download the draft's assets into a fresh directory, check the exact names and byte counts and verify every SHA-256. After confirming the draft contents, publish and verify that the release is public and marked as a pre-release.

```sh
gh release edit v0.1.0 --repo "$repo" --draft=false --prerelease
gh release view v0.1.0 --repo "$repo" --json isDraft,isPrerelease,tagName,url,assets
```

AppImage and RPM are deferred. npm publication, automatic updates, detached signatures and provenance attestations are outside this release.

# M6.1d — Restricted release candidate

PR #23 integrated as `cac70550d97cff9e60d19c6f67c8f4dfb5fc5a9b` with final tree `818eef4cd67ca52874641c7906ab86b53e5b13d7`. All five Foundation checks passed on merged main. M61B-R06 is tracked in a separate draft and requires independent acceptance before final candidate qualification. [M6.1c integration](https://github.com/joghyrt/api-scenario-studio/pull/23) · [Merged-main Foundation](https://github.com/joghyrt/api-scenario-studio/actions/runs/48081096693) · [M61B-R06](https://github.com/joghyrt/api-scenario-studio/pull/24)

## Admitting and building a candidate

The maintainer dispatches [Restricted release candidate](../.github/workflows/release-candidate.yml) from protected `main` with the full commit SHA, Git tree and package version `0.1.0`. The checkout, event commit, workflow commit, current protected main ref, tree resolved by GitHub and package version must agree. Admission pins the reviewed Foundation workflow bytes and selects the exact existing Foundation `push` run for that commit. It verifies all five job names, current attempt and successful conclusions, and checks their required GitHub Actions identity in branch protection. The workflow uses read-only `actions` and `contents` permissions. The read token is scoped to the admission step. The workflow has no tag trigger.

The reviewed M61B-R06 acceptance record belongs in `scripts/release/candidate-policy.json` after independent review and protected integration. Record its PR number as `review` and the verified squash SHA as `mergeCommit` under `maintenance`. Admission verifies the merged PR identity and that the accepted squash belongs to the candidate source ancestry. The policy currently holds `null`.

Ubuntu 24.04 x64 runs both toolchain guards, `npm ci --ignore-scripts --no-audit` and `npm run verify`. The build calls the existing isolated packaging implementation twice using independent checkout indexes, staging directories, npm caches and production installs. The root lockfile, Fastify 5.12.8, fast-json-stringify 7.3.11, native loader guard, package allowlist and four canonical schemas retain their reviewed identities. Each pass verifies the npm archive and exact inventory, dependency closure, runtime CycloneDX SBOM, release manifest and SHA256SUMS. The runner reports its image version, OS, toolchain, zlib, Git and immutable source/workflow identifiers.

The two observations bind file order and modes, file contents, compressed and inflated tar bytes, tar member headers, gzip header, dependency graph including upstream archive integrities, and output digests. A mismatch fails qualification and retains both observations plus a bounded sample of changed file or header records. Gzip-header and tar-stream identities distinguish a container or compression difference from changed file content. The package manifest, inventory and SBOM retain the existing non-circular checksum structure. The hosted evidence is limited to this structured report after cleanup.

`npm run candidate:build` on a clean local checkout performs the same independent rebuild and bundle verification and emits `local-build-preview`. The Ubuntu hosted receipt uses `canonical-build` and records its workflow run and attempt. The local wrapper and readiness verifier check the completed hosted run against GitHub before using a canonical receipt.

## Restricted transfer and installed qualification

The approved archive and its four companion files travel as one bundle. The maintainer obtains the archive and release-manifest SHA-256 digests from the verified canonical report through a distinct trusted path. Every recipient confirms them before installation, verifies the bundle against the same source commit and tree, and records the identical archive digest. Public Actions downloads are available to signed-in users with repository read access. Only the canonical evidence is suitable for the current public workflow. [GitHub artifact access](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)

| Option | Access, retention and audit |
|---|---|
| Maintainer-controlled restricted storage | Use one object ACL with the maintainer as sole writer and the three individually named host operators as read-only recipients. Require encryption in transit and at rest and short-lived per-recipient access. Retain the five-file bundle for at most seven days or until all recipients complete verification, whichever comes first. The maintainer revokes access and deletes the object and disposable copies, and retains the sanitized upload, read, expiry and deletion audit linked to the digests. Storage provisioning and credentials require separate approval. |
| Maintainer-controlled local transfer | Stage verified bytes on the canonical Ubuntu host in a user-owned private directory. Use a maintainer-controlled encrypted drive or an existing approved encrypted operator channel. Keep the decryption credential with the maintainer and exchange digests out of band. Record sender, named recipients, receipt and checksum observations. Delete each disposable copy after its profile settles and clear the staging copy within seven days. Preserve the digest-bound audit record. |
| Separately authorized private qualification environment | Limit environment access to named operators, require maintainer approval for use and use short-lived scoped download grants. Allow writes only from the canonical build job and require an independent digest check at each install job. Enforce a seven-day maximum retention, record all access and deletion, and revoke run-scoped grants on completion. Private infrastructure and permissions require separate approval. |

Local transfer through an existing maintainer-controlled channel is the proposed first option. The maintainer can produce the bundle with `npm run package:internal` on the approved Ubuntu profile and use it only if the resulting manifest and archive digests match the canonical observation exactly. If any digest differs, repeat canonical verification and resolve the difference before transfer. Transfer remains pending.

On Windows x64, Ubuntu x64 and macOS ARM64, select the existing M6.1b containment profile and prepare the pinned browser. Supply absolute paths for the canonical build receipt, the recipient's restricted transfer receipt, the five-file bundle directory and a new result file. Set `STUDIO_PACKAGING_INSTALL_PARENT` to a clean user-owned parent when needed. The qualification wrapper checks the receipt and exact bundle, then runs the existing ordinary and resource test entry point against those bytes without rebuilding. It emits a result only after both passes and cleanup succeed. [Containment and recovery](30-m61b-internal-packaging.md) · [Installed resource and accessibility checks](31-m61c-qualification.md)

```sh
npm run candidate:qualify -- /private/build.json /private/transfer.json /private/bundle /private/installed.json
```

The existing installed tests retain offline isolation, package closure and shims, checkout and typed replay parity, editor and pinned listener behavior, lost-receipt and conflict recovery, resource workloads, timeout and browser-failure cleanup, sibling recovery, reinstall and removal. The fixed replay identities remain `298d7599ecf295e18ae62ca0882809aa6d72965acbd3105b29d7fa18357ca5c6` and `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`.

### Evidence contracts

- `canonical-build` version 1 binds source, workflow run and attempt, Foundation run and five jobs, maintenance acceptance, the package identity, and two matching output observations. Retain the successful GitHub run with the evidence.
- `restricted-transfer` version 1 binds the candidate identity, recipient `profile`, `approvalSha256` and `auditSha256`. Use the same `approvalSha256` for the three recipients. The candidate identity carries source commit/tree, workflow run and attempt, archive digest and release-manifest digest.
- `installed-qualification` version 1 binds the same candidate and profile, transfer receipt, successful ordinary installed qualification and the resource observations. Duplicate profiles, inconsistent digests and incomplete resource stages fail validation.
- The maintainer decision record contains `version: 1`, the same `candidate` identity and a `gates` object. An approved gate has `status: "approved"` and the `recordSha256` of its retained independent decision. The recognized gates are `transfer`, `manual-accessibility`, `console-shutdown`, `security`, `licensing-and-rights`, `product-and-package-names`, `signing-and-provenance`, and `candidate-approval`. The maintainer supplies and authenticates transfer and decision records. JSON validation verifies the identity and linkage between those records.

```sh
npm run candidate:status -- /private/build.json /private/decisions.json /private/windows.json /private/ubuntu.json /private/macos.json
```

Use `-` for a missing decision record. A missing mandatory observation produces an incomplete result or an admission failure. A ready result is eligible for separate tag and publication decisions.

## Provenance and signing proposal

For an explicitly authorized hosted identity, evaluate `actions/attest` v4.2.2 at `1e69f48acb82d1966a394da916b4c1698aa569d6`. The pinned action is MIT licensed and supports SHA-256 subjects and a CycloneDX SBOM predicate. Final action approval requires its bundled distribution and advisory review. A dedicated approved job would use `contents: read`, `id-token: write` and `attestations: write` and run only for the authorized source ref and verified candidate digest. Generate one provenance statement and one CycloneDX SBOM statement for the same tarball SHA-256. Keep `packages: write` and `contents: write` out of that job. GitHub-hosted private or internal repository attestation requires Enterprise Cloud for current plans. Confirm exposure of the selected attestation service before approval. [Pinned action](https://github.com/actions/attest/blob/1e69f48acb82d1966a394da916b4c1698aa569d6/action.yml) · [GitHub permissions and availability](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)

Verify an authorized attestation with `gh attestation verify "$archive" --repo joghyrt/api-scenario-studio --signer-workflow joghyrt/api-scenario-studio/.github/workflows/release-candidate.yml --source-ref refs/heads/main --source-digest "$commit" --signer-digest "$workflow_commit" --deny-self-hosted-runners`. Repeat with `--predicate-type https://cyclonedx.org/bom` for an authorized CycloneDX statement. Compare the locally verified archive digest, expected workflow file and commit, and the verified predicate against the retained evidence. [GitHub CLI verification](https://cli.github.com/manual/gh_attestation_verify)

If GitHub attestations are unsuitable, the maintainer can separately approve a detached signature over canonical SHA256SUMS and the distinct source/workflow evidence record. Keep the private key in maintainer custody, pin its public fingerprint through an independent trusted channel, and record the verifier tool and exact version before use. Review signing identity on each release, rotate on custodian or policy change, and revoke immediately on suspected compromise. After revocation, review affected records and require fresh trusted evidence before use. Short-lived hosted identities are revoked by removing job permission or disabling the authorized job. Signing, attestations and npm trusted publishing remain pending.

## Security and maintainer decisions

On 2026-12-08 the official Node.js distribution index still listed Node.js 22.23.5 with npm 10.9.9 as the newest 22.x release. The security release is announced for December 9 or shortly after and had no published 22.x distribution to qualify. npm registry tags remained 10.9.11, 11.21.3 and 12.2.3. Their previously inventoried `tar` 7.5.22 installer path still matches CVE-2026-140229, CVE-2026-140240, CVE-2026-140118 and CVE-2026-140119. Preserve the existing trusted-internal limitation. An exact replacement proposal needs actual published baseline archives, upstream provenance, license and reachability review, three-platform compatibility and installer qualification. [Node distribution index](https://nodejs.org/dist/index.json) · [December security release](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) · [npm registry tags](https://registry.npmjs.org/-/package/npm/dist-tags) · [CVE-2026-140229](https://github.com/advisories/GHSA-9239-v992-p74f) · [CVE-2026-140240](https://github.com/advisories/GHSA-7c32-79xj-j3jp) · [Installer advisory inventory](28-m61a-installer-advisories.md)

Native build, browser and hosted-action exposure retain their recorded limits. This draft uses the existing checkout and setup-node pins and existing containment and browser paths. The current controls and remaining risks are recorded in the existing action and release records. The portable ZIP alternative needs its own decision. [Native build and browser review](27-m61a-release-qualification.md#release-build-and-test-dependencies) · [Hosted action dependencies](29-m61a-hosted-actions.md)

| Decision | Required evidence or authority |
|---|---|
| Maintained end-user Node and upstream npm installer | Recheck published December distributions and exact bundled installer paths and accept the supported combination after platform qualification. |
| Remaining security risks | Scope and disposition of installer, native build, browser and hosted-action findings. |
| Canonical artifact transfer and exposure | Approved channel, credential custody, three receipts for the same digest, and retention and deletion evidence. |
| Publication rights, Apache-2.0 scope and NOTICE | Maintainer-approved rights, attributions and wording for the reviewed bytes. |
| Product and package names | Maintainer confirmation of naming and namespace ownership. |
| Accessibility and shutdown | Complete or explicitly dispose of the keyboard-only, headed dialog and conflict recovery, measured contrast, screen-reader, zoom and physical Windows Ctrl+C observations. [Manual checklist](31-m61c-qualification.md#manual-accessibility-and-shutdown) |
| Signing and provenance | Exact verified action or detached signature mechanism, credential custody, permissions, exposure and revocation. |
| Candidate approval | Accepted maintenance, verified source, two canonical builds, same-archive results and maintainer decisions. |
| Tag and GitHub Releases publication | Separate explicit authority for the immutable tag target, release rights, draft attachment and public promotion of verified bytes. |
| npm publication | Separate explicit approval for scope, package ownership, authentication, trusted publishing and installer recommendations. |

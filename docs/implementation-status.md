# Implementation status

- **Current phase** M4.2 Editing and Run Results independently accepted. [M4.2 acceptance](#m42-final-independent-acceptance) · [Approved product roadmap](23-product-first-mvp.md)
- **M0.01 and M0.01a status** Reviewed and accepted by the maintainer through the M0.02 task submission
- **M0.02 status** Reviewed and accepted by the maintainer through the M0.03 task submission
- **M0.03 status** Reviewed and accepted by the maintainer through the M0.04 task submission
- **M0.04 status** Reviewed and accepted in the revised scope by the maintainer through the M0.05 task submission. The M0.07b scope decision moved the seven deferred formatting criteria to the beginning of M4.
- **M0.05 status** Testing infrastructure accepted through the M0.06 task submission with the documented external verification-copy cleanup exception.
- **M0.06 status** Checkout reference workspace accepted through the M0.07 task submission, based on the submitted verification record.
- **M0.07 status** M0.07a accepted on submitted evidence. M0.07b and M0 Foundation accepted through the M1.01 task submission after publication, passing hosted verification and branch-protection confirmation.
- **Development environment** Baseline verified on Windows x64

## Runtime baseline

Node.js 22 is mandatory for development, testing, builds, CI/CD and production runtime. The minimum is 22.21.0 and the supported range is `>=22.21.0 <23.0.0`. Verify dependency and tool compatibility using actual package metadata and applicable tests. A major version change requires explicit maintainer approval and a documented architecture decision. The maintainer approved the runtime requirement on 2026-12-01 in [ADR-001](16-decisions.md#adr-001--nodejs-22-runtime). The rest of the proposed stack remains subject to review.

Node.js 22.21.0 is pinned for development and CI in `.node-version` and `.nvmrc`. The root `package.json` declares the supported Node.js range and pins bundled npm 10.9.4. `.npmrc` enables `engine-strict=true` and `save-exact=true`. Run `npm run check:runtime` and `npm run check:toolchain` before a verified install. New workspace packages use the same runtime range and one root lockfile.

### 2026-12-05 toolchain maintenance

Windows x64 verified the active Node.js 22.21.0 and npm 10.9.4 binaries, both guards and two clean scripts-disabled full installations. The structural comparison of all 217 lockfile entries found only the root npm engine change. Declared Node.js engines cover the stable supported range. The full and runtime-only registry audits each returned zero findings for the application dependencies.

On the same host, npm 10.9.4 and the prior npm 10.9.9 produced identical verified CycloneDX 1.5 component inventories and dependency edges. Each raw inventory had 183 component rows. The verifier retained 174 unique components, 289 edges and 176 installed external package paths with SHA-512 integrity. Both npm versions use the checkout directory basename for the root display name, so the controlled comparison used clean checkouts named `api-scenario-studio`. The SBOM verifier and normalization required no changes. [CI amendment](16-decisions.md#adr-015--foundation-ci-and-supply-chain-verification) · [Security review](10-security.md#2026-12-05-toolchain-downgrade)

`npm run verify` passed lint with zero warnings, type checks, a production build and 441 of 442 tests. Windows skipped the existing POSIX-only permissions test. The separate compiled compatibility suite passed 335 of 336 tests with the same skip. The foundation suite passed all 39 tests, all six native-loader guard tests passed, and the guarded Studio Vite checks passed. All five local Chromium cases passed and produced six screenshots. Coverage passed 302 of 303 tests with the same POSIX skip and recorded 97.53% lines, 92.08% branches and 98.65% functions for the selected compiled files. The previous official Node.js binary passed the runtime guard, and the exact toolchain guard rejected both old pins.

An isolated `npm ci --omit=dev --ignore-scripts --no-audit` installation passed 12 checks against the prebuilt CLI, Control Server and Catalog runtime. The compiled Studio launcher served HTML, JavaScript, CSS and offline notices. Its authenticated Control session started Catalog, returned the synthetic product over HTTP, matched the journal correlation ID and released the listener. The installation had 57 external package paths, zero native addons and no Vite, Rolldown, Lightning CSS or Playwright. Hosted checks are tracked separately on the maintenance PR.

#### PR #16 review corrections

Independent review of `ffb5e6262b6cd5e72dadfead54372f8304632c3f` confirmed all five hosted jobs and accepted the version and CI changes. The corrective pass kept the exact Node.js 22.21.0 and npm 10.9.4 pins, the runtime range and the dependency graph. Residual risk acceptance remained pending at that stage. [PR #16](https://github.com/joghyrt/api-scenario-studio/pull/16)

The Windows x64 loopback regressions exercised unsafe names before and after authentication, including session exchange, and verified credential privacy, bootstrap survival, later successful authorization and shutdown. Duplicate mixed-case Host, Origin, Fetch Metadata, bearer, bootstrap and CSRF fields are rejected. The tests exercise 128 and 129 occurrences, 16 KiB and one byte over at the application boundary, and native oversized rejection. Review of installed Fastify 5.12.8 covered routing, request headers and content-type handling. Scans found no `headersDistinct` references in first-party production code or the isolated runtime dependency install.

Both guards and the scripts-disabled install passed. The focused run passed 7 tests. `npm run verify` passed 443 runtime tests and the public declaration checks, with the existing Windows skip for POSIX permissions. Formatting, six Lightning CSS guard cases, guarded Studio Vite and five browser cases passed. The production-only install passed 14 guarded CLI, Control and Catalog tests. It contained 57 external package paths and zero native addons. Full and runtime audits both reported zero application-graph findings. The verified SBOM matched the reviewed inventory of 174 components and 289 edges. Pins, lockfile, manifests and CI workflow are byte-identical to the reviewed head.

The follow-up added checks for missing and incorrect credentials across bootstrap, session and CSRF, plus the 1,024-byte body boundary and the first byte over it. The same Windows x64 verification, browser and supply-chain checks passed again. The isolated production-only recheck passed 15 cases, including bundled Studio assets and notices, an authenticated Catalog probe and listener shutdown. The SBOM matched the prior component records and dependency edges.

The application mitigation leaves the Node.js binary and npm's bundled vulnerabilities in place. Installed source inspection found that archive extraction proceeds while integrity is checked on the incoming compressed stream. The downgrade assessment records the archive trust assumptions, remaining HTTP/TLS and toolchain risks, and the M6.1 review gate. [Downgrade assessment](10-security.md#2026-12-05-toolchain-downgrade)

#### PR #16 final acceptance

On 2026-12-05, the independent technical review returned **APPROVE** at `a1e9f9488b61778bf3b91f65ebb646e4800e1e85`. The review accepted the source changes, functional regression coverage, toolchain configuration, preserved dependency graph and documentation. All five required hosted checks passed on that head: Verify on Windows, Ubuntu and macOS, Model on Node.js 22.21.0, and Dependency audit and development SBOM. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47511970301)

The maintainer accepted Node.js 22.21.0 and npm 10.9.4 for development and CI and retained the runtime range `>=22.21.0 <23.0.0`. Conditional acceptance of the documented residual risks applies to current local development and existing hosted CI with trusted synthetic fixtures, reviewed workspaces, the reviewed lockfile and dependency archives, and the existing installation, loopback-only network and M4.1 dependency and browser restrictions. Public distribution, untrusted inputs and future dependency versions require separate review. Unresolved upstream findings remain documented, and a fresh toolchain and dependency security review is mandatory before M6.1. [Acceptance scope and release requirements](10-security.md#maintainer-acceptance-and-release-requirements)

## Milestones

| Milestone | Deliverable | Status |
|---|---|---|
| M0 Foundation | Workspace packages, strict TypeScript, lint/test/build scripts, dependency review, license decision, synthetic checkout fixture and Foundation CI | Accepted. [Closure evidence](#final-foundation-acceptance) |
| M1 File model + storage | Validated manifest, service and scenario files, canonical serialization, revision checks and atomic writes | Private coordination is merged. The approved portable public save and recovery are implemented in the M1 completion change. [M1.05 final closure](#m105-final-closure) · [Public editing](20-workspace-persistence.md#public-editing-in-v01) |
| M2 HTTP engine + CLI | Request matching, priority, responses and sequences, explanation trace and listener lifecycle | M2.1 was squash-merged in PR #12 and passed all five checks on main. M2.2 adds predicates, configured responses, sequences and bounded request inspection to the shared runtime. [Quickstart](../README.md#start-the-catalog-mock) · [M2.1 main CI](https://github.com/joghyrt/api-scenario-studio/actions/runs/47311606085) |
| M3 State + runner | Isolated contexts, transitions, typed captures, shared templates and deterministic replay | M3.1 and M3.2 independently accepted. [M3.1 acceptance](#m31-final-independent-acceptance) · [M3.2 acceptance](#m32-final-independent-acceptance) |
| M4 Visual Studio | Workspace shell, service and scenario editors, timeline, trace, themes and fonts | M4.1 and M4.2 independently accepted. Richer authoring and presentation remain deferred to M4.3. [M4.1 acceptance](#m41-final-independent-acceptance) · [M4.2 acceptance](#m42-final-independent-acceptance) |
| M5 Contract import | Limited OpenAPI 3.0/3.1 import, preview, diagnostics and schema fixtures | Deferred until after the core MVP |
| M6 Release readiness | Docs, packages, CI, security, licensing and release process | Planned |

See the [delivery plan](11-delivery.md) for milestone exit criteria.

## Foundation tasks

| Task | Description | Status |
|---|---|---|
| M0.01 | Repository Bootstrap & Environment Audit | Reviewed and accepted |
| M0.01a | Environment Verification & Foundation Review | Reviewed and accepted |
| M0.02 | Project Configuration & Node.js 22 Enforcement | Reviewed and accepted |
| M0.03 | Strict TypeScript Foundation & First Domain Package | Reviewed and accepted |
| M0.04 | Code Quality | Revised scope accepted through the M0.05 submission. Seven historical formatting criteria deferred to the beginning of M4. |
| M0.05 | Testing Infrastructure | Accepted through M0.06 with the documented cleanup exception |
| M0.06 | Checkout Fixture | Accepted through the M0.07 task submission |
| M0.07a | Local CI and Foundation Review | Accepted through the M0.07b task submission based on the submitted verification record |
| M0.07b | Publication, Hosted CI and Final Foundation Acceptance | Published, hosted checks passed and accepted |

## M0.01a environment verification

On 2026-12-01, the maintainer manually installed system Node.js 22.23.5. The Codex PowerShell 7.6.9 shell resolved that installation first and reported `win32` and `x64`. A Codex-bundled Node.js executable was later on PATH. The previous M0.01 audit recorded active Node.js 24.14.0, a second Node.js 24.22.3 executable and npm 11.9.0. The Node.js 24 blocker for M0.02 is resolved.

`npm.cmd --version` and `npx.cmd --version` both reported 10.9.9. `npm.cmd version --json` reported Node.js 22.23.5. Both launchers use the system installation's Node.js executable. The installed npm package supplies both commands and declares `engines.node` of `^18.17.0 || >=20.5.0`, which covers the required Node.js range. Git reported 2.56.1.windows.1.

| Smoke test | Evidence | Exit code |
|---|---|---|
| ESM | Ran a `.mjs` file with built-in imports, `import.meta.url` and top-level `await` | 0 |
| Filesystem | Wrote and read a synthetic fixture and verified byte equality | 0 |
| SHA-256 | Verified the known digest of `abc` using `node:crypto` | 0 |
| `node:test` | 2 passed, 0 failed. Checked parsed values and rejection of invalid JSON. | 0 |
| HTTP | Bound to IPv4 `127.0.0.1` on an ephemeral port, verified local GET, HTTP 200 and response body, then confirmed listener shutdown | 0 |

The smoke tests used Node.js built-ins and ran outside the repository. The test scripts, fixture and temporary directory were removed. These results cleared the development environment for M0.02.

## M0.01a foundation review

- Verified all 23 transferred blueprint files and the implementation tracker. SHA-256 confirmed all 24 original blueprint files were unchanged during this review. The repository's Apache-2.0 LICENSE matches Git HEAD after checkout line-ending normalization and remained byte-for-byte unchanged during this review.
- Verified the engineering instructions and supported Node.js range across the docs. ADR-001 is partially accepted and ADR-002 through ADR-012 remain proposed.
- Verified 51 relative links and anchors. `git diff --check` exited 0 and a separate whitespace check passed for all 24 untracked files. `git check-ignore` matched all 13 representative exclusions and kept the environment template and five planned npm and version files visible.
- Reviewed the worktree for machine-specific absolute paths, credentials and private runtime data. At M0.01a, the worktree contained documentation and the static design reference. Project dependencies, application source and npm configuration were absent.
- The private vulnerability reporting channel remains an open release item. See the [security policy](../SECURITY.md).
- Project dependency installation, build, lint, type checking, integration and end-to-end checks remain pending until the relevant tooling is in place.

## M0.02 configuration and verification

Verified on 2026-12-01 on Windows x64 with PowerShell 7.6.9, Node.js 22.23.5, npm and npx 10.9.9, and Git 2.56.1.windows.1. `npm version --json` confirmed that npm used Node.js 22.23.5.

- The private ESM root package `api-scenario-studio` is version 0.1.0 and discovers `apps/*` and `packages/*`. npm accepted both patterns with zero packages. `npm ls --all` exited 0 and reported an empty dependency tree.
- `npm run check:runtime` exited 0 before and after the clean install. `npm run preinstall` also exited 0 when invoked explicitly. A temporary built-in Node.js harness injected 19 synthetic version strings into the same guard and checked process exit codes and diagnostics. All 19 passed, including the 22.21.0 lower boundary, earlier and later majors, prerelease and malformed inputs.
- npm 10.9.9 generated the root lockfile with `npm install --package-lock-only --ignore-scripts` (exit 0). `npm ci --ignore-scripts` exited 0 without running the lifecycle hook. Both commands reported one audited package (the root) and zero vulnerabilities. The separate `npm audit` exited 0 and reported zero vulnerabilities for the empty project dependency graph.
- The manifest and lockfile hashes matched byte-for-byte before and after the clean install. The lockfile uses format 3, records the root package only and matches the manifest's name, version, license, workspaces and engines.
- `npm config get engine-strict` and `npm config get save-exact` both returned `true`. Git attributes specify LF for text, CRLF for `.bat` and `.cmd`, and preserve binary assets. EditorConfig uses UTF-8, LF and two-space indentation, with exceptions for Markdown hard breaks and Windows batch line endings.

| File | SHA-256 before and after `npm ci --ignore-scripts` |
|---|---|
| `package.json` | `d6d52d6cde2b888b151a0041b15586097e180b0d67903d9134771fb6606aa20e` |
| `package-lock.json` | `a5cbd81883e5cb7509a77df7c0169d38866b499a81f01935683f708007087c35` |

Toolchain files require compatible tooling to select versions automatically. Run the explicit runtime guard before installs with lifecycle scripts disabled. The empty graph provides evidence for lockfile reproducibility on Windows. Dependency compatibility and licenses, application checks, and builds remain pending until the relevant packages and tooling exist. ADR-002 through ADR-012 remain proposed, and the open decisions below remain in scope for their respective milestones.

The maintainer accepted M0.02 in the M0.03 task brief. CI workflow creation and verification are scheduled for M0.07.

## M0.03 TypeScript and model verification

Verified on 2026-12-01 on Windows x64 with PowerShell 7.6.9, Node.js 22.23.5, npm 10.9.9 and Git 2.56.1.windows.1. `npm version --json` confirmed Node.js 22.23.5. The Node.js and npm pins and the supported runtime range are unchanged.

| Check | Result |
|---|---|
| `npm run check:runtime` and `npm run check:toolchain` | Both exited 0. The runtime guard enforces `>=22.21.0 <23.0.0`. The development guard verifies the repository pins and queries the active npm CLI with the active Node.js executable. |
| `npm run test:foundation` | 38 passed, 0 failed, 0 skipped. The 27 runtime tests include all 19 version strings, seven non-string inputs and the real CLI. The 11 development toolchain tests cover pin and version mismatches, the runtime range and CLI failure diagnostics. |
| `npm run typecheck` | Exited 0 before the first build. Checked all three model source files and left `packages/model/dist` absent. |
| `npm run build` | Exited 0 with no prior model output. Emitted ESM JavaScript, declarations and both map types for `index`, `json` and `schema-version`. |
| `npm run test:model` | Exited 0. All 14 Node.js tests passed with 0 failures and 0 skips. The strict consumer type test passed with seven documented expected type errors. |
| Separate package consumer | An ESM consumer outside the model package resolved the public npm name to `dist/index.js`. A strict TypeScript consumer loaded all three generated declarations. Removing the seven expected-error directives reproduced seven TS2322 errors and exit code 2. |
| Lock regeneration and clean install | `npm install --package-lock-only --ignore-scripts` and `npm ci --ignore-scripts` exited 0. SHA-256 values for both manifests and the root lockfile matched before and after each operation. npm linked `@api-scenario-studio/model@0.1.0` to the local workspace. |
| Dependency and license review | TypeScript 6.0.3 is the only external dependency and is development-only. The installed Apache-2.0 license, upstream notices and the registry integrity were reviewed and recorded. [Third-party notices](../THIRD_PARTY_NOTICES.md) |
| `npm audit` | Exited 0. npm reported 0 vulnerabilities for the installed project graph. |

| File | Reproduced SHA-256 |
|---|---|
| `package.json` | `9ae85df063907a78e81e4cce8fdd7ea0b55d215daca8e2ebf91007578c4ca2ab` |
| `package-lock.json` | `9c85bf38e5c8425634df34055ff7e58c8ba041c14eeb27aa89e7871c43ca7dd9` |
| `packages/model/package.json` | `4c95ee38025d914b7fbc0341150aa7198d9ccfde735ca96aac11293564a0dfba` |

The private model package exports recursive JSON types and the schema version 1 predicate. Its runtime has no Node.js, DOM or external package imports. Runtime JSON validation, workspace storage and the user-facing application remain planned. Linux and macOS execution, general lint and test tooling, integration and browser tests, and CI were outside this verification.

The maintainer accepted M0.03 in the M0.04 task brief.

## M0.04 historical blocked attempt

On 2026-12-01, the official npm registry listed 24 stable ESLint 10 releases. All declared Ajv as a required dependency. ESLint 10.0.0 and 10.0.1 declared `^6.12.4`, and the other 22 releases declared `^6.14.0`. ESLint 10.16.0 resolved Ajv 6.15.0 in an isolated lockfile-only resolution with npm 10.9.9. The initial attempt interpreted the task's direct application dependency restriction as also prohibiting transitive development use. It stopped before implementing lint or formatting and was recorded as Blocked. Reproduce the registry query with `npm view eslint@10 version dependencies.ajv --json --registry=https://registry.npmjs.org`.

The proposed development pins were ESLint 10.16.0, @eslint/js 10.0.1, typescript-eslint 8.74.0, globals 17.15.0 and Prettier 3.10.1. The proposed lockfile contained 99 distinct external distributions, all development-only. npm registry metadata matched the version, license, HTTPS tarball and SHA-512 integrity of each distribution. The 73 declared Node.js engine ranges covered every supported stable Node.js version. No resolved entry declared a platform restriction, an install hook or a native build requirement in the reviewed metadata. Two BlueOak-1.0.0 distributions, minimatch 11.0.10 and @isaacs/nonrecursive-glob-match 1.1.0, received maintainer approval conditional on review. Both npm tarballs included a matching license text. The lockfile-only audit reported zero known vulnerabilities. The proposed graph was resolved for review and was never installed.

The M0.03 baseline passed both toolchain guards, all 38 foundation tests and all 14 model tests. Typecheck passed with no model output, and a clean build and public ESM import succeeded. The consumer type test passed. A temporary copy reproduced seven TS2322 diagnostics at the seven expected assignments after removing the directives. The model still has zero runtime dependencies. A separate clean installation of the existing baseline with `npm ci --ignore-scripts` passed, `npm ls --all` succeeded, and `npm audit` reported zero known vulnerabilities. These checks ran on Windows x64.

| Baseline file | SHA-256 before and after the clean install |
|---|---|
| `package.json` | `9ae85df063907a78e81e4cce8fdd7ea0b55d215daca8e2ebf91007578c4ca2ab` |
| `package-lock.json` | `9c85bf38e5c8425634df34055ff7e58c8ba041c14eeb27aa89e7871c43ca7dd9` |
| `packages/model/package.json` | `4c95ee38025d914b7fbc0341150aa7198d9ccfde735ca96aac11293564a0dfba` |

At the end of that attempt, ESLint and Prettier configuration, lint and formatting diagnostics, model boundary checks and a clean install of the proposed graph were pending.

## M0.04 code quality verification

### Historical ESLint implementation and acceptance

The revised task authorizes reviewed transitive Ajv for ESLint. `npm explain ajv` verified root development dependency ESLint 10.16.0 → `ajv@^6.14.0` → Ajv 6.15.0 (MIT). The root and model have no direct Ajv dependency and the root has no overrides. The original Ajv blocker is resolved. Future application schema validation retains its own dialect and dependency review.

On 2026-12-01, the official registry again resolved the 99-distribution candidate. The published Prettier 3.10.1 notices identified bundled `minimatch@11.0.6` outside the exact BlueOak-1.0.0 exceptions and two bundled versions matched known advisories. The historical implementation left the formatter, configuration, commands and tests pending a separate decision. [Dependency findings](../THIRD_PARTY_NOTICES.md#deferred-prettier-candidate)

The installed ESLint graph contains 98 resolved and 98 installed external distributions, all development-only. It has five exact direct dependencies (TypeScript 6.0.3, ESLint 10.16.0, @eslint/js 10.0.1, typescript-eslint 8.74.0 and globals 17.15.0) and 93 transitives. The graph matches the reviewed candidate with Prettier removed. All 72 declared Node.js engine ranges covered the supported stable range. The other 26 distributions have no Node.js engine declaration. The two exact BlueOak-1.0.0 exceptions were revalidated from the official archives. The model still has zero external runtime dependencies. [Third-party notices](../THIRD_PARTY_NOTICES.md)

Verified on Windows x64, with PowerShell 7.6.9, Node.js 22.23.5, npm 10.9.9 and TypeScript 6.0.3.

| Check | Result |
|---|---|
| Initial and final lint | Initial lint checked 10 maintained files, with 0 errors and 0 warnings. Final lint checked 11, including the new quality suite, with 0 errors and 0 warnings. `lint:fix` exited 0 with no changes to maintained files. |
| Clean-state lint | Exited 0 before model declarations or incremental cache existed. The effective config and negative tests confirmed project-service type analysis, model restrictions, JavaScript checks and the narrow compile-time fixture scope. |
| `npm run test:quality` | 39 passed, 0 failed, 0 skipped. The suite uses virtual fixtures with the actual ESLint configuration and checks specific expected diagnostics. |
| `npm run test:foundation` and `npm run test:model` | Both exited 0. All 27 runtime guard, 11 toolchain guard and 14 model tests passed, with 0 failures and 0 skips. |
| Typecheck, clean build and public API | All exited 0. Typecheck passed without previous build output. Build produced three ESM modules and declarations, maps and a build cache. Public ESM and declaration consumption passed. The internal import was rejected. Removing the seven type-test directives reproduced seven TS2322 diagnostics at the expected assignments. |
| Clean installation | Both guards, `npm ci --ignore-scripts`, `npm ls --all` and `npm explain ajv` exited 0. In the clean copy, the installed graph matched the reviewed lockfile. Both manifests and the lockfile had identical SHA-256 values before and after the install. |
| Installed graph audit | `npm audit` exited 0 and reported zero known vulnerabilities for the installed graph. |

| File | Reproduced SHA-256 |
|---|---|
| `package.json` | `92f04d01b751ac894858238e7aa79a6bf09a63067b8b872dc56ff905239cce0e` |
| `package-lock.json` | `5b84b369c025e063e2ced57fd34c11754ea8f89b8395c7c8fd10ef23a8d8634d` |
| `packages/model/package.json` | `4c95ee38025d914b7fbc0341150aa7198d9ccfde735ca96aac11293564a0dfba` |

The original 64-criterion report recorded **57 PASS, 0 FAIL, 4 BLOCKED and 3 NOT EXECUTED**. Criteria 06, 32, 33 and 37 were blocked. Criteria 34, 35 and 36 were unexecuted. That report retains its original outcomes. The original, final and negative format checks, formatting idempotence and ESLint–Prettier compatibility were unexecuted. The old review gate depended on the formatter decision.

### Finalization verification

On 2026-12-01, the maintainer kept the ESLint and TypeScript quality infrastructure in M0.04 and moved dedicated formatter selection and integration to M0.07. EditorConfig and Git line-ending conventions apply. Prettier 3.10.1 remains a reviewed candidate outside the project install. Advisory version matches for its bundled components are preliminary evidence for applicability and exploitability review. npm audit can miss bundled code. [ADR-013](16-decisions.md#adr-013--static-code-quality) · [Candidate review](../THIRD_PARTY_NOTICES.md#deferred-prettier-candidate)

Reverified on Windows x64 with PowerShell 7.6.9, Node.js 22.23.5 and npm 10.9.9. npm reported Node.js 22.23.5. Ran the checks in a clean verification copy of the actual maintained files and rechecked the installed graph from the repository root.

| Check | Current evidence |
|---|---|
| Guards and reproducible install | `check:runtime` and `check:toolchain` passed before `npm ci --ignore-scripts`. The install succeeded in the repository and clean copy. The two manifests and root lockfile matched the SHA-256 values above. |
| Installed graph | `npm ls --all` and `npm explain ajv` exited 0. Installed pins are TypeScript 6.0.3, ESLint 10.16.0, @eslint/js 10.0.1, typescript-eslint 8.74.0 and globals 17.15.0. All 98 external distributions match the lockfile. Five are direct and 93 are transitive development dependencies. The 72 declared engines cover the supported stable Node.js range. The two reviewed BlueOak exceptions remain exact. |
| Ajv and runtime graph | ESLint 10.16.0 declares `ajv@^6.14.0`, resolved to Ajv 6.15.0, MIT. Ajv is transitive only. There are zero external runtime dependencies, zero overrides, one project lockfile and no formatter package, configuration or placeholder command. |
| Installed graph audit | `npm audit` exited 0 with zero known vulnerabilities reported in the installed graph. |
| ESLint | `npm run lint` and the file inventory passed with 0 errors and 0 warnings across 11 maintained files before model build output or cache existed. `lint:fix` in the clean copy left maintained file hashes intact. |
| Permanent quality regressions | `npm run test:quality` passed 39 tests, including 35 named diagnostic subtests. It verifies rule IDs and severity, the production project service, valid model controls, JavaScript scope and generated-path exclusions. |
| Original foundation regressions | `npm run test:foundation` passed 38 tests, including 27 runtime guard and 11 toolchain guard tests. |
| Original model regressions | `npm run test:model` passed 14 runtime tests and the consumer typecheck against built declarations. All three groups total 91 runtime tests, with 0 failures and 0 skips. |
| Compile-time negatives | Temporarily removing only the seven directives in the clean copy produced exactly seven TS2322 diagnostics at the expected lines (18, 20, 22, 24, 26, 28 and 30), with the expected compiler exit 2. |
| Typecheck, clean build and public API | `typecheck` exited 0 without pre-existing output. Its only generated file was the ignored typecheck cache. `build` exited 0 without prior build files, producing the three ESM modules, declarations and maps. A root consumer imported the public ESM API and Node.js rejected the private subpath. |
| Repository hygiene | The project license, 24 external blueprint files, static design, toolchain pins, manifests, lockfile, source and tests kept their original hashes. Generated output is ignored. Tracked whitespace checks and checks of the updated untracked documents passed. HEAD and the staged contents stayed intact. |

The static boundary tests cover prefixed and bare Node.js imports and subpaths, external and workspace imports, type-only imports and re-exports, relative escapes, dynamic and CommonJS loading, ambient references, and representative Node.js, browser and `globalThis` access. Positive controls accept standard ECMAScript and static internal imports and re-exports. Path checks are lexical. Symlinks, remappings, custom loaders, aliases, reflection and arbitrary computed properties lie outside that analysis. [Static boundary limits](03-architecture.md#static-code-quality)

### Current-scope acceptance

The revised 64-criterion record is **57 PASS, 7 deferred to M0.07, 0 FAIL, 0 BLOCKED and 0 NOT EXECUTED in the active scope**. The seven deferred criteria retain their historical outcomes. Criterion 06 combined two deliverables. Its ESLint and TypeScript tooling obligations were independently verified under the active dependency and lint criteria.

| Original criterion | Historical result | Current result | Reason for deferral |
|---|---|---|---|
| 06 All approved tools installed | BLOCKED | DEFERRED TO M0.07 — MAINTAINER SCOPE DECISION | The original criterion includes installing Prettier. Every retained ESLint and TypeScript tool was independently verified at its exact version. |
| 32 Prettier configuration | BLOCKED | DEFERRED TO M0.07 — MAINTAINER SCOPE DECISION | Configuration depends on the formatter selected and approved at M0.07. |
| 33 Automatic formatting scope | BLOCKED | DEFERRED TO M0.07 — MAINTAINER SCOPE DECISION | Automatic file coverage depends on the selected formatter and its configuration. |
| 34 Final formatting verification | NOT EXECUTED | DEFERRED TO M0.07 — MAINTAINER SCOPE DECISION | The final check requires a real formatter command and configuration. |
| 35 Negative formatting verification | NOT EXECUTED | DEFERRED TO M0.07 — MAINTAINER SCOPE DECISION | A failing formatting fixture requires the selected formatter and its command. |
| 36 ESLint and Prettier compatibility | NOT EXECUTED | DEFERRED TO M0.07 — MAINTAINER SCOPE DECISION | Compatibility will be assessed against the approved formatter if integrated. |
| 37 Excluding lockfile and design from automatic formatting checks | BLOCKED | DEFERRED TO M0.07 — MAINTAINER SCOPE DECISION | Automated exclusions depend on the formatter's configuration and file selection. |

| Active original criteria | Current result | Evidence |
|---|---|---|
| 01–05 | PASS | Exact Node.js, npm and TypeScript versions, both guards and the strict compiler configuration. |
| 07–15 | PASS | Reviewed and installed dependency graph, Ajv relationship and direct-dependency absence, exact license exceptions, install with scripts disabled, a single lockfile and zero product runtime dependencies. |
| 16–23 | PASS | Flat ESLint config, type-aware production TypeScript, JavaScript script and test coverage, scoped fixture exceptions, zero errors and warnings, unused-directive enforcement and clean-state lint. |
| 24–31 | PASS | Intended architecture diagnostics, valid model and ECMAScript controls, and documented static limits. |
| 38–46 | PASS | Permanent diagnostic regressions, original tests, seven compile-time errors, typecheck, clean build, public ESM and declaration consumption, and preserved API. |
| 47–53 | PASS | Clean install, installed-graph checks, unchanged manifests and lockfile, recorded audit result and documented Ajv resolution with historical evidence retained. |
| 54–59 | PASS | Current engineering instructions, README commands, contribution workflow, architecture description, ADR-013 and verification tracker. |
| 60–64 | PASS | Preserved blueprint, license and design, repository hygiene, scoped changes, unchanged Git references and staged contents, and M0.05 still planned. |

No non-formatting blockers remain. The revised M0.04 scope is ready for maintainer review, with M0.05 planned after acceptance. Formatting checks, Linux and macOS execution, offline installation and future test tooling were outside this verification.

## M0.05 testing infrastructure verification

The maintainer accepted M0.04 through the M0.05 task submission based on 57 active criteria passing and seven formatter criteria deferred to M0.07. The historical M0.04 evidence remains above. Acceptance was based on the submitted verification record.

M0.05 retains the Node.js Test Runner and the strict model consumer fixture. Root integration tests cover temporary UTF-8 filesystem fixtures, ephemeral IPv4 loopback HTTP and child-process model consumers. The quality suite checks that the npm runtime suites include the maintained test files. Root `verify` and `test` run the required stages in sequence. [Test architecture and commands](11-delivery.md#test-architecture)

Verified on Windows x64 on 2026-12-01 with Node.js 22.23.5, npm 10.9.9 and TypeScript 6.0.3. The npm lifecycle and shell used the same Node.js executable. Both npm settings, `engine-strict` and `save-exact`, were enabled.

| Check | Result |
|---|---|
| Before M0.05 | Lint, foundation, quality, typecheck, build and model commands exited 0. All 91 original runtime tests passed, including 27 runtime guard, 11 toolchain guard, 39 quality and 14 model tests. |
| Clean install and verify | Both guards passed before `npm ci --ignore-scripts`. The install exited 0 in a task-owned copy. The first `verify` started without model `dist` or `.cache` and exited 0 in 20.669 s. The second exited 0 in 22.844 s. Both passed 38 foundation, 40 quality, 14 unit and five integration tests, totaling 97 runtime tests with zero failures and skips. The standalone aggregate also passed. |
| Lint, typecheck and build | ESLint checked 14 files, including all three integration files, with zero errors and warnings. Effective config confirmed ESM, Node.js globals, `no-undef` and `no-eval` for the HTTP test. Production lint and typecheck ran before the first build. Build generated JavaScript, declarations and maps. |
| Filesystem | Independent temporary directories contained distinct synthetic JSON fixtures. The round-trip matched the original UTF-8 bytes and parsed data. Teardown removed the owned files and directories and asserted their absence. |
| HTTP | Test-only IPv4 listeners bound to `127.0.0.1` through port 0. The suite verified status 200, content type, content length and parsed JSON. A withheld response hit the client deadline with `ABORT_ERR` and `TimeoutError`. Teardown verified both listeners closed. Two concurrent integration invocations each passed all five tests. |
| Package and types | A bounded, shell-free Node.js process resolved the npm-linked workspace to its built ESM entry, read version 1 and exercised the predicate. A second process returned `ERR_PACKAGE_PATH_NOT_EXPORTED` for an existing internal module. The strict compiler consumed all three emitted declarations. In a temporary fixture without the seven directives, `tsc` exited 2 with seven TS2322 diagnostics at lines 18, 20, 22, 24, 26, 28 and 30. |
| Failure propagation | An intentional failing integration assertion made both `npm test` and `npm run verify` exit 1 before the type tests. Temporarily moving a registered file made the quality suite exit 1 and name the affected integration command. Both experiments were restored. |
| Coverage | `test:coverage` exited 0. The 14 unit tests reported 100% lines, branches and functions for the loaded `dist/index.js` and `dist/schema-version.js`. The unloaded `dist/json.js`, declarations, maps, tests and tooling are outside the measurement. Enabling source maps remapped the report to TypeScript when both path sets were included. A source-only include produced an empty report. The regular command measures compiled JavaScript. |
| Dependency graph and audit | Five exact direct and 93 transitive development distributions, zero external runtime dependencies and zero new dependencies. `npm ls --all` and `npm explain ajv` exited 0 and confirmed Ajv 6.15.0 through ESLint 10.16.0. The 72 declared engines cover the stable supported range. `npm audit` exited 0 and reported zero known vulnerabilities. |
| Local execution and cleanup | Both `verify` runs used npm offline mode after installation. No external service is required by the verification commands. OS-level network isolation was unavailable. Integration temp directories, sockets and child processes were released. The execution policy rejected removal of the separate clean-install verification copy, which remains outside the repository. Historical M0.04 temporary directories were left alone. |

| File | SHA-256 before and after the clean install |
|---|---|
| `package.json` | `ff6e8f7469a5061c429e01435ad2758d6985e108f280e8bfa18a18e422673d4a` |
| `packages/model/package.json` | `4c95ee38025d914b7fbc0341150aa7198d9ccfde735ca96aac11293564a0dfba` |
| `package-lock.json` | `5b84b369c025e063e2ced57fd34c11754ea8f89b8395c7c8fd10ef23a8d8634d` |

The maintainer accepted the implemented M0.05 functionality through the M0.06 task submission. The historical acceptance record remains **57 PASS, 0 FAIL, 1 BLOCKED and 0 NOT EXECUTED**. The BLOCKED item concerns cleanup of the external verification copy. The M0.05 test resources were released. Acceptance is based on the submitted verification record. Linux, macOS, OS-isolated offline verification and future product suites remain unverified.

## M0.06 checkout reference workspace verification

The [checkout reference workspace](../examples/checkout/README.md) contains `studio.json`, `services/catalog.json`, `services/payments.json`, `scenarios/checkout-recovery.json`, `fixtures/products.json`, `contracts/catalog.openapi.yaml`, `.gitignore` and `README.md`. The workspace uses the proposed v1 subset, with seed 42, a fixed logical start and three explicit requests. Catalog declares a literal product response. Payments defines the `ready → recovering → complete` sequence. The contract is standalone for explicit selection during future import. [Reference decisions](16-decisions.md#checkout-reference-workspace)

Verified on Windows x64 on 2026-12-01 with Node.js 22.23.5, npm 10.9.9, TypeScript 6.0.3 and ESLint 10.16.0.

| Check | Result |
|---|---|
| Baseline and final test totals | The baseline passed 97 runtime tests. The final suite passed 106 unique runtime tests across 38 foundation, 40 quality, 14 unit and 14 integration tests. The 14 integration tests include nine new checkout cases. Final runs had zero failures, cancellations and skips. |
| Fixture integrity and portability | The tests inspect manifest paths, schema-version compatibility, all five JSON definitions, service and scenario consistency, contract text and directory layout. An independent copy in a renamed path with spaces retained every file byte for byte and resolved all manifest references. Negative cases caught duplicate and missing references and a changed product price. Teardown asserted that the three owned copy directories were removed. |
| Test registration | The root `test:integration` command registers the new file. The existing test discovery check passed. Both `npm test` and `npm run verify` included the fixture tests once per run. |
| Lint, typecheck and build | Standalone commands passed. ESLint checked 15 files including the fixture test, with zero errors and warnings on the final source. The build emitted ESM, maps and declarations. The strict public consumer compiled. Removing the seven expected-error directives in memory produced seven TS2322 diagnostics. |
| Clean install and verify | Both guards passed before `npm ci --ignore-scripts`. The clean install and `npm run verify` exited 0 in the existing repository. Neither model `dist` nor `.cache` existed before verification. The clean run passed all 106 runtime tests, including all nine checkout tests, and the compile-time check. |
| Dependency graph and audit | `npm ls --all` and `npm explain ajv` exited 0. The installed graph matched the baseline. The 98 external development distributions comprise five direct and 93 transitive dependencies. Ajv 6.15.0 remains transitive through ESLint 10.16.0. External runtime dependencies total zero. A separate `npm audit` exited 0 and found zero vulnerabilities. The root manifest changed only to register the test. |

| File | SHA-256 before and after the clean install |
|---|---|
| `package.json` | `35a88eaaa282ef09d929a230c08eab08f4c552ee43edc4d626af536411abe9e3` |
| `packages/model/package.json` | `4c95ee38025d914b7fbc0341150aa7198d9ccfde735ca96aac11293564a0dfba` |
| `package-lock.json` | `5b84b369c025e063e2ced57fd34c11754ea8f89b8395c7c8fd10ef23a8d8634d` |

The checkout results cover the repository-owned reference files. Full YAML parsing, OpenAPI schema validation and import, production workspace validation and storage, HTTP and scenario execution, and Linux and macOS verification remain outside the observed results. Q14 remains pending. The maintainer accepted M0.06 through the M0.07 task submission based on the submitted verification record, which reports 61 passed criteria.

## M0.07a CI preparation and Foundation review

On 2026-12-01, Windows x64 used Node.js 22.23.5, npm 10.9.9, TypeScript 6.0.3 and ESLint 10.16.0. Both npm policy settings were enabled. The three-platform workflow and the minimum-runtime and supply-chain jobs were prepared locally. GitHub-hosted jobs remain pending.

| Area | Evidence |
|---|---|
| Local verification | Baseline and clean-state `npm run verify` exited 0. ESLint reported zero errors and warnings. Typecheck and production build succeeded. The 106 original runtime tests passed with zero failures and skips. The strict public declaration fixture retained all seven expected compiler diagnostics. The nine checkout tests cover the maintained synthetic workspace. |
| Clean install | The runtime and toolchain guards passed. `npm ci --ignore-scripts --no-audit` exited 0. The clean verify began without model `dist` or `.cache`. All three manifest and lockfile hashes match the M0.06 record above. |
| Workflow review | Reviewed GitHub runner labels, verified release tags and their immutable MIT-licensed action commits, checked workflow YAML and shell syntax locally. End-to-end workflow interpretation, scheduling, artifact upload and actual cross-platform behavior require hosted execution. [ADR-015](16-decisions.md#adr-015--foundation-ci-and-supply-chain-verification) |
| Minimum runtime | An official standalone Windows x64 Node.js 22.21.0 binary passed the runtime guard, 14 compiled model unit tests and two public ESM consumer tests. The hosted Ubuntu job remains pending. |
| Dependency inventory and audit | Five exact direct and 93 transitive development distributions match registry and installed metadata. Zero external runtime dependencies. Ajv 6.15.0 remains transitive through ESLint. The online npm audit exited 0 with zero known vulnerabilities at execution time. |
| Development SBOM | npm 10.9.9 generated CycloneDX 1.5 in the ignored `.cache/` directory. The inventory includes the root, model workspace and all 98 installed development distributions. Paths, versions, license identifiers, dependency references and all 98 SHA-512 entries were checked. [SBOM scope](11-delivery.md#foundation-ci-and-supply-chain) |
| Formatter | Prettier 3.10.1 and ESLint Stylistic 6.0.1 were evaluated from published packages. The proposal retains ESLint and text conventions through M3 and reopens dedicated formatting in M4. The seven M0.04 criteria retain their historical outcomes until a maintainer decision. [Formatter findings](../THIRD_PARTY_NOTICES.md#m007a-formatter-review) |
| Publication and disclosure | Commit and publication require separate authorization. Review the copied specification and design provenance, copyright and notices, and the draft contribution policy. GitHub reported private vulnerability reporting disabled. The maintainer must choose and verify a reporting channel. [Security policy](../SECURITY.md) |

The historical M0.05 external verification-copy cleanup remains BLOCKED in that task's record. M0.07a test-owned resources were cleaned up. The Foundation can proceed to separately authorized hosted verification after local review. Final M0 acceptance requires successful hosted runs or an approved alternative scope, the formatter decision and maintainer acceptance. M1 remains unstarted.

### M1 decisions and proposed increments

| Decision to resolve | Proposed increment after M0 acceptance |
|---|---|
| Workspace v1 contract | Confirm manifest, service and scenario definitions, stable IDs, version rejection, unknown keys and extension policy. Review exact schemas and the validation strategy before adding validation dependencies. |
| Serialization and revision | Define canonical representation, hash inputs and revision conflict semantics. Add deterministic round-trip and byte-level regression cases. |
| Filesystem storage | Specify confined path resolution and symlink handling, atomic replacement and recovery, stale edit detection and concurrent writer coordination. Exercise invalid-file preservation, conflicts and failure recovery in real temporary files. |

HTTP matching and lifecycle belong to M2, runner isolation and deterministic replay to M3, UI and accessibility to M4, OpenAPI import to M5, and release packaging and artifact provenance to M6.

## M0.07b publication and hosted acceptance

The maintainer accepted M0.07a based on the submitted verification report. Its historical result remains **62 PASS, 0 FAIL, 0 BLOCKED, seven NOT EXECUTED and one PENDING MAINTAINER DECISION**. The first 62 criteria retain that evidence for their stated M0.07a scope. The table below preserves the local M0.07b preparation snapshot. Later hosted and acceptance evidence appears in [final Foundation acceptance](#final-foundation-acceptance).

| Area | Evidence on 2026-12-01 |
|---|---|
| Development environment | Windows x64, PowerShell 7.6.9, Git 2.56.1.windows.1, Node.js 22.23.5 and npm 10.9.9. npm reported Node.js 22.23.5. Installed TypeScript 6.0.3 and ESLint 10.16.0 matched the approved pins. |
| Installation and verification | Both guards, `npm ci --ignore-scripts`, `npm run verify`, `npm run test:coverage`, `npm ls --all`, `npm explain ajv` and `npm audit` exited 0. ESLint reported 0 errors and 0 warnings. Strict typecheck, fresh production build, public ESM and declaration consumption passed. |
| Runtime and type tests | All 106 original runtime tests passed with 0 failures, cancellations or skips. The eight registered files cover 27 runtime guard, 11 toolchain guard, 14 model, 40 quality, nine checkout and five other integration tests. The declaration fixture compiled with its seven documented expected errors. Coverage was 100% for lines, branches and functions in the two loaded compiled model files. |
| Minimum runtime | The official standalone Windows x64 Node.js 22.21.0 executable matched the published SHA-256. The guard, 14 compiled model tests and two public ESM consumer tests passed. These 16 executions cover the built model and its package exports and are already represented in the 106 unique runtime cases. |
| Dependencies and local supply chain | The root lockfile kept its SHA-256. Five direct and 93 transitive development distributions remain, with zero external application runtime dependencies and Ajv 6.15.0 transitive through ESLint 10.16.0. The separate npm audit and the workflow's explicit online audit exited 0 with zero reported known vulnerabilities. npm generated the local CycloneDX 1.5 development inventory with the project root, model workspace and 98 external distributions. The local review matched the 98 paths, versions, licenses, tarball URLs and SHA-512 entries to the installed lockfile graph and checked dependency references. |
| Workflow review | Reverified the official tags, full commit SHAs, MIT licenses and Node.js 24 action runtimes from the official repositories. PyYAML parsed the workflow and all ten run blocks passed Git Bash syntax checks on Windows. The five hosted jobs await the Foundation pull request. [Workflow and boundaries](11-delivery.md#foundation-ci-and-supply-chain) |
| Publication | Local and remote `main` were at `1092f4baf153ccc01a15707b89bf465578ce478a`, whose tree contains `.gitignore` and `LICENSE`. The proposed 62-file set excludes generated output and local reports. The workflow and all eight checkout files are visible to Git. The file set awaits approval and confirmation of publication rights for copied and adapted blueprint material and design references. Foundation branch, commit, pull request, workflow run, tested checkout SHA, platform results and hosted artifact are pending. |
| Private disclosure | The GitHub API returned `enabled: true`. The repository's Security Advisories page is the private reporting channel. The historical M0.07a observation is retained above. [Security policy](../SECURITY.md) |

| Criterion | Current result | Required or recorded evidence |
|---|---|---|
| 63 | NOT EXECUTED | Hosted Windows verification |
| 64 | NOT EXECUTED | Hosted Linux verification |
| 65 | NOT EXECUTED | Hosted macOS verification |
| 66 | NOT EXECUTED | Hosted compiled model verification on Node.js 22.21.0 |
| 67 | NOT EXECUTED | Hosted online npm audit |
| 68 | NOT EXECUTED | Hosted CycloneDX SBOM generation, validation and artifact evidence |
| 69 | NOT EXECUTED | Hosted run and job IDs, URLs, actual tested SHA and log evidence |
| 70 | PASS | Maintainer-approved and documented formatter scope. Formatter implementation is deferred. [ADR-013](16-decisions.md#adr-013--static-code-quality) |

The local preparation snapshot totals **63 PASS (62 accepted M0.07a criteria and criterion 70), 0 FAIL, 0 BLOCKED and seven NOT EXECUTED**. The historical M0.05 external verification-copy cleanup remains BLOCKED in that task's record. Product gates including Q14 remain pending.

### Final Foundation acceptance

The maintainer accepted Foundation through the M1.01 task submission on 2026-12-01. PR #1 was squash merged into `main` at `f7bac581bb5d29264ce2ffef6061ffac09690bce` with reviewed tree `d98822ad27d7be7835aec2cec282eeacc6c14873`. Both pull-request and main-branch CI passed all five jobs. The main run retained CycloneDX development SBOM artifact `15536172617` with archive digest `sha256:0bf63cd33524c3de7dc99e0a6de8e05979120c44c1b4e73c2cbc6c4e2bf62a63`. The external post-merge record supplies detailed log and artifact validation. [Merged PR](https://github.com/joghyrt/api-scenario-studio/pull/1) · [PR CI](https://github.com/joghyrt/api-scenario-studio/actions/runs/46734195630) · [Main CI](https://github.com/joghyrt/api-scenario-studio/actions/runs/46736936015)

| Required GitHub Actions check | Main job ID | Result |
|---|---|---|
| Verify (windows-2025) | 142963243028 | PASS |
| Verify (ubuntu-24.04) | 142963243083 | PASS |
| Verify (macos-15) | 142963243321 | PASS |
| Model on Node.js 22.21.0 | 142963243272 | PASS |
| Dependency audit and development SBOM | 142963242528 | PASS |

GitHub authenticated REST reads confirmed that `main` requires all five checks from GitHub Actions, applies enforcement to everyone including administrators, requires pull requests, up-to-date branches, resolved conversations and linear history, and prohibits force-pushes and deletion. The independent approval count is zero for solo development. The active protection supersedes the earlier unprotected-branch observation in the external closure report. [Branch metadata](https://api.github.com/repos/joghyrt/api-scenario-studio/branches/main)

Criteria 63–69 passed on both hosted runs and the approved Foundation scope closed with 70 PASS. The M0.05 cleanup exception remains historical. The seven formatter criteria remain deferred to the beginning of M4, ahead of substantial React and UI component implementation. [M4 prerequisite](11-delivery.md#m4-formatter-prerequisite)

### Formatter criteria carried to M4

All seven retain the historical results in the [M0.04 record](#current-scope-acceptance). Their current status is **DEFERRED TO BEGINNING OF M4** under the [approved prerequisite](11-delivery.md#m4-formatter-prerequisite).

| M0.04 criterion | M4 evidence |
|---|---|
| 06 | Install the exact approved formatter distribution after license, security and compatibility review |
| 32 | Add the approved formatter configuration |
| 33 | Verify maintained file coverage and automatic formatting scope |
| 34 | Run the final read-only formatting check and verify fix idempotence |
| 35 | Exercise a meaningful failing formatting case and confirm the fix |
| 36 | Verify ESLint and formatter compatibility |
| 37 | Check exclusions for the lockfile, generated files and static design references |

## M1.01 Workspace v1 Format and Domain Model

Implemented on `feat/m1-01-workspace-domain-model`. The [public model entry point](../packages/model/src/index.ts) exports 23 new domain types. `workspace.ts` defines the manifest and defaults. `service.ts` defines the service, listener and rule. `matching.ts` defines request matching and predicates. `response.ts` defines headers, responses and sequences. `state.ts` defines state effects. `scenario.ts` defines requests, steps, assertions, captures and scenarios. The existing JSON and schema-version API is preserved. [Accepted static scope](16-decisions.md#adr-016--workspace-v1-domain-contracts)

| Verification on 2026-12-01 | Local result |
|---|---|
| Approved baseline | Windows x64, Node.js 22.23.5, npm 10.9.9, TypeScript 6.0.3 and ESLint 10.16.0. Both guards, `npm ls --all` and pre-change `npm run verify` exited 0. |
| Compile-time consumer tests | Five new fixtures are discovered by the existing `*.types.ts` registration. Against freshly built public declarations, 30 positive cases and all documented negative cases compiled with exit 0. An isolated run with directives removed produced the intended 42 diagnostics: 7 original TS2322 and 35 new (24 TS2322, 1 TS2339, 3 TS2353, 2 TS2375 and 5 TS2741). No unrelated diagnostics appeared. Temporary inputs were removed. |
| Example and runtime regressions | Four typed consumer literals equal their maintained checkout JSON counterparts. The eight reference files are byte-identical to Foundation. All 106 existing runtime tests passed with zero failures, cancellations or skips: 27 runtime guard, 11 toolchain guard, 14 model, 40 quality, nine checkout and five other integration tests. M1.01 adds static types and no runtime test cases. The official Node.js 22.21.0 Windows binary passed the runtime guard and the 16 compiled model/public ESM tests, which are a subset of the 106 cases. |
| Commands and architecture | Standalone guards, lint, typecheck, build, `test:types`, `npm test` and `npm run verify` exited 0. ESLint reported 0 errors and 0 warnings. The runtime entry still exposes the same two values, and 16 checked internal module subpaths remain unexported. |
| Clean install and graph | Both guards, root `npm ci --ignore-scripts --no-audit`, TypeScript build cleanup and a fresh `npm run verify` exited 0. Both manifests and the root lockfile kept their SHA-256 hashes. The installed dependency tree matched the baseline. All 98 external development distributions retained their versions, tarball URLs and integrity entries, with five direct and 93 transitive. Ajv 6.15.0 remains transitive through ESLint 10.16.0. External application and model runtime dependency counts are zero. |
| Online audit | `npm audit` and the explicit online registry audit each exited 0 with zero known vulnerabilities reported. |

### Independent review and hosted baseline

On 2026-12-01, the independent architecture review covered all 23 changed files, including the six new model modules, five new compile-time test files, public exports, ADR-016, the validation requirements and hosted results. It identified no blocking defect in the static model. The maintainer accepted the implemented contracts and ADR-016 within that scope. The original local acceptance record remains **66/66**. [PR #2](https://github.com/joghyrt/api-scenario-studio/pull/2) · [ADR-016](16-decisions.md#adr-016--workspace-v1-domain-contracts)

The reviewed PR head `c387dae19a6af3e75ac7c0d0462054b1efce5fea` and the CI checkout `d211c42fbcbdd2a404e023afba4e35a114ec7df3` share Git tree `360f5f443a5b03863c2a98a79e807f77d234b275`. Run 46744613978, attempt 1, passed all five required GitHub Actions checks. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46744613978)

| Required check | Job ID | Observed result |
|---|---:|---|
| Verify (windows-2025) | 142990761817 | PASS, 106 runtime tests and public consumer compilation |
| Verify (ubuntu-24.04) | 142990761421 | PASS, 106 runtime tests and public consumer compilation |
| Verify (macos-15) | 142990761523 | PASS, 106 runtime tests and public consumer compilation |
| Model on Node.js 22.21.0 | 142990761551 | PASS, 16 compiled model and public ESM tests |
| Dependency audit and development SBOM | 142990760980 | PASS, zero known vulnerabilities and CycloneDX 1.5 artifact 15539381989 |

This run establishes the reviewed source baseline. Subsequent PR and post-merge runs are recorded below. [PR #2 checks](https://github.com/joghyrt/api-scenario-studio/pull/2/checks)

### Review observations for later implementation

- Readonly properties and arrays are compile-time constraints. Nested `JsonObject` and `JsonArray` retain their existing assignment behavior. Establish immutable revision ownership with loading and revision handling, and clone and isolate state in the runtime.
- TypeScript structural assignment can carry extra runtime properties. Numeric types do not guarantee finite or integer values or valid port, status or timeout ranges. Enforce those constraints, nonempty response sequences and valid JSON Pointer syntax during runtime validation.
- Typed checkout examples provide compile-time evidence. M1.02 must also exercise production validators directly against the maintained checkout JSON files. Validation and execution must distinguish omitted fields, explicit JSON null and missing lookup results.

### Final M1.01 acceptance

The maintainer accepted the static contracts, and PR #2 merged on 2026-12-01 at 22:47:28 Europe/Berlin. Local main and origin/main were verified at squash commit `babff5688df6fbeb6e33ed52b4ab9feafd18a48c` with tree `56b4d4792807f9d181885b760ae5f35078a5b215`, identical to the accepted PR head `118ff98773a5a7929038bbaac2f41c69fbd37f4b` by tree and content diff. [PR #2](https://github.com/joghyrt/api-scenario-studio/pull/2) · [Squash commit](https://github.com/joghyrt/api-scenario-studio/commit/babff5688df6fbeb6e33ed52b4ab9feafd18a48c)

| Run | Evidence |
|---|---|
| PR 46747628946 attempt 1 | macOS job 143001679926 was cancelled before runner assignment. No macOS steps ran. GitHub reported hosted runner availability. |
| PR 46747628946 attempt 2 | All five required checks passed on the accepted tree. |
| main push 46752762279 attempt 1 | macOS job 143020057811 was cancelled before runner assignment. No macOS steps ran. The other four checks passed. |
| main push 46752762279 attempt 2 | All five required checks passed on the squash commit, including Windows 143030582789, Linux 143030520963, macOS 143030518913, minimum runtime 143030615532 and audit/SBOM 143030601219. |

The full hosted suite passed 106 runtime cases and all public consumer checks on each baseline OS. Minimum-runtime CI passed 16 compiled model/public ESM cases. Hosted audit reported zero known findings, and CycloneDX 1.5 SBOM artifact 15544755328 recorded model plus 98 external development distributions. The separate post-merge local Windows run passed both guards, lint with zero errors and warnings, strict typecheck, fresh build, 106 runtime cases and six type fixtures with 42 expected negative cases. The post-merge report verified the 38 preserved file hashes across the blueprint, checkout fixture, license, design and manifests/lockfile. [PR attempt 1](https://github.com/joghyrt/api-scenario-studio/actions/runs/46747628946/attempts/1) · [PR attempt 2](https://github.com/joghyrt/api-scenario-studio/actions/runs/46747628946/attempts/2) · [Main attempt 1](https://github.com/joghyrt/api-scenario-studio/actions/runs/46752762279/attempts/1) · [Main attempt 2](https://github.com/joghyrt/api-scenario-studio/actions/runs/46752762279/attempts/2) · [Hosted SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/46752762279/artifacts/15544755328)

### M1.02a validation architecture review

M1.02a used local branch `feat/m1-02-runtime-validation` from the verified M1.01 revision and reported 70/70 architecture review criteria. Windows x64 baseline verification passed with Node.js 22.23.5, npm 10.9.9, TypeScript 6.0.3 and ESLint 10.16.0. At that checkpoint, the maintained graph had five direct and 93 transitive development distributions and zero external application runtime dependencies. The root lockfile resolved Ajv 6.15.0 for ESLint.

The isolated evaluation ran 21 proof cases on each of the two Node versions, strict NodeNext declaration checking and the candidate audit with zero reported findings. The review identified four additional distributions and one shared development distribution for eventual runtime use. The prior execution policy blocked cleanup of the M1.02a experimental directory. This historical limitation remains recorded. The M1.02b submission authorized adoption subject to review of the local specification and dependency gates. [Validation specification](17-validation.md)

### M1.02b JSON safety and structural validation

The work stayed on `feat/m1-02-runtime-validation` at the merged M1.01 base `babff5688df6fbeb6e33ed52b4ab9feafd18a48c`. Both guards passed and the pre-change baseline passed all 106 runtime tests. The local M1.02a specification and report matched the approved template surface and safety bounds. ADR-017 was accepted after verifying the exact archives, historical meta-schema provenance and candidate graph advisories. [ADR-017](16-decisions.md#adr-017--workspace-v1-runtime-validation-architecture) · [Installed inventory and attribution](../THIRD_PARTY_NOTICES.md#application-runtime)

| Area | Local result on 2026-12-02 |
|---|---|
| Safety, version and structure | The private validation package checks bounded inert JSON, returns a fresh owned copy, classifies version before v1 shape and returns bounded application-owned diagnostics. The explicitly named structural APIs and four byte-verified schema exports passed. |
| Template contract | Model and schemas enforce exclusive literal/template body modes and exactly one scenario request target. Header map shapes and declared AST variants are covered. Header-name overlap, scope and lookup grammar are M1.02c checks. |
| Development verification | Both guards, scripts-disabled clean install, lint (0 errors, 0 warnings), strict typecheck, clean build, consumer declarations, tests and unified verification passed on Windows x64. The suite passed 143 runtime tests (106 existing and 37 new), with 0 failures and 0 skips. Eight type fixtures retain 42 existing negative cases and add 14 independently checked negative cases. |
| Minimum Node.js | The official Node.js 22.21.0 Windows executable matched the published SHA-256. It ran 52 compiled unit, ESM and schema/checkout integration tests, with 0 failures and 0 skips. |
| Supply chain | The installed lockfile has 102 external distributions, including five runtime-reachable. Both npm audits and the isolated runtime graph audit completed with zero known findings. The full CycloneDX 1.5 SBOM lists 102 external components plus both workspaces. The runtime closure contains five external components plus both workspaces. |
| SBOM filter limitation | npm 10.9.9 omitted the shared fast-deep-equal component from its `--omit=dev` SBOM on the full installation. The same command on a runtime-only install reported missing development dependencies. Use the checked full SBOM closure and the fresh runtime-only installation completed at publication. The later recheck identified a module resolution error in the original publication probe. [Evidence correction](17-validation.md#historical-runtime-resolution-evidence) |
| Offline and checkout | `npm --offline run verify` passed. A separate process blocked common network modules, fetch and WebSocket while exercising the isolated built package and schema exports. The manifest, Catalog, Payments and checkout scenario passed structural validation. The product fixture passed generic JSON validation. All eight reference files were preserved. |
| Hosted checks | All five required check names remain. At this checkpoint, the primary matrix, expanded minimum-runtime job and full graph SBOM checks awaited publication. The local offline checks exercised process-level guards. |

The M1.02c submission records maintainer acceptance of the M1.02b local verification. The external reviewer considered its summary. Independent inspection of the published implementation was still pending at this checkpoint. The M1.02b cleanup exception remains historical.

### M1.02c semantic validation and local acceptance

The complete validators apply local semantics to the owned, versioned and structurally valid document. The package retains its explicitly named structural APIs and generic JSON validator. The semantic stage checks identifier and time grammars, scoped uniqueness, decoded references and pointers, HTTP and body rules, template namespace permissions, earlier capture declarations and applicable byte budgets. All four canonical schemas and the model contracts retain their M1.02b bytes.

| Verification | Observed on Windows x64 on 2026-12-02 |
|---|---|
| Baseline and final suite | The M1.02b regression baseline passed. The final suite passed 166 runtime cases, including all 143 existing cases and 23 added cases, with zero failures, cancellations or skips. Eight application declaration fixtures preserve 56 existing negative cases and add two independently checked negative cases. |
| Clean toolchain and build | Node.js 22.23.5 and npm 10.9.9 passed both guards and the scripts-disabled install. Lint, typecheck, clean build, test:types, verify and offline verify passed. ESLint reported no errors or warnings. |
| Minimum runtime | The verified 22.21.0 Windows executable passed 75 compiled checks, including the 52 existing checks and 23 new cases. |
| Coverage | Loaded project-owned JavaScript reached 97.78% lines, 93.62% branches and 97.50% functions. The unit coverage excludes declarations, schemas, tests and dependencies. |
| Reference workspace | The manifest, Catalog, Payments and scenario passed complete single-document validation. The product fixture passed generic JSON validation. All eight reference files match the M1.02b fingerprints. |
| Supply chain | The unchanged lockfile contains 102 external distributions. The full CycloneDX graph has 104 components, and the runtime closure has seven including both workspaces. Full and runtime-filtered online npm audits returned no known findings. The full graph confirms the shared fast-deep-equal edge omitted by the historical npm SBOM filter. |
| Offline and CI | npm offline verification and the isolated ESM consumer with blocked network APIs passed. OS-level isolation was outside this verification. The five existing hosted check names are preserved. Hosted execution and independent review were pending at this checkpoint. |

M1.02c cleaned up its task-owned temporary resources. The historical M1.02a and M1.02b cleanup exceptions remain recorded.

### M1.02 independent review and hosted acceptance

The independent engineering source review accepted the published implementation within M1.02's single-document scope. It covered the validation workspace and dependency-free model, descriptor-based bounded inert JSON inspection and defensive copying, version classification, the four Draft 2020-12 schemas and trusted local Ajv compilation, structure, semantics and declarative templates. The reviewer also checked application-owned diagnostics, privacy and truncation, public ESM and consumer declarations, actual checkout definition validation, build and lint boundaries, the dependency graph and notices, and hosted test logs. ADR-017 retains its accepted scope. [Implementation PR](https://github.com/joghyrt/api-scenario-studio/pull/3) · [Validation specification](17-validation.md) · [ADR-017](16-decisions.md#adr-017--workspace-v1-runtime-validation-architecture)

On 2026-12-02, the reviewed head `63a7f2ec590fd0f9488cfda16b8b3dce246d4b86`, the tested PR checkout `087d0696a1c7a1d379c9d6b0ffc2e7791d6284f1` and the squash merge `e22c6e669932cbec583b5e42ac0d646b7e799cea` shared Git tree `1a13469a4880e8b8fd7ed4cafb4a9bf1cc20e144`. The PR run and the post-merge run each passed all five checks on attempt 1. Each primary platform ran 166 runtime tests (38 foundation, 41 quality, 69 unit and 18 integration) and passed public declaration checks for both packages. The minimum-runtime jobs passed 75 applicable tests on Node.js 22.21.0. Full hosted npm audits reported zero known findings, and both CycloneDX 1.5 SBOMs contained 104 components. [PR run 46860785666](https://github.com/joghyrt/api-scenario-studio/actions/runs/46860785666) · [Post-merge run 46876454114](https://github.com/joghyrt/api-scenario-studio/actions/runs/46876454114)

| Required check | PR job | Post-merge job |
|---|---|---|
| Verify (windows-2025) | 143389206016 | 143443811780 |
| Verify (ubuntu-24.04) | 143389206319 | 143443811777 |
| Verify (macos-15) | 143389206231 | 143443811753 |
| Model on Node.js 22.21.0 | 143389206261 | 143443811631 |
| Dependency audit and development SBOM | 143389205788 | 143443811198 |

The independent reviewer checked PR SBOM artifact metadata. The publication verification separately downloaded the ZIP and matched its SHA-256 `e1f47a8f015712b433883bfa6aa1cf99ea288a062d3f2df9ad3ad6760f834a0c`. The post-merge artifact metadata records SHA-256 `24813ad0da72aa3a0f82d76f288b1a5e9bc06938f822fc0410757638f165bc27`. The full inventories corroborate the approved graph of 102 external distributions and two workspaces. Five external packages are runtime-reachable, including shared fast-deep-equal. The apparent historical fast-uri 3.1.5 came from a parent installation. The fresh lockfile-based runtime-only install at publication confirmed 3.1.9 and replaced the faulty probe as execution evidence. [PR SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/46860785666/artifacts/15593219292) · [Post-merge SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/46876454114/artifacts/15601052764) · [Dependency evidence correction](17-validation.md#historical-runtime-resolution-evidence)

The review covers bounded inert inputs and the maintained schema catalog. Object reflection can allocate before key counts are known and can invoke traps on out-of-contract Proxies. Callers own the copied result and can mutate it where types permit. Diagnostic bounds cap returned output. Synchronous execution has no hard deadline. Offline evidence uses process-level guards. The Ajv issue #2624 mitigation applies to this schema set and entry point. Public consumers must account for the response and request unions and the added `ValidationInternalError` `semantics` phase.

The M1.02 review documentation merged in PR #4. The final accepted main revision is `e84e105c287f4657fe29dc76b3bc5c11ef42c70a`, tree `8c95b69e0c541ca0e8a702aa082d617a8edfcc2c`. Final main run 46878908893 passed on all three primary platforms, the Node.js 22.21.0 job and audit/SBOM. The main branch protection API also confirmed the five required check names. The historical closure environment restriction on loopback and temporary Ajv links remains a limitation of that run. It is separate from the successful hosted checks and the later unrestricted M1.03a baseline. [Review documentation PR](https://github.com/joghyrt/api-scenario-studio/pull/4) · [Final main CI](https://github.com/joghyrt/api-scenario-studio/actions/runs/46878908893)

### M1.03a Storage architecture and bounded JSON parsing

The local `feat/m1-03-workspace-loading` branch introduced the pure Storage JSON text parser and proposed the confinement, diagnostic, version and snapshot contracts. ADR-018 was proposed at this checkpoint. The maintainer later accepted the local M1.03a results and approved the precise M1.03b scope. Cross-file validation and snapshots belong to M1.03c. Runtime template evaluation, HTTP and scenario execution, OpenAPI import and Q14 production checkout acceptance remain future work. [Storage specification](18-storage.md) · [ADR-018](16-decisions.md#adr-018--workspace-storage-architecture-bounded-parsing-and-filesystem-confinement)

| Verification | Observed on Windows x64 |
|---|---|
| Starting and final baseline | Both guards and scripts-disabled clean install passed with Node.js 22.23.5 and npm 10.9.9. Starting `verify` passed. Final `test` and `verify` passed 181 unique runtime cases (38 foundation, 43 quality, 80 unit and 20 integration), with zero failures, cancellations or skips. |
| Build and declarations | Root lint (zero errors and warnings), typecheck, build and `test:types` passed. The compiled consumer fixtures retain 58 prior negative cases and add four. Test-only reads parsed and validated all five maintained checkout JSON files. |
| Minimum Node | SHA-256 verified official Windows x64 Node.js 22.21.0 binary passed the runtime guard and 88 applicable compiled tests. This subset adds 13 tests to the prior 75. |
| Unit coverage | 80 tests. Combined loaded JavaScript coverage is 97.87% lines, 94.13% branches and 98.06% functions. Differential testing compares 512 generated synthetic inputs within one unit test. |
| Supply chain | The full online audit returned no known vulnerabilities. The CycloneDX 1.5 SBOM lists 105 components (102 external and three internal workspaces). The graph has five runtime-reachable external components. The historical filtered-SBOM limitation still applies. The lockfile adds only Storage metadata and its workspace link. |
| Platform and hosted status | The isolated Windows NTFS probe confirmed link, identity, change and decoder behavior on 22.21.0. Linux and macOS filesystem probes were unavailable locally. All required job names and action pins were preserved. Hosted execution was pending at this checkpoint. |

The Windows synthetic probe cleaned up its test resources. The execution policy blocked removal of the outer evidence directory.

### M1.03b confined workspace candidate loading

Storage implements two-phase canonical root authorization, bounded read-only handle operations, strict UTF-8 without a leading BOM, approved aggregate input limits, sanitized diagnostics and individually validated ordered document candidates. Newer definitions preserve their own original bytes, available through a copy operation. The maintainer accepted this local checkpoint based on the submitted summary. Independent inspection was pending at this checkpoint. [Scope and decision ledger](16-decisions.md#adr-018--workspace-storage-architecture-bounded-parsing-and-filesystem-confinement)

| Verification | Observed on Windows x64 |
|---|---|
| Baseline and final | The starting 181 runtime and 62 negative type cases were preserved. Node.js 22.23.5 and npm 10.9.9 passed the guards and scripts-disabled clean install. Final `test` and `verify` passed 209 runtime cases, including 28 new cases, with zero failures, cancellations or skips. |
| Build and declarations | Root lint (zero errors and warnings), typecheck, build and `test:types` passed. Five negative consumer checks bring the total to 67. Storage's parser also typechecks with empty ambient types. |
| Coverage and minimum runtime | Coverage ran 107 tests across configured units and Storage loading integration. Loaded JavaScript reached 97.89% lines, 94.52% branches and 98.69% functions. The SHA-256 verified Node.js 22.21.0 Windows executable passed 115 compiled checks. |
| Checkout and platform | Production Storage loaded five JSON documents from the maintained checkout and a renamed copy. Windows NTFS tests exercised links, junctions and ordinary file identity. Deterministic test operations covered read sequencing, protection before content access, failure and cancellation cleanup. Linux and macOS were unavailable locally. Hosted execution was pending at this checkpoint. |
| Supply chain | Both online audits returned zero known findings. CycloneDX 1.5 contains 107 components, including 104 external and three internal packages. Five external packages are runtime-reachable. The two new MIT declaration distributions are development-only. All 102 existing external lock entries are preserved. |

Test fixtures were removed. The execution policy blocked removal of the outer evidence directory.

### M1.03c complete workspace loading

`loadWorkspace` accepts a genuine authorized root token and performs cross-file checks and a bounded final filesystem pass. It publishes an immutable `WorkspaceSnapshot` or a separate compatibility or failure result. The maintained checkout and a renamed copy returned two services, one scenario, one fixture and three aggregate rules. All three checkout requests resolved through the service index. Template evaluation and HTTP or scenario execution remain future work. [Storage API and guarantees](18-storage.md)

| Verification | Observed result |
|---|---|
| Windows x64 | Scripts-disabled clean install and `npm run verify` passed under Node.js 22.23.5 and npm 10.9.9. The 225 runtime cases include all 209 prior cases, with zero failures, cancellations or skips. Lint had zero errors and warnings. Public declaration checks contain 85 expected negative cases, including all 67 previous cases. |
| Coverage | 123 cases executed with Node.js coverage. The loaded project-owned JavaScript reached 98.39% lines, 95.14% branches and 98.89% functions. Snapshot construction, cross-file checks and final inspection were exercised. |
| Minimum runtime | The official SHA-256 verified Node.js 22.21.0 Windows executable passed all 131 registered compiled cases. The original 115-case set also passed separately. |
| Linux x64 and macOS | The Debian 12.15 Docker container on a WSL2 Linux kernel passed 224 runtime cases and skipped the Windows-only junction case. The official Node.js 22.21.0 Linux binary passed 130 compiled cases with the same skip. macOS was unavailable locally. |
| Supply chain | The online full and production audits each returned zero known vulnerabilities. The full SBOM contains 107 components. The installed runtime closure has five external distributions. The npm production-filtered SBOM still omits the shared `fast-deep-equal` package. The M1.03b lockfile and attribution are unchanged. |
| Gates at this checkpoint | Independent source review, publication authorization and hosted verification were pending. Q14 requires future HTTP and scenario execution. M1.04 retains canonical serialization and revision hashing. |

Test teardown completed. The execution policy blocked removal of the separate external temporary directory. These historical cleanup restrictions remain recorded separately from acceptance of the implementation.

### M1.03 final implementation acceptance

The external reviewer completed an engineering source review of published revision `d26bab6632a3a631935f1ffbb186f77d9cc6c3d8` with actual hosted verification. The review found no blocking implementation defects. It covered all 14 Storage production modules, exports and declaration contracts, root authorization and token provenance, filesystem confinement and opened-handle metadata checks, bounded positional reads, UTF-8 and JSON safety preflight, resource accounting, cross-file IDs and scenario service references, fixture namespace and static lookups, final filesystem verification, snapshot ownership and recursive immutability, compatibility and original-byte copy ownership, and diagnostic safety and isolation. It also covered representative unit, integration and compile-time tests, architecture enforcement, manifests, the lockfile, attribution, CI configuration and hosted logs.

PR #5 was squash-merged on 2026-12-02 at 14:44:27 UTC (15:44:27 CET). The implementation head, synthetic PR checkout `717250cc2fd96bda8f26d4b1b3ea0e006e6ec765` and squash merge `2810c49e896c56a71052d71059d6cbbfaec7d0e8` share tree `40b8d2a4eb6a1ccd696a73316f9aa9ef6c6a8869`. The previous accepted main was `e84e105c287f4657fe29dc76b3bc5c11ef42c70a`. The remote implementation branch was deleted after merge. All five required checks were enforced on main, including for administrators. Both hosted runs succeeded on attempt 1. [Implementation PR #5](https://github.com/joghyrt/api-scenario-studio/pull/5) · [Original PR CI 46903538017](https://github.com/joghyrt/api-scenario-studio/actions/runs/46903538017) · [Post-merge main CI 46906133287](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287)

The implementation is accepted within the approved M1.03 scope. ADR-003 covers declarative filesystem-owned definitions as the source of truth. ADR-011 covers the strict UTF-8 JSON input profile. ADR-018 covers bounded parsing, authorized local filesystem loading, cross-file acceptance and immutable snapshots. Canonical serialization, revision hashing, writes, transaction journals, writer coordination, migrations and execution remain outside this acceptance. [Decision register](16-decisions.md) · [M1.04 requirements](11-delivery.md#m104-canonical-serialization-and-revision-hashing-requirements)

#### Post-merge hosted results

All five jobs checked out the squash merge revision. The external reviewer inspected the actual logs. Primary suite counts below are passing tests. The minimum-runtime job executed on Node.js 22.21.0.

| Job | Foundation | Quality | Unit | Integration | Registered | Passed | Failed | Skipped | Cancelled |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| [Windows](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287/job/143548693931) | 38 | 44 | 99 | 44 | 225 | 225 | 0 | 0 | 0 |
| [Ubuntu](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287/job/143548693535) | 38 | 44 | 99 | 43 | 225 | 224 | 0 | 1 | 0 |
| [macOS](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287/job/143548693970) | 38 | 44 | 99 | 43 | 225 | 224 | 0 | 1 | 0 |
| [Minimum runtime](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287/job/143548693222) | — | — | — | — | 131 | 130 | 0 | 1 | 0 |

The sole platform-inapplicable case passed on Windows and reported `Junctions are Windows-specific` when skipped. All three primary jobs passed the public declaration checks for Model, Validation and Storage. The supply-chain job's full online npm audit reported zero known findings and its full CycloneDX 1.5 SBOM contained 107 components. [Supply-chain job](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287/job/143548693807)

#### Accepted dependency inventory and SBOMs

The independent comparison with the accepted M1.02 lockfile found all 102 previous external entries identical. The only new external entries were `@types/node@22.20.7` and `undici-types@6.21.0`, both MIT and marked `dev: true`. The accepted inventory is 104 distinct external distributions, of which 99 are development-only and five runtime-reachable, plus three internal workspace packages. The full SBOM contains 107 components.

Validation uses Ajv 8.20.0 and ESLint uses Ajv 6.15.0. The runtime graph uses fast-uri 3.1.9. The original parent-resolution discrepancy and replacement verification remain part of the evidence. Use the full SBOM to account for the shared `fast-deep-equal` entry omitted by npm's production filter. The existing license and attribution decisions cover all 17 embedded JSON Schema meta-schemas. [Resolution evidence](17-validation.md#historical-runtime-resolution-evidence) · [Third-party notices](../THIRD_PARTY_NOTICES.md#ajv-8200-embedded-json-schema-meta-schemas)

| Hosted artifact | ID | Bytes | SHA-256 | Expires (UTC) |
|---|---:|---:|---|---|
| [Implementation PR full SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/46903538017/artifacts/15616403027) | 15616403027 | 21664 | `ee80973bb85568e12bbc9d57bfad394fb6035b8471828db13f216d53fd25a54e` | 2026-12-09T14:31:34Z |
| [Post-merge main full SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287/artifacts/15619001202) | 15619001202 | 21664 | `dcd913a5f01aea5d43aa927a649d5d23f666c84d146bf16965454b72da709fd5` | 2026-12-09T14:44:40Z |

The external reviewer verified GitHub metadata for both artifacts. The original publication report separately verified its downloaded PR archive and reconciled component data against the lockfile. The revisions and run IDs above remain the evidence references after artifact expiration.

#### Filesystem scope

Acceptance covers explicit canonical-root approval and authentic tokens backed by a private WeakMap, root identity verification, lexical reference restrictions, in-root component and canonical containment checks, detectable symlink and junction rejection, hard-link rejection and the supported-object policy. Opened handles are checked before bounded reads. Aggregate loading budgets, sampled final verification and cooperative cancellation apply before publication of an owned immutable in-memory snapshot.

The portable guarantee assumes a supported ordinary local filesystem and a trusted local user. It covers observable changes at the sampled checks. Changes between samples or after final verification, actively hostile concurrent writers, and same-device bind mounts can evade those checks. Some unsupported network filesystems and filesystem aliases are indistinguishable from supported layouts using portable metadata. The filesystem view has no global atomicity, cancellation has no hard wall-clock deadline, and the budgets provide no exact JavaScript heap bound. Actual filesystem coverage and adapter tests are recorded separately. Q03–Q05, Q14 and later product-level filesystem acceptance retain their established requirements. [Filesystem scope and evidence](18-storage.md#filesystem-threat-model-and-supported-scope) · [M1.07 requirements](11-delivery.md#m107-filesystem-security-regression-requirements) · [Quality matrix](15-quality-matrix.md#product-acceptance-criteria)

### Final M1.03 documentation closure

Documentation PR #6 merged at `159dc712475c8a56f7279de5de232b02c81b0211` with tree `223052e7872158b34bf4911a1d1e41d526ef0d26`. Final main run 46912507976 passed all five required checks. Windows passed all 225 runtime tests. Ubuntu and macOS each passed 224 and the minimum Node.js 22.21.0 job passed 130 of 131 registered compiled tests. Each of the latter three jobs had the one expected Windows junction skip. The hosted audit reported zero known findings and the full CycloneDX 1.5 SBOM contained 107 components. [Documentation PR #6](https://github.com/joghyrt/api-scenario-studio/pull/6) · [Final main CI](https://github.com/joghyrt/api-scenario-studio/actions/runs/46912507976)

## M1.04a canonical JSON serialization

Local work starts from the final M1.03 closure revision on `feat/m1-04-canonical-serialization`. The branch adds the file-oriented Storage serializer with exact UTF-8 accounting and a private emitter for admitted data. Existing compact admission and raw file loading retain their distinct meanings. The maintained checkout definitions round-trip through the public API, and a compact definition that produces oversized canonical output still loads through the complete production path. [Canonical profile](19-canonical-revision.md)

On Windows, the Node.js 22.23.5 and npm 10.9.9 baseline passed before implementation. Final local verification passed all 241 registered cases, including 16 additions, with zero failures, skips or cancellations. All 94 negative declaration cases passed, including nine additions. The compiled-package suite passed all 146 cases on the official Windows Node.js 22.21.0 binary. Coverage executed 138 cases and reported 98.45% lines, 95.14% branches and 98.92% functions. The emitter recorded 100% lines, 96% branches and 100% functions. The serializer wrapper recorded 100% on all three measures. The full and runtime-only online npm audits both reported zero known findings, and the 107-component CycloneDX 1.5 SBOM was reconciled with the unchanged lockfile.

The M1.04b task submission accepts the M1.04a local checkpoint and canonical output profile. The focused internal serializer review confirmed the existing admission, ordering, escaping and byte accounting behavior. The historical M1.04a execution policy blocked cleanup of its external verification directory. Independent source review and hosted verification were pending at this checkpoint. [ADR-019](16-decisions.md#adr-019--canonical-json-serialization-and-workspace-revision-identity) · [Quality matrix](15-quality-matrix.md#product-acceptance-criteria)

### M1.04b versioned workspace revisions

The complete authorized Storage loader hashes canonical manifest, service and scenario definitions and exact same-load fixture bytes after cross-file checks. It discards temporary fixture references, verifies the same root and source samples and returns an immutable snapshot with its required readonly revision. The public file serializer keeps its 5 MiB output limit. A complete load successfully hashed a 5,510,440-byte canonical definition. Its independent frame matched the production revision.

The maintained checkout and a relocated copy each produced five records over a 3,695-byte frame. Independent framing matched `42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed`. Permanent tests cover content identity, private read ownership, sanitized invariant failures, cancellation and detectable changes after hashing. [Frame and provenance](19-canonical-revision.md#revision-framing-version-1)

Local Windows verification passed 260 runtime tests including 19 additions, with zero failures, cancellations or skips. There are 106 negative declaration cases including 12 additions and two new positive revision expressions. The verified official Windows x64 Node.js 22.21.0 executable passed all 164 compiled-package tests with zero skips. Coverage executed 156 cases and reported 98.53% lines, 95.36% branches and 98.97% functions overall, and 100% in all three measures for the revision module. Full and runtime-only online npm audits each reported zero known findings. The full CycloneDX 1.5 SBOM reconciled 107 components against the unchanged lockfile.

The M1.04c task submission accepts the M1.04b local checkpoint. An external reviewer independently reconstructed the checkout digest from the five maintained JSON sources. Independent review of the complete production source and all five hosted checks were pending at this checkpoint. [ADR-019](16-decisions.md#adr-019--canonical-json-serialization-and-workspace-revision-identity)

### M1.04c deterministic workspace round-trip and local acceptance

The source review found no confirmed production defects within M1.04. Canonical serialization, revision framing, same-load ownership, the public contracts and filesystem confinement remain as recorded in ADR-019. Test-only round trips load the real checkout and a Unicode and binary64 edge-case workspace through the public API, write canonical definitions and exact fixture bytes to isolated temporary directories, and reload them. The tests verify equal semantic data and revisions, identical second serialization and independent immutable snapshots. [Round-trip and expansion evidence](19-canonical-revision.md#round-trip-and-expansion-evidence)

The aggregate expansion case accepts 26,347,050 original source bytes. Its individual canonical files fit the 5,242,880-byte file limit. With unchanged fixtures the temporary result occupies 34,877,563 bytes and is rejected by the existing 33,554,432-byte aggregate raw budget. The existing individual expansion case still loads and hashes its 5,510,440-byte definition.

Scripts-disabled clean installation and unified verification passed on Windows x64 and Debian 12 x64 under Docker/WSL2. Windows passed all 264 runtime cases and all 168 compiled-package cases on Node.js 22.21.0. Linux passed 263 of 264 runtime cases and 167 of 168 compiled-package cases. The single skip in each Linux run was the Windows junction test. All 106 negative declaration cases passed. Windows coverage exercised 160 tests and measured 98.53% lines, 95.45% branches and 98.97% functions of executed project JavaScript. The revision module measured 100% in all three categories. macOS was not executed locally.

The full and runtime-only online npm audits each reported zero known findings. The development SBOM reconciled 107 components against the unchanged lockfile. The reference checkout, four schemas, Model and Validation sources, attribution and pinned CI configuration remain intact.

Local M1.04 acceptance at this checkpoint preceded independent production source review, publication and hosted CI. M1.05 and M1.06 requirements cover per-file and aggregate preflight, preservation of original fixture bytes and revision preconditions for future writes. Q03–Q05 and Q14 retain their product acceptance requirements. [Future save and writer coordination](11-delivery.md#m105-and-m106-persistence-requirements) · [Product acceptance](15-quality-matrix.md#product-acceptance-criteria)

### M1.04 final implementation acceptance

The independent engineering source review accepted the published implementation within M1.04 scope. It found zero blocking implementation defects and required zero production corrections. The reviewer inspected published source, representative permanent tests and all five actual hosted PR job logs. The review relied on GitHub Actions for execution of the complete TypeScript build and test matrix.

The review covered the public serializer, owned JSON admission through Validation, the pure emitter, recursive UTF-16 key ordering, negative zero, exact Unicode code units and UTF-8 output measurement. It covered version 1 binary framing and checked frame lengths, two-pass measurement and incremental SHA-256, exact original fixture bytes from the same authorized load, private retention and cleanup, cross-file acceptance before hashing, and final sampled filesystem verification before immutable revision-bearing snapshot publication. It also checked the separation of candidate, compatibility, error and cancellation outcomes, public declaration contracts, architecture and import restrictions, both runtime test inventories, and the unchanged dependency graph. ADR-011 retains its accepted strict UTF-8 input and canonical output scopes. ADR-019 retains its accepted canonical profile and revision framing. [Decision register](16-decisions.md) · [Canonical profile, framing and vectors](19-canonical-revision.md)

#### Publication and CI recovery

The original reviewed commit `56392688fd1c3e79f89624f1022f378597d64c77` had tree `6ea5c618250ccb632a2d8dd4ed378a4cf47db6ef`. It was published during the GitHub Actions incident and its expected `pull_request` workflow was never created. After recovery, the sole change in PR head `bda6aa0e7f484c0ed1489c6d9bf177d2cb780768` was one trailing ASCII space in the `## Vision and differentiation` heading in `docs/01-product.md`. This changed the complete Git tree. Production source, tests, workflow and the dependency graph matched the reviewed commit, so its independent engineering review remained applicable. [GitHub incident](https://www.githubstatus.com/incidents/121bhnw0ptrb) · [CI recovery commit](https://github.com/joghyrt/api-scenario-studio/commit/bda6aa0e7f484c0ed1489c6d9bf177d2cb780768)

The recovery commit triggered the actual `pull_request` run on synthetic merge checkout `c85e43488693a8a29b98734b935546b7a1965953`. All five required checks passed on attempt 1. The maintainer squash-merged PR #7 at 2026-12-02T20:59:25Z into `f589719872108511839e3b489580c235ecaa87f7` and the remote implementation branch was deleted. The PR head, hosted PR checkout and merged commit share tree `17517def18c2d00c0654db99967c79c4db7bb4a2`. The post-merge `push` run checked out that squash commit. On attempt 1, GitHub cancelled the macOS job before assigning a hosted runner and reported constrained macOS arm64 capacity. The four other checks succeeded. Attempt 2 reran only macOS on the same commit, and the five checks finished successfully across both attempts. Main retained protection with all five checks enforced for everyone. [Implementation PR #7](https://github.com/joghyrt/api-scenario-studio/pull/7) · [Hosted PR run 46968113249](https://github.com/joghyrt/api-scenario-studio/actions/runs/46968113249) · [Post-merge attempt 1](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/attempts/1) · [Post-merge attempt 2](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/attempts/2)

#### Original hosted PR verification

| Required check | Registered | Passed | Expected skips | PR job | Post-merge job |
|---|---:|---:|---:|---|---|
| Verify (windows-2025) | 264 | 264 | 0 | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46968113249/job/143774736639) | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/job/143779535468) |
| Verify (ubuntu-24.04) | 264 | 263 | 1 | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46968113249/job/143774736727) | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/job/143779535601) |
| Verify (macos-15) | 264 | 263 | 1 | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46968113249/job/143774736758) | [Cancelled on attempt 1](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/job/143779535432). [Passed on attempt 2](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/job/143791304699) |
| Model on Node.js 22.21.0 | 168 | 167 | 1 | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46968113249/job/143774736281) | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/job/143779534998) |
| Dependency audit and development SBOM | — | — | — | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46968113249/job/143774735864) | [Passed](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/job/143779535683) |

Each primary job registered 38 foundation, 46 quality, 125 unit and 55 integration tests, for 264 unique runtime tests. The three non-Windows test jobs each skipped one junction test with the reason `Junctions are Windows-specific`. The Windows job passed that test. There were zero failures, cancellations or unexpected skips. The primary jobs passed the toolchain guards for Node.js 22.23.5 and npm 10.9.9, scripts-disabled installation, zero-warning lint, strict type checking, production build with TypeScript 6.0.3 and all three public consumer declaration checks with 106 expected negative cases. The separate minimum-runtime job exercised the built packages on Node.js 22.21.0.

All four test jobs passed the complete checkout round trip, including byte-identical fixture preservation, and both canonical expansion regressions. The durations below measure the full integration tests. No performance-related test failed. [Independently reproduced golden vectors](19-canonical-revision.md#independently-reproduced-primary-revision-vectors)

| Platform | Individual expansion, ms | Aggregate expansion, ms |
|---|---:|---:|
| Windows | 154.9538 | 1125.6231 |
| Ubuntu | 120.659081 | 597.112772 |
| macOS | 145.868708 | 1278.540583 |
| Node.js 22.21.0 on Ubuntu | 138.676809 | 616.657766 |

#### Dependency evidence

M1.04 introduced no external dependencies. The unchanged lockfile contains 104 external distributions, of which 99 are development-only and five are runtime-reachable, plus three internal workspace packages. Both hosted online npm audits reported zero known findings, and both full CycloneDX 1.5 SBOMs contained 107 components. Registry audit measures known dependency advisories at execution time. Historical attribution retains all 17 embedded meta-schema notices and the fast-uri resolution and filtered-SBOM evidence. [Attribution](../THIRD_PARTY_NOTICES.md#application-runtime) · [Historical dependency evidence](17-validation.md#historical-runtime-resolution-evidence)

| Hosted artifact | ID | ZIP bytes | SHA-256 | Expires (UTC) |
|---|---:|---:|---|---|
| [Implementation PR SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/46968113249/artifacts/15652307691) | 15652307691 | 21,664 | `ebfed5cc478306a7665d585fedc0637dc4f8c9addc340e0bb1d21c7bdedc5437` | 2026-12-09T20:52:28Z |
| [Post-merge SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089/artifacts/15654469275) | 15654469275 | 21,664 | `619c397cade19a63e7684a8b29fcfefd42982f5595c01bcb5fd2da7e6eed7fff` | 2026-12-09T20:59:51Z |

The independent reviewer verified the original PR artifact metadata and upload log. Publication verification separately downloaded the ZIP, matched its SHA-256 and reconciled all 104 external component entries against the lockfile. The post-merge artifact evidence consists of GitHub metadata and the successful audit, generation and upload log.

#### Security scope and future persistence

Portable filesystem checks sample sequentially and retain TOCTOU windows. Their guarantee covers observed discrepancies on supported local filesystems. It provides no atomic filesystem snapshot or guarantee against hostile concurrent local writers, undetectable aliases or unsupported mount forms. Canonical emission bounds constrain logical bytes, and exact process memory remains engine-dependent. The two canonical passes repeat enumeration, sorting and quoting. Cancellation is cooperative. Synchronous hashing can observe an abort only after the event loop delivers it. [Filesystem threat model](18-storage.md#filesystem-threat-model-and-supported-scope) · [Canonical bounds and ownership](19-canonical-revision.md#input-and-output-budgets)

A version 1 revision identifies content under the approved format. Filesystem authorization is separate, and structural snapshot typing cannot establish trusted provenance. Exact original fixture bytes cannot be reconstructed from their parsed JSON. The public serializer retains the 5,242,880-byte output limit and the loader retains the 33,554,432-byte aggregate raw workspace limit. The earlier temporary-resource cleanup exceptions remain part of the historical record.

At the M1.04 checkpoint, M1.05 and workspace writes were unstarted. The next tasks retained authorized writes, full proposal validation, canonical and aggregate preflight, exact fixture-byte retention, read-only compatibility, temporary-file confinement, durability and failure cleanup. M1.06 retained revision preconditions and formatting-only external edits. Multi-file transactions and recovery required separate approval. Q03–Q05 and Q14 retained their product acceptance gates. [Persistence requirements](11-delivery.md#m105-and-m106-persistence-requirements) · [Quality matrix](15-quality-matrix.md#product-acceptance-criteria)

This documentation change removes the one trailing ASCII space used to recover CI, restoring `docs/01-product.md` to the exact accepted M1.03 Git blob.

## M1.05a persistence architecture proposal

M1.05a proposed an internal single-definition replacement inside Storage. Its contract covered authorization, full proposal preflight, exact fixture bytes, same-directory staging, metadata eligibility, synchronization, failure states, cancellation, cleanup and post-save verification. Windows NTFS and Debian 12 overlayfs feasibility probes ran on the development and minimum Node.js versions. macOS feasibility was not executed locally. The NTFS supplement observed changed ACL protection and loss of an alternate data stream on replacement. [Persistence specification and evidence](20-workspace-persistence.md#20-platform-feasibility-evidence)

## M1.05b private persistence primitives

The M1.05b scope accepts ADR-020 for private single-file replacement after reconciliation with the full local M1.05a specification and experiment report. The external reviewer inspected the accepted M1.04 implementation and the submitted M1.05a architecture summary. At this checkpoint, the full updated ADR and production implementation still awaited independent review. [ADR-020](16-decisions.md#adr-020--authorized-workspace-persistence--atomic-replacement)

Storage implements a private, monotonic, revocable and single-claim write grant. The complete-load continuation produces trusted selected-byte and original-source evidence and borrows same-load fixtures for the proposed Revision v1 computation. The planner enforces stable IDs and exact path membership, rebuilds source slots on manifest reorder and preflights the full proposal. The primitive uses one same-parent exclusive stage, bounded writing and readback, file sync and confirmed close, fresh source verification and one rename dispatch. A confirmed rename retains that outcome through subsequent errors. Exact owned-stage cleanup and observation after dispatch use independent budgets. [Persistence contracts and budgets](20-workspace-persistence.md#6-private-contracts-and-future-integration)

Unknown metadata eligibility rejects before staging. Test harnesses qualify only controlled files. Public writes await M1.06 production metadata qualification or preservation, coordinated writers and conflict handling. M1.05c owns integrated private execution and complete post-write reload. Rule and step creation/removal remain necessary for Studio editing acceptance. Q03–Q05 and Q14 retain their product acceptance gates. [Remaining gates](20-workspace-persistence.md#25-decisions-at-the-private-checkpoint-and-remaining-gates)

Local test registration was 314 runtime cases, including all 264 prior cases and 50 new cases, and 106 negative compile-time cases. Windows Node.js 22.23.5 executed all 314 runtime cases. Debian 12 overlayfs on the same release executed 312, with two Windows-specific junction skips. Official Node.js 22.21.0 runs registered 217 compiled-package cases. Windows passed all 217 and Linux passed 215 with the same two skips. The Linux profile exercised actual directory synchronization. The Windows test profile reported directory synchronization as unavailable. Local macOS execution and hosted CI were pending at this checkpoint. The development SBOM reconciled 107 components against the unchanged lockfile. Full and runtime npm audits reported zero vulnerabilities in local runs on 2026-12-03.

## M1.05c integrated private save

The private save synchronously claims the genuine grant, prepares one bounded proposal and uses the existing confined stage and replacement primitives. Exact-byte equality preserves the current revision and destination identity. Formatting-only changes follow the same replacement and verification path as semantic changes. After confirmed replacement, a complete authorized reload verifies the planned Revision v1, exact selected bytes, expected new file identity and unchanged sources. The resulting immutable snapshot comes from the same complete loader and the same reads as the comparison evidence. Verification failure preserves the historical mutation outcome. Directory synchronization failure can coexist with a verified snapshot. [State machine and resource budgets](20-workspace-persistence.md#16-failure-and-cancellation-state-machine)

The internal review corrected a missing grant claim on a missing request envelope and bounded diagnostic OS error codes to 32 characters. It strengthened source comparison with birthtime and checked the selected destination sample against original ancestry and planned staged identity. Windows test teardown retries are bounded and apply only to test-owned roots. Controlled checkout copies exercised service, scenario and manifest changes against independently computed revisions. Integrated coverage includes exact 5,242,880-byte selected output and 33,554,432-byte aggregate output, one byte over each, formatting-only drift at equal revision, and unchanged fixture representation. Deterministic adapters simulate device-independent failure paths. They complement real confined opens, writes, same-parent replacement and reload on NTFS and Debian overlayfs.

Scripts-disabled installation and root verification passed on Windows and Debian 12 under Docker Desktop/WSL2. Node.js 22.23.5 and npm 10.9.9 verified 328 registered runtime tests, including the 314 previous cases and 14 additions. Windows passed all 328. Linux passed 326 with two Windows-only junction skips. The official Node.js 22.21.0 runs registered 231 compiled cases. Windows passed all 231 and Linux passed 229 with the same two expected skips. The strict public declaration suites passed 111 negative cases. Local macOS execution was unavailable.

The full and runtime-only npm audits each reported zero known findings on 2026-12-03. The full CycloneDX 1.5 SBOM reconciled all 107 components and 183 dependency edges against the unchanged lockfile. This checkpoint preceded independent source review and hosted CI. Public metadata qualification, writer ownership, stale-edit preconditions, external edits and draft preservation remain M1.06 gates. Q03–Q05 and Q14 retain their product acceptance criteria. [Activation gates](20-workspace-persistence.md#25-decisions-at-the-private-checkpoint-and-remaining-gates)

### M1.05 review corrections

I/O diagnostics capture one own data property and validate its string without coercion. Tests cover an ordinary Node.js error, missing and unsupported codes, accessors, the exact 32-character boundary and preservation of the rename outcome and stage cleanup when the code is unavailable. The private planner consumes a genuine grant before any request inspection. Integration tests exercise malformed envelopes, inherited and accessor fields, reentrant inspection, rejection of reused grants, zero filesystem mutations on rejected requests and a verified save with a fresh grant. The controlled macOS test profile configures directory synchronization as unavailable. This setting provides no operating-system-wide capability evidence. [Persistence specification](20-workspace-persistence.md)

Windows x64 passed the runtime and toolchain guards, scripts-disabled installation and root verification on Node.js 22.23.5 and npm 10.9.9. All 333 registered runtime cases and 111 negative declaration cases passed. The coverage run passed 228 tests and measured 98.38% lines, 94.17% branches and 99.32% functions across the included JavaScript. Node.js 22.21.0 passed all 236 compiled-package cases.

Debian 12 x64 under Docker Desktop/WSL2 passed the same guards, installation and root verification. It passed 331 of 333 runtime tests, 226 of 228 coverage tests and 234 of 236 compiled-package tests on Node.js 22.21.0. Both Windows-only junction cases were skipped in each run. Coverage measured 98.46% lines, 94.02% branches and 98.97% functions. Local macOS execution was unavailable.

## M1.05 independent implementation acceptance

The independent engineering reviewer accepted the complete private persistence implementation after inspecting the production source, corrective diff, permanent regressions, Git metadata and hosted job logs. Both findings are closed and zero production corrections remain. ADR-020 is accepted within the private single-definition scope. Both hosted runs passed all five required checks on attempt 1. [PR #9](https://github.com/joghyrt/api-scenario-studio/pull/9) · [Original run 47090181316](https://github.com/joghyrt/api-scenario-studio/actions/runs/47090181316) · [Corrective run 47096429209](https://github.com/joghyrt/api-scenario-studio/actions/runs/47096429209)

| Git evidence | Object |
|---|---|
| Base `main` | `0d81d7e60c996720737fb9a01cc1508c9cf4cdf5` |
| Original reviewed implementation | `2afbeb3129c9be60929c6806b9012d1c21063f8d` |
| Accepted corrective revision | `533f298e439a297a01dc7e2334b2bbbe5f603362` |
| Corrective hosted checkout | `ff70781acc01a38f092059fde2868b25e54e7068` |
| Matching corrective head and checkout tree | `6d5af3d7dcf4e96d663727bb545c2309e9ec7e42` |

| Review finding | Closure and permanent regressions |
|---|---|
| M1_05_R01 — I/O diagnostic normalization | Closed. Read a single own data property and accept bounded string codes without coercion. Three tests cover ordinary and exactly 32-character codes, unsupported values and accessors, and preservation of the rejected rename result and stage cleanup when a code is unavailable. |
| M1_05_R02 — write-grant lifecycle | Closed. Consume a genuine unused grant before inspecting the request. Two tests cover non-data request fields and reentrant reflection, refused reuse without staging and successful save with a fresh grant. |

| Corrective hosted environment | Registered | Passed | Expected skips |
|---|---:|---:|---:|
| Windows Server 2025 x64 | 333 | 333 | 0 |
| Ubuntu 24.04 x64 | 333 | 331 | 2 |
| macOS 15 arm64 | 333 | 331 | 2 |
| Minimum Node.js 22.21.0 on Ubuntu | 236 | 234 | 2 |

All five added regressions executed successfully in all four runtime jobs. The three development jobs preserved 111 negative TypeScript consumer cases each. There were zero failed tests, cancelled tests or unexpected skips. Both expected skips are Windows-only junction cases. The preceding correction record preserves the separate Windows and Debian coverage runs.

Independent Python framing reproduced the four checkout Revision v1 vectors. Each frame contains five records and 3,695 bytes, including the exact fixture bytes. The three edits were calculated separately from the original checkout. [Revision v1 framing](19-canonical-revision.md#revision-framing-version-1)

| Checkout input | SHA-256 revision |
|---|---|
| Unmodified reference | `42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed` |
| Catalog response `priceMinor` set to 1399 | `213ab2a8d2d2ca9dd32b882233a6f01719ff94f4b9227131a9f9759f01558f85` |
| First scenario request `timeoutMs` set to 2100 | `69ffaa48df6f20fa53ec995f4d4a1df47b5a55fbef7418e1a68060f4371c4956` |
| Manifest service references reversed | `38034efee5aa1e498425f50c9d34f30bb163596f2fa05d9e8da67095f90990c0` |

M1.05 added no dependencies and the lockfile is unchanged. The graph contains 104 external distributions, of which 99 are development-only and five are runtime-reachable, plus three internal workspace packages. The corrective hosted npm audit reported zero known findings. The full CycloneDX 1.5 SBOM reports 107 components. The reviewer independently confirmed the artifact metadata and upload digest. The archive contents remain outside that independent artifact check.

| Corrective artifact | ID | ZIP bytes | ZIP SHA-256 | Expires (UTC) |
|---|---:|---:|---|---|
| [Development SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/47096429209/artifacts/15713486164) | 15713486164 | 21,664 | `277697736f8ec005029936e3c57d2d18017660932926ff012ad66ded6246094d` | 2026-12-10T11:29:50Z |

The preceding evidence describes the independent review and corrective PR checkpoint. The final closure records the subsequent merge and hosted results.

## M1.05 final closure

The maintainer squash-merged PR #9 on 2026-12-03 at 11:52:35 UTC. The accepted `main` commit is `b89b06383cf3e5426c9bff8218635bb82175a968` and its tree is `a4be41ee2472b8044ee15c5844026284760237c3`, matching the final reviewed PR head. All five required Foundation CI jobs passed on attempt 1 of run `47100115100`. M1.05 is closed and ADR-020 retains its accepted private single-definition scope. Both independent review findings are closed. [PR #9](https://github.com/joghyrt/api-scenario-studio/pull/9) · [Foundation CI on main](https://github.com/joghyrt/api-scenario-studio/actions/runs/47100115100)

| Post-merge hosted environment | Registered | Passed | Expected skips |
|---|---:|---:|---:|
| Windows Server 2025 x64 | 333 | 333 | 0 |
| Ubuntu 24.04 x64 | 333 | 331 | 2 |
| macOS 15 arm64 | 333 | 331 | 2 |
| Minimum Node.js 22.21.0 on Ubuntu | 236 | 234 | 2 |

Both expected skips are Windows-only junction cases. All five review-correction regressions passed in all four runtime environments. There were zero failures, cancellations or unexpected skips. The three development jobs preserved 111 negative TypeScript consumer cases. Hosted npm audit reported zero known findings.

The CycloneDX 1.5 SBOM reports 107 components and 183 dependency graph edges. It corresponds to the unchanged lockfile with 104 external distributions, five runtime-reachable, and three internal packages. The external reviewer verified the GitHub merge metadata and matching tree, branch protection, all five actual job logs and artifact metadata. The separate local closure verified the downloaded ZIP's size, SHA-256 and ZIP integrity and reconciled its components and graph with the lockfile. [Post-merge development SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/47100115100/artifacts/15713899432)

| Artifact ID | ZIP bytes | ZIP SHA-256 | Expires (UTC) |
|---:|---:|---|---|
| 15713899432 | 21,664 | `139b12f2acdd7e1e516aba5334cfea45948397163523f1776d38442929d2fbc5` | 2026-12-10T11:52:49Z |

The public Storage interface remains read-only. Production metadata qualification or preservation, revision and exact target source preconditions, writer coordination and draft preservation remain M1.06 gates. Q03, Q04, Q05 and Q14 retain their product acceptance criteria. [Persistence limits and activation gates](20-workspace-persistence.md#25-decisions-at-the-private-checkpoint-and-remaining-gates)

## M1.06a architecture review checkpoint

M1.06a proposed a bounded editor-opening base, mandatory revision and selected bytes, draft reconciliation and a Storage-owned local FIFO plus an exclusive workspace marker. Windows NTFS and Debian overlayfs probes exercised contention, aliases, interruption and stage metadata loss. Local macOS execution was unavailable. The production metadata assessment identified a Linux investigation candidate. The reviewer subsequently accepted the architecture within the reviewed scope and authorized private M1.06b. [ADR-021](16-decisions.md#adr-021--revision-preconditions--workspace-writer-coordination) · [Architecture and experiment evidence](21-revision-coordination.md)

## M1.06b private editor and revision preconditions

Storage now issues the session-bound opening base from the accepted opening load and requires it together with the expected revision on each private editor save. The independent single-use grant authorizes the captured draft generation. Verified no-change and verified replacement can renew the base on acknowledgement. Later edits remain dirty pending explicit review. Conflicts and uncertain outcomes preserve draft text and retain historical receipts separately from refresh observations. [Private contract and precedence](21-revision-coordination.md#20-m106b-private-implementation)

The 333 baseline runtime cases and 111 negative consumer type cases remain. The 31 new private regressions run through the existing Storage acceptance entry point, including on Node.js 22.21.0. Local Windows passed all 364 runtime cases. Debian 12 on Docker Desktop passed 362 of 364, with two Windows junction skips. The minimum runtime suite registered 267 cases. Windows passed all 267 and Linux passed 265 with the same two skips. Both development runs used Node.js 22.23.5, npm 10.9.9 and TypeScript 6.0.3. ESLint reported zero errors and warnings. Windows coverage was 97.81% lines, 93.53% branches and 98.86% functions. Linux coverage was 97.88%, 93.40% and 98.58%, respectively. Local macOS and new hosted verification were unavailable at this checkpoint.

Public Storage remains read-only. M1.06c writer ownership and interruption handling, the interrupted-operation recovery path, production metadata qualification under the reserved ADR-022, and separate activation approval remain open. Q03, Q04, Q05 and Q14 retain their product acceptance criteria.

## M1.06c private writer coordination and interruption

The private editor save now consumes one prequeue consent and issues its separate grant under verified marker ownership. A bounded FIFO coordinates same-root capabilities within the process. The fixed exclusive marker protects the complete persistence attempt, from fresh acquisition through post-write classification and cleanup. An interrupted or uncertain marker is preserved. Real Node subprocess tests exercise contention, explicit stale retry, orderly exit and restart against a retained marker and stage. [Private coordination contract and proposed offline reconciliation](21-revision-coordination.md#21-m106c-private-coordinator-checkpoint)

The M1.06b Windows baseline passed 364 runtime cases. M1.06c adds 28 cases for a total of 392. Windows passed all 392 and Debian 12 passed 390 with the two existing Windows junction skips. Both used Node.js 22.23.5, npm 10.9.9 and TypeScript 6.0.3. All 111 negative consumer cases compile and ESLint reports zero errors and warnings. Windows coverage was 97.88% lines, 92.64% branches and 98.26% functions. Linux coverage was 97.95%, 92.45% and 98.01%, respectively. The compiled suite on Node.js 22.21.0 passed 295 of 295 on Windows and 293 of 295 on Linux with the same two skips. The subprocess cases use actual compiled Storage, NTFS and Debian overlayfs on disposable copies and passed on both Node.js versions. The Windows marker profile records directory sync as unavailable. Local macOS and new hosted verification remain pending.

Production metadata qualification, the separately reviewed interrupted-operation recovery procedure and public activation remain pending. ADR-022 is reserved. Managed ext4 remains an investigation candidate. Q03, Q04, Q05 and Q14 retain their product acceptance criteria.

### M1.06c.1 lifecycle corrections

The M1.06a–c publication review stopped before staging after reproducing two defects against compiled Storage. A cancellation during marker release was omitted from the receipt, and repeated shutdown calls started a new reporting timer for the same drain. The unpublished publication checkpoint remains historical evidence.

- **M1.06-R01** The manager samples post-dispatch cancellation after ownership release settles and publishes the same frozen receipt it returns. The persistence result still supplies the historical outcome and verification evidence. Manager state is published while ownership is held, and the final receipt records release separately.
- **M1.06-R02** The first close establishes a shared observation and a single monotonic deadline. Repeated calls use that observation while draining and receive `pending` once the original deadline elapses. Ownership and active work remain tracked until mandatory cleanup settles, after which close returns the final outcome.

Local verification passed 398 of 398 runtime cases on Windows and 396 of 398 on Debian 12, with the two existing junction skips on Linux. The compiled suite on Node.js 22.21.0 passed 301 of 301 on Windows and 299 of 301 on Linux with the same skips. Both real cross-process cases passed in all four runs. Six new cases run through the existing Storage acceptance suite. The 111 negative consumer type cases remain, and ESLint reported zero errors and warnings. Windows coverage was 97.86% lines, 92.60% branches and 98.76% functions. Linux coverage was 97.96%, 92.73% and 98.51% respectively.

The corrections are private and leave publication, production metadata qualification and recovery approval as separate gates. [Corrected lifecycle contract](21-revision-coordination.md#21-m106c-private-coordinator-checkpoint)

### M1.06a-c.1 independent private acceptance

The independent reviewer accepted the private production changes, editor and writer regressions, ADR-021 and architecture enforcement in PR #10 at `63f6230436b6bdf600c8b9297a481ec4432d0eb7`. M1.06-R01 and M1.06-R02 are closed. The accepted private scope has no remaining blocking corrections from that review. The previous publication stop and its evidence remain historical. At this checkpoint the PR was a draft and `main` was at `b89b06383cf3e5426c9bff8218635bb82175a968`. [PR #10](https://github.com/joghyrt/api-scenario-studio/pull/10)

The reviewer independently checked the five actual job logs from Foundation CI run 47133314406, attempt 1, and confirmed the tested checkout `bfa4ab7e1b14b564b3ef15b204f8fb5c2224b71e` and matching published tree `f8108dcc1c35723b9024fc4fed7476b261928325`. Windows Server 2025 passed 398 of 398, Ubuntu 24.04 and macOS 15 ARM64 each passed 396 of 398, and the Node.js 22.21.0 suite passed 299 of 301. Each non-Windows suite skipped only the two Windows junction tests. All six correction regressions and both real cross-process scenarios passed across the four runtime environments. The primary three jobs ran the public declaration suites, maintaining the 111 negative consumer cases. [Hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47133314406)

Hosted npm audit reported zero known findings. CycloneDX 1.5 contained 107 components and 183 dependency edges. GitHub artifact 15738806140 was 21,664 bytes with SHA-256 `f164919c295ffef4e40379be3760e824cf2e128cadfe72aa0d8d15d72a1575f0` and expiration 2026-12-10T15:00:43Z. The independent reviewer confirmed upload metadata and digest. The earlier local publication report separately recorded the downloaded archive size, SHA-256, CRC and graph checks. [SBOM artifact](https://github.com/joghyrt/api-scenario-studio/actions/runs/47133314406/artifacts/15738806140)

### M1.06 private merge and product-first review

GitHub reports that PR #10 was squash-merged on 2026-12-03 as `9d32d7c669b32e86d0a704108d39147b2a32ebf1`, with the reviewed tree unchanged. The five job summaries in the post-merge Foundation run report success. Local review on the published head used the installed Windows Node.js 22.23.5 and npm 10.9.9 baseline. Both guards and `npm run verify` passed. No toolchain or dependency installation, local cross-platform reruns, or native experiments were needed for this Markdown review. [Post-merge CI](https://github.com/joghyrt/api-scenario-studio/actions/runs/47142399283) · [MVP proposal](23-product-first-mvp.md)

### M1 combined Storage acceptance

The public API uses the production marker and stage policy on a copy of the checkout example. The suite verifies a changed Catalog response, canonical reload and revision, unrelated file bytes, invalid edits, logical and byte-level conflicts, no-op identity, concurrent cooperating processes and read-only access after interruption. Native and managed filesystem qualification was withdrawn for v0.1. [Save demonstration](../README.md#try-a-real-workspace-save) · [Public editing outcomes](20-workspace-persistence.md#public-editing-in-v01)

Local Windows verification used Node.js 22.23.5 and npm 10.9.9. The guards, lint, typecheck, build, 403 runtime cases and public declaration checks passed. The one expected skip was the POSIX permission regression. The supported Linux, macOS and minimum-runtime results are reported by the implementation PR's Foundation CI.

### M1.06d.1 metadata architecture proposal

ADR-022 proposed a first-party platform adapter for qualifying ordinary local Git workspaces on Windows, Linux and macOS, with a possible separately approved managed-profile fallback. Controlled NTFS, overlayfs and ext4-volume probes demonstrated metadata loss under plain replacement despite exact content. No production profile is qualified. Local macOS experiments were unavailable. Hosted macOS enabled directory sync for the controlled marker profile, and the subprocess replacement profile classified definition-parent sync as unavailable. Public Storage remains read-only. Native work is stopped for v0.1. Q03, Q04, Q05 and Q14 retain their product acceptance criteria. [Historical contract and feasibility evidence](22-filesystem-metadata.md) · [Portable save proposal](23-product-first-mvp.md#proposed-portable-save-contract)

## M4.2a local checkpoint

The Control server accepts explicit editing activation on first editor acquisition. Definitions use deterministic revision-tagged responses, and editors carry exact opening text. Current and retiring snapshot ownership keeps listeners and probes on their admitted versions. A verified save publishes the same acknowledged Storage snapshot. One bounded upload and one Storage acquisition can be active per launcher, with receipt lookup available for admitted save attempts. In-process launchers have separate editor managers and share Storage's existing physical-root writer registry. [Accepted contract and limits](25-m42-architecture-proposal.md#e-proposed-control-api-contracts)

Windows x64 verification on Node.js 22.21.0 and npm 10.9.4 passed 511 tests, with one POSIX-only skip, zero lint warnings and passing declaration checks. The Control tests used disposable copies for selected-byte and revision drift, invalid draft diagnostics, unchanged and formatting-only saves, signed zero, null and Unicode preservation, byte-stable strong ETags, pinned probes, removal followed by owned Stop, and refusal to publish a third snapshot. Socket tests exercised 1 MiB ingress, canonical output at the cap and one byte over, fatal UTF-8, interrupted upload release and the five-second ingress bound.

## M4.2b local checkpoint

The Control registry admits the saved revision to the shared runner and retains the client request ID. Repeat and cancellation join owned records within the session. Result detail includes the allowlisted decisions, first failures, configured operation counts, capture batch status and Profile 1 identity. The checkout Control run returned 200, 503 and 200 with four passing assertions. The typed replay reference matched across independent Control invocations and exact repeat.

The synthetic 200-step projection with 64-character IDs, first failures and bounded template metadata measured 144,992 bytes of mandatory output and 177,742 bytes with indexed outcomes. A dedicated Windows x64 process reported peak RSS of 147,776 KiB with 8,388,636 fixture bytes per snapshot, a leased retiring snapshot, a transient confined acquisition and four active runs. The RSS includes the process, temporary acquisitions and the active runtime contexts. Exact retained bytes are accounted separately.

## M4.2c local checkpoint

Studio opens an existing definition after explicit local-folder activation. Native controls edit service names, rules, scenarios and steps. Range-based edits start from the exact Storage opening text and leave unrelated JSON values intact. The browser keeps one memory-only draft, names the verified workspace and listener revisions, and supports validation, conflict review, receipt reconciliation and explicit discard. The browser suite verifies signed zero, null, Unicode code units, repeated header and query order, untouched extensions and a template AST through a real save. It also exercises duplicate-key diagnostics, retained drafts, keyboard reorder, both themes, three viewport sizes and 200% zoom.

## M4.2d local checkpoint

The Studio browser accepts saved-revision runs, cancellation across navigation, terminal result inspection and exact repeat. During a dropped Start response, a lookup reconciles the admitted request without submitting another Start. Comparison uses the complete Profile 1 identity and aggregate fingerprint, and distinguishes incompatible, observational and withheld detail.

The disposable checkout browser journey starts Catalog and Payments, verifies real loopback requests, edits and validates Catalog's response, saves through Storage, checks untouched source and fixture bytes and verifies the pinned listener through an explicit restart. Studio and the compiled CLI agree on the saved scenario's HTTP 200, 503 and 200, four passing assertions and eligible fingerprint. The typed replay reference is `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`. Browser tests exercise revision mismatch, actual history eviction, cancellation, stale drafts and recovery after lost responses. Editor and Runs screenshots cover 1440 × 900, 1024 × 768 and 390 × 844 in light and dark themes. Keyboard interaction and 200% zoom are exercised separately. [Draft PR and hosted results](https://github.com/joghyrt/api-scenario-studio/pull/19/checks)

The Windows full and runtime npm audits reported zero findings. Verification of the installed development SBOM counted 174 components and 289 edges. The lockfile and dependency declarations match the PR #18 baseline, including Fastify 5.12.8 and the fast-json-stringify 7.3.11 override.

## M4.2 independent review corrections

The independent review of `cdf36bf04e5f935768c6169ce83742c79c515d67` requested five functional corrections and accepted the ADR-026 architecture, Storage integration, resource limits and visual direction. The reviewed implementation passed all five hosted jobs. The reviewer independently checked the screenshot archive digest and its 18 image dimensions. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47837787282)

M42-R01 through M42-R05 are addressed in the correction set. The Control suite exercises uncertain replacement, sticky root reauthorization, stale admission and verified refresh with an active writer restriction. Browser regressions exercise unfinished input, destructive and dirty-draft confirmations, exact reopening after external edits, read supersession across Start and Cancel, and keyboard navigation from safe diagnostics. The saved checkout and typed replay journeys continue to use disposable workspaces. [Review dispositions](25-m42-architecture-proposal.md#independent-functional-review-corrections) · [Regression matrix](15-quality-matrix.md#m42-editing-and-execution-evidence)

The Windows x64 200-step qualification measured 144,992 bytes of mandatory output and 177,742 bytes with indexed outcomes. The dedicated overlap run peaked at 149,560 KiB RSS with 8,388,636 fixture bytes per snapshot, one retiring lease, a transient acquisition and four active runs. The disposable checkout test matched Studio and compiled CLI on revision `8e565ff855243aaccd806972664dfd9f6ad52c599de6aeb661fc3d649d75c228`, HTTP 200, 503 and 200, four passing assertions and Profile 1 fingerprint `298d7599ecf295e18ae62ca0882809aa6d72965acbd3105b29d7fa18357ca5c6`. The maintained typed replay reference is unchanged.

The correction set preserves the lockfile, manifests, schema files, reference workspaces and five hosted jobs. The verified development SBOM contains 174 distinct components and 289 edges. Full and runtime audits reported zero findings, and the isolated production-only install passed the guarded Studio launcher, compiled CLI and local HTTP smoke checks. Browser evidence includes editor validation and conflict review in both themes and all three existing viewports. [Draft PR hosted checks](https://github.com/joghyrt/api-scenario-studio/pull/19/checks)

The first corrective head exposed a test-isolation problem on hosted Linux. The fault test released a physical directory while its recovery entry was still registered for the process. The regression keeps the quarantined directory allocated until suite teardown, so later disposable copies cannot acquire that identity. [First corrective workflow](https://github.com/joghyrt/api-scenario-studio/actions/runs/47847407887)

## M4.2 final independent acceptance

The independent source, architecture and UI review returned **APPROVE** at `812e2680abba49147cd573c4b1cf10ec6427c79c`, based on main `876dc68e104c38a140c3932446a936d5834d105c`. It accepted ADR-026 implementation and M4.2a through M4.2d. All five functional findings are closed, with no remaining blocking findings. [PR #19](https://github.com/joghyrt/api-scenario-studio/pull/19) · [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47848425586)

| Finding | Accepted correction |
|---|---|
| M42-R01 | Verified workspace freshness and independent write recovery |
| M42-R02 | Lossless intermediate input and destructive-change confirmation |
| M42-R03 | Exact reopened-base review and explicit conflict resolution |
| M42-R04 | Mutation-aware polling and admission reconciliation |
| M42-R05 | Actionable field diagnostics and accessible focus |

### Independently confirmed hosted verification

All five required checks passed on attempt 1. Each platform passed 17 guarded Control cases and 12 browser cases. Both dependency audits reported zero known findings. The hosted Ubuntu SBOM recorded 175 components and 290 dependency edges. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47848425586)

| Check | Passed | Platform-specific skips |
|---|---:|---:|
| Windows | 519 | 1 |
| Ubuntu | 518 | 2 |
| macOS | 518 | 2 |
| Minimum runtime | 412 compiled cases | 2 |
| Minimum-runtime loader guard | 6 | 0 |

### Local Windows evidence and execution contracts

The local coverage run passed 387 cases for the selected compiled Model, Validation, Storage, Mock Runtime and Control Server packages. Coverage was 96.18% lines, 89.57% branches and 97.51% functions.

Workspace schema, result format, execution semantics and replay profile all remain at version 1. The maintained typed replay reference is `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`. Studio and the compiled CLI agreed on the disposable saved checkout revision `8e565ff855243aaccd806972664dfd9f6ad52c599de6aeb661fc3d649d75c228`, fingerprint `298d7599ecf295e18ae62ca0882809aa6d72965acbd3105b29d7fa18357ca5c6`, HTTP 200, 503 and 200, and four passing assertions. Current and retiring snapshot ownership, exact-draft write authorization, safe result projection and the existing Runtime and Control limits remain in force. [ADR-026](16-decisions.md#adr-026--studio-editing-snapshot-ownership-and-run-results)

The 200-step result qualification measured 144,992 mandatory bytes and 177,742 retained bytes. The overlap workload used 8,388,636 fixture bytes per snapshot. Peak RSS for the whole test process was 149,560 KiB in the dedicated local Windows run. The highest observed hosted peak was 238,828 KiB. These observations establish no maximum application memory guarantee.

### Independent UI acceptance

The independent reviewer downloaded the final archive, verified SHA-256 `8b61461d61295b1920a5e66bbc8f96f90e018aed2947b1b88d033ffa83868855` and inspected all 30 PNGs. The accepted visual implementation covers the service inspector, definition editor, validation diagnostics, conflict review and run results in light and dark themes at 1440 × 900, 1024 × 768 and 390 × 844. Screenshots and automated browser tests provide scoped evidence. Complete WCAG conformance remains unassessed. [Reviewed screenshot archive](https://github.com/joghyrt/api-scenario-studio/actions/runs/47848425586/artifacts/16070854409)

Existing definition and child IDs remain fixed. Optional properties without dedicated removal controls can be removed through Exact draft JSON. Run history is session-only. Exact repeat requires the current verified revision. Retained writer ownership evidence still requires manual recovery. M4.3 retains richer structured authoring and presentation. [Manual writer recovery](21-revision-coordination.md#manual-recovery-for-v01)

## M4.1 local checkpoint

The local changes are on `feat/m4-01-studio-shell` for independent review. The verified source increment covers the formatter and the protected Control API. The Vite/Lightning CSS gate blocks the React shell and associated browser acceptance. [Dependency review and advisory disposition](24-m41-dependency-review.md) · [ADR-023](16-decisions.md#adr-023--studio-control-boundary)

### Deferred M0.04 formatting criteria

| Criterion | Local result and evidence |
|---|---|
| 06 | Pass. Installed exact ESLint Stylistic 6.0.1 through the root lockfile with scripts disabled. Verified declared engine and peer compatibility, inspected its two bundled versions and preserved both MIT notices. |
| 32 | Pass. The scope and layout rules live in `eslint.format.config.mjs` and the read-only command is part of `verify`. |
| 33 | Pass. The regression detects and corrects JS, TS and TSX in the Studio/Control source and corresponding integration and browser-test paths. Current Control Server source and tests pass the actual command. |
| 34 | Pass. The read-only command exited zero on the working baseline. The regression applies the fix twice and compares the resulting bytes. |
| 35 | Pass. The negative fixture exits one and reports JSX-quote and line-ending violations without writing files. `format` corrects them, and the next check passes. |
| 36 | Pass. A formatted fixture passes the ordinary ESLint configuration. Full zero-warning lint and type checking also pass. |
| 37 | Pass. The regression preserves byte-identical lockfile, generated source, declaration and build artifacts, design references, CSS, JSON, Markdown and unrelated source files. |

These are Windows x64 execution results. Linux and macOS formatter regressions remain pending hosted verification.

### Product and verification criteria

| Criterion | Local result |
|---|---|
| Real workspace and shared runtime | Pass for Control API. The synthetic checkout loads through Storage and Validation. Its Catalog listener serves the real product, the journal contains its matched rule and correlation ID, and shutdown releases both ports. |
| Loopback and Host, Origin, session and CSRF protections | Pass on real HTTP. Tests also cover replay, wrong or absent credentials, a different port's browser origin, body limits, no CORS exposure and static workspace-file denial. |
| Loading, empty and error states | The API returns a valid empty workspace and bounded diagnostics for invalid input. Browser states remain blocked at the frontend gate. |
| Studio navigation, real services/endpoints/rules, desktop/tablet/mobile, themes, keyboard and long values | Blocked at the frontend dependency gate. |
| Runtime external requests and Playwright acceptance | The Control module uses local filesystem APIs and loopback listeners. Browser launch, viewport and network assertions, screenshots and `test:e2e` await the frontend. Invoking `npm run test:e2e` returns the missing-script diagnostic at this checkpoint. |
| Clean installation | Both development guards, `npm ci --ignore-scripts --no-audit` and `npm ls --all` passed from the root with Node.js 22.23.5 and npm 10.9.9. The lockfile SHA-256 stayed unchanged. A source-only copy also passed clean installation, formatting, lint before its first build, build and the four Control tests. |
| `npm run verify` and `npm run format:check` | Pass on Windows x64. There are 430 passing Node cases, one existing POSIX-only case skipped, zero failures, and the declaration consumer suites pass. |
| Minimum Node.js | The official Windows x64 Node.js 22.21.0 ZIP matched the release's published SHA-256. The guard and the compiled suite passed 331 cases with one existing POSIX-only skip and no failures. |
| Dependency audit and SBOM | Both online npm audits exited zero with zero known findings for the installed graph. The verified CycloneDX 1.5 SBOM has 153 unique components and 260 dependency edges after folding repeated references for identical npm distributions. It passes the upstream JSON Schema check and verifies all installed external lockfile paths and checksums. The isolated candidate includes additional embedded matches documented separately. |
| Git whitespace | `git diff --check` passed. A separate trailing-whitespace check passed for new files. |
| CI and independent review | The five existing job names and the 22.21.0 floor remain configured. The minimum-version job exercises the Control tests. Hosted runs and independent review are pending. |

The read-only Control API pins the loaded revision for the process, holds one session per launch, and requires restart after a workspace change. Payments reports the shared runtime's unsupported stateful behavior. Scenario execution, state transitions, editing and OpenAPI import retain their later milestone scope. [API contract](14-api-cli.md#m41-local-control-checkpoint)

### M4.1 PostCSS qualification follow-up

The maintainer approved the PostCSS transformer and disabled CSS minification. The exact Servo exceptions remain on review, and the branch lockfile SHA-256 stayed `57cac850396c169110a893550730cad9525647976b562992b40a4e5d3b9dd604`. The workspace keeps the verified formatter and Control Server implementation. [Exact Servo provenance](24-m41-dependency-review.md#exact-servo-exceptions-for-review)

| Acceptance area | Follow-up result |
|---|---|
| Fail-closed guard | Six test cases pass on Windows x64, covering permitted dependencies, ESM, CommonJS, native loading, workers and child processes. Node.js 22.21.0 runs the same controls. |
| Candidate Vite | Windows and Linux pass the positive controls against installed JS and native entries, resolved config and dev asset requests, CSS imports, real CSS HMR and production build. No denied load was observed during those ordinary workflows. |
| Runtime distribution | A staged Windows install of the currently compiled Control Server with `--omit=dev --ignore-scripts` started safely under the guard with the synthetic checkout. The staging scan found no native addons or Vite, Rolldown, Lightning CSS, Playwright, ESLint or TypeScript packages. The future Studio distribution remains pending. |
| Native inventory and advisories | Reviewed tagged Rolldown/Oxc registry sources and Windows addon identifiers. Recorded the Git fork boundary and the known Lightning CSS and Playwright matches. The native Lightning CSS advisory remains a development-graph residual risk. |
| Local verification | Clean installation, `verify`, formatting, lint and whitespace checks passed. The Windows development suite passed 436 test cases with one existing POSIX skip. The minimum runtime passed 337 cases with the same skip. Both npm audits returned zero findings for the branch graph. The 153-component SBOM passed dependency, integrity and CycloneDX schema checks. |
| Cross-platform and browser | macOS candidate execution, React Studio, `test:e2e`, Chromium preparation, viewport and accessibility checks, screenshots and hosted CI remain open. |
| Independent review | The current CI matrix adds a guarded Control API run within the existing platform jobs. Five check names remain preserved. The frontend dependency decision and independent review remain open. |

### M4.1c Studio Shell

The maintainer approved the exact Servo exceptions and the guarded frontend graph. `studio ui` opens one validated workspace, prints a one-time link and serves the production React bundle through the trusted Control API. The browser keeps an in-memory session. The application exposes overview and services navigation, endpoints and rule definitions, mock lifecycle, and a request inspector with runtime evidence. [ADR-023](16-decisions.md#adr-023--studio-control-boundary) · [Dependency gate and residual risks](24-m41-dependency-review.md)

| Criterion | Acceptance evidence |
|---|---|
| Workspace, navigation and rules | Browser opens synthetic Checkout, navigates to Catalog and shows its actual literal endpoint and rule. Storage and Validation remain the source of accepted definitions. |
| Real HTTP and diagnostics | A CSRF-protected probe sends a GET to the owned mock port, returns HTTP 200 and Synthetic notebook, and shows the shared journal's product-found selection and correlation ID. A local connection fails after Stop. |
| Layout and interaction | Six Chromium captures at 1440×900, 1024×768 and 390×844, in light and dark. Tests check keyboard-only operation and visible focus, 200% CSS zoom, reduced motion and long workspace names without page overflow. |
| Loading, empty, error and disconnected | Browser tests hold a real workspace response briefly, open an empty valid and an invalid synthetic workspace, and visit without a launch fragment. |
| Browser isolation | Test asserts a route-contained loopback origin, zero external requests and console errors in the Catalog journey, no cookies or web-storage credentials, and no credentials in request URLs, Referer or rendered markup. |
| Guard and native acceptance | The production build and browser test run through the guard. The real Studio Vite dev server transforms TSX, imports design tokens and emits a CSS HMR event under guard. Positive loader controls use installed JS and native entrypoints. |
| M3 and later features | Scenario counts come from the workspace. Scenario execution, state transitions, OpenAPI and editing are outside the shell scope. |
| Independent review | The Studio shell entered independent review as a draft. The five existing CI check names retain baseline and minimum-runtime coverage. [Final review outcome](#m41-final-independent-acceptance) |

On Windows x64, the final lockfile passed guarded clean installation, `verify` (436 passed, one existing POSIX skip), the two Chromium browser tests, formatting and the real Vite workflow. Node.js 22.21.0 passed 337 compiled and loader-control cases with one POSIX skip. Runtime-only staging with `--omit=dev --ignore-scripts` served the actual bundled HTML, JavaScript, CSS and notices with no native addon or frontend build/test package installed. Full and runtime audit both exited zero. The verified 174-component CycloneDX SBOM passed upstream schema and lockfile integrity checks. [Supply-chain evidence](24-m41-dependency-review.md#installed-graph)

The initial hosted run passed the supply-chain and minimum-runtime jobs. The three platform jobs exposed a missing Studio TypeScript project reference during clean-source lint. Studio now references the Control Server project explicitly, and the isolated HMR fixture copies the referenced configurations. Lint passed in a new Windows checkout copy before any declarations or build outputs existed. [Initial hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47406879288)

### M4.1 review follow-up

The independent review of `8808ec25620b8d049315faa9d494e4b66019b588` requested changes. All five required checks passed on that baseline. The macOS 15 ARM64 job executed the guarded Vite CSS and HMR workflow, provisioned Chrome Headless Shell and passed browser acceptance. Ubuntu and Windows passed the same browser and Vite steps. These results belong to the baseline before the review fixes. [Hosted baseline](https://github.com/joghyrt/api-scenario-studio/actions/runs/47407281235)

| Follow-up | Windows x64 result |
|---|---|
| Clean install and project verification | Both guards passed with Node.js 22.23.5 and npm 10.9.9. `npm ci --ignore-scripts --no-audit` succeeded. `npm run verify` passed 440 tests, with one POSIX-only skip, and compiled the public consumer fixtures. |
| Formatting and loader guard | Standalone `format:check`, six Lightning CSS loader regressions, Studio Vite CSS and HMR, and the installed JS entry and native addon controls passed. |
| Minimum runtime | Node.js 22.21.0 passed 341 tests, including all six loader guard cases. The POSIX-only save test was skipped on Windows. The existing hosted minimum-runtime job now runs the same loader regression file. |
| Browser execution | All five E2E cases passed using Chrome Headless Shell 159.0.8154.6. The Selenium override was rejected before the IPv4 sentinel accepted a socket. Browser checks cover redacted previews, request journal correlation, listener transitions across navigation, stale responses, automatic and explicit retry, license navigation and session status. |
| Audit and SBOM | Full and runtime-only npm audits each exited zero with zero findings. The development SBOM passed lockfile integrity and the CycloneDX 1.5 structural schema check with 174 components and 289 edges. The embedded Chromium and Lightning CSS findings have separate dispositions. |
| Production distribution | An isolated `npm ci --omit=dev --ignore-scripts --no-audit` install had no native addon or frontend build/test package. Its guarded CLI served the bundled HTML, JavaScript, CSS and MIT notices, opened checkout, and exercised Catalog start, probe, journal and stop over loopback. |
| Screenshots | The existing Ubuntu verify job uploads six PNGs from the maintained synthetic checkout under `studio-screenshots`. The capture test checks credential absence in markup, path absence in rendered text and a PNG chunk allowlist. The artifact includes the six explicit image filenames. |

The review fixes passed all five hosted checks at `be75141ea440cd16660fe8a31ef882402072c91c`. Guarded Vite, Chrome Headless Shell and the browser regressions ran on Ubuntu x64, Windows x64 and macOS 15 ARM64. The Ubuntu minimum-runtime job executed all six loader guard cases on Node.js 22.21.0. GitHub retained the verified development SBOM and the six-image synthetic screenshots archive. The downloaded screenshots archive matched the published SHA-256 digest and contained exactly the six expected PNGs. Repeat independent review was still pending at this checkpoint. [Hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47423394909) · [macOS ARM64 job](https://github.com/joghyrt/api-scenario-studio/actions/runs/47423394909/job/145357511511) · [Screenshots artifact](https://github.com/joghyrt/api-scenario-studio/actions/runs/47423394909/artifacts/15889671782) · [Browser provenance and dependency disposition](24-m41-dependency-review.md#chrome-headless-shell-provenance-and-risk)

### M4.1 final independent acceptance

On 2026-12-05 the maintainer recorded the repeat independent source review of PR #14 at `88298bce313fd7d8d6ce6607c26217b76b354396`. The technical review result was **APPROVE**. The reviewer accepted M41-R01–M41-R08 and found no new blockers. The review covered the diff since the previous review, the local Chromium launcher, response preview redaction, listener lifecycle, polling, action ownership and race handling, regression tests, the updated ADR, the security specification and the dependency review. [PR #14](https://github.com/joghyrt/api-scenario-studio/pull/14) · [ADR-023](16-decisions.md#adr-023--studio-control-boundary)

All five required checks passed on that exact head. The reviewer verified all five E2E cases on Windows x64, Ubuntu x64 and macOS 15 ARM64, and all six loader guard regressions on Node.js 22.21.0. The independent review downloaded the screenshots ZIP, verified SHA-256 `ce8751250a328d0fbe4a6da3e9785e236efbe1821073cb9cd3ea8983f896767e`, and inspected the dimensions and visual content of all six PNGs. The light and dark captures use 1440×900, 1024×768 and 390×844 viewports. [Hosted run on the reviewed head](https://github.com/joghyrt/api-scenario-studio/actions/runs/47423915505) · [Reviewed screenshots artifact](https://github.com/joghyrt/api-scenario-studio/actions/runs/47423915505/artifacts/15889907463)

The maintainer reconfirmed the exact license exceptions and guarded Lightning CSS restrictions. The residual-risk approval for Playwright Core 1.65.2 and Chrome Headless Shell 159.0.8154.6 applies exclusively to the current local and hosted test workflows with trusted synthetic fixtures. Vulnerabilities remain **unresolved with compensating controls**. Production distribution, untrusted content, remote browser connections and future dependency versions require separate review and approval. The remaining M4 tasks and release-level quality criteria retain their existing gates. [Dependency evidence](24-m41-dependency-review.md) · [Product quality criteria](15-quality-matrix.md#product-acceptance-criteria)

Open follow-up tasks:

- Replace Lightning CSS with a reviewed fixed version and requalify the build and license scope.
- Update Playwright and Chromium after a separate dependency review.
- Evaluate enabling the Chromium sandbox on the supported test platforms.
- Add automated integrity verification for provisioned browser binaries.
- Reassess the documented residual risks before M6.

## Open decisions and specification gaps

See [architecture decisions](16-decisions.md) for the full ADR register, proposed stack and open decisions. Review the following points before implementing the affected behavior.

| Area | Finding |
|---|---|
| Run isolation | The [product spec](01-product.md) mentions separate listeners or explicit context IDs. The [engine spec](05-mock-engine.md) treats context headers as a possible extension, and the [runner](06-scenario-runner.md) and [security spec](10-security.md) assume run-owned listeners. Confirm the release boundary and allocation behavior when concurrency reaches listener limits. |
| Report scope and replay | The [product spec](01-product.md) calls for accessible static reports, the [runner spec](06-scenario-runner.md) defers static HTML, and the [quality matrix](15-quality-matrix.md) includes HTML escaping in a P0 check. Confirm the 0.1 export gate. Exact replay can use a saved revision when available, while snapshot archives are planned for 0.2. Define what retains or resolves revisions in 0.1. |
| Runner and mock semantics | The [runner spec](06-scenario-runner.md) requires distinct timeouts but omits a timeout status from the run state list. Define the terminal status or error code and its CLI/JUnit mapping. The [engine spec](05-mock-engine.md) lists controlled connection close for v1, while the [workspace spec](04-workspace-format.md) gives no configuration field for it. |
| Schema validation | The [product](01-product.md) and [contract](07-contracts.md) specs defer request/response schema validation to 0.2, while the [runner spec](06-scenario-runner.md) lists schema assertions when available. Specify which schema assertions 0.1 supports, if any. |
| Control API and import safety | Select the session bootstrap and CSRF flow, define whether health checks need a session, and specify how the browser supplies a local file for import. Finalize path confinement, bounded local reference handling and the recoverable multi-file commit before enabling import writes. Define how the runner enforces the run-owned loopback boundary across redirects. See the [security](10-security.md), [architecture](03-architecture.md) and [control API](14-api-cli.md) specs. |
| Licensing and release | Confirm provenance, publication authorization, copyright and NOTICE entries, DCO adoption, and dependency and font asset licenses before publication or release as applicable. GitHub private vulnerability reporting is enabled and documented in the [security policy](../SECURITY.md). |

Future package versions, browser provisioning and cross-platform execution checks remain open. No blueprint requirement calls for another Node.js major.

## M0.01 changes and verification

- Read the 24 blueprint files, copied 23 specifications and design references, and created this tracker. The blueprint snapshot remains read-only. Publication requires maintainer review.
- Recorded the approved runtime in ADR-001 and aligned the README, engineering instructions, contribution guide, architecture, delivery and quality criteria. ADR-002 through ADR-012 remain proposed.
- Corrected the stale `../LICENSE.proposed` reference in [the licensing policy](12-licensing.md) to link to the repository [LICENSE](../LICENSE). The Apache-2.0 texts match after normalizing line endings and the proposed file's leading blank line. The existing license is preserved and the proposed file stays in the source snapshot. In the same policy, linked the third-party inventory to its root location at [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
- Extended `.gitignore` for local runtime state and secrets, Playwright output and operating system metadata. Existing environment-file rules still allow the example template.
- Audited executable resolution from PowerShell 7.6.9 with Git 2.56.1.windows.1. Both `npm --version` and `npm version --json` succeeded, and npm reported the same Node.js version as the active shell.
- Verified 50 relative links and 6 plain-text documentation references. SHA-256 confirmed the repository license and all 24 blueprint files were unchanged. Git whitespace checks passed for tracked changes and all 24 new files. `git check-ignore` confirmed 15 ignored paths and 14 visible paths, including the planned runtime configuration and lockfile.
- Application builds, tests and dependency installation are outside M0.01. No application tooling or dependencies were added.

## M3.1 state engine and static scenarios

M3.1a adds owned mock contexts and synchronous atomic state transitions to the existing shared runtime. M3.1b adds `runScenario()` and `studio run <root> --scenario <id>`. The original Storage snapshot stays pinned through execution. Public context and runner outcomes, resource admission and mismatch precedence follow [ADR-024](16-decisions.md#adr-024--atomic-state-owned-mock-contexts-and-static-http-scenarios). M4.1 Control safeguards and Workspace v1 remain in force.

The maintained checkout runs through the compiled CLI at revision `42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed`. The real HTTP requests return 200, 503 and 200, all four assertions pass and the CLI exits 0. Selected rules show the Payments guards for ready and recovering. A fourth HTTP step on a copied fixture observes complete. The compiled CLI regression compares the exact source bytes and revision before and after the maintained run.

The boundary regressions cover listener, context and run admission; per-context and aggregate logical state accounting; depth, effects and work; request and response budgets; socket and request capacity; and journal eviction. On Windows x64, Node.js 22.23.5, a 1,048,576-byte candidate with 10,000 nested objects and UTF-8 compact padding rejected a one-byte increase. One increment measured about 3.3 MB additional live heap immediately after planning and about 0.68 MB additional heap after explicit GC while the original and new candidates were held. The RSS deltas were about 3.7 MB immediately and 2.6 MB after GC. These are point-in-time observations for that fixture. The 32 MiB logical state ceiling is tested at the registry boundary. The 20-listener cap constrains the number of contexts that can simultaneously host nonempty service state.

Before the toolchain merge, local Windows verification used Node.js 22.23.5 and npm 10.9.9. M3.1a passed `npm run verify` with 450 runtime passes. Pre-merge M3.1 passed it with 470 runtime passes and strict public declaration checks. The final focused run passed 29 cases, the separate browser suite passed five, and the guarded Control suite passed four. Guarded Vite, the installed Lightning CSS entrypoint checks and read-only formatting passed. The compiled Node.js 22.21.0 suite passed 371 cases, including the native loader guard. Each Windows verification that includes public Storage saves skips the POSIX-only permissions test. Full and runtime npm audits reported zero findings. CycloneDX 1.5 verification reported 174 unique components and 289 edges. The dependency lockfile and maintained checkout bytes matched the main baseline at that point.

### M3.1 integration and review corrections

The M3.1 branch merged main at `f883a4abe87731491faf15ae56a973cab441fc98`. The merged workflow uses the approved Node.js 22.21.0 and npm 10.9.4 for all five checks and retains the M3.1 compiled runtime tests. The merged root scripts retain the M3.1 test lists alongside the new pins. The Control Server retains PR #16's raw-header authorization and regression suite and the M3.1 interactive Payments check.

M31-R01 accounts for the native parser's exclusive byte ceiling in runner request preflight and response admission. Real HTTP tests cover represented headers at 16 KiB, native requests just below and at the ceiling with a long target, and response reason phrases and generated keep-alive fields. M31-R02 keeps context-local commit ordinals with the newest 1,000 completion entries. Production-context tests cover cross-service order, independent contexts, interrupted delivery, no ordinal on rollback or no match, eviction and idle reset. The public inspector and runner reports retain their existing fields. [Mock engine](05-mock-engine.md#m31a-state-and-contexts) · [Scenario runner](06-scenario-runner.md#m31-static-http-runner)

On Windows x64, both runtime and toolchain guards and the scripts-disabled install passed. `npm run verify` passed 476 runtime tests, strict public declaration checks and lint with zero warnings. Windows skipped the existing POSIX-only permissions test. Read-only formatting, all six Lightning CSS guard cases, guarded Vite, all six guarded Control cases and all five Chromium cases passed. The first verification run exposed an overly strict Payments teardown assertion. The corrected test checks the socket error code and passed on rerun.

The standalone minimum-runtime check passed 370 compiled tests and all six native-loader guard tests. Coverage passed 310 tests and reported 91.13% lines, 91.42% branches and 97.16% functions across the selected compiled files. Both runs had the same POSIX-only skip. Git whitespace checks passed.

The compiled CLI again ran the unchanged checkout at revision `42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed` with HTTP 200, 503 and 200, four passing assertions and exit code 0. The suite verifies the same revision and workspace bytes, the Payments transitions from ready through recovering to complete and closure of both run-owned listeners. Authenticated Control exercises Catalog and Payments, including listener shutdown and direct connection refusal after stop.

The lockfile is byte-identical to merged main. Comparison against pre-merge M3.1 found a single change to the root npm engine across 217 lockfile entries. The verified development SBOM matches the component records and dependency edges from both pre-merge M3.1 and the accepted PR #16 inventory on Windows x64. It contains 174 distinct components and 289 edges. Full and runtime dependency audits returned zero application-graph findings.

The separate first post-merge Windows run for PR #16 passed project verification and four of five browser cases. A Chromium launch exceeded 15 seconds in the browser acceptance step. The browser pin, launch timeout and assertions remain in place. [Post-merge PR #16 run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47527895536)

### M3.1 final independent acceptance

The independent source review returned **APPROVE** for PR #15 head `2b79a17a8e1b1b48a0242f840a30f7fdf8e8e034`, which incorporates main at `f883a4abe87731491faf15ae56a973cab441fc98`. The reviewer accepted M31-R01 and M31-R02 and identified no new blocking source findings. ADR-024, M3.1a and M3.1b are independently accepted. [PR #15](https://github.com/joghyrt/api-scenario-studio/pull/15) · [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984)

- **M3.1a** covers atomic state transitions, typed state predicates, ordered effects and atomic publication of state and sequence counters. Acceptance includes context isolation, resource admission, bounded internal commit-order metadata and HTTP parser boundary compatibility.
- **M3.1b** covers the static HTTP Scenario Runner, public runtime contracts, compiled CLI execution, cancellation, timeouts and cleanup of owned listeners. Acceptance includes interactive Control compatibility with the shared runtime and preservation of PR #16 safeguards. [ADR-024](16-decisions.md#adr-024--atomic-state-owned-mock-contexts-and-static-http-scenarios) · [Quality matrix](15-quality-matrix.md#m31-acceptance-coverage)

All five required checks passed on the reviewed head. The independent reviewer confirmed these hosted results separately from the local Windows tests and coverage measurements above.

| Hosted job | Reviewed result |
|---|---|
| [Windows Server 2025 x64](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984/job/145704194836) | 476 passed, one platform-specific skip. Five browser tests and six guarded Control integration tests passed. |
| [Ubuntu 24.04 x64](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984/job/145704194835) | 475 passed, two platform-specific skips. Five browser tests and six guarded Control integration tests passed. |
| [macOS 15 arm64](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984/job/145704194924) | 475 passed, two platform-specific skips. Five browser tests and six guarded Control integration tests passed. |
| [Minimum runtime](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984/job/145704194899) | 369 compiled tests passed, with two platform-specific skips. All six native loader guard tests passed. |
| [Dependency audit and SBOM](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984/job/145704194654) | Full and runtime audits reported zero application-graph findings. The Ubuntu development SBOM contains 175 components and 290 dependency edges. |

The application dependency graph and lockfile match the integrated main revision. Development and CI use Node.js 22.21.0 and npm 10.9.4. The application runtime range is `>=22.21.0 <23.0.0`. PR #16's conditional maintainer acceptance and the existing M4.1 restrictions continue to apply within their recorded scope. A fresh toolchain and dependency security review is mandatory before M6.1. The earlier PR #16 Windows Chromium launch timeout remains a separate historical CI observation. It did not reproduce on the reviewed M3.1 head. [PR #16 acceptance](#pr-16-final-acceptance) · [Release requirements](10-security.md#maintainer-acceptance-and-release-requirements)

M3.2 owns captures, templates, richer failure outcomes, seed, logical time and repeatability. M4.2 owns editing and Studio runner integration. M6.1 owns distribution. [Acceptance coverage](15-quality-matrix.md#m31-acceptance-coverage)

## M3.2 typed captures, templates and deterministic replay

The approved implementation starts from merged M3.1 at `50d2b489483a072e1ebe70bcd2ccb321562bb4fb`. M3.2a adds typed, atomic capture staging and shared request rendering. M3.2b adds selected response rendering ahead of state planning, snapshot-based fixture access in CLI and Control, and interactive and browser regressions. M3.2c adds run defaults and replay preconditions, versioned outcomes, logical HTTP Date and the normalized replay profile. Workspace version 1, all canonical schemas and the root lockfile retain their bytes. [ADR-025](16-decisions.md#adr-025--typed-captures-shared-templates-and-deterministic-replay) · [Acceptance coverage](15-quality-matrix.md#m32-acceptance-coverage)

The typed replay example uses a separate synthetic workspace with two scenarios. The replay acceptance test checks two separate CLI processes and two overlapping in-process runs with different listener ports and live correlation IDs against profile 1 fingerprint `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`. The maintained checkout retains revision `42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed`, HTTP 200, 503 and 200, four passing assertions, exit 0 and byte preservation. The runtime suites verify closure of owned ports after success, timeout and cancellation. [Synthetic workspace](../examples/typed-replay/README.md)

Windows x64 qualification exercised 10,000 dynamic rules and 200 templated steps from one admitted workspace. One full verification process observed heap use of 26,720,200 bytes before loading and running and 59,337,512 bytes afterward, with a process peak RSS of 138,364 KiB by that point. The subsequent four-run exact-capture test observed 68,543,816 and 70,412,416 bytes of heap use, with a process peak RSS of 161,336 KiB. These measurements reflect the entire test process, including normal allocation and garbage collection. The 1 MiB per-run and 4 MiB process totals describe retained compact capture JSON.

The Windows verification runs passed 483 runtime tests for M3.2a, 488 for M3.2b and 499 for M3.2c. Each also passed strict public declaration checks and zero-warning lint, with the existing POSIX-only Storage test skipped. Coverage passed 357 cases and reported 96.98% lines, 91.91% branches and 97.29% functions across selected compiled packages. Read-only formatting, six Lightning CSS guard cases, six guarded Control cases and five Chromium cases passed. The Windows guarded Vite check passed on rerun after one optimizer cache-directory access failure. The coverage run uses a longer deadline within the supported step limit for the four-run capture test.

The Linux CI minimum-runtime command was also run locally against the built packages on Windows with Node.js 22.21.0. It passed 393 compiled cases and six native loader cases, with one POSIX-only Storage skip.

The developer install and audits use Node.js 22.21.0 and npm 10.9.4. The full and runtime npm audits returned zero application-graph findings. The verified Windows development SBOM has 174 distinct components and 289 dependency edges. A separate scripts-disabled production install contained no native addon or frontend build/test package and exercised the guarded compiled CLI, both workspace examples, Studio assets and authenticated Control start, template probe, journal and shutdown. Prior toolchain and browser risk acceptances continue within their existing scope. Independent source acceptance remains pending. [Toolchain security record](10-security.md#2026-12-05-toolchain-downgrade)

### M3.2 independent review corrections

The independent review of `126a26ac1859f07de3c38fb3c6025d947ee7e03b` confirmed the five hosted checks and requested three corrections. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47649105653)

| Finding | Disposition for final independent review |
|---|---|
| M32-R01 | Static template requests pass complete HTTP admission before opening a listener. Mixed plans account for known constraints, minimum wire sizes and generated framing. Fixed and sequence response plans include static body bytes and native response parser accounting. |
| M32-R02 | Request steps and response engine decisions carry optional structural template diagnostics. The runtime journal includes the same response metadata. Existing primary codes and response HTTP error bodies remain stable. Profile 1 excludes diagnostic metadata. |
| M32-R03 | Work tests qualify exact-unit and first-over admission across steps and services. Repeated pre-bind rejection releases reservations, and subsequent runs succeed and close their listeners. The large-rule and concurrent capture regressions remain in the maintained suites. |

Static invalid plans now fail before binding. Dynamic lookup and render failures keep their existing execution outcomes. Workspace, result, execution and replay profile versions remain at 1. The root lockfile, manifests, schemas, examples and CI workflow retain their reviewed bytes. [ADR-025](16-decisions.md#adr-025--typed-captures-shared-templates-and-deterministic-replay) · [Acceptance coverage](15-quality-matrix.md#m32-acceptance-coverage)

Windows x64 verification with Node.js 22.21.0 and npm 10.9.4 passed 508 runtime cases and all strict public consumer checks, with zero lint warnings and one POSIX-only Storage skip. The compiled checkout CLI verified four passing assertions, the maintained revision and source bytes, and both listener close events. Two separate CLI processes and two overlapping in-process runs retained the approved replay fingerprint. The 10,000-rule and 200-step test observed 140,612 KiB process peak RSS. The following four-run capture test observed 170,920 KiB. These process-wide observations include unrelated allocations and garbage collection.

The full and runtime online audits reported zero known findings. The verified Windows CycloneDX 1.5 SBOM retained 174 unique components and 289 edges, and the installed dependency graph matched the reviewed graph. The separate runtime-only staged install exercised both compiled CLI scenarios, guarded Studio assets, authenticated Control template requests and listener shutdown.

### M3.2 final independent acceptance

The independent source review returned **APPROVE** at `db6deb06d0c948258c0f7788e3a7a4bf76166ce6` for PR #17, based on main at `50d2b489483a072e1ebe70bcd2ccb321562bb4fb`. The reviewer accepted M32-R01 for complete static and minimum mixed-template HTTP admission, M32-R02 for bounded structural template diagnostics and M32-R03 for qualification of the shared preflight budget. No blocking source findings remained. ADR-025 and M3.2a, M3.2b and M3.2c are independently accepted. [PR #17](https://github.com/joghyrt/api-scenario-studio/pull/17) · [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47654256441)

- **M3.2a** covers atomic typed capture publication and shared evaluation of request target, header and body templates.
- **M3.2b** covers fixed and sequence response templates, pinned fixture access, pre-effect state rendering and atomic state and sequence publication. Acceptance includes static and minimum mixed-template admission, bounded structural diagnostics and shared resource accounting.
- **M3.2c** covers logical HTTP Date, resolved seed and replay identity, versioned public results, timeout exit code 5, cleanup failure and `originalOutcome` semantics, and deterministic replay across Windows, Ubuntu and macOS.

All five required checks passed on the reviewed head. The independent reviewer confirmed the following hosted results.

| Hosted job | Reviewed result |
|---|---|
| Verify (windows-2025) | 508 passed, one platform-specific skip. Five browser tests and six guarded Control integration tests passed. |
| Verify (ubuntu-24.04) | 507 passed, two platform-specific skips. Five browser tests and six guarded Control integration tests passed. |
| Verify (macos-15) | 507 passed, two platform-specific skips. Five browser tests and six guarded Control integration tests passed. |
| Model on Node.js 22.21.0 | 401 compiled cases passed, two platform-specific skips. All six loader guard cases passed. |
| Dependency audit and development SBOM | Full and runtime application audits reported zero known findings. The hosted Ubuntu SBOM contains 175 components and 290 dependency edges. |

The reviewed local Windows x64 coverage run passed 366 cases and reported 97.06% lines, 91.92% branches and 97.37% functions for the selected compiled packages. The earlier local verification counts, coverage and process memory observations remain recorded above.

Workspace schema, public result format, execution semantics and replay profile all remain at version 1. The accepted reference fingerprint is `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`. Existing replay eligibility rules apply, and optional template diagnostics remain outside profile 1. A combined HTTP admission failure may identify one participating dynamic field. Studio must describe the combined failure and present that location as a participating field. [Runner limits and replay profile](06-scenario-runner.md) · [Acceptance coverage](15-quality-matrix.md#m32-acceptance-coverage)

Development and CI retain Node.js 22.21.0 and npm 10.9.4, with application runtime support at `>=22.21.0 <23.0.0`. Exact dependencies, the lockfile, the five required hosted checks, PR #16 Control header safeguards, M4.1 browser and dependency restrictions, and local-only execution boundaries remain in force. The previously accepted residual risk scope is limited to the documented PR #16 conditions. A fresh toolchain and dependency security review is mandatory before M6.1. [PR #16 acceptance](#pr-16-final-acceptance) · [Release requirements](10-security.md#maintainer-acceptance-and-release-requirements)

## M6.1b final independent acceptance

The independent review approved [PR #22](https://github.com/joghyrt/api-scenario-studio/pull/22) and closed M61B-R01 through M61B-R05 at head `b8648cd1373ccc86e531800881c488c93de0c0b7` from main `067994b57538b45df23bf30c681d61e45cd4e5e5`. GitHub tested temporary merge commit `0f00c28ddb707d4cc1b7fad04cc4cda5120ac9da`, which has the same tree `fb7a968e083cd8333f57db0c26889b96bdcd5faf` as the reviewed head. All five required checks passed on attempt 1. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47921079124)

The qualification accepted Windows Node Permission Model, Ubuntu Bubblewrap with the verified vendor AppArmor profile, and macOS Seatbelt for the trusted internal installation workflow. Each platform passed the installed command, exact file and executable verification, and same-version recovery. The hosted platform-local digests, test totals and separate standard-user Windows coverage and packaging evidence are recorded with the historical failed POSIX installs and the first Ubuntu containment trial. [Packaging evidence and limits](30-m61b-internal-packaging.md#independent-review-evidence)

M6.1b is accepted for restricted internal packaging. M6.1c is approved for restricted internal implementation after M6.1b integration. M6.1d awaits separate approval. Public release remains blocked, including qualification of the maintained runtime and installer, same-archive transfer and qualification, rights and release promotion. [Release gates](26-m61-release-architecture-proposal.md#independent-increments-and-decision-gates)

## M6.1c installed-product acceptance

All five merged-main Foundation checks succeeded after one Windows retry on `56b8eec742a557e124f82b44a2cc744bdd8b1f3d`. M61B-R06 remains a separate diagnostic proposal. [Post-merge acceptance](30-m61b-internal-packaging.md#post-merge-windows-acceptance)

The 0.1.0 guides are staged through an explicit allowlist. The browser package test reproduces the accepted M4.2 edited-checkout input by applying the review's 900 ms Payments delay only to a disposable consumer copy before editing Catalog. It compares the authenticated Studio run and installed CLI against the fixed reviewed replay identity. The maintained example separately retains its original HTTP and typed replay checks. A second disposable copy exercises the lost-receipt and conflict-recovery journey through the installed launcher. [0.1.0 quickstart](release/quickstart.md) · [Approved acceptance inputs](26-m61-release-architecture-proposal.md#installed-checkout-journey)

Enable `STUDIO_PACKAGING_BROWSER=1` for the installed browser journey. The existing matrix prepares the reviewed headless Chromium before the package test. Automated evidence includes keyboard activation of editor, validation, run and replay controls, and six screenshots of the installed run result at the 1440 × 900, 1024 × 768 and 390 × 844 viewport sizes in light and dark. Physical Windows Ctrl+C, complete keyboard traversal, screen-reader announcements and actual 200% browser zoom require separate manual observations.

Run the resource qualification with `STUDIO_PACKAGING_RESOURCES=1 npm run test:packaging` on POSIX or set `$env:STUDIO_PACKAGING_RESOURCES = '1'` in PowerShell before `npm run test:packaging`. Use a clean, trusted checkout and prepare reviewed local Chromium first. The opt-in resource mode uses a separate 720-second test budget. The ordinary package test retains 480 seconds and the installer cap stays 60 seconds. The 300 seconds of idle sampling alone leaves limited room in Foundation for the existing verification and packaging workload. Run the longer mode separately. The workload uses normal OS file caching, ten fresh launcher/browser pairs and Node RSS and heap samples every 500 ms over 30 seconds. Chromium working-set snapshots sum the processes reported by CDP and can count shared pages more than once. Interactive timings measure HTTP round trips and the retained server journal durations separately. A short load can end between RSS samples. The concurrent cases use isolated copied fixtures, four admitted runs, an observed fifth rejection and a declined third snapshot publication while a retiring revision is pinned. The 200-step variant records the actual result and fixture bytes. [Release resource requirements](26-m61-release-architecture-proposal.md#resource-and-accessibility-qualification)

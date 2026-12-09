# 11 — Delivery plan and engineering gates

Deliver working vertical slices. Estimates are intentionally not specified in hours or lines: validate actual behavior before expanding scope. All stages refer to ordinary independent product development. MVP means the core can be demonstrated end-to-end from a clean checkout.

The [approved product-first MVP plan](23-product-first-mvp.md) combines remaining M1 save activation and Storage acceptance, starts M2 with the checkout Catalog CLI, brings the first M4 shell forward and defers M5 until after the core MVP. Native filesystem work is excluded from v0.1.

## Runtime gate

Development, testing, builds, CI/CD and production runtime require Node.js 22, minimum 22.21.0 (supported range: `>=22.21.0 <23.0.0`). Dependencies and tools must support that range, with compatibility checked against actual package metadata and tests. A major version change requires explicit maintainer approval and a documented architecture decision.

M0.02 established npm workspaces, one root lockfile, the Node.js 22.23.5 and npm 10.9.9 pins, and the local version and installation checks. New workspace packages must use the same supported Node.js range. M0.03 configured TypeScript. M0.04 added type-aware ESLint and model boundary checks and was accepted through the M0.05 task submission. M0.05 added test infrastructure, accepted through the M0.06 task submission with its documented cleanup exception. M0.06 adds the portable [checkout reference workspace](../examples/checkout/README.md) and static fixture checks to the integration suite.

The maintainer accepted M0.07a based on the submitted development baseline, workflow, dependency and formatter review. In M0.07b, the maintainer approved retaining ESLint, EditorConfig and Git text conventions through M1–M3 and carrying the seven deferred M0.04 formatting criteria to the beginning of M4. [ADR-013](16-decisions.md#adr-013--static-code-quality) · [M4 formatter prerequisite](#m4-formatter-prerequisite)

M0.07b requires maintainer approval of the exact publication set and authorization to commit, push and open the Foundation pull request. Record actual Windows, Linux and macOS matrix results, the hosted minimum-runtime check, the online audit and the validated SBOM artifact for the tested checkout. Successful pull-request CI precedes separate approval to merge. Final M0 acceptance requires successful main-branch push CI and a maintainer decision. M1 can begin after final M0 acceptance and resolution of the workspace and storage decisions needed for its first increment. [Current acceptance record](implementation-status.md#m007b-publication-and-hosted-acceptance)

## Milestones

| Milestone | Deliverable | Exit gate |
|---|---|---|
| M0 Foundation | Workspace packages, strict TS, lint/test/build scripts, dependency review, license decision, synthetic checkout fixture and Foundation CI | Clean install, passing project checks and hosted evidence on the reviewed PR, approved formatter scope, authorized merge, passing main-branch CI and maintainer acceptance |
| M1 File model + storage | Validated manifest/service/scenario, canonical serialization, revision checks, atomic writes | Load/save round-trip, invalid config no mutation, stale edit conflict, path confinement tests |
| M2 HTTP engine + CLI | Start with Catalog's real loopback HTTP slice and CLI. Extend with predicates, priority, responses, sequences, trace and lifecycle | Real loopback HTTP tests for exact match, precedence, no-match, clean stop, limits |
| M3 State + runner | Isolated contexts, transitions, typed captures, templates, sequential assertions and versioned replay | Demo recovery scenario, concurrent isolation, timeout and cleanup tests, shared transport acceptance and cross-platform fingerprint equality |
| M4 Visual Studio | After the formatter prerequisite, start the usable shell as soon as the first M2 runtime is ready. Extend with editing, scenario execution and results | Approved formatter checks, full demo through UI, UI/CLI parity, keyboard, error/empty states, offline no CDN |
| M5 Contract import | Deferred until after the core MVP. Limited documented OpenAPI 3.0/3.1 import, preview and diagnostics | Import known subset, reject malformed/oversize/ref escapes, no partial write, same results via CLI/UI |
| M6 Release readiness | Docs, packages, CI, security and licenses, signed release process where possible | Quality matrix P0 complete, test evidence, reproducible artifact, known limitations documented |

M6.2 makes graphical desktop installers the primary release channel. The unsigned 0.1.0 preview requires Windows x64 NSIS, macOS ARM64 and x64 DMG, and Linux x64 DEB. Desktop publication requires passing Foundation and mandatory desktop packaging on the exact approved protected-main source, then installed qualification of the final release bytes. The independent npm matrix qualifies internal archives for future npm distribution. [Desktop distribution](33-m62-desktop-distribution.md)

### M6.2 CI qualification

Keep the five required Foundation checks: Verify (windows-2025), Verify (ubuntu-24.04), Verify (macos-15), Model on Node.js 22.21.0, and Dependency audit and development SBOM. The three Verify jobs run locked project verification, guarded Control and Studio CSS/HMR checks, and Studio browser acceptance. Keep the compiled minimum-runtime coverage, both online audits, the verified development SBOM and tracked-file checks.

[npm Package Qualification](../.github/workflows/npm-package-qualification.yml) runs the existing internal archive and installed CLI and Studio journeys on Windows Server 2025 x64, Ubuntu 24.04 x64 and macOS 15. It reports its own failures on pull requests, protected-main pushes and manual dispatch. Linux retains the synthetic installed-browser screenshots here, while Foundation retains the ordinary Studio screenshots. Internal archives remain runner-local. Future npm publication requires a reviewed admission migration and passing applicable npm qualification for the release source, with the canonical same-archive evidence required by the approved release policy. [ADR-028](16-decisions.md#m62-ci-qualification-amendment) · [Historical candidate admission](32-m61d-release-candidate.md#ci-separation-and-historical-admission)

The core MVP releases after M6. M5 is outside that gate. Later expand graph editing, schema conformance, migration adapters, run comparison and optional integration with an actual local application. Keep work in small reviewable increments and document the supported scope.

Before M6.1 release, review current advisories for the exact Node.js and npm distributions, their bundled components and the intended release artifacts. Record the disposition of unresolved findings and obtain maintainer acceptance of material residual risk. [Toolchain security assessment](10-security.md#2026-12-05-toolchain-downgrade)

### M3.2 delivery checkpoint

M3.2a adds typed captures and request templates. M3.2b extends the shared runtime with response templates and snapshot-based interactive fixture access. M3.2c adds logical time, seed, versioned outcomes and normalized replay. Verify each increment before committing. The three-platform verification matrix runs the same spawned CLI replay test against a reference fingerprint. The minimum-runtime job exercises the same compiled mock and runner tests at Node.js 22.21.0. Preserve all five hosted job names, the existing lockfile and the checkout reference. [ADR-025](16-decisions.md#adr-025--typed-captures-shared-templates-and-deterministic-replay)

### M1 work breakdown

| Task | Deliverable |
|---|---|
| M1.01 Workspace v1 Format & Domain Model | Static manifest, service and scenario definitions, consumer type tests and field-level validation requirements. |
| M1.02a Validation Architecture & Dependency Review | Propose the format contract, validator boundary, dependency adoption and tests. Stop for maintainer review. |
| M1.02b JSON Safety & Structural Validation | After approval, implement the validation package, schemas, own-data checks, version classification, structural checks and CI integration. |
| M1.02c Semantic Validation & Acceptance | Complete single-document semantic validation and verify all maintained JSON definitions. Independent review, merge and hosted verification are recorded in the [M1.02 acceptance record](implementation-status.md#m102-independent-review-and-hosted-acceptance). |
| M1.03 Workspace Loading & Diagnostics | Bounded loading, cross-file checks and actionable diagnostics at the confined filesystem boundary. Implementation accepted after independent source review and post-merge CI. [Acceptance record](implementation-status.md#m103-final-implementation-acceptance) |
| M1.03a Storage Architecture & Bounded JSON Parsing | Propose the filesystem contract, evaluate platform capabilities and integrate the pure parser. |
| M1.03b Confined Filesystem Loading | After approval, implement root authorization, bounded reads, decoding, referenced files and compatibility diagnostics. |
| M1.03c Cross-file Validation & Snapshot Acceptance | After approval, implement aggregate rule and cross-file checks, final consistency, immutable snapshots and complete workspace acceptance. |
| M1.04 Canonical Serialization & Revision Hash | Bounded canonical output and version 1 revision identity for definitions and referenced fixtures. Implementation accepted after independent source review and hosted verification before and after merge. [Acceptance record](implementation-status.md#m104-final-implementation-acceptance) |
| M1.05 Workspace Save & Atomic Writes | Validated writes, atomic replacement and failure cleanup. |
| M1.05a Save Architecture & Write Authorization | Propose and review the persistence contract and platform feasibility. [ADR-020 proposal](20-workspace-persistence.md) |
| M1.05b Persistence Primitives | After approval, implement private write authorization, full proposal preflight, confined staging and single-file replacement. |
| M1.05c Integrated Persistence | After primitive review, integrate verification, failure and cancellation handling and qualify the mechanism against test-owned workspaces. |
| M1.06 Revision Conflicts & Writer Coordination | Stale-revision detection and coordinated writes that preserve existing files and drafts. |
| M1.06a Coordination Architecture | Architecture accepted for the edit-base, conflict, draft and writer lifecycle. Platform feasibility evidence retains its original scope. [ADR-021](16-decisions.md#adr-021--revision-preconditions--workspace-writer-coordination) |
| M1.06b Original Edit Base and Preconditions | Independently accepted within the cumulative private scope. Editor save requires the opening base, expected revision and selected-byte evidence and acknowledges the submitted draft generation. [Private checkpoint](21-revision-coordination.md#20-m106b-private-implementation) |
| M1.06c Coordinated Writers | Independently accepted through M1.06c.1 within the private scope. FIFO, exact marker ownership, interrupted-owner refusal and bounded shutdown protect cooperating writers. [Acceptance](implementation-status.md#m106a-c1-independent-private-acceptance) |
| M1.06d.1 Metadata Architecture & Feasibility | ADR-022 was withdrawn for v0.1. [Historical evidence](22-filesystem-metadata.md) |
| M1 completion (M1.06 activation, M1.07 and M1.08) | Portable public save, confined coordination-directory creation, checkout round-trip, invalid and stale edits, cross-process contention and manual recovery. [Acceptance](#m107-filesystem-security-regression-requirements) |

Implement security controls in the first increment that handles the relevant input or operation. Apply unsafe-key and data bounds during validation, and implement path and symlink confinement with initial filesystem access. M1.07 extends verification of those controls. [Validation matrix](04-workspace-format.md#runtime-validation-requirements)

M1.02a–c used `feat/m1-02-runtime-validation` and shipped together in [PR #3](https://github.com/joghyrt/api-scenario-studio/pull/3). M1.02b preserves all five required CI names, extends minimum-runtime coverage to both compiled packages and checks both application and development paths in the full SBOM. [Validation verification and delivery plan](17-validation.md#m102b-and-m102c-implementation-sequence)

### M1.03 storage requirements

M1.03a–c used a single local implementation branch and shipped together after local acceptance and publication approval. PR #5 merged after the original hosted checks passed. Independent engineering source review and successful verification on main support final acceptance of the approved implementation. [Implementation PR](https://github.com/joghyrt/api-scenario-studio/pull/5) · [Storage specification and delivery gates](18-storage.md#delivery-and-approval-gates)

- Bound raw reads before JSON parsing. Decode UTF-8 strictly, reject duplicate keys including escaped equivalent names, and protect parsing depth. Set aggregate workspace budgets for bytes and memory alongside the aggregate rule limit.
- Specify the filesystem trust and threat model and the allowed filesystem object types and hard-link policy. Apply portable lexical checks and actual filesystem confinement. Address symlinks and path replacement on each supported operating system.
- Validate cross-file service and scenario identity uniqueness, every request `serviceId` and fixture key prerequisites using exact manifest-relative paths. Resample source metadata with the existing budget before publishing an owned immutable snapshot. Sanitize file-context diagnostics.
- Preserve original bytes for unsupported newer versions and support read-only compatibility. M1.04 owns canonical serialization and revision hashing. M1.05 and later tasks retain writes and transactional mutation. New wire formats and numerical limits remain decisions for the relevant storage task.

### M1.04 canonical serialization and revision hashing requirements

M1.04a defines and implements the exact canonical output profile separately from the accepted strict UTF-8 JSON input profile. Storage returns canonical text within the existing raw-file byte limit. M1.04b implements the maintainer-approved ADR-019 frame and same-load ownership. M1.04c verifies complete workspace round trips, fixed revision vectors and canonical expansion before local acceptance. [Accepted input profile](18-storage.md#implemented-decoded-text-parser) · [Output profile and revision](19-canonical-revision.md) · [ADR-019](16-decisions.md#adr-019--canonical-json-serialization-and-workspace-revision-identity)

The complete loader uses SHA-256 with versioned framing, exact relative-path ordering and length-delimited inputs. Canonical definitions and exact fixture bytes contribute to the digest. M5 owns persisted contract linkage. The snapshot revision is stable across formatting changes that preserve admitted definition data. [Binary specification](19-canonical-revision.md#revision-framing-version-1)

The complete loader acquires and validates fixtures through the same confined reads used for revision input. It temporarily retains those bytes within the existing raw budget and clears their references before final verification or when it exits. Candidate and compatibility results carry no ordinary accepted revision. Coverage and minimum-runtime checks exercise the revision-bearing complete loader and round-trip tests. [M1.04 hosted round-trip and expansion evidence](implementation-status.md#m104-final-implementation-acceptance)

### M1.05 and M1.06 persistence requirements

- M1.05 requires explicit filesystem write authorization. Validate each proposed definition and check cross-file consistency. Preflight both the canonical per-file limit and the complete proposed workspace's aggregate raw and other applicable limits. Preserve exact fixture bytes unless an explicit fixture edit changes them. Parsed JSON loses the original byte representation. Keep newer workspace versions in read-only compatibility.
- M1.05 must specify atomic replacement semantics, temporary-file placement and confinement, durability limitations, failure cleanup and partial-failure handling. Multi-file transaction and recovery guarantees require separate approval.
- M1.06b requires the editor-opening and fresh accepted revisions to equal the explicit expected Revision v1. The selected raw length and SHA-256 must also match. Equivalent formatting can keep a logical revision stable, which makes the separate byte comparison required. Writer ownership and the interrupted-operation reconciliation and recovery path remain public activation gates.
- ADR-020 accepts one existing-definition replacement per operation within private M1.05. M1.05b implements the bounded primitives and test-only qualification. M1.05c integrates execution and a complete post-write reload that independently checks revision, selected bytes and identity, and unchanged sources. Independent review accepted the corrected implementation. PR #9 was squash-merged and all five required hosted checks passed on `main`. M1.06 gates caller-facing editing on revision and exact target source preconditions, writer coordination and production metadata qualification or preservation. Studio acceptance also requires an explicit rule and step creation/removal contract. Entity topology changes and M5 import commit retain separate design and acceptance gates. [M1.05 final closure](implementation-status.md#m105-final-closure) · [Private coordination and architecture](21-revision-coordination.md)

### M1.07 filesystem security regression requirements

Use the combined M1 checkout acceptance for the public save path and keep the confinement, junction, hard-link, resource-limit, cancellation and failure regressions. Confirm actual saves, no-change behavior, stale logical and byte revisions, and marker retention on the supported CI platforms. Additional platform and mount experiments are outside this closure. Real HTTP, runner and browser acceptance belong to M2, M3 and M4. [Filesystem scope and evidence](18-storage.md#filesystem-threat-model-and-supported-scope)

## M4 formatter prerequisite

Complete dedicated formatter selection and integration at the beginning of M4, before substantial React and UI component implementation.

1. Evaluate candidate distributions for the supported Node.js 22 range and the pinned development toolchain. Check coverage for maintained JavaScript, TypeScript, JSX/TSX, CSS, JSON and Markdown, and document the intended scope and exceptions. Exclude the root lockfile, generated files and static design references.
2. Review exact versions, Node.js and peer engines, install hooks, integrity, licensing, redistribution notices and advisory applicability for direct, transitive and bundled components. Preserve the existing BlueOak exceptions. Obtain maintainer approval for the exact version and scope before installing a formatter.
3. Configure the approved formatter and provide real read-only and fix commands. Wire the read-only check into maintained verification after validating the configuration and its interaction with ESLint, EditorConfig and Git attributes.
4. Verify a passing baseline, a meaningful failing input, the fix and idempotence, file exclusions and ESLint compatibility on the supported platforms. Record the results against the seven deferred M0.04 criteria.

M4.1 selects ESLint Stylistic 6.0.1. `npm run format` applies layout fixes in Studio, Control Server and their tests. `npm run format:check` runs the same rules read-only and is required by `npm run verify`. CSS, JSON and Markdown follow EditorConfig and Git. Lockfiles, generated sources, build output and `design/` are outside the formatter's scope. [Local criteria results](implementation-status.md#m41-local-checkpoint) · [Formatter notices](../THIRD_PARTY_NOTICES.md#eslint-stylistic-601-bundled-mit-notices)

## M4.1 delivery checkpoint

1. Complete formatting and review the exact dependency graph. The approved Vite development path uses PostCSS, disables CSS minification and requires a fail-closed loader guard for the residual Lightning CSS advisory.
2. Verify the separate local Control Server against real Storage and Mock Runtime and run the security regressions on its HTTP socket.
3. Once the frontend graph is cleared, bundle Studio, provision local headless Chromium explicitly, and run browser acceptance against the built UI and the synthetic checkout. Keep the existing five required CI job names and the minimum Node.js 22.21.0 command. [Dependency findings](24-m41-dependency-review.md) · [Control contract](14-api-cli.md#m41-local-control-checkpoint)

## Test architecture

| Category | Current coverage | Planned product coverage |
|---|---|---|
| Foundation and quality | Runtime and toolchain guards, ESLint diagnostics and workspace package boundaries | Configuration and build-tool checks for later packages |
| Unit | Public model version API, validation JSON safety, version classification, structure and diagnostic bounds, and bounded JSON parsing | Semantic validation, matchers, state transitions, deterministic values, transformations and report formatting |
| Integration | Local workspace resolution, isolated ESM consumer, schema identity and byte parity, complete checkout loading and snapshot acceptance, real IPv4 loopback with a test listener | Storage recovery, runtime lifecycle, sequences, context isolation, timeouts, cancellation and control-plane access |
| Compile-time | Accepted and rejected model, validation and parser inputs against generated public declarations | Public TypeScript APIs of later workspaces |
| Contract | Planned | Control API, CLI machine output, workspace compatibility and OpenAPI import |
| End-to-end | Planned | Playwright through the real Studio with the synthetic checkout journey, including keyboard, themes and local operation |

Use `node:test` and `node:assert/strict`. Name cases for observable behavior. Keep guard tests in `scripts/**/check-runtime*.test.mjs` or `scripts/**/check-toolchain*.test.mjs` and quality tests in `scripts/**/check-quality*.test.mjs`. Workspace unit tests use `packages/{model,validation,storage,mock-runtime}/tests/**/*.test.mjs`, integration tests use `tests/integration/**/*.test.mjs`, and type cases use `*.types.ts` in each workspace's test directory. Register each runtime test file explicitly in its root script and register package unit files in the coverage command. The installed-package suite under `tests/integration/packaging` is registered in `test:packaging` and runs in the platform matrix because it performs clean isolated npm installs. [Internal packaging verification](30-m61b-internal-packaging.md) The quality suite checks those lists against the files on disk.

Keep tests independent. Use deterministic synthetic inputs, unique owned temporary paths, IPv4 loopback with OS-assigned ports, shell-free bounded subprocesses and explicit async deadlines. Register teardown upon acquisition and make cleanup failures visible. Keep concurrently running suites away from shared mutable fixtures and build output.

Future test work includes property tests for serialization and cross-platform confined loading, visual checks for clipping and contrast, and performance measurements on documented hardware.

## Developer commands

Verify the exact toolchain versions, then run `npm run check:runtime`, `npm run check:toolchain` and `npm ci --ignore-scripts --no-audit` from the repository root. npm skips `preinstall` with `--ignore-scripts`, so the explicit runtime check must run first.

`npm run verify` runs the runtime guard, toolchain guard, ESLint, TypeScript typecheck and `npm test` in order. `npm test` forces one production build, then runs `test:foundation`, `test:quality`, `test:unit`, `test:integration` and `test:types`. Each stage begins after the previous stage succeeds. Run `npm run build -- --force` before standalone unit, integration or type checks. `test:model` builds and runs model unit and type checks.

`npm run test:coverage` uses experimental Node.js 22 coverage for loaded compiled Model, Validation, Storage, Mock Runtime and Control Server JavaScript in the registered unit and integration suites. It reports lines, branches and functions with source-map remapping disabled. Declaration files, maps, schema assets, tests, development tooling and dependencies lie outside this scope. It has no repository-wide threshold. [Node.js coverage documentation](https://nodejs.org/download/release/latest-jod/docs/api/test.html#collecting-code-coverage)

The registered Storage acceptance suite imports the private persistence cases. The same cases run through integration, coverage and the compiled-package minimum-runtime workflow without changing the root scripts or hosted check definitions.

Registry audit is separate. Dedicated formatting checks are scheduled for the beginning of M4. Browser tests with locally provisioned Chromium and application development and startup commands are planned. [Current commands](../README.md#verification)

## Foundation CI and supply chain

The workflow runs on pushes to `main`, pull requests targeting `main` and manual dispatch. The primary matrix uses `ubuntu-24.04` (x64), `windows-2025` (x64) and `macos-15` (arm64). All jobs have a 15-minute timeout. A run in progress keeps its slot within its event, ref and SHA group. Distinct revisions can complete independently. [Workflow](../.github/workflows/ci.yml) · [GitHub runner labels](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

Baseline jobs select Node.js from `.node-version`. Node.js 22.21.0 includes npm 10.9.4. Both guards run before the uncached root install. The matrix runs `npm run verify` and checks tracked files with `git diff --exit-code HEAD --`. The job named `Model on Node.js 22.21.0` builds the workspace packages at the shared 22.21.0 baseline, verifies the runtime version explicitly and invokes unit and integration suites directly with `node --test`, including real HTTP tests for the compiled mock runtime and Catalog CLI. [Node.js distribution index](https://nodejs.org/dist/index.json)

The Ubuntu supply-chain job runs `npm audit --json --include=dev --audit-level=info --offline=false --registry=https://registry.npmjs.org`. Advisory findings appear in the vulnerability report. A registry or transport failure produces an npm error diagnostic. Either preserves the command's non-zero status and fails the job. The audit performs no remediation and reports only registry-known advisories at execution time. The ordinary `verify` pipeline has no registry audit. [npm audit documentation](https://docs.npmjs.com/cli/v10/commands/npm-audit/)

After a successful install, the supply-chain job generates the full CycloneDX SBOM, checks its root, checks external lockfile components and both Ajv paths, and retains the file for seven days. The full graph covers shared runtime/development packages. The local review also checks a runtime-only install and audits runtime separately. Embedded meta-schemas, actions, runner tools and software shipped in future artifacts require separate inventory or notices. The M1.02 through M1.04 acceptance records include hosted audit and SBOM evidence for each implementation PR and its merged revision. [M1.02 hosted evidence](implementation-status.md#m102-independent-review-and-hosted-acceptance) · [M1.03 hosted evidence](implementation-status.md#m103-final-implementation-acceptance) · [M1.04 hosted evidence](implementation-status.md#m104-final-implementation-acceptance) · [npm SBOM documentation](https://docs.npmjs.com/cli/v10/commands/npm-sbom/)

Dependabot is a follow-up maintenance option. Consider periodic npm and Actions update pull requests after publication review and the first hosted baseline. Each update requires exact-version, compatibility, license and security review. Automatic merging is outside the proposed policy.

## Definition of done

Feature implemented end-to-end without stubbed behavior, code reviewed, tests run and evidence recorded, UI has error/empty/loading states where applicable, no unsafe defaults or unapproved dependencies, docs updated, cross-platform paths checked, no private/sensitive test data. Report any missing checks or known bugs. Measure source size only for maintainability diagnostics, never create redundant code to satisfy a numerical target.

## M4.2 delivery checkpoint

ADR-026 was accepted with M42-A01 through M42-A04 before implementation. The four increments cover Control editing and revision publication, the Control Run Registry, Studio editors and Studio results and replay. Verify each increment separately. Browser acceptance uses disposable synthetic copies and the pinned offline assets. The three-platform verification matrix, compiled Node.js 22.21.0 check and separate audit/SBOM job retain their existing names. [Implementation evidence](implementation-status.md#m42a-local-checkpoint) · [Accepted acceptance criteria](25-m42-architecture-proposal.md#f-implementation-increments-and-acceptance)

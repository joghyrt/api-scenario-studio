# 16 — Architecture decisions and open questions

| ADR | Status | Decision | Rationale / consequence |
|---|---|---|---|
| [ADR-001](#adr-001--nodejs-22-runtime) | Accepted | Node.js 22, npm workspaces, strict TypeScript, ESM and repository text conventions | One pinned toolchain and one root lockfile |
| ADR-002 | Proposed | Local browser UI + Node server | Avoid heavy desktop wrapper initially; need robust local control authentication |
| ADR-003 | Accepted for the source of truth | Declarative filesystem-owned workspace definitions | Transactional writes, locking and migrations remain pending |
| ADR-004 | Proposed | Pure engine + adapters | Shared UI/CLI behavior, easy tests; boundaries should remain pragmatic |
| ADR-005 | Proposed | Per-run state and listeners | Avoid shared test contamination; resource caps and cleanup essential |
| ADR-006 | Proposed | No arbitrary scripts / proxy in 0.1 | Reduces attack surface; some imports cannot be faithfully represented |
| ADR-007 | Accepted for the core MVP | HTTP first, OpenAPI after the core MVP | Ship the checkout workflow first and evaluate demand for import |
| ADR-008 | Proposed | Apache-2.0 source and separate OFL fonts | Permissive reuse and patent terms; requires maintainer authorization and notices |
| ADR-009 | Proposed | Medeo Sans/Mono, no remote font loading | Consistent multilingual UI and code readability; pinned assets need license check |
| ADR-010 | Proposed | No telemetry or account for local core | Trust and offline operation; adoption measurement must be opt-in |
| ADR-011 | Accepted for strict input and M1.04a canonical output | Strict UTF-8 JSON, explicit BOM and decoded duplicate-key rejection, safe JSON policy, and bounded canonical output | Output uses the exact key order, number and Unicode profile specified by ADR-019. |
| ADR-012 | Proposed | Redacted traces by default | Diagnostics without accidental payload exposure; cannot guarantee all secrets detected |
| [ADR-013](#adr-013--static-code-quality) | Accepted | Type-aware ESLint and model boundary checks | Dedicated formatter deferred to the beginning of M4 by maintainer decision |
| [ADR-014](#adr-014--testing-foundation) | Accepted within M0.05 scope | Node.js Test Runner and unified verification | No additional test dependencies for the current foundation |
| [ADR-015](#adr-015--foundation-ci-and-supply-chain-verification) | Accepted | Hosted Foundation matrix, minimum runtime and supply-chain evidence | All five checks passed on the Foundation merge and are required on protected main |
| [ADR-016](#adr-016--workspace-v1-domain-contracts) | Accepted — initial static Workspace v1 contract scope | Initial Workspace v1 domain contracts | Validation, runtime semantics and additional format decisions remain open |
| [ADR-017](#adr-017--workspace-v1-runtime-validation-architecture) | Accepted | Workspace v1 runtime validation | Bounded safety, Draft 2020-12, reviewed Ajv 8.20.0 graph, stable diagnostics and a separate semantic stage |
| [ADR-018](#adr-018--workspace-storage-architecture-bounded-parsing-and-filesystem-confinement) | Accepted within M1.03c scope | Workspace storage architecture, bounded parsing and filesystem confinement | Authorized local root, bounded cross-file acceptance and immutable snapshots |
| [ADR-019](#adr-019--canonical-json-serialization-and-workspace-revision-identity) | Accepted within M1.04a–b scope | Canonical JSON serialization and version 1 workspace revision identity | Bounded public output, same-load fixture bytes and revision-bearing immutable snapshots. |
| [ADR-020](#adr-020--authorized-workspace-persistence--atomic-replacement) | Accepted with M1 completion amendment | Authorized single-definition replacement under a portable ordinary-file policy | Storage retains its private grant and replacement mechanism. |
| [ADR-021](#adr-021--revision-preconditions--workspace-writer-coordination) | Accepted with M1 completion amendment | Opening edit-base provenance, writer coordination and manual recovery | A guarded public editor reuses the accepted private mechanism. |
| [ADR-022](#adr-022--production-filesystem-metadata-qualification--preservation) | Withdrawn for v0.1 | Exhaustive filesystem metadata qualification and preservation | Feasibility evidence remains available. |

## ADR-001 — Node.js 22 runtime

**Context**

The project needs a shared compatibility policy for development, testing, builds, CI/CD and production runtime. The maintainer approved Node.js 22 in M0.01 and verified Node.js 22.23.5 with npm 10.9.9 on Windows in M0.01a.

**Original decision on 2026-12-01**

The maintainer approved the foundation through M0.02. Support Node.js `>=22.21.0 <23.0.0`, pin Node.js 22.23.5 for development and CI, and pin npm 10.9.9 for development. Use strict TypeScript and ESM. Use npm workspaces under `apps/*` and `packages/*`, with internal names under `@api-scenario-studio/*` and a single npm-generated root `package-lock.json`. The root package is private at version 0.1.0. Save dependency versions exactly. Use UTF-8 and LF for project text, with CRLF for Windows batch scripts.

**Toolchain amendment approved on 2026-12-05**

Pin Node.js 22.21.0 and its bundled npm 10.9.4 for development, package installation, builds, tests and baseline CI. These pins supersede Node.js 22.23.5 and npm 10.9.9. The application runtime range remains `>=22.21.0 <23.0.0`. Keep the exact toolchain guard separate from the runtime guard. npm updated only the root npm engine in lockfile version 3. [Official Node.js release](https://nodejs.org/en/blog/release/v22.21.0) · [Local verification](implementation-status.md#2026-12-05-toolchain-maintenance) · [Downgrade security review](10-security.md#2026-12-05-toolchain-downgrade)

**Final PR #16 acceptance on 2026-12-05** The independent technical review returned **APPROVE** at `a1e9f9488b61778bf3b91f65ebb646e4800e1e85`, with all five required hosted checks successful. The maintainer confirmed the exact pins and conditionally accepted the documented residual risks for current local development and existing hosted CI under the recorded workspace, archive, installation, network and M4.1 restrictions. Upstream findings remain unresolved. Public distribution, untrusted inputs and future dependency versions require separate review. A fresh toolchain and dependency security review is mandatory before M6.1. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47511970301) · [Acceptance scope and release requirements](10-security.md#maintainer-acceptance-and-release-requirements)

**M0.03 amendment on 2026-12-01, accepted through the M0.04 task submission**

Pin TypeScript 6.0.3 as a root development dependency. Microsoft publishes it as a stable release. Its JavaScript-based compiler needs no native build dependency and declares Node.js `>=14.17`, which covers the project range. The npm distribution has no npm dependencies or install hooks. Use a shared strict ES2023 configuration with NodeNext modules and resolution, explicit ambient types and enabled declaration and source maps. Keep package-specific paths in the package config. The root solution references the model project. Packages consume its compiled ESM and declarations through its public export. [Microsoft release](https://github.com/microsoft/TypeScript/releases/tag/v6.0.3)

**Alternatives considered**

A range alone would allow development and CI to select different patch versions. Requiring the exact patch at runtime would exclude supported Node.js 22 releases. Independent package installs would require multiple lockfiles. The chosen policy combines a supported runtime range, an exact development baseline and one root install.

**Consequences**

Verify the exact development versions before npm operations. `engines` and `engine-strict` apply npm's compatibility checks. The Node.js guard enforces the runtime range and must run explicitly before `npm ci --ignore-scripts`. The development toolchain guard checks the pins and queries the active npm CLI. Version-manager files and `packageManager` require compatible tooling to select versions automatically. Review any pin changes and document the decision. A Node.js major change requires explicit maintainer approval. The internal namespace establishes no public npm scope ownership. CI workflows are scheduled for M0.07. ADR-002 through ADR-012 and the proposed libraries remain subject to review.

For compiler upgrades, verify Node.js and platform support, distribution dependencies and licenses, compiler option changes, declaration compatibility, and integration with the selected lint and test tools. Review the native distribution and tooling APIs explicitly before adopting TypeScript 7. [Microsoft TypeScript 6.0 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/)

## ADR-013 — Static code quality

**Context**

Workspace packages need consistent static checks for TypeScript safety and architectural boundaries, plus reproducible formatting as tooling becomes available. The toolchain must run on Node.js 22.

**Decision on 2026-12-01**

Pin ESLint 10.16.0, @eslint/js 10.0.1, typescript-eslint 8.74.0 and globals 17.15.0 as root development dependencies. The maintainer authorized these exact versions subject to review. Use flat configuration and the `recommendedTypeChecked` preset with TypeScript project service for production, supplemented by explicit module and promise rules. Require zero warnings and exercise negative diagnostics with the real config. Keep compile-time consumer fixtures syntax-linted with narrow exceptions and enforce their semantics with `tsc`. Apply static model boundaries using built-in checks, TypeScript rules and a local rule for relative source paths.

**Maintainer scope decision on 2026-12-01**

Retain type-aware ESLint, strict TypeScript, static model boundaries, EditorConfig and Git text conventions. Defer dedicated formatter selection, installation, configuration, commands and verification to M0.07. Prettier 3.10.1 was reviewed and left out of the installation after its bundled `minimatch@11.0.6` fell outside the exact BlueOak exception and two other bundled versions matched known advisories. Evaluate license coverage and advisory applicability for the exact distributions considered in M0.07. [Dependency findings](../THIRD_PARTY_NOTICES.md#deferred-prettier-candidate)

**M0.07b amendment on 2026-12-01, accepted through the M0.07b task submission**

Retain ESLint, EditorConfig and Git text conventions through M1–M3. Move the seven deferred M0.04 criteria for formatter selection, installation, scope and verification to the beginning of M4, before substantial React and UI component implementation. Review candidate compatibility, coverage, license and security evidence before approving an exact version. Prettier 3.10.1 and ESLint Stylistic 6.0.1 remain outside the installation. Keep the two existing BlueOak exceptions at their exact approved versions. This decision resolves M0.07 criterion 70. Formatter implementation and its checks remain deferred. [M4 formatter prerequisite](11-delivery.md#m4-formatter-prerequisite) · [Historical candidate review](../THIRD_PARTY_NOTICES.md#m007a-formatter-review)

**Alternatives considered**

Legacy ESLint configuration would add a second configuration approach. Syntax-only lint cannot identify unsafe TypeScript operations or promise misuse. Running a formatter through ESLint would couple formatting to correctness checks. A separate architecture plugin would add dependency overhead for the present package layout. ESLint flat configuration combines official presets with one local path check and keeps lint runnable before build output exists.

**Consequences**

The ESLint tooling expands the development graph. Recheck engine, peer, license, bundled component and advisory evidence when pins change. The static rules cover the model's current layout and explicit host access. Maintain representative negative tests as new Node.js and browser workspaces define their own environments. The maintainer accepted M0.04 in its revised scope through the M0.05 task submission.

**M4.1 amendment approved on 2026-12-04**

Pin ESLint Stylistic 6.0.1 as a root development dependency. Use a scoped syntax-only flat configuration for Studio and Control Server JS, TS and TSX and their tests. Retain the existing type-aware correctness lint and do not send CSS, JSON, Markdown, generated output, lockfiles or `design/` through the formatter. Keep the check read-only in `verify` and expose fixes through `format`. Preserve the two embedded MIT notices. [Formatter results](implementation-status.md#m41-local-checkpoint) · [Bundled notices](../THIRD_PARTY_NOTICES.md#eslint-stylistic-601-bundled-mit-notices)

## ADR-014 — Testing foundation

**Context**

The foundation has runtime and quality regressions, one model package and a compile-time consumer fixture. Shared verification needs to work from a clean install with current dependencies and real local resources.

**Decision on 2026-12-01**

The maintainer authorized the Node.js Test Runner and `node:assert/strict` for M0.05. Keep model unit tests and strict `tsc` consumer fixtures alongside the model. Put cross-package and shared infrastructure integration tests at the root. Use unique owned filesystem resources, IPv4 loopback listeners on ephemeral ports, bounded subprocesses and requests, and explicit cleanup. Connect required checks in sequence through npm scripts. Build production once per aggregate invocation and stop at the first failure.

**Alternatives considered**

Vitest, Jest and Mocha would bring framework dependencies for behavior the built-in runner already supports. Coverage libraries would add a dependency for a small amount of executable code. A custom verification runner would duplicate npm script composition. Select React component and browser tools separately when those production entry points exist.

**Consequences**

Verification needs no external services after installation by design. Coverage uses experimental Node.js functionality and reports loaded compiled model JavaScript from unit tests. Use the compiled paths with remapping disabled to keep the metric aligned with the selected files. Coverage of type-only code and a numerical coverage gate are outside this baseline. Product contract, integration and end-to-end tests follow their matching milestones. [Test architecture](11-delivery.md#test-architecture)

## ADR-015 — Foundation CI and supply-chain verification

**Date and status**

2026-12-01. Implemented locally in M0.07a, verified on GitHub in M0.07b and accepted by the maintainer through the M1.01 task submission.

**Context**

The first Foundation packages need reproducible verification on the three supported operating systems. Development uses exact Node.js and npm pins, while the compiled model declares a lower runtime boundary.

**Original decision**

Use the reviewed official Actions below on GitHub-hosted Ubuntu 24.04 x64, Windows Server 2025 x64 and macOS 15 arm64. Run the existing root verification commands with Node.js selected from `.node-version` and its bundled npm 10.9.9. Keep an independent check for the compiled model on Ubuntu at Node.js 22.21.0. Use a single online audit and installed development SBOM job. Grant `contents: read`, disable checkout credential persistence and cache restoration, and keep only the SBOM artifact for seven days.

| Action | Release and immutable commit | License |
|---|---|---|
| `actions/checkout` | [v7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1), [`3d3c42e5aac5ba805825da76410c181273ba90b1`](https://github.com/actions/checkout/commit/3d3c42e5aac5ba805825da76410c181273ba90b1) | MIT |
| `actions/setup-node` | [v7.1.0](https://github.com/actions/setup-node/releases/tag/v7.1.0), [`949feb2413d6458794dcd2491c4babbbce0c15c1`](https://github.com/actions/setup-node/commit/949feb2413d6458794dcd2491c4babbbce0c15c1) | MIT |
| `actions/upload-artifact` | [v7.0.2](https://github.com/actions/upload-artifact/releases/tag/v7.0.2), [`cf430e030ddbb5b0abf93d22962f4752f3646cd9`](https://github.com/actions/upload-artifact/commit/cf430e030ddbb5b0abf93d22962f4752f3646cd9) | MIT |

GitHub tag refs resolve directly to those commits. The actions use internal Node.js 24 and require runners compatible with that action runtime. Checkout and setup-node document Actions Runner 2.327.1 or later. Artifact upload uses the GitHub.com artifact service.

**Toolchain amendment approved on 2026-12-05**

All five jobs select Node.js 22.21.0 from `.node-version` and use its bundled npm 10.9.4. Each job logs both versions and runs both guards before installation. The independent Ubuntu compiled compatibility job explicitly asserts Node.js 22.21.0 when running its existing tests. The build already uses that version, so one setup step serves the whole job. Preserve the required check names, the three-platform matrix, the browser checks and screenshot artifacts, both online audits and verified SBOM generation. The action pins and their internal runtime are unchanged. [Current workflow](../.github/workflows/ci.yml)

**Installation security follow-up** Keep the reviewed archive URLs and SHA-512 digests, registry TLS verification, scripts-disabled installation and isolated, bounded `pull_request` jobs without repository secrets. Integrity is checked over the archive stream and does not provide an extraction resource budget. Application audits and SBOMs leave bundled Node.js and npm advisories to separate review. [Install trust and containment](10-security.md#installation-integrity-and-containment)

**Alternatives and rationale**

A single-OS job would leave portability untested. Duplicating the audit on each platform adds registry calls for the same lockfile. Uncached installs give the initial hosted run a clean baseline. The built-in npm SBOM and audit cover the current installed graph without adding tooling.

**Consequences**

Both Foundation runs completed all five jobs successfully. Main points to the reviewed squash merge `f7bac581bb5d29264ce2ffef6061ffac09690bce` and requires all five checks from GitHub Actions. Its audit and development SBOM job succeeded and retained the SBOM artifact. The online audit can fail on advisories or registry availability. Installed npm inventories can omit embedded code, packages for other platforms and action dependencies. [PR run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46734195630) · [Main run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46736936015) · [Final acceptance](implementation-status.md#final-foundation-acceptance)

## ADR-016 — Workspace v1 domain contracts

**Date and status**

2026-12-01. Accepted — initial static Workspace v1 contract scope. The maintainer accepted the implemented contracts after independent architecture review of PR #2. The review found no blocking defects in the static model. [Review and verification evidence](implementation-status.md#independent-review-and-hosted-baseline)

**Context**

The workspace specification and checkout example define v1 manifests, services with fixed rules and state effects, and ordered scenarios with status and JSON assertions. The format table previously required a fixed response even when a sequence was present. Other supported engine and runner concepts lacked a precise persisted shape.

**Accepted decision**

- Use Workspace `schemaVersion: 1` and public readonly definition properties and ordered arrays in a dependency-free, platform-independent model package. Preserve the established JSON type family, schema-version API, and checkout reference workspace.
- Adopt the implemented workspace manifest, defaults, service and listener forms. A rule has exactly one of `response` or `sequence`. A sequence contains ordered responses and a policy of `repeatLast`, `cycle` or `exhaust`.
- Use `name` for header and query selectors and `pointer` for body and state selectors. Support `eq`, `exists`, `contains` and `oneOf` with the implemented operator-specific `value` requirements.
- Use JSON-compatible request and response bodies and string or string-array header values. Preserve the distinction between an absent body and explicit JSON null. Adopt the `set`, `remove` and `increment` state effect forms.
- Adopt the sequential scenario representation, origin-form request targets, status, JSON and header assertions, and captures with `name` and `pointer`. Allow explicit JSON `extensions` objects on manifests, services, rules, scenarios and steps. [Field-level decisions](04-workspace-format.md#fields-and-semantics)

**Alternatives**

Requiring a fixed response as a sequence fallback adds precedence semantics absent from the engine specification. Adding a separate mode field would change existing fixed-response files. Coupling the model to a validation library would mix the static package boundary with an implementation choice reserved for M1.02.

**Consequences**

Typed consumers can check shape, required fields and union relationships using built declarations. Runtime validators receive untrusted values as `unknown` and must verify bounds, syntax, safe keys and unknown fields. Loading owns cross-file and filesystem checks. The runtime owns transport behavior, mutable state, sequence counters and run variables. [Runtime validation matrix](04-workspace-format.md#runtime-validation-requirements)

**Unresolved questions**

Approval covers the initial static contracts. Validation behavior, runtime semantics and additional Workspace v1 features remain open at the milestones in the format specification. Resolve stored template representation and the fields allowed to carry templates before implementing validators that could reject supported template inputs. [Open format decisions](04-workspace-format.md#open-format-decisions)

### Proposed M1.02 validation direction

The independent reviewer recommends evaluating a hybrid approach. Use JSON Schema Draft 2020-12 as the candidate public dialect and review a modern Ajv version as the primary candidate for structural validation. Run explicit JSON safety and resource-bound checks before structural validation. Follow with dedicated semantic checks and report issues through stable application-owned diagnostics. Verify that validation leaves inputs intact, with implicit type coercion, automatic removal of unknown fields, automatic default insertion and remote schema fetching disabled.

A dedicated `@api-scenario-studio/validation` package is a candidate boundary. It could share schemas, safety checks and diagnostics across loading and other consumers while keeping the model dependency-free and filesystem work in storage. Confirm this placement against its real consumers before adding a workspace package. Exact versions, package placement, licensing review, security configuration and the diagnostic contract remain unapproved. ESLint's existing transitive Ajv 6.15.0 remains in the development graph. M1.02a records the evaluated proposal in [ADR-017](#adr-017--workspace-v1-runtime-validation-architecture).

## ADR-017 — Workspace v1 runtime validation architecture

**Date and status**

2026-12-02. Accepted under the M1.02b maintainer authorization after reconciling the M1.02a specification and verifying attribution, the exact graph, registry integrity and candidate advisories.

**Context**

ADR-016 establishes the initial static model and literal checkout definitions. Workspace input needs a safe bounded JSON entry point, public schemas, local semantics and stable diagnostics that work across CLI and Studio.

**Decision**

- Add a dedicated validation workspace that consumes model and Ajv 8.20.0. Storage and future contract adapters consume validation. Read trusted Draft 2020-12 assets from the package and compile once in the local Node service. Studio can use that service under restrictive CSP. Keep browser-local standalone generation available for a future build decision.
- Own parsed data after descriptor-based inspection and copy. Classify versions before v1 structure. Run explicit TypeScript semantics after structure. Return bounded application diagnostics with stable codes, safe instance paths and no engine-specific errors. Storage owns stable snapshots and compatibility bytes.
- Maintain explicit schemas and hand-authored TypeScript together with runtime and declaration cases. Publish the exact schema assets through package subpaths. Draft 2020-12 is the Workspace v1 dialect. Future OpenAPI import requires dialect-specific rules.
- Add opt-in tagged template fields for responses and scenario requests. Preserve literal JSON, enforce exclusive body modes and exactly one request target, and adopt the specified in-memory bounds. M1.02c covers HTTP and template semantics, including name collisions and lookup scope. [Validation contract](17-validation.md)

**Alternatives and consequences**

Validation inside model adds runtime dependencies to a platform-independent domain package. A schemas-only package creates another release boundary. Zod or handwritten structural checks require an independently maintained mapping to the public wire schemas. Compile-once Ajv adds startup work and a Node-only compiler. Build-time standalone validation adds generated provenance, helper linkage and distribution checks and remains a future browser option.

**Evidence and remaining stages**

The installed npm graph preserves ESLint's Ajv 6.15.0 and includes Ajv 8.20.0 with fast-deep-equal 3.1.3, fast-uri 3.1.9, json-schema-traverse 1.0.0 and require-from-string 2.0.2. Registry archive hashes and resolved pins match the review. The 17 embedded JSON Schema meta-schemas match exact historical snapshots and carry the retained BSD-3-Clause notice. Schema tests enforce scalar comparisons and exclude payload uniqueness keywords. [Dependency evidence](17-validation.md#exact-dependency-review) · [Attribution](../THIRD_PARTY_NOTICES.md#ajv-8200-embedded-json-schema-meta-schemas)

M1.02b local acceptance is recorded. M1.02c retains the structural and generic JSON entry points and adds the complete single-document validators documented in the validation contract. The model, schemas, approved dependencies and attribution retain their accepted scope. M1.03 owns parsing, filesystem and cross-file checks. M2/M3 own transport, template rendering, runtime state and capture evaluation. The remaining Workspace v1 format and later milestone decisions retain their existing scope. [Delivery sequence](17-validation.md#m102b-and-m102c-implementation-sequence)

## ADR-018 — Workspace storage architecture, bounded parsing and filesystem confinement

**Status** Accepted within the M1.03c authorization.

**Context and accepted scope**

The local M1.03a baseline passed with 181 runtime tests and 62 negative declaration cases. M1.03b accepts the dedicated Storage boundary and the established safe JSON profile. ADR-003 accepts declarative filesystem-owned definitions as the source of truth. ADR-011 accepts strict UTF-8 JSON with explicit rejection of a leading BOM, duplicate decoded keys and unsafe JSON. Transactional writes, locking and migrations remain later work. Canonical key ordering, number spelling and revision hashing belong to M1.04.

**Implemented decision ledger**

| Decision | Accepted implementation or deferral |
|---|---|
| Parser and file ingress | Keep bounded syntax preflight plus native parsing and the existing result shape. Add the derived direct-text ceiling and independent byte checks. Preserve numbers and escaped Unicode. |
| Root, links and scope | Authorize the canonical target in a trusted callback and bind an opaque capability to its identity. Check static layout, regular single-link documents and supported filesystem evidence. Refuse observed changes. Hostile local writers and undetectable mounts or aliases are outside the portable guarantees. |
| Reads and budgets | One handle at a time, available protective flags, explicit position and one overflow byte. Charge the final path sample to the original inspection budget. Count up to 10,000 rules across all supported services. |
| Cross-file acceptance | Use distinct service and scenario ID indexes and resolve requests by exact service ID. Reject duplicate physical sources and preserve manifest order. |
| Public API | Require a genuine authorized root token for complete loading. Deep-freeze the loader's privately owned definitions and source metadata with private lookup indexes. Preserve the individual-document candidate API for its established use. |
| Compatibility | Retain exact original bytes for each newer source and resample all read sources before complete compatibility publication. A newer manifest supplies no traversal plan. Definite errors take precedence. An unknown newer service can make an otherwise missing service ID indeterminate. |
| Fixture keys | Use exact manifest-relative paths. Check the first decoded pointer token against the namespace for lookups without an explicit default. Runtime owns deeper lookup, defaults and rendered types. |
| Declaration graph | Install exact dev-only `@types/node@22.20.7` with `undici-types@6.21.0` after registry, archive, TypeScript, attribution and audit checks. |

Atomic disk state, write preconditions and stronger namespace isolation require separate design. Sampled metadata provides best-effort evidence for ordinary changes. Independent review and hosted checks were pending at local acceptance. The published implementation later completed both. The existing parser retains its platform-independent scope. [Storage and platform contract](18-storage.md) · [Dependency notices](../THIRD_PARTY_NOTICES.md#storage-node-declarations)

## ADR-019 — Canonical JSON serialization and workspace revision identity

**Status** Canonical output and version 1 revision framing remain accepted under M1.04b authorization. The implementation completed independent engineering review and passed all required hosted checks before and after merge. [Final implementation acceptance](implementation-status.md#m104-final-implementation-acceptance)

**Context**

Workspace v1 has an accepted strict UTF-8 input profile and a read-only accepted snapshot model. M1.04 needs deterministic bytes for individual definitions and a versioned identity for the accepted workspace. Approved input can expand during pretty printing. Raw fixture bytes and accepted JSON data carry different identity semantics.

**Implemented under M1.04a authorization**

- Storage exposes `serializeCanonicalJson`, admits `unknown` through the public generic Validation API and emits its owned tree through a private, ambient-free ECMAScript emitter. The wrapper measures UTF-8 chunks through its scoped `Buffer.byteLength` permission. Results contain canonical text and exact byte length or a stable, private diagnostic for invalid input, input resource limits, output size or internal failure.
- The project profile uses UTF-8, no BOM, two ASCII spaces per indentation level, one ASCII space after each property colon and exactly one final LF. Object keys sort recursively by decoded UTF-16 code units, including numeric-looking keys. Arrays preserve order. ECMAScript tokens preserve finite binary64 values, with explicit `-0`. Native primitive quoting preserves exact string units through lowercase escapes for lone surrogates and retains valid supplementary characters.
- The dedicated emitter avoids special JavaScript index-property enumeration order, `toJSON` hooks and unbounded whole-output stringification. A fully custom number and string serializer would duplicate standardized algorithms. RFC 8785's compact layout, loss of the sign of zero and rejection of lone surrogates differ from this profile.
- Both the inherited compact admission budget and the independent canonical output budget are 5,242,880 UTF-8 bytes. Closing whitespace and the final LF count. Admitted content that expands beyond this limit remains loadable and participates in the revision. Existing Proxy reflection and filesystem threat model limits continue to apply. Byte and traversal limits constrain logical work and allow engine-dependent temporary allocations and comparison-sort costs.
- Strict reparsing and re-emission preserve membership, array order, exact string units, finite numeric values and the sign of zero. Permanent evidence includes literal byte vectors, resource boundaries, 512 seeded examples and the four maintained checkout definitions loaded through production Storage and revalidated.

**Accepted and implemented in M1.04b**

- Use Node.js SHA-256 over the version 1 frame. The 39-byte domain consists of ASCII `API Scenario Studio workspace revision` and one terminating NUL. The version and document count follow as unsigned 16-bit big-endian integers. Each record contains one kind byte, unsigned 32-bit big-endian path length, exact UTF-8 path, unsigned 32-bit big-endian content length and content. Kind codes 01–04 identify manifest, service, scenario and fixture. Reserve 05 for M5 linked contracts. Sort exact logical paths globally in UTF-8 byte order. Publish 64 lowercase hex characters.
- Measure and then emit canonical definitions through the same bounded emitter. Require matching byte counts. Derived bounds are 56,842,882 bytes for one definition and 291,554,945 for all definitions. Fixture records contain exact raw bytes retained privately from the same authorized reads under the existing aggregate raw budget.
- Compute privately after cross-file acceptance. Release temporary fixture references and run final filesystem verification before constructing the frozen snapshot with its required readonly `revision`. Observe cancellation before publication. Candidates, compatibility and failures carry no ordinary revision. Revision failures use sanitized internal diagnostics. The digest identifies content and grants no authorization. Existing filesystem sampling and TOCTOU limits apply.

M1.04c verifies workspace round-trip, revision determinism and both expansion boundaries through public Storage operations. Future operations that consume a snapshot as trusted input require their own provenance contract. Workspace writes, locking, transactions, migrations and revision conflict handling retain their later milestones. [Canonical profile and frame specification](19-canonical-revision.md) · [M1.04 acceptance](implementation-status.md#m104-final-implementation-acceptance)

## ADR-020 — Authorized Workspace Persistence & Atomic Replacement

**Status** Accepted on 2026-12-03 within the approved private M1.05 single-file scope. Initial review authorization was based on the accepted M1.04 implementation and the submitted M1.05a architecture summary. The full local M1.05a specification and experiment report were reconciled during implementation. Independent review accepted the cumulative M1.05 implementation under the private ADR-020 scope after both corrective findings were closed. [M1.05 acceptance evidence](implementation-status.md#m105-independent-implementation-acceptance)

**Context** Workspace v1 has an accepted read-only loader and content revision. A valid snapshot shape and its content digest convey no mutation authority. Future edit and import paths need distinct write consent, whole-workspace validation and accurate failure reporting.

**Alternatives** Replace one existing definition, apply sequential per-file replacements with visible partial failures, or design a multi-file transaction and recovery protocol. Sequential and staged/manifest-last designs expose intermediate file sets. A journal adds recovery state and still needs an independent visibility model for external readers.

**Decision** Storage may privately replace one existing manifest, service or scenario at its exact admitted path with unchanged top-level IDs, per-kind path membership and rule/step ID sets. Manifest reference order can change with newly assigned source indices. Bind a revocable 300,000 ms monotonic grant to the exact authenticated read root and target, with one synchronous claim and a final check adjacent to dispatch. Derive a trusted edit base and plan from confined same-read evidence. Validate the entire proposal, preserve exact fixture bytes and charge actual representations. Exclusively stage in the verified parent with bounded positioned writes, exact readback, file sync and confirmed close. Recheck all original sources, stage and destination and dispatch one rename with zero retries. Record pre-dispatch failure, confirmed replacement and indeterminate outcome independently of cleanup and advisory cancellation. Confirmed replacement carries private expectations for a fresh authorized complete load. Attach its immutable snapshot only after comparing the revision, exact selected bytes, expected replacement identity and unchanged source evidence from those same reads.

**Constraints and consequences** Portable path sampling leaves TOCTOU intervals. File sync and directory sync carry separate evidence. A new identity can carry different ACLs and lose ADS or other platform metadata, as demonstrated on NTFS. Unknown metadata eligibility rejects before staging. Only private tests qualify resources they construct and control. M1.06 must establish a production qualification or preservation policy, enforce logical revision and exact selected-byte preconditions, preserve drafts and coordinate app writers before public editing. Rule and step creation and removal need a later contract before Studio editor acceptance.

**Remaining decisions** Production metadata evidence and filesystem profiles, supported durability claims and public editor integration. ADR-021 covers the accepted private edit-base and writer coordination lifecycle. Multi-file atomicity, import commit, recovery and migration require separate approval. ADR-003 retains its declarative source-of-truth scope. [Persistence specification, experiments and permanent test plan](20-workspace-persistence.md)

**Accepted M1 completion amendment on 2026-12-03** Reuse the private replacement and verification mechanism through the guarded Storage editor for one existing definition. Admit ordinary user-controlled local folders under the portable eligibility policy. Preserve admitted POSIX mode and owner/group, use ordinary inherited Windows access, and disclose that extended metadata can change or disappear. Require file sync and classify directory sync separately. [Public persistence contract](20-workspace-persistence.md#public-editing-in-v01)

## ADR-021 — Revision Preconditions & Workspace Writer Coordination

**Status** Architecture and independent implementation review accepted through M1.06a–c.1 on 2026-12-03 within the private scope. M1.06-R01 and M1.06-R02 are closed. Production metadata qualification, recovery and public activation retain separate gates. [Independent acceptance record](implementation-status.md#m106a-c1-independent-private-acceptance)

**Context** Revision v1 can remain constant when the selected document's representation changes. Private ADR-020 grants and optional bases do not establish editor-opening provenance or serialize different grants or processes. The public Storage API is read-only.

**Alternatives** Compare a local queue, an exclusive filesystem marker, platform advisory locking, single-owner delegation and a combination of local and cross-process ownership. Compare editor-owned volatile drafts with an application draft store.

**Decision** Bind an opaque edit base to the actual editor session, authorized canonical root, stable target and exact length and SHA-256 from the same authorized opening load. Require both the original base and the expected Revision v1 against one fresh acquisition. Separate this lifecycle from the existing 300,000 ms single-use grant. Keep one workspace per process, four editor sessions and base associations, two manager snapshot slots, an 86,400,000 ms monotonic base lifetime, 5,242,880 UTF-8 bytes and UTF-16 units per draft or submission, and sixteen compact receipts. Keep drafts in the editor and distinguish confirmed mutation from accepted current workspace state. The private implementation puts the operation under a Storage-owned FIFO with one active and three waiting saves and exclusive `.studio-local/writer-v1.lock` ownership on qualified test resources. The 10,000 ms queue timeout limits waiting time. The active owner retains ownership through required verification and cleanup.

**Constraints and consequences** Cooperating processes use the private M1.06c coordinator. Independent filesystem activity uses the sampled ADR-020 model. An uncertain marker or orphan must never be removed automatically. Public activation requires affirmative production metadata qualification, a reviewed interrupted-operation reconciliation and recovery path, and a separate activation decision. ADR-022 proposes production metadata qualification and preservation. ADR-003 remains accepted only for declarative filesystem-owned definitions. [M1.06 specification and evidence](21-revision-coordination.md)

**Private implementation checkpoint** M1.06c binds local admission to the authorized filesystem identity and places the complete save under exclusive marker ownership. Consent precedes admission and grant issuance follows ownership. The test-owned Windows profile records marker directory sync as unavailable. Qualification of a durable production profile and approval of the offline reconciliation procedure remain separate decisions. [M1.06c contract](21-revision-coordination.md#21-m106c-private-coordinator-checkpoint)

**Accepted M1 completion amendment on 2026-12-03** Keep the accepted opening evidence, FIFO, exclusive marker and editor lifecycle. Storage may initialize and verify the fixed coordination directory on the first authorized save. The public API keeps the submitted draft and requires a fresh opening after conflict. Manual recovery stops cooperating writers, preserves uncertain files, inspects the workspace and establishes a new editing base. [Manual recovery](21-revision-coordination.md#manual-recovery-for-v01)

## ADR-022 — Production Filesystem Metadata Qualification & Preservation

**Status** Proposed at the M1.06d.1 checkpoint and withdrawn for v0.1 on 2026-12-03. The portable ADR-020 and ADR-021 amendments supersede this approach. Keep the historical proposal and feasibility evidence. [Product-first decision](23-product-first-mvp.md#adr-disposition)

**Context** Ordinary user-owned JSON files in local Git repositories are the primary use case across Windows, Linux and macOS. Replacement can publish exact content and a new identity while changing access policy or dropping extended metadata. NTFS, ext4 and APFS require distinct positive evidence. Production and test-only qualification have separate trust boundaries.

**Alternatives** Compare portable Node qualification, managed provisioning with live eligibility, a first-party Node-API adapter and a separately packaged native helper. Compare native replacement where equivalent metadata cannot be verified around ADR-020's existing rename.

**Proposal** Use a minimal first-party Node-API adapter to qualify admitted profiles and verify metadata under the existing Storage ownership boundary. Retain the single same-parent rename for profiles that prove stage eligibility and equivalent final metadata. Require affirmative parent, stage and marker ownership and confidentiality, per-operation file and namespace evidence and bounded post-write checks. A separately approved managed profile can serve as a fallback. Keep other workspaces read-only. Require assisted reconciliation and a reviewed recovery path before general activation.

**Consequences and gates** Operating-system privileges and namespace capabilities may exclude otherwise ordinary installations. Each enabled tuple requires proven metadata coverage, trusted installation, applicable Node compatibility, fault and recovery acceptance, and explicit release approval. A changed native mutation primitive requires an ADR-020 amendment. This proposal leaves ADR-020 and ADR-021 in their accepted private scopes. It adds no component, runtime behavior or public API. [Contract, feasibility and sequencing](22-filesystem-metadata.md)

## ADR-023 — Studio control boundary

**Status** Accepted for M4.1 on 2026-12-05 after repeat independent source review of PR #14 at `88298bce313fd7d8d6ce6607c26217b76b354396`. The technical review returned **APPROVE** and accepted M41-R01–M41-R08 with no new blockers. Acceptance covers the M4.1 control boundary, the exact Fastify 5.12.8 pin and its required local protections. [Acceptance record](implementation-status.md#m41-final-independent-acceptance)

**Context** Studio needs an authenticated local API while workspace-defined mock traffic may include arbitrary responses. Browser cookies are shared across ports on the same host, and DNS rebinding can direct an unexpected Host to a loopback listener.

**Decision** Run Fastify on an IPv4 loopback ephemeral port with exact socket peer and raw Host matching, no proxy trust, exact Origin on mutation and rejection of other browser Fetch Metadata sites. A one-time launch-fragment token exchanges for an independent bearer and CSRF token. Use authorization headers instead of ambient cookies. Keep token state in process memory with one session per launch. Use a cookie-free CSP-restricted asset origin. Accept four explicit trusted host assets without mapping a URL to disk. Pin one Storage snapshot and delegate each mock listener and its request journal to the shared Mock Runtime. Hold per-service start and stop ownership until the operation settles and drain all owned listeners on shutdown.

**PR #16 security correction** Authorization and bootstrap exchange use bounded `rawHeaders` parsing into a case-insensitive multivalue `Map`. Reject unsafe names and ambiguous security headers. Disable native count truncation, keep the 16 KiB native parser ceiling, and enforce 128 occurrences and 16 KiB of represented header fields in the application. Keep exact security checks and constant-time token comparison. This removes the affected application path while CVE-2026-21710 remains present in Node.js 22.21.0. The independent review accepted the correction and its regression coverage. [Final acceptance](implementation-status.md#pr-16-final-acceptance) · [Downgrade assessment](10-security.md#2026-12-05-toolchain-downgrade)

**Serializer pin on 2026-12-06** The maintainer requested `fast-json-stringify@7.3.11`. Use a root npm override so Fastify and its serializer compiler resolve the same exact distribution. Keep the existing Fastify pin and serializer configuration. Review the pin before introducing response schemas to Control. The existing browser, local execution and pre-release security review requirements continue to apply. [Dependency review](24-m41-dependency-review.md#fast-json-stringify-7311-pin)

**Alternatives considered** A cookie-only session would require additional protection against same-host mock-port exposure. Serving UI through the mock listener would put untrusted simulated content at the API's origin. A trusted host may supply prebuilt UI assets to the separate server without a production Vite dev server.

**Consequences** Opening a different workspace or accepting file changes requires restart. A lost session requires a fresh launch. Local malware and access to the launch link are outside the browser-origin boundary. [Implemented API](14-api-cli.md#m41-local-control-checkpoint)

**Frontend build decision on 2026-12-04** The maintainer approved React and React DOM 19.3.1, Vite 8.4.1, Playwright Core 1.65.2, and the exact React declarations. Vite uses `css.transformer: 'postcss'` and `build.cssMinify: false`. The maintained launcher preloads the guard before Vite resolves configuration. It rejects Lightning CSS JS and addon loads and fails the enclosing workflow if a worker records an attempt. Build-only npm dependencies include React and React DOM, with their shipped browser code and notices in the CLI asset bundle. Vite, Rolldown, Lightning CSS and Playwright stay outside the runtime npm installation. The accepted residual risk covers only the approved build graph and guarded configuration. [Qualification and exception scope](24-m41-dependency-review.md#guarded-postcss-qualification)

**Browser and listener decisions** `studio ui` serves the static frontend through the existing Control listener. The client removes the launch fragment and keeps credentials in memory. A separate local notices tab preserves that session. The same-origin API exposes a bounded, authenticated GET probe identified by service and rule. Control supplies the actual loopback destination from its owned listener and the path from an enabled literal rule. The probe forwards no browser credentials, does not follow redirects and returns only HTTP status, correlation ID and a bounded, redacted diagnostic preview. Match decisions and effective payloads come from the shared Mock Runtime. Studio uses the Control journal response as the source for listener state and history. It serializes user actions, supersedes in-flight polling when an action starts and scopes view writes to the current mount. Outstanding mutations retain their ownership across navigation. [Redaction contract](10-security.md#m41-diagnostic-response-previews)

**Browser execution review follow-up** The E2E launcher checks environment overrides before importing Playwright. It uses only pinned, local Chrome Headless Shell with process pipes. The browser context routes HTTP to its test-owned origin and rejects WebSockets. The exact browser binary, notices, exposure and advisory dispositions are tracked separately from the npm audit. The hosted Linux verify job retains six synthetic screenshots. [Browser test boundary and provenance](24-m41-dependency-review.md#chrome-headless-shell-provenance-and-risk)

**Independent evidence and residual risk** All five hosted checks passed on the reviewed SHA. Independent review verified five E2E cases on each of the three hosted platforms, six loader guard regressions on Node.js 22.21.0, and the downloaded screenshots ZIP digest and six PNGs. The maintainer reconfirmed the exact license exceptions and approved Lightning CSS controls. Playwright Core 1.65.2 and Chrome Headless Shell 159.0.8154.6 residual risk is accepted solely for the current local and hosted test workflows with trusted synthetic fixtures. Vulnerabilities remain **unresolved with compensating controls**. Production distribution, untrusted inputs, remote browser connections and future versions require separate review and approval. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47423915505) · [Reviewed screenshots artifact](https://github.com/joghyrt/api-scenario-studio/actions/runs/47423915505/artifacts/15889907463) · [Open risk follow-ups](implementation-status.md#m41-final-independent-acceptance)

## Checkout reference workspace

The M0.06 checkout fixture includes a Catalog request before the two Payments requests to match the first user journey in the static design. The Catalog rule uses a literal `/products/1` path and response body. Fixed IDs, seed, logical time and original synthetic payloads make changes reviewable and comparisons deterministic. Static checks tie the product payload to the response and OpenAPI example without introducing fixture substitution.

The contract stays standalone until manifest and service linkage is specified. The future importer will select it explicitly. The checks exercise maintained files and manifest references. General workspace validation, storage, HTTP and scenario execution, and OpenAPI parsing and import remain milestone work. [Checkout workspace](../examples/checkout/README.md)

## Open decisions to resolve before release

1. Product and package names: trademark and npm availability; domain optional. No clearance has been performed.
2. Maintainer approval of license and precise copyright/NOTICE entries. Confirm authority for all sources before release.
3. Exact versions and transitive licenses of dependencies; browser installation and offline availability. Runtime compatibility tests for project dependencies remain pending.
4. Local control token bootstrap and browser launch UX: select a concrete secure flow and threat-test it.
5. Atomic multi-file import journal design and crash recovery; choose simpler initial scope if needed.
6. Whether to use Node HTTP or Fastify for mock listener: compare path normalization, raw targets and lifecycle behavior with tests.
7. Accessibility implementation for graph editor; start with list and non-interactive graph.
8. User validation of demand, competitive benchmark, distribution target. Claims of market leadership remain aspirational.

Record subsequent ADRs with context, alternatives, decision, consequences and date. Resolve contradictions in specs explicitly rather than silently changing product invariants.

## ADR-024 — Atomic state, owned mock contexts and static HTTP scenarios

**Status** Accepted on 2026-12-05 for M3.1a and M3.1b. Independent source review approved `2b79a17a8e1b1b48a0242f840a30f7fdf8e8e034` with corrections M31-R01 and M31-R02. All five required hosted checks passed, including Windows, Ubuntu and macOS verification. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984) · [Final independent acceptance](implementation-status.md#m31-final-independent-acceptance)

**Decision** Keep state and execution in the shared mock runtime. Use Storage's immutable WorkspaceSnapshot and preserve Workspace v1. Keep initial state, effect values and runtime state separately owned. Match path, method, headers and query, then check sequence availability before parsing the body as in M2.2. Evaluate state after the request predicates. The furthest no-match reason wins in this order from lowest to highest: no enabled rules, path, method, header, query, body, state, sequence exhaustion. A malformed body reached during selection retains the M2.2 input error.

Select the response and next sequence counter without mutation. Check the prepared static response and apply effects in definition order to an isolated JSON object within one synchronous turn. Check depth, compact UTF-8 bytes and aggregate state after each effect. Publish the state, counter, accounting and a context-local commit order together. Stop on the selected rule's engine failure. Delivery and delay follow commit. A disconnect before receipt of a complete request cannot commit. A disconnect after commit retains the transition and records interrupted delivery. The journal keeps completion order.

**State effects** An object set may create an own property; an array set may replace an existing canonical index. Only an object set may replace the root. Remove requires an existing target; array removal compacts the array. Increment accepts only existing finite numbers and requires a finite operand and result. Keep JavaScript number semantics. Reject malformed or unsafe pointers, noncanonical array indices and missing intermediate containers.

**Public contracts** Keep existing exports and the narrow sequence reset. Add openMockContext(snapshot, options?) with optional serviceIds (all snapshot services by default) and AbortSignal. ContextOpenResult has status opened with context, invalid with UNKNOWN_SERVICE, DUPLICATE_SERVICE or UNSUPPORTED_CAPABILITY, infrastructure_error with RESOURCE_LIMIT or LISTENER_START_FAILED, or cancelled with CANCELLED. MockContext exposes revision, getListener(serviceId), recentRequests(), reset() and close(). MockListenerView exposes the loopback URL and a completion journal. Context reset returns reset, busy, closed or infrastructure_error with RESOURCE_LIMIT. Close shares one promise across calls and completes after resource release. Opening cancellation is scoped to opening. A run owns its context privately through terminal cleanup. RuntimeErrorCode includes the opening codes and STATE_EFFECT_FAILED, WORK_LIMIT, RESPONSE_PREPARATION_FAILED, SCENARIO_NOT_FOUND, INVALID_REQUEST, STEP_TIMEOUT, RUN_TIMEOUT, HTTP_FAILED and DECISION_UNAVAILABLE.

**Admission and budgets** Across interactive listeners and contexts, admit at most 100 contexts, four runs, and 20 active or reserved listeners. Reserve the complete listener set and initial state before binding the first socket. Roll back partial startup. Interactive listeners respect configured ports. Run listeners use IPv4 loopback and port 0. Limit logical state to 1 MiB per context, 32 MiB process-wide and JSON depth 64 (root at depth zero). Limit rules to 256 effects and each request to 1,000,000 work units. Charge traversals, comparisons, copies, predicates, effects and preparation; charge bulk linear byte/string work in 64-unit blocks. Limit each listener to 64 sockets, 64 active requests, 16 KiB headers, 1 MiB request and rendered response and ten seconds artificial delay. Retain the newest 100 completion entries per listener and 1,000 per context with dropped counts. Logical compact bytes are an accounting measure. V8 allocations and retained heap are measured separately.

**Runner** Add runScenario(snapshot, scenarioId, options?) with optional AbortSignal and studio run <root> --scenario <id>. Preflight the static requests and required service definitions. Unsupported captures, templates and continue-on-failure are invalid. Bound steps to 200, deadlines to 30 seconds per step and ten minutes per run. Use direct sequential Node HTTP requests to owned loopback endpoints and reject outgoing ANY, CONNECT and upgrade. Require normalized origin-form targets. Assert 3xx as received and never follow Location. Use static status, repeated header and typed JSON assertions. Missing, malformed or unsupported JSON fails the JSON assertion with a safe code. Distinguish simulated status from engine failure using private per-request decision correlation. Fail fast and mark remaining steps skipped. The result has status passed, assertion_failed, invalid, infrastructure_error or cancelled, with revision, scenarioId and ordered step results. Non-assertion failures carry a RuntimeErrorCode. Retain only observed status, indexed assertion outcomes and safe decision references. CLI exits 0, 1, 2, 3 or 4 respectively.

**Deferred** M3.2 owns captures, templates, richer failure outcomes, seed, logical time and normalized replay. M4.2 owns runner Control API integration and Studio run results. M6.1 owns distribution. [Mock engine](05-mock-engine.md) · [Scenario runner](06-scenario-runner.md)

## ADR-025 — Typed captures, shared templates and deterministic replay

**Status: Accepted.** The maintainer approved the M3.2 architecture with amendments after acceptance of M3.1 at `50d2b489483a072e1ebe70bcd2ccb321562bb4fb`. The independent review approved M3.2a, M3.2b and M3.2c and accepted M32-R01, M32-R02 and M32-R03 at `db6deb06d0c948258c0f7788e3a7a4bf76166ce6`. All five required hosted checks passed on the reviewed head. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47654256441) · [Final independent acceptance](implementation-status.md#m32-final-independent-acceptance)

**Captures and evaluation.** Use the persisted Workspace v1 grammar and shared runtime JSON Pointer semantics. One evaluator operates on admitted fixture, capture, request and state data in the shared mock runtime. Literal values and defaults are inert. JSON lookups preserve types and copy composites. String substitution requires strings. The runner verifies the private HTTP decision, uses one bounded JSON parse for the assertions and captures, and publishes the full capture batch only after assertions, capture checks and deadline checks succeed.

**Limits.** Retain the M3.1 admission and HTTP limits. Allow 1,024 captures and 1 MiB of compact capture JSON including keys and delimiters per run. Existing four-run admission bounds aggregate retained capture JSON to 4 MiB. A runner step and a listener request each have one million work units. Listener selection, rendering and state planning share a budget. A run has ten million template preflight work units. Work charges cover pointer preparation and resolution, traversal, copies, scans, encoding, serialized output and canonical hashing. Retained logical bytes and temporary allocations are separate quantities.

**Response publication.** Prepare static constraints and pointers before listening. The selected response uses pre-effect state and already committed captures. Render and admit it before planning effects. Publish state, sequence, accounting and commit order together before delivery. Retain the service overload and add the snapshot overload for fixture access. Interactive execution has an empty capture namespace.

**Replay.** Resolve explicit overrides, manifest defaults and built-in defaults in that order. Pin seed and logical time for the run, with logical time supplying a missing HTTP Date. Admission checks expected revision and execution version before binding. Version public results and execution semantics and publish one SHA-256 fingerprint with eligibility metadata. Normalize deterministic HTTP and private commit evidence with bounded canonical JSON. Volatile correlation, time and host-dependent observations do not support exact replay. See the [runner contract](06-scenario-runner.md) for the profile.

**M3.2 independent review corrections.** M32-R01 applies complete HTTP admission to static template messages and admits mixed templates against their fixed constraints and unavoidable minimum sizes. The preflight and execution checks share field, framing and native parser accounting. Only execution resolves lookups. M32-R02 adds fixed diagnostic categories and bounded structural locations to request render failures and response engine errors while retaining the primary codes. Profile 1 excludes this optional presentation metadata, so its successful and request-render failure projections retain their existing framing. M32-R03 shares and qualifies the ten-million-unit template preflight budget across steps and referenced services. Exact-unit, first-over and reservation release tests exercise the production admission path. Previously deferred static failures now return invalid admission before any listener opens, with CLI exit 2 and no replay fingerprint. Admitted execution and successful replay retain version 1. [Runner limits and measurement scope](06-scenario-runner.md#limits-and-deadlines)

**Accepted execution contract.** Workspace schema, result format, execution semantics and replay profile use version 1. Profile 1 retains its eligibility rules and reference fingerprint `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`. A timeout maps to CLI exit code 5. Cleanup failure preserves the original terminal outcome in `originalOutcome` when available. Optional template diagnostics are outside profile 1. A combined HTTP admission failure may identify a participating dynamic field. Studio must present it as a combined admission failure and describe the location as one participant. [Result and replay contracts](06-scenario-runner.md#versioned-results)

**Deferred.** Keep Studio runner integration and workspace editing in M4.2. Preserve the existing dependencies, Workspace v1 and the local execution boundary. External targets, general proxying, new operators, random generation, parallel or conditional execution, continue-on-failure scheduling, report exports, snapshot archives and OpenAPI import are outside M3.2.

## ADR-026 — Studio editing, snapshot ownership and run results

**Status** Accepted with amendments on 2026-12-07. Independent review covered `6e342e950b4aa3aee2e22dded8cc9dd137417d61` on top of `876dc68e104c38a140c3932446a936d5834d105c`, which includes PR #18. The maintainer authorized M4.2a through M4.2d in Draft PR #19. [Approval and amendments](25-m42-architecture-proposal.md#independent-approval-and-mandatory-amendments) · [Hosted checkpoint](https://github.com/joghyrt/api-scenario-studio/actions/runs/47827437473)

**Implementation acceptance** Independent review returned APPROVE on 2026-12-07 at `812e2680abba49147cd573c4b1cf10ec6427c79c`. M4.2a through M4.2d are independently accepted and M42-R01 through M42-R05 are closed. All five required hosted checks passed on attempt 1. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47848425586) · [Implementation and UI evidence](implementation-status.md#m42-final-independent-acceptance)

**Context.** M4.1 provides a guarded, local read-only Studio and interactive listeners. M3.2 provides a shared Scenario Runner and Profile 1 replay. Storage already provides coordinated editing of a single existing definition and protects the target, opening revision and selected bytes. Studio needs to publish the exact verified save, keep admitted consumers pinned and present bounded results without coupling execution to a browser request.

**Decision.** Use the guarded Storage editor for preview, explicit save consent and publication. Require explicit session-and-root editing activation before the first editor acquisition. Approve each Save only for its server-resolved target and immutable submitted draft. Obtain the verified snapshot from the same acknowledged save, including unchanged saves. Control and the Storage manager share the current snapshot. Listeners and runs hold explicit leases. Allow one retiring snapshot and refuse another save or refresh before write authorization while it remains leased. Keep the existing Storage coordination, replacement and reconciliation protocols. Preserve exact Workspace v1 values through deterministic definition responses and the exact opening and draft text through editing. [Editing and snapshot contracts](25-m42-architecture-proposal.md#editing-authority-storage-contracts-and-snapshot-ownership)

Admit bounded UTF-8 draft text and run JSON only on the designated routes under the existing loopback, Host, Origin, session, CSRF and raw-header restrictions. Preserve the empty-body route policy. Use four active Control run slots with the existing runtime ceiling, session-owned IDs and cooperative cancellation. Keep each client request ID with its record for Start reconciliation. Retain explicitly projected terminal results with age, count and byte eviction. Label effect counts as configured and distinguish capture staging from batch commitment. Repeat from an eligible retained identity only when the current verified revision and supported execution and profile match. Compare eligible results by complete identity and aggregate fingerprint. Preserve Workspace, result, execution and replay profile versions at 1. [Control contracts](25-m42-architecture-proposal.md#e-proposed-control-api-contracts)

**Alternatives considered.** A separate reload after Save could observe external changes between acknowledgement and publication. More historical snapshots would retain additional definitions and fixture data. Request-owned runs would tie execution to tab or connection lifetime. An incremental observer would add a runtime interface and another failure and buffering path. The proposed same-load snapshot, lease backpressure, server-owned registry and terminal-only result delivery bound these lifecycles.

**Consequences.** A long-running listener or scenario can temporarily block further publication. A dirty draft remains recoverable through review against a fresh base, and historical results expire during the session. Exact repeat may require restoring the source revision externally. Existing child IDs, definition IDs and file topology stay fixed for M4.2. The four increments qualify memory, transport, safe projection and accessibility under the existing dependencies and five hosted checks. The M6.1 dependency and security review remains mandatory. [Delivery and review gates](25-m42-architecture-proposal.md#f-implementation-increments-and-acceptance)

The review corrections preserve this architecture. A save with an uncertain outcome leaves the published snapshot stale independently of writer recovery. Conflict review binds to the newly opened revision and exact selected text. Browser run-list reads superseded by a mutation yield to the confirmed summary and a fresh list. [Review dispositions](25-m42-architecture-proposal.md#independent-functional-review-corrections)

## ADR-027 — Release artifact and distribution boundary

**M6.1c qualification amendment** The maintainer approved a separate resource workflow for restricted internal qualification during independent review. Use the existing three runner profiles, containment and pinned build tools with a 20-minute job limit, a 720-second resource harness and a 60-second installer limit. Pushes to the trusted qualification branch identify the expected commit and tree. Report only bounded sanitized evidence tied to the verified platform-local archive digest. The Foundation check names and policy remain in force. [Workflow and measurement record](31-m61c-qualification.md)

**Status** Approved with conditions on 2026-12-07 at architecture head `f7ccfdd2d6e01ecd4b68a9b8953eb61a5090dca4` from main `0c58df1822527a5093aeeb6651135006a51f7e72`, tree `588e67e29de66d7396c43879980ededeade13ca6`. The initial authorization covered M6.1a and separate M61-R01 maintenance. Independent review accepted M6.1a and closed M61-R01. Independent review accepted restricted internal M6.1b, including all five findings. The maintainer approved restricted internal M6.1c after M6.1b integration. The independent M6.1c decision closes M61C-R01 through M61C-R04 and accepts automated installed-product and resource qualification. Manual accessibility and console shutdown remain open. M61-A01 through M61-A05 remain release conditions. [M6.1b acceptance](30-m61b-internal-packaging.md#final-independent-acceptance) · [Independent architecture review](https://github.com/joghyrt/api-scenario-studio/pull/20) · [M6.1c acceptance](31-m61c-qualification.md#final-independent-acceptance)

**M6.1d implementation authorization** After PR #23 integration, implement the restricted internal candidate pipeline in a separate draft PR. M61B-R06 is approved as separate maintenance. Pipeline implementation and evidence validation may proceed during maintenance review. Final candidate qualification requires the independently accepted maintenance baseline. Restricted artifact transfer, signing credentials and permissions, tag creation and public distribution each require separate authorization. [Release architecture](26-m61-release-architecture-proposal.md#m61d--protected-automation-and-release-candidate)

**M6.1d implementation under review** The candidate workflow validates the protected main tip and reads the exact Foundation run and current attempt. It keeps two independent Ubuntu build observations and removes the installable outputs from the hosted job. A reviewed maintenance approval record, restricted transfer and the maintainer's separate decisions gate candidate readiness. The workflow and record format are submitted for independent review. [Candidate pipeline and decision register](32-m61d-release-candidate.md)

**M6.1d independent review corrections proposed** Bind the receipt bytes emitted by the canonical build to its GitHub Actions check notice. Require a complete current Foundation attempt, versioned installed-product and resource observations, and a maintainer manifest authenticated by an independently delivered digest. The maintainer's disposition and transfer audit records bind a single candidate identity. This proposal retains separate approval for signing and publication. [Candidate evidence contracts](32-m61d-release-candidate.md#evidence-contracts)

**Context.** M4.2 accepts the Node CLI, compiled static Studio, shared runtime, guarded Storage editing and replay. The development checkout uses private npm workspaces linked into one pinned install. Users need an unprivileged installation on Windows, Linux and macOS with offline core operation and verified dependencies. PR #16 and ADR-023 accept specific toolchain and browser risks only under their recorded development and CI conditions.

**Conditional decision.** Use a single installable npm tarball with proposed name `api-scenario-studio`, executable `studio` and starting version `0.1.0`. Preserve the existing exports, CLI-relative assets, five materialized private runtime packages, four canonical schemas, synthetic examples and exact production closure. Verify the archive and installed graph independently (M61-A02). Keep the Node.js compatibility range and exact development and CI pins. Qualify the end-user runtime and exact installer separately (M61-A01). Keep versioned, unprivileged user installs outside workspaces, including a verified previous-version recovery path (M61-A03). Workspace, result, execution and replay profile versions remain 1. [Conditions and pack contract](26-m61-release-architecture-proposal.md#conditional-amendments)

**Alternatives.** A portable extracted archive can use the same staged layout with a Node prerequisite. It needs separate extraction, installation and upgrade qualification. Separately published workspace packages or a new runtime bundler add dependency or compatibility boundaries for existing private modules. Evaluate the portable archive if the npm install path cannot meet the release gate.

**Qualification and consequences.** Qualify one canonical set of tarball bytes outside the repository on Windows x64, Linux x64 and macOS ARM64. Bind its exact source, tree, graph, version, lockfile, toolchain and artifact digests through a non-circular manifest, runtime CycloneDX SBOM and checksum list (M61-A05). Keep platform evidence separate and demonstrate byte identity before claiming reproducibility. Treat public-repository workflow artifacts as external distribution. Use approved restricted staging pending exposure approval and separate source verification, build, restricted transfer, qualification, signing or provenance, public tags, GitHub Releases and npm publication (M61-A04). Release rights, names, credentials and material residual risk require explicit approval. [Decision gates](26-m61-release-architecture-proposal.md#independent-increments-and-decision-gates) · [M6.1a qualification](27-m61a-release-qualification.md)

### M6.1b review decisions

Independent review closed M61B-R01 through M61B-R05 at the reviewed PR #22 head. Acceptance covers the exact trusted internal packaging workflow, verified installed contents and executables, same-version recovery, the official SBOM schema inputs and the release evidence bindings. The original POSIX install failures and first Ubuntu containment failure remain historical evidence. [Reviewed hosted run and artifact identities](30-m61b-internal-packaging.md#independent-review-evidence)

#### M61B-R01 installer containment trial

**Status** Maintainer approved the fail-closed internal implementation trial on 2026-12-07. Independent runner qualification passed on Windows, Ubuntu and macOS at the reviewed head, closing M61B-R01 within the internal trust boundary. Windows internal qualification uses the existing Node.js Permission Model. Node.js 22.21.0 rejects npm 10.9.4's relative executable links when that model is enabled. Both historical POSIX installations stopped at that step. Windows npm generates ordinary shim files and completed its hosted installation. [Node.js symlink implementation](https://github.com/nodejs/node/blob/v22.21.0/lib/internal/fs/promises.js#L3823-L3860) · [Node.js Permission Model](https://nodejs.org/download/release/v22.21.0/docs/api/permissions.html) · [Historical qualification](30-m61b-internal-packaging.md#independent-review-evidence)

| Environment | Qualified internal boundary and platform limits |
|---|---|
| Windows x64 | Leave the trusted installer on Node's file-system write allowlist and child-process restriction. The model allows broad reads here, lacks a network-denial policy at this pin and mitigates accidental behavior in trusted code. It does not sandbox malicious code. GitHub-hosted Windows runs with administrative privileges. Retain the local standard-user result as separate evidence. [GitHub runner privileges](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#administrative-privileges) |
| Ubuntu x64 | Use unprivileged Bubblewrap with private mount, PID and network namespaces on the exact runner. Mount the pinned runtime and indispensable system files read-only, exposing only the owned install prefix and npm session as writable host paths. Do not mount the checkout, home or host Unix sockets. Keep the private network namespace isolated and retain explicit offline npm configuration. Ubuntu's user namespace and AppArmor policy can prevent this mode. Keep the executable and vendor profile checksums, process-tree termination and fail-closed preflight on the qualified runner. [Bubblewrap](https://github.com/containers/bubblewrap) |
| macOS ARM64 | Use a parameterized Seatbelt profile through the runner's `sandbox-exec` with kernel-mediated write restrictions to the two owned roots, passed as `PREFIX` and `SESSION`. The profile denies network access and process forks and permits execution only of the resolved Node path passed as `NODE`. The hosted preflight and installer exercise qualified effective network restrictions, process execution and termination on the tested image. macOS documents this CLI as deprecated and recommends App Sandbox for applications. Availability and compatibility must be verified on each tested image. Keep this use within the reviewed internal runner boundary. [macOS manual](https://manp.gs/mac/1/sandbox-exec) |

Use unmodified npm, ordinary POSIX executable linking, fixed arguments, the verified local archive, isolated config and cache, no credentials and no lifecycle scripts. Run the POSIX installer unprivileged. The Ubuntu runner setup and hosted Windows administrative environment are qualified as described above. Validate allowed relative symlink creation and in-prefix writes with ordinary synthetic probes. Test denial of a disposable outside-prefix write and test the effective network boundary independently. A host socket sentinel can observe accepted connections only from its reachable namespace. For a disconnected namespace, qualify attempted-connection observation separately from network denial. Keep the existing elapsed-time and captured-output limits and verify cleanup if a wrapper spawns or owns an installer child. Treat V8 old-space and post-operation filesystem observations separately from any OS-enforced limits. Leave the installer unavailable if the approved boundary cannot start or pass preflight.

On Linux, Landlock provides unprivileged, kernel-enforced file rules and ABI-dependent network rules, with a launcher and qualified kernel still required. A disposable VM can isolate the whole qualification environment when started with verified mounts, no credentials and networking disabled. A standard hosted VM isolates the job from other jobs while leaving the installer able to access the job's own files and network. Nested hosted virtualization is experimental. App Sandbox for a purpose-built macOS launcher, an externally managed VM or a Landlock helper would need their own tooling and approval. [Landlock kernel documentation](https://docs.kernel.org/userspace-api/landlock.html) · [GitHub-hosted runner boundaries](https://docs.github.com/en/actions/concepts/runners/github-hosted-runners)

The maintainer separately approved the runner-only Ubuntu amd64 Bubblewrap package `0.9.0-1ubuntu0.3`, SHA-256 `2461f1beee9cb04c8942739fe1a2b37e7b7c2a3d518f0779dc75f9245baa3094`. Its source is Ubuntu Noble Security and Bubblewrap is licensed LGPL-2.0-or-later. The setup installs only the pinned executable when absent and verifies the installed SHA-256 `e318903862396f96de3df57264e0158682b952fd3fb53ac23d876413e7b30f71`. Ubuntu supplies libc6, libcap2 and libselinux1. The setup uses runner `sudo` only to place the executable in `/usr/bin` with ordinary permissions. The package's post-install script reapplies a user namespace sysctl and is outside the setup procedure. The npm installer and capability probe run under the unprivileged user with existing AppArmor and sysctl settings. POSIX archive or unpack-only evidence is partial until genuine install, executable link invocation and recovery pass. [Noble package metadata](https://packages.ubuntu.com/noble/admin/bubblewrap) · [Pinned package](https://security.ubuntu.com/ubuntu/pool/main/b/bubblewrap/bubblewrap_0.9.0-1ubuntu0.3_amd64.deb)

The first hosted Ubuntu preflight stopped at Bubblewrap's loopback configuration with `Failed RTM_NEWADDR: Operation not permitted`. The maintainer approved loading Ubuntu's vendor profile on the ephemeral runner. The workflow loads the unmodified `bwrap-userns-restrict` profile, SHA-256 `11d39094f044f0cda0febb3ad517b830301da6b2ce929664af09ee9e4dd264f9`, from the GPL-2.0-or-later Ubuntu `apparmor-profiles` package `4.0.1really4.0.1-0ubuntu0.24.04.9`, SHA-256 `90b02aa006eea7702cd4e851343e469e41365dda42145a3cb035de1d6c773b8c`. The workflow uses the runner parser and checks that the global AppArmor user-namespace restriction remains enabled before and after the load. The profile admits namespace setup by Bubblewrap and stacks a capability-denying profile on its children. The private network namespace and npm preflight remain required. [First trial failure](https://github.com/joghyrt/api-scenario-studio/actions/runs/47918545757/job/146974988474) · [Pinned Ubuntu package](https://security.ubuntu.com/ubuntu/pool/main/a/apparmor/apparmor-profiles_4.0.1really4.0.1-0ubuntu0.24.04.9_all.deb)

#### M61B-R04 official schema inputs

**Status** Maintainer approved these three exact qualification inputs on 2026-12-07. Independent review accepted official structural validation and closed M61B-R04. Use the existing Ajv 8.20.0 Draft 7 support in an offline qualification step with all three local schemas registered by declared ID. Resolve both external references from the pinned input files. Keep these inputs and the validator outside the runtime tarball and Workspace schema package. Verify bytes before schema compilation. The repository license at the pinned commit is Apache-2.0. The BOM and JSF files declare Apache-2.0 in their comments. The SPDX enum identifies the SPDX License List version 3.21 and has no separate license declaration in the pinned file. Record CycloneDX and JSF attribution and SPDX data provenance. [CycloneDX repository license](https://raw.githubusercontent.com/CycloneDX/specification/c320fc0f0b46873864927d9d5684eea7ba439728/LICENSE) · [SPDX release](https://github.com/spdx/license-list-data/releases/tag/v3.21)

| Raw upstream file at CycloneDX specification 1.5 commit `c320fc0f0b46873864927d9d5684eea7ba439728` | Bytes | SHA-256 |
|---|---:|---|
| [bom-1.5.schema.json](https://raw.githubusercontent.com/CycloneDX/specification/c320fc0f0b46873864927d9d5684eea7ba439728/schema/bom-1.5.schema.json) | 164,769 | `067f7824b08653839ea050ae9e09ca48375eadc2652b0e2a299476e7db90335b` |
| [spdx.schema.json](https://raw.githubusercontent.com/CycloneDX/specification/c320fc0f0b46873864927d9d5684eea7ba439728/schema/spdx.schema.json) | 12,322 | `4f6e2b05c05d26a4f2dc5879fbc2fca94b0a28db46289d0c51345621b71cfbfc` |
| [jsf-0.82.schema.json](https://raw.githubusercontent.com/CycloneDX/specification/c320fc0f0b46873864927d9d5684eea7ba439728/schema/jsf-0.82.schema.json) | 8,058 | `8bae002c25e723db7ee1f26afde680ae1a2b1a8f6b4b4b0fd65dc3becb090aae` |
## ADR-028 — Primary desktop distribution and separate backend runtime

Status: implementation proposed for independent review. The maintainer selected Electron and Electron Builder and made graphical GitHub Releases installers the primary delivery channel.

The desktop shell under `apps/desktop` supervises an official Node.js 22 LTS binary outside the ASAR. Electron's embedded Node.js 24 serves only its application shell. Both the desktop backend entry and the CLI enforce the existing runtime range. The existing Control authentication and Storage ownership remain in force. Selection and application state live in Electron Main with a narrow preload bridge.

Pin the four runtime archive pairs and preserve the original reviewed dependency closure for shared production staging. Development packaging carries separate Electron Builder dependencies in the root-managed lockfile. Artifact identity and SBOMs are assigned per desktop installer. The existing npm archive and canonical evidence retain their historical scope.

M6.2 review correction, proposed for maintainer review. Pin Electron Builder 27.0.0-alpha.17 and a `node-gyp@12.4.0` override to `tar@8.1.5`. The maintained Node.js 22.21.0 toolchain supports Builder v27. The change removes its unused Squirrel dependency path, resolves the development audit, and preserves the exact reviewed production lock entries. Migrate the Builder config to its v27 option names and pin the corresponding toolsets. Adopt NSIS 3.13 with its upstream plugin notices and bundle the official Node.js 22.24.0 security release. Keep the desktop shell, backend process boundary and runtime range. [Dependency evidence and public release gates](release/desktop-readiness.md)

The maintainer selected `unsigned-preview` for 0.1.0. The proposed release workflow preserves protected-main admission and the protected `desktop-release` environment, requires an explicit exposure decision and records signature and notarization states separately. Release assembly requires Windows x64 NSIS, macOS ARM64 and Intel DMG, and Linux x64 DEB with exact-byte smoke results. AppImage and RPM remain available for build qualification and are deferred for public distribution. Retain the application's upgrade identity and separate signed verification for a future signed channel. [Architecture, version review and release verification](33-m62-desktop-distribution.md)

Publication correction proposed for maintainer review. Use the same Electron version's SHA-256-pinned alternative FFmpeg binary on each target and preserve Electron's existing ad hoc macOS signing after library replacement. Carry the corresponding FFmpeg and StdUtils source with the existing release notices. Use the Windows system D3DCompiler on the supported Windows hosts. [Redistribution evidence](release/desktop-readiness.md#publication-follow-up)

### M6.2 CI qualification amendment

The maintainer approved separate product and npm qualification for the 0.1.0 desktop preview on 2026-12-09. The five existing Foundation check names and branch-protection policy carry forward. Internal npm distribution qualification moves in full to a separate three-platform workflow with real failure conclusions and its original 60-second installer deadline. It qualifies a distribution channel deferred from the desktop preview. [Required checks and delivery gates](11-delivery.md#m62-ci-qualification) · [Independent npm workflow](../.github/workflows/npm-package-qualification.yml)

Foundation run 48341360665 failed its Windows internal npm step twice, at `new-sibling-install` and `initial-install` respectively. Both hit the installer deadline, settled their processes and cleaned up with zero unresolved processes. The later guarded Control, Studio CSS/HMR and Studio browser checks were skipped. A prior hosted initial installation took 59.827 seconds. The source of the npm delay remains undetermined. Separation lets required product checks run independently of that delay. [First Windows failure](https://github.com/joghyrt/api-scenario-studio/actions/runs/48341360665/job/148436390808) · [Windows retry](https://github.com/joghyrt/api-scenario-studio/actions/runs/48341360665/job/148448423306) · [Earlier Windows pass](https://github.com/joghyrt/api-scenario-studio/actions/runs/48326920985/job/148393238552)

The unsigned desktop gate requires a successful protected-main push run for each of Foundation and Desktop packaging at the approved commit and tree. The authorized workflow checks the five Foundation jobs and required guarded and browser steps, plus all four installed smoke jobs and their mandatory smoke steps. The protected environment and exact release-byte smoke, integrity, source, SBOM, notices and checksum requirements apply to the authorized build. The independent npm workflow remains outside this gate. [Desktop publication](release/desktop-publication.md)

Historical npm admission stays pinned to its original Foundation workflow. The new Foundation job set alone cannot admit a canonical npm release. Future npm publication requires a separately reviewed admission policy, successful applicable npm qualification and the canonical same-archive record. [Historical M6.1d guard](32-m61d-release-candidate.md#ci-separation-and-historical-admission)

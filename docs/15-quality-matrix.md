# 15 — Acceptance and quality matrix

Record test evidence and exceptions at implementation time. P0 gates the first core release. P1 can ship subsequently if labeled in product and docs.

The [approved MVP allocation](23-product-first-mvp.md#studio-stack-and-release-boundary) assigns actual HTTP, runner and browser tests to M2, M3 and M4. Q17 and Q18 apply when OpenAPI import ships after the core MVP. The combined M1 checkout acceptance covers the load/save and draft-conflict portions of Q03 through Q05.

## Runtime verification

Node.js 22 is mandatory for development, testing, builds, CI/CD and production runtime. The minimum is 22.21.0 (supported range: `>=22.21.0 <23.0.0`). Check dependency and tooling compatibility using package metadata and applicable tests. A major version change requires explicit maintainer approval and a documented architecture decision. Node.js 22.21.0 and its bundled npm 10.9.4 are pinned for development and CI. Run the explicit runtime guard before the clean install.

## Foundation evidence

M0.07b reconfirmed clean installation and full verification on Windows x64. This supplies Foundation evidence for Q01. Model unit coverage measures execution of the loaded JavaScript. The test listener exercises IPv4 HTTP transport and teardown, and the temporary JSON round-trip exercises filesystem I/O and cleanup. The maintainer approved the dedicated formatter prerequisite at the beginning of M4. All five hosted Foundation jobs passed on the merged revision. [Foundation acceptance](implementation-status.md#final-foundation-acceptance) · [M4 formatter prerequisite](11-delivery.md#m4-formatter-prerequisite)

| Criteria | Current evidence and remaining verification |
|---|---|
| Q01 | Windows clean install and reproducible Foundation manifests and lockfile. Repeat for the release checkout and final graph. |
| Q02–Q05 | Runtime guard, strict model consumer and temporary JSON round-trip. Implement and test offline UI, validated storage, revision conflicts and confinement. |
| Q06–Q16 | Synthetic definitions and test-only loopback transport. Implement matching, state, transitions, deterministic replay, real checkout, runner lifecycle and UI/CLI parity. |
| Q17–Q22 | The reference OpenAPI file has a static integrity check. Import, control API, templates, redaction and resource-limit behaviors remain product tests. |
| Q23–Q24 | Static design references are available for review. Test keyboard interaction, focus, forms, themes, contrast and zoom in the application. |
| Q25 | The current npm graph, limited license exceptions and development SBOM have been reviewed. The release needs its exact artifact inventory, font and asset review, notices and release SBOM. |
| Q26–Q27 | Local test resources shut down cleanly on Windows x64 and the hosted Foundation matrix passed. Execution of the product on supported platforms remains pending. |
| Q28–Q32 | Performance, repeated lifecycle, migration fixtures, schema diagnostics and run comparison remain product work. |

## Workspace v1 model and validation evidence

Consumer fixtures compile against built public declarations and cover the checkout definitions, template presence rules and validation results. M1.02 runs complete single-document validation against the maintained checkout definitions and generic JSON safety against the fixture. Independent source review accepted the single-document scope. All three primary hosted platforms passed 166 runtime tests and public declaration checks, and Node.js 22.21.0 passed 75 applicable tests. Storage, engine, runner and UI acceptance remain product work. Q14 still requires production checkout execution. [M1.02 review and hosted verification](implementation-status.md#m102-independent-review-and-hosted-acceptance) · [Runtime validation matrix](04-workspace-format.md#runtime-validation-requirements)

## M1.03 Storage evidence

Independent source review accepted the read-only Workspace v1 loading scope. The merged revision passed 225 runtime tests on Windows and 224 each on Ubuntu and macOS, with all three public declaration checks on each platform. The Node.js 22.21.0 hosted job passed 130 compiled tests. Ubuntu, macOS and the minimum-runtime job each skipped the Windows-only junction test, which passed on Windows. The hosted audit reported zero known findings and the full CycloneDX 1.5 SBOM contained 107 components. [Final implementation acceptance](implementation-status.md#m103-final-implementation-acceptance)

The public Storage API loads the maintained checkout and a renamed copy. Its tests cover cross-file requirements, exact fixture keys, immutable snapshots, shared resource budgets and deterministically scheduled real filesystem changes. Q03–Q05, Q14 and later product-level filesystem acceptance retain their established requirements. [Filesystem test evidence](18-storage.md#cross-platform-filesystem-verification)

## M1.04 canonical output and workspace revision evidence

Storage's public serializer has independent text and byte vectors, 512 seeded examples, public declaration checks and resource boundary cases. Complete production loads before and after a test-only canonical round trip verify equivalent definitions, unchanged fixture bytes, identical revisions and byte-idempotent canonical output. The suite also verifies a definition that expands beyond the five MiB file limit and a workspace whose canonical files individually fit but exceed the combined raw budget. [Round-trip and expansion evidence](19-canonical-revision.md#round-trip-and-expansion-evidence)

Independent review accepted the implementation within M1.04 scope. Both the implementation PR and the merged revision passed all five required hosted checks. The original PR run passed 264 runtime tests on Windows and 263 each on Ubuntu and macOS. The Node.js 22.21.0 job passed 167 of 168 registered tests. The only skip on each non-Windows test job was the Windows junction test. All three primary jobs compiled public consumer declarations for Model, Validation and Storage, including 106 expected negative cases. Q03–Q05 retain their product gates for storage and conflict handling. Q14 still requires real checkout execution. [Final implementation acceptance](implementation-status.md#m104-final-implementation-acceptance)

## M1.05c private save evidence

Controlled copies of checkout cover service and scenario edits, manifest reordering, exact-byte no-change, formatting-only replacement, unchanged fixtures and immutable snapshots with independent revision vectors. Fault injection covers rejected and indeterminate rename, cancellation, cleanup, directory sync, invalid reload and equal-revision byte drift. The 5 MiB selected-file and 32 MiB aggregate limits are exercised at the limit and one byte beyond it. Independent review accepted this private persistence scope. All five new regressions passed on hosted Windows, Ubuntu, macOS and the minimum Node.js runtime. Q03 and Q04 retain product-level save and diagnostic gates. Q05 still requires coordination and stale-edit handling. Q14 still requires actual checkout execution over HTTP. [M1.05 acceptance evidence](implementation-status.md#m105-independent-implementation-acceptance)

## Restricted internal packaging evidence

M6.1b passed independent review at `b8648cd1373ccc86e531800881c488c93de0c0b7`. All five hosted checks passed on attempt 1. This supplies Q25 evidence for the internally staged inventory, notices, official CycloneDX validation and exact SBOM bindings, and Q26–Q27 evidence for the installed CLI, Control, listeners and cleanup on Windows x64, Ubuntu x64 and macOS ARM64. The three jobs built platform-local archives. Canonical same-archive qualification, cross-version installation recovery and the full installed UI, accessibility and performance acceptance remain pending. [M6.1b acceptance and counts](30-m61b-internal-packaging.md#final-independent-acceptance)

## Product acceptance criteria

M6.2 extends installation and product acceptance (Q02, Q14, Q16 and Q25–Q27) to Windows NSIS, both macOS disk images and Linux DEB for the initial preview. AppImage and RPM have optional qualification. Record actual packaging and installed results by target. For desktop publication, require all five Foundation checks and all four mandatory installed jobs on the approved protected-main source, followed by installed qualification of the final release bytes. The independent npm matrix supplies internal npm evidence. Verify that upgrade and removal preserve selected workspaces and that quitting removes owned processes and listeners. [Desktop qualification](33-m62-desktop-distribution.md#qualification)

M6.1c independent acceptance covers the installed checkout and replay parity in Q14 and Q16, the automated installed journey and screenshots in Q02 and Q23–Q24, and measured listener and failure cleanup in Q26 on all three supported platform-local profiles. The full manual accessibility and Windows console checks remain open. The 100-rule performance budget, Q28 1,000-rule benchmark and Q29 100-cycle gate remain open. [M6.1c qualification](31-m61c-qualification.md#final-independent-acceptance) · [Manual checklist](31-m61c-qualification.md#manual-accessibility-and-shutdown)

### M4.2 editing and execution evidence

M4.2a through M4.2d and ADR-026 implementation passed independent acceptance at `812e2680abba49147cd573c4b1cf10ec6427c79c`. All five findings below are closed. All five hosted checks passed on attempt 1, including 17 guarded Control and 12 browser cases on each platform. Q16 Studio and compiled CLI parity is accepted for the saved checkout and eligible replay journey. The reviewer accepted the existing visual implementation after inspecting all 30 PNGs. This evidence covers the tested UI paths and viewports. Complete WCAG conformance and release-level qualification retain their own gates. [Hosted verification](https://github.com/joghyrt/api-scenario-studio/actions/runs/47848425586) · [Acceptance, counts and limitations](implementation-status.md#m42-final-independent-acceptance)

The Control suite covers exact-byte and revision conflicts, unchanged and formatting-only saves, admission at the UTF-8 and canonical caps, interrupted uploads, the ingress deadline, owned listener pinning, refusal before a third publication, request-ID deduplication, bounded retention and shared-runner cancellation. The browser suite covers editing activation, exact JSON and lost receipt recovery, stale Current and Draft review, keyboard reorder, saved checkout execution, CLI parity, typed replay, expired history and offline responsive use. Projection and peak RSS are measured separately from the retained serialized-byte budget. [Increment results and measurements](implementation-status.md#m42a-local-checkpoint)

| Independent review | Regression evidence |
|---|---|
| M42-R01 | An uncertain write stales publication while owned activity and receipts remain usable. Verified refresh can restore admission with a retained writer restriction. Current version, invalidity and opening revision drift have distinct outcomes. |
| M42-R02 | Browser controls retain incomplete numeric and JSON input through keyboard navigation, rule selection and Keep draft. Focused-field Save sends the latest input. Destructive mode and discard dialogs name the affected contents and preserve the draft on cancellation. |
| M42-R03 | Ordinary copies undergo formatting-only and logical changes during review. A failed reopen and an unavailable receipt preserve the draft. The user reviews the exact returned file, reapplies a change and saves while preserving an external field. |
| M42-R04 | Delayed list reads cross confirmed Start and Cancel. Browser reads retry after a temporary failure. Delayed admission, settled detail, navigation, reconciliation and actual retention eviction remain covered. |
| M42-R05 | Service and scenario diagnostics select the proper child and focus its field, with inline accessible descriptions. Malformed JSON uses the parser position. Truncation remains visible and combined HTTP admission identifies a participant with redacted evidence. |

### M3.1 acceptance coverage

| Scope | Evidence |
|---|---|
| Q06–Q09 matching and sequences | Existing stateless HTTP tests, plus typed state predicates, missing versus null, and effect failure without counter advancement or fallback |
| Q10 and Q12 atomic state and ordering | Ordered object and array effects, root replacement, invalid paths, overflow, defensive ownership, atomic state and sequence publication, concurrent increments, and bounded context-local commit metadata distinct from completion order |
| Q11 independent contexts | Concurrent runs, context and listener admission, an occupied interactive port, context-local state and counters, idle reset, busy reset rejection and repeated close |
| Q14 checkout | Spawned compiled CLI on the unchanged workspace, 200 → 503 → 200, four passing assertions, exact revision and source bytes, plus a copied-workspace HTTP guard confirming the final state |
| Q15 and Q26 failure and shutdown | Public runtime contracts, invalid and deferred scenarios, fail-fast assertions, real engine failures, timeouts, cancellation, interrupted delivery, partial startup, listener cleanup and reservation reuse |
| Q19 interactive Control compatibility | The guarded Control suite exercises the shared runtime with the Payments listener and journal and retains PR #16's authorization safeguards |
| Q20–Q22 limits and safe reporting | Pointer safety, exact resource and native HTTP parser boundaries, repeat-header assertions, no redirect following and reports free of payloads and header values |

M3.1a and M3.1b passed independent source and three-platform hosted acceptance at `2b79a17a8e1b1b48a0242f840a30f7fdf8e8e034`. All five required hosted checks passed. Q13 and the remaining replay and failure requirements stay with M3.2. Q16 still requires Studio run parity in M4.2. Distribution and release-level performance retain their own gates. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47529793984) · [Acceptance evidence](implementation-status.md#m31-final-independent-acceptance)

### M3.2 acceptance coverage

| Area | Acceptance evidence |
|---|---|
| M3.2a and Q21 | Typed and atomic capture staging, defaults and explicit null, repeated query and header occurrences, request HTTP admission and snapshot ownership. |
| M3.2b and Q06–Q12 | Fixed and sequence response templates through the runner, compiled CLI serve, authenticated Control and Studio. Exercise each namespace, pre-effect reads, rollback, disconnect and HTTP boundaries. |
| M3.2c and Q13 | Published reference fingerprint matches separate processes and the Windows, Ubuntu and macOS matrix. Exercise commit evidence, JSON normalization, input mismatch before binding and ineligible outcomes. |
| Q14 and Q15 | Maintained checkout revision and bytes, statuses 200, 503 and 200, four passing assertions, port closure, timeout and cancellation precedence, and safe cleanup errors. |
| Q22 | Exact retained capture bytes and count, four concurrent capture stores, 10,000 dynamic rules with 200 templated steps and observed process memory. |
| M32-R01 | Real HTTP at the exact target, body, header count and byte limits. Zero binds when a later step or a fixed or sequence response cannot meet combined native parser or framing limits. Mixed plans also exercise valid dynamic rendering and runtime-only failures. |
| M32-R02 | Strict public types and real runner and listener results check bounded field locations, safe response categories and data redaction. Profile 1 excludes the optional metadata and retains its reviewed fingerprint. |
| M32-R03 | Exact configured work units, rejection on the first additional unit and shared preflight charging across steps and services. Repeated rejection opens zero listeners and releases reservations before subsequent successful runs. |

M3.2a, M3.2b and M3.2c passed independent source and hosted acceptance at `db6deb06d0c948258c0f7788e3a7a4bf76166ce6`. The review accepted M32-R01, M32-R02 and M32-R03. The hosted matrix verified deterministic replay and the maintained checkout across supported platforms. The accepted results also cover logical HTTP Date, resolved replay identity, public result versions, CLI timeout exit 5 and preservation of `originalOutcome` when cleanup fails. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47654256441) · [Hosted and local acceptance evidence](implementation-status.md#m32-final-independent-acceptance)

Studio run parity belongs to M4.2. For combined HTTP admission failures, Studio must describe the combined failure and treat any indicated dynamic field as one participant. [ADR-025](16-decisions.md#adr-025--typed-captures-shared-templates-and-deterministic-replay)

M4.1 exercises Q19 on actual HTTP sockets, the read-only load and diagnostic portion of Q04, and the listener teardown portion of Q26. The Studio browser journey covers the shell-specific portions of Q02, Q23 and Q24, including loopback-only traffic, keyboard access, two themes, responsive layout and 200% CSS zoom. The formatter, installed graph and browser asset notices contribute to Q01 and Q25. Independent acceptance covers this M4.1 scope. The release criteria retain their existing gates. [M4.1 acceptance](implementation-status.md#m41-final-independent-acceptance)

The [checkout reference workspace](../examples/checkout/README.md) provides the maintained definitions for future acceptance tests. M0.06 verifies file references, static response and assertion consistency, and relocation to a renamed temporary directory. Q14 still requires real HTTP execution, evaluated assertions and observed state changes. The UI, storage, engine, replay, CLI parity and import gates remain pending. [M0.06 evidence](implementation-status.md#m006-checkout-reference-workspace-verification)

| ID | Priority | Verification | Pass condition |
|---|---|---|---|
| Q01 | P0 | Clean checkout and pinned dependency install | The active Node.js satisfies `>=22.21.0 <23.0.0`; documented pinned install and build succeed on Node.js 22; workspace engine requirements agree; dependencies support the range; no unreviewed scripts |
| Q02 | P0 | Open demo in local UI without network | All core views functional; no request to non-loopback hosts; fallback fonts readable |
| Q03 | P0 | Validate manifest and save/load | Stable IDs, round-trip semantic equality, unchanged canonical content hash |
| Q04 | P0 | Load invalid config / unsupported schema | Actionable diagnostic, existing files untouched |
| Q05 | P0 | Stale concurrent edit | Save rejected with revision conflict; both original and draft preserved |
| Q06 | P0 | Request matching table | Literal/template method/path, duplicate query, header case, typed predicates yield expected rule |
| Q07 | P0 | Priority and ties | Higher priority wins; equal priority follows stored order; trace explains ordering |
| Q08 | P0 | Unmatched request | 404 with correlation ID; trace shows meaningful failed predicates |
| Q09 | P0 | Sequence exhaustion/cycle/repeat | Scoped counters follow policy, reset restores initial values |
| Q10 | P0 | State transitions and invalid effect | Atomic commit; failed render/effect leaves state unchanged |
| Q11 | P0 | Concurrent independent runs | No leaked state, seed, counters or journal entries between contexts |
| Q12 | P0 | Concurrent requests in same context | Defined linearizable planning/commit; no lost increments; delay outside lock |
| Q13 | P0 | Seeded sequential replay | Same revision, seed, logical time and order yield equal normalized result |
| Q14 | P0 | Real HTTP checkout recovery demo | First 503, second 200, assertions and state transitions match fixture |
| Q15 | P0 | Runner failure / cancellation / timeout | Distinct terminal states; owned listeners and timers cleaned up |
| Q16 | P0 | CLI/UI equivalent run | Same normalized result and assertions; CLI exit code and JSON report correct |
| Q17 | Post-MVP import gate | OpenAPI subset import | Correct version/dialect handling, deterministic rule IDs, unsupported constructs reported |
| Q18 | Post-MVP import gate | Invalid and malicious import | No remote fetch, path escape, recursion overflow or partial commit |
| Q19 | P0 | Malicious browser origin/host | Control API rejects cross-site mutation, invalid session and rebinding host |
| Q20 | P0 | Template injection, prototype keys, invalid headers | No arbitrary code execution, safe controlled error |
| Q21 | P0 | Redacted journal/report | Sensitive headers/keys absent; exported HTML/XML escaped; retention honored |
| Q22 | P0 | Oversized requests, state, imports and delays | Resource bounds enforced; app remains responsive |
| Q23 | P0 | Keyboard navigation, forms and focus | Complete main user journey keyboard-only; focus visible; labels and errors announced |
| Q24 | P0 | Dark/light, responsive and 200% zoom | No clipped critical controls or inaccessible horizontal page overflow; contrast tested |
| Q25 | P0 | Font/license/release review | Required copyright/NOTICE/OFL retained; exact versions and SBOM recorded |
| Q26 | P0 | Clean shutdown/restart | Ports released, no pending handles or corrupted config |
| Q27 | P0 | Supported platforms | CI or documented manual test on Linux/macOS/Windows; failures disclosed |
| Q28 | P1 | 1,000 rules, 1,000 synthetic requests | Measure p50/p95 latency, heap and trace overhead on stated CPU; baseline before optimization |
| Q29 | P1 | Repeated 100 start/stop cycles | No unbounded growth or port leak; record heap and handle baseline |
| Q30 | P1 | Import and export migration fixtures | Supported subset round-trips; report unsupported fields/scripts without execution |
| Q31 | P1 | Contract schema violation | Correct JSON Pointer diagnostic; warn/strict semantics respected |
| Q32 | P1 | Run comparison | Normalized changes clearly separated from timing variation |

Suggested initial performance budgets (not measured): 100 rules + 100 sequential requests on 4 vCPU, 16 GB machine with no intentional delays: p95 server processing under 50 ms; initial UI navigation to ready under 3 s after server warm-up; bounded memory under 512 MiB for ordinary demo. Revisit based on profiling; never hide a regression by weakening tests without a recorded reason. Accessibility target WCAG 2.2 AA, verify manually and with automated checks.

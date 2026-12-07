# 10 — Security, privacy and reliability

Threat model: a malicious website on the user's browser, untrusted imported workspace or spec, malicious mock request, hostile response content, compromised dependency, oversized payload, concurrent edit, and accidental exposure of local data. This is a local development tool, not a production security boundary or general proxy.

## M4.2 local edit and run authority

Launcher root selection grants read access. Explicit activation applies to the selected root and launcher session. Save authorizes the captured target, revision, attempt and exact draft through Storage, with revision and selected-byte checks, portable file eligibility and writer coordination. Ordinary parent-inherited Windows access, local folder requirements and unsupported metadata remain part of the confirmation. An uncertain save preserves the draft and reports the applicable recovery state.

The existing Host, Origin, Fetch Metadata, bearer and CSRF controls apply before scoped UTF-8 body admission. One edit upload and one Storage acquisition can be active. Session-owned editor, listener, attempt and run IDs are scoped handles. Run summaries include request IDs for response reconciliation. Retained detail permits bounded structural diagnostics and explicitly approved result fields. It excludes paths, unrestricted HTTP traffic, raw state, captured values and private replay evidence. The mandatory fresh M6.1 security and dependency review still applies. [Transport, projection and resource limits](25-m42-architecture-proposal.md#e-proposed-control-api-contracts)

## Foundation CI controls

The workflow uses standard hosted runners, a read-only contents token and reviewed official actions pinned to full commit SHAs. Checkout disables credential persistence. Pull requests use the regular `pull_request` event without repository secrets. Shell steps use fixed commands. The matrix runs without fail-fast, and a newer revision has its own concurrency group.

The workflow sets npm's engine and exact-version flags, disables dependency caching, runs both guards before `npm ci --ignore-scripts --no-audit` and checks tracked files after verification. A separate job submits dependency inventory to the official npm registry for an online advisory audit. npm failures remain job failures. The same job can retain only the generated development SBOM for seven days. [Workflow](../.github/workflows/ci.yml) · [CI decision](16-decisions.md#adr-015--foundation-ci-and-supply-chain-verification)

M0.07a and M0.07b record local static review. Hosted checks passed on the accepted Foundation revision. GitHub private vulnerability reporting is enabled for this repository. The application controls below describe work planned for the relevant product milestones. [Security policy](../SECURITY.md) · [Foundation acceptance](implementation-status.md#final-foundation-acceptance)

## 2026-12-05 toolchain downgrade

The development and CI pins are Node.js 22.21.0 and its bundled npm 10.9.4. Runtime compatibility remains `>=22.21.0 <23.0.0`. The previous toolchain included security fixes missing from these releases. This assessment compares upstream advisories with installed component versions and reachable call sites.

| Surface | Applicability and residual risk |
|---|---|
| Control authorization and bootstrap | CVE-2026-21710 remains in the selected binary. The earlier Control code reached `IncomingMessage.headersDistinct` before authentication and during bootstrap exchange. Both paths now read bounded `rawHeaders` and reject unsafe names before making security decisions. The first-party production scan and installed Fastify 5.12.8 request-path review found no other callers. Regression evidence concerns the corrected application paths. The upstream runtime fix shipped in 22.22.2. [March Node.js advisory](https://nodejs.org/en/blog/vulnerability/march-2026-security-releases) · [Node.js 22.22.2](https://nodejs.org/en/blog/release/v22.22.2) |
| Native HTTP/1 parsing and probe | Both loopback listeners reach llhttp 9.3.0 before application checks. The previous pin included llhttp 9.4.4. Both listeners now inspect complete raw headers under native byte ceilings and apply their own occurrence bounds, addressing the field-visibility concern in CVE-2026-58044. The app does not act as a forwarding proxy. The Control probe already uses a fresh direct connection with `agent: false`, avoiding the idle pooled-connection reuse used by CVE-2026-48931 and CVE-2026-105481 in that path. Native parser exposure remains. [July Node.js advisory](https://nodejs.org/en/blog/vulnerability/july-2026-security-releases) · [June Node.js advisory](https://nodejs.org/en/blog/vulnerability/june-2026-security-releases) · [October Node.js advisory](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases) |
| TLS, compression and other runtime components | Node.js bundles OpenSSL 3.5.4, Brotli 1.1.0 and zlib 1.3.1-470d3a2. Inbound TLS, HTTP/2, native response compression and Brotli decompression are outside the packaged Control and mock HTTP paths. The probe treats encoded responses as ineligible for a preview. Registry HTTPS and archive processing during npm installation are separate reachable surfaces. The TLS policy-reuse, Brotli decoder and zlib streaming findings remain version-level concerns where their specific preconditions are met. Mock JSON predicates and workspace reads still reach bounded JSON parsing, relevant to V8 CVE-2026-21717. Storage enforces its own filesystem rules without Node's optional permission model. [March Node.js advisory](https://nodejs.org/en/blog/vulnerability/march-2026-security-releases) · [October Node.js advisory](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases) · [November Node.js advisory](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases) |
| npm extraction | npm 10.9.4 bundles `tar@6.2.1`, within the CVE-2026-59873 affected range through 7.5.18. Lockfile package extraction reaches the bundled reader during script-disabled installations. The issue remains unresolved for this toolchain. Pacote filters hard and symbolic links, limiting link-specific findings. The filter supplies no decompressed size limit. [Node-tar advisory](https://github.com/advisories/GHSA-23hp-3jrh-7fpw) · [Pacote 19.0.1 extraction](https://github.com/npm/pacote/blob/v19.0.1/lib/fetcher.js) |
| Bundled npm matching and diff | `minimatch@9.0.5` and `diff@5.2.0` fall in the affected ranges of CVE-2026-26996 and CVE-2026-24001. Maintained commands use fixed arguments with no user-provided glob or patch input. npm can still process workspace or package metadata. No route from the packaged Control or mock API into either bundled tool was identified. [Minimatch advisory](https://github.com/advisories/GHSA-3ppc-4f35-3m26) · [jsdiff advisory](https://github.com/advisories/GHSA-73rr-hh4g-fpgx) |

### Installation integrity and containment

Source inspection of the installed npm 10.9.4 bundle confirmed that Arborist passes the locked `resolved` URL and `integrity` to Pacote 19.0.1. Pacote reads a digest-keyed cacache stream or fetches with the expected digest through make-fetch-happen. Both paths stream data to `tar.x`. ssri updates the compressed archive hash per chunk and compares it at stream end. A digest mismatch rejects the install, but extraction can consume CPU and disk or create partial files before comparison. A matching digest binds the archive to the reviewed lockfile. It supplies neither an expansion budget nor evidence that a package was benign when reviewed. [Pacote extraction source](https://github.com/npm/pacote/blob/v19.0.1/lib/fetcher.js) · [ssri stream source](https://github.com/npm/ssri/blob/v12.0.0/lib/index.js)

The reviewed lockfile pins 202 external archives to official HTTPS registry URLs with SHA-512 integrity. Local verification confirmed effective `strict-ssl=true`. Use the official Node.js distribution and verify its release checksums. Install in a disposable, unprivileged workspace with no sensitive files or package-manager credentials. Keep `npm ci --ignore-scripts --no-audit` and run the audit separately. Review dependency, lockfile and registry changes before trusted installation. A local VM or container can apply CPU, memory, disk and wall-time limits. Hosted jobs have 15-minute timeouts and runner resource limits, use no repository secrets on pull requests, grant read-only contents access and disable checkout credential persistence and dependency cache restoration. These controls bound exposure to an untrusted build without supplying a limit inside tar extraction. [Official Node.js distribution](https://nodejs.org/en/blog/release/v22.21.0) · [Hosted workflow](../.github/workflows/ci.yml)

The npm audits and development SBOM cover the application dependency graph. The selected Node.js binary, embedded libraries and bundled npm tools require their own review.

### Maintainer acceptance and release requirements

On 2026-12-05, the independent PR #16 technical review returned **APPROVE** at `a1e9f9488b61778bf3b91f65ebb646e4800e1e85`. All five required hosted checks passed on that head. The maintainer confirmed Node.js 22.21.0 and npm 10.9.4 for development and CI, with runtime compatibility retained at `>=22.21.0 <23.0.0`. [Reviewed hosted run](https://github.com/joghyrt/api-scenario-studio/actions/runs/47511970301)

The documented residual upstream findings remain unresolved. The maintainer conditionally accepted the risks, including archive exhaustion and native HTTP parser exposure, for the current development stage under all of the following conditions.

- Local development and existing hosted CI.
- Trusted synthetic fixtures and reviewed workspaces.
- The reviewed lockfile and dependency archives.
- The existing installation and loopback-only network restrictions.
- The existing M4.1 dependency and browser restrictions. [M4.1 dependency review](24-m41-dependency-review.md)

Public distribution, untrusted inputs and future dependency versions require separate review and approval. Before M6.1, perform a fresh toolchain and dependency security review covering current Node.js and npm advisories, both distributions and their bundled components, application dependencies and intended release artifacts. Record the disposition of unresolved findings and obtain maintainer acceptance of material residual risk. Prefer a patched supported Node.js 22 distribution for external use. Changing either exact development pin requires a separate decision.

## Local control plane

Bind UI/control and mock ports to loopback by default. Validate Host against exact selected localhost/127.0.0.1 endpoint; block DNS rebinding. Require an unpredictable per-launch bootstrap/session token for control API; exchange it via local launch flow, keep it out of persisted config, logs and URL query strings. Validate Origin for browser mutation calls, same-origin production UI, no wildcard CORS, reject cross-site requests, use appropriate CSRF protections. Mock traffic cannot reach control routes. Mock CORS is disabled by default, explicitly allow approved local application origins. Avoid storing secrets in localStorage. Do not serve arbitrary workspace files through static route; serve only built UI assets. Document local threat limits; local malware remains outside trust guarantees.

The Control listener keeps the native 16 KiB HTTP parser limit and disables silent native field-count truncation. It validates at most 128 field occurrences and 16 KiB of represented header fields, including separators. It lowercases names into a `Map` and preserves repeated values. Unsafe property names and ambiguous security headers are rejected. The Host, Origin, Fetch Metadata, bearer, bootstrap and CSRF checks use that representation and retain constant-time credential comparison. Rejected requests do not consume the bootstrap. [Regression evidence](implementation-status.md#pr-16-review-corrections)

## Untrusted data

Workspace v1 validators check an inert JSON tree, versioned structure and single-document semantics in memory. The validation matrix assigns filesystem confinement and runtime enforcement to the layers that handle those inputs. [Workspace runtime validation requirements](04-workspace-format.md#runtime-validation-requirements)

All workspace/import paths must resolve under selected root after realpath checks; reject traversal, symlink escape, unexpected absolute paths, invalid separators. Treat archives and specs as data. V1 import local JSON/YAML files only, no automatic remote fetch. If archive import added, reject zip slip, symlinks, archive bombs, excessive count/size and nested archives. Parse safe YAML without custom constructors; cap aliases and recursion. No eval, shell execution, arbitrary script, remote template includes or runtime plugin execution. Disallow prototype-polluting keys in all JSON paths and variable contexts. Escape text in UI and reports, use restrictive CSP, do not render untrusted HTML. Sanitize report filenames and JUnit XML values.

## Network and data handling

V1 runner may contact only run-owned loopback mock ports. No proxy to arbitrary URLs, no real-service traffic recording, no automatic network requests to import references. Future explicit local application endpoint allowlist requires protocol/host/port validation, DNS pinning where relevant, redirect controls and revalidation, network egress controls and SSRF review. Reference: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html. Do not disable TLS validation for convenience. Future auth/recording features require a separate consent/redaction and data handling design.

Examples and shared fixtures contain only fabricated identifiers and payloads, no third-party personal data, real tokens or customer records. Redact Authorization, Proxy-Authorization, Cookie, Set-Cookie and configured sensitive keys before storing or exporting. Log body metadata/hash by default rather than raw request/response. Optional bounded body preview must be explicit, local and redacted. Warn that redaction is best-effort; do not describe it as a guarantee. Never use real data in distributed examples. No automatic uploads or analytics. Deleting logs is explicit; configurable retention, default 7 days and 50 MB. License/credits and version information available offline.

### M4.1 diagnostic response previews

The authenticated, explicit Control probe reads an owned loopback mock response. It returns HTTP status and the mock correlation ID for journal lookup. A preview is shown only for a complete UTF-8 JSON object or array served as `application/json` or `application/*+json` with identity encoding. Source bytes and serialized output each have a 32 KiB limit. Oversized bodies and unstructured, malformed, duplicate-key, compressed or invalid UTF-8 content produce fixed omission text. An empty body produces an empty preview. An incomplete HTTP transfer produces a Control error. The probe never displays a partial source prefix.

The response policy compares decoded object keys after lowercasing and removing ASCII hyphens and underscores. It matches entire normalized keys at any depth, including objects inside arrays. Each matched key retains its spelling and its whole value becomes `[REDACTED]`. The normalized keys are `password`, `passwd`, `passphrase`, `secret`, `clientsecret`, `sharedsecret`, `token`, `accesstoken`, `refreshtoken`, `idtoken`, `authtoken`, `sessiontoken`, `csrftoken`, `xstudiocsrf`, `xstudiobootstrap`, `apikey`, `privatekey`, `authorization`, `proxyauthorization`, `cookie` and `setcookie`.

Redaction is best-effort. The policy does not infer secrets in free-form values, arbitrary keys, object key names, unlabelled array elements or encoded strings. Match metadata and journals are outside this body-preview policy. The authenticated service definition remains a workspace read, and the rule pane displays metadata without literal bodies, templates or headers. Mock responses still serve the original configured payload. [Control API contract](14-api-cli.md#m41-local-control-checkpoint)

## Resource limits

| Resource | Default / policy |
|---|---|
| Request or rendered response | 1 MiB maximum. Reject oversized requests with 413 and reject unsupported static plans before binding. |
| Headers | 16 KiB and at most 128 field occurrences. The Node parser applies its separate byte ceiling. |
| Workspace file | 5 MiB per file, 32 MiB aggregate for admitted workspaces, depth 64 and 10,000 rules per workspace. |
| Request target | Up to 8,192 ASCII bytes after component encoding and origin-form validation. |
| Delay | 0–10 s; cancel on shutdown |
| Contexts | 100 contexts, 1 MiB logical JSON state per context and 32 MiB logical state process-wide. JSON depth 64. |
| Effects and work | 256 effects per rule. One million work units per runner step and per listener request. Selection, rendering and state planning share the listener budget. Each run has ten million template preflight work units. Linear string and byte work uses blocks of 64. |
| Captures | 1,024 entries and 1 MiB of compact UTF-8 JSON per run, including names and structure. Up to 4 MiB process-wide through four-run admission. |
| Journal | 100 entries per listener and 1,000 per context, with oldest-first eviction and dropped counts. |
| Runner | 200 steps, 30 s per step, 10 min per run and at most four concurrent runs. |
| Listener | 20 active or reserved listeners, with 64 sockets and 64 active requests per listener. |

M3.1 reserves all listener slots and initial logical state before opening the first socket. Transactions check intermediate and final state before publication, and shutdown bounds grace for active requests. Logical UTF-8 bytes account for serialized state. V8 allocations depend on object shape and execution. Release-level performance and repeated start/stop coverage remain open. [Boundary evidence](implementation-status.md#m31-state-engine-and-static-scenarios)

The scenario runner resolves only run-owned IPv4 loopback listeners and uses one fresh direct connection per step. Private decision registration ties the accepted request to its connection and correlation ID. Templates read bounded, previously admitted data. Reports retain outcome codes and decision identifiers while raw targets, header values, bodies and state stay private. The M4.1 Control routes keep their Host, Origin, session and CSRF checks. [Runner contract](06-scenario-runner.md#m32-execution)

Replay publishes an aggregate deterministic SHA-256 fingerprint for eligible results. Deterministic hashes do not guarantee secrecy for low-entropy inputs. Use trusted synthetic data in the replay workflow. Retained capture bytes and state bytes measure logical JSON. V8 allocates additional memory for reflection, staged capture batches, immutable snapshots, parsed values, canonical serialization and HTTP buffers. [Replay profile](06-scenario-runner.md#replay-profile-1) · [Measured resource observations](implementation-status.md#m32-typed-captures-templates-and-deterministic-replay)

## Validation controls

M1.02b inspects own data descriptors and builds a defensive copy before fail-fast shape checks. It rejects reserved own keys at every JSON depth and returns bounded diagnostics that redact untrusted property names. Programmatic callers supply inert records and arrays, since Proxy reflection can execute code. Only trusted application-owned schemas compile. The semantic stage checks decoded lookup positions, namespace authorization and static HTTP requirements, and stops after discovering a 33rd issue. M1.03a implements decoded-text depth, resource and duplicate-key checks. M1.03b implements bounded raw reading, strict UTF-8 with no leading BOM and portable filesystem confinement. The implementation covers static layout and detects ordinary concurrent changes where observable. Hostile local writers are outside its portable guarantee. M2/M3 must validate rendered targets, headers, body size and applicable response body rules before use. [Input and resource controls](17-validation.md#input-domain-and-ownership) · [ADR-017](16-decisions.md#adr-017--workspace-v1-runtime-validation-architecture) · [Filesystem threat model](18-storage.md#filesystem-threat-model-and-supported-scope)

M1.03c resamples the root, in-root directory identities and source metadata with the original load budget. It rejects observed discrepancies and publishes owned, frozen definitions only after this pass. OS path and metadata operations are sampled sequentially, so the accepted data is immutable in memory while the on-disk files remain independently mutable. [Final verification](18-storage.md#final-filesystem-consistency)

M1.04b hashes accepted definitions and the original fixture bytes from the same authorized reads before resampling. A discrepancy or cancellation discards the revision. The digest identifies snapshot content. It grants no authorization and provides no additional filesystem isolation. [Same-load ownership](19-canonical-revision.md#same-load-ownership-and-snapshot-provenance)

Formatting-only definition changes can preserve the revision. M1.06 must define how to handle these external edits when coordinating writers and revalidate authorization and ownership for writes. Synchronous hashing cannot observe an abort callback until the event loop delivers it. [Future save and writer coordination](11-delivery.md#m105-and-m106-persistence-requirements)

## Supply chain and disclosure

Pin npm lockfile, inspect transitive dependencies, avoid install scripts where feasible (test `npm ci --ignore-scripts`; explicitly approve required scripts and explain). Automated audit and SBOM with online CI; offline core stays functional. Pin CI actions to reviewed immutable SHAs. No secrets for untrusted PR workflows. Publish security policy and private disclosure path before release. Track vulnerabilities and update responsibly. Do not claim production-grade security until independently assessed.

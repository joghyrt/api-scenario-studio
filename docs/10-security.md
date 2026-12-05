# 10 — Security, privacy and reliability

Threat model: a malicious website on the user's browser, untrusted imported workspace or spec, malicious mock request, hostile response content, compromised dependency, oversized payload, concurrent edit, and accidental exposure of local data. This is a local development tool, not a production security boundary or general proxy.

## Foundation CI controls

The workflow uses standard hosted runners, a read-only contents token and reviewed official actions pinned to full commit SHAs. Checkout disables credential persistence. Pull requests use the regular `pull_request` event without repository secrets. Shell steps use fixed commands. The matrix runs without fail-fast, and a newer revision has its own concurrency group.

The workflow sets npm's engine and exact-version flags, disables dependency caching, runs both guards before `npm ci --ignore-scripts --no-audit` and checks tracked files after verification. A separate job submits dependency inventory to the official npm registry for an online advisory audit. npm failures remain job failures. The same job can retain only the generated development SBOM for seven days. [Workflow](../.github/workflows/ci.yml) · [CI decision](16-decisions.md#adr-015--foundation-ci-and-supply-chain-verification)

M0.07a and M0.07b record local static review. Hosted checks passed on the accepted Foundation revision. GitHub private vulnerability reporting is enabled for this repository. The application controls below describe work planned for the relevant product milestones. [Security policy](../SECURITY.md) · [Foundation acceptance](implementation-status.md#final-foundation-acceptance)

## Local control plane

Bind UI/control and mock ports to loopback by default. Validate Host against exact selected localhost/127.0.0.1 endpoint; block DNS rebinding. Require an unpredictable per-launch bootstrap/session token for control API; exchange it via local launch flow, keep it out of persisted config, logs and URL query strings. Validate Origin for browser mutation calls, same-origin production UI, no wildcard CORS, reject cross-site requests, use appropriate CSRF protections. Mock traffic cannot reach control routes. Mock CORS is disabled by default, explicitly allow approved local application origins. Avoid storing secrets in localStorage. Do not serve arbitrary workspace files through static route; serve only built UI assets. Document local threat limits; local malware remains outside trust guarantees.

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
| Workspace file | 5 MiB; total import 25 MiB, depth 64, 10k rules/workspace hard cap |
| Delay | 0–10 s; cancel on shutdown |
| Contexts | 100 contexts, 1 MiB logical JSON state per context and 32 MiB logical state process-wide. JSON depth 64. |
| Effects and work | 256 effects per rule and 1,000,000 work units per request. Linear string and byte work uses 64-unit blocks. |
| Journal | 100 entries per listener and 1,000 per context, with oldest-first eviction and dropped counts. |
| Runner | 200 steps, 30 s per step, 10 min per run and at most four concurrent runs. |
| Listener | 20 active or reserved listeners, with 64 sockets and 64 active requests per listener. |

M3.1 reserves all listener slots and initial logical state before opening the first socket. Transactions check intermediate and final state before publication, and shutdown bounds grace for active requests. Logical UTF-8 bytes account for serialized state. V8 allocations depend on object shape and execution. Release-level performance and repeated start/stop coverage remain open. [Boundary evidence](implementation-status.md#m31-state-engine-and-static-scenarios)

The scenario runner resolves only run-owned IPv4 loopback listeners and uses one fresh direct connection per step. No redirect, proxy, retry or external authority participates. Private decision registration ties the accepted request to its connection and correlation ID. Reports retain outcome codes and decision identifiers without copying request targets, header values, bodies or state. The M4.1 Control routes keep their Host, Origin, session and CSRF checks. [Runner contract](06-scenario-runner.md#m31-static-http-runner)

## Validation controls

M1.02b inspects own data descriptors and builds a defensive copy before fail-fast shape checks. It rejects reserved own keys at every JSON depth and returns bounded diagnostics that redact untrusted property names. Programmatic callers supply inert records and arrays, since Proxy reflection can execute code. Only trusted application-owned schemas compile. The semantic stage checks decoded lookup positions, namespace authorization and static HTTP requirements, and stops after discovering a 33rd issue. M1.03a implements decoded-text depth, resource and duplicate-key checks. M1.03b implements bounded raw reading, strict UTF-8 with no leading BOM and portable filesystem confinement. The implementation covers static layout and detects ordinary concurrent changes where observable. Hostile local writers are outside its portable guarantee. M2/M3 must validate rendered targets, headers, body size and applicable response body rules before use. [Input and resource controls](17-validation.md#input-domain-and-ownership) · [ADR-017](16-decisions.md#adr-017--workspace-v1-runtime-validation-architecture) · [Filesystem threat model](18-storage.md#filesystem-threat-model-and-supported-scope)

M1.03c resamples the root, in-root directory identities and source metadata with the original load budget. It rejects observed discrepancies and publishes owned, frozen definitions only after this pass. OS path and metadata operations are sampled sequentially, so the accepted data is immutable in memory while the on-disk files remain independently mutable. [Final verification](18-storage.md#final-filesystem-consistency)

M1.04b hashes accepted definitions and the original fixture bytes from the same authorized reads before resampling. A discrepancy or cancellation discards the revision. The digest identifies snapshot content. It grants no authorization and provides no additional filesystem isolation. [Same-load ownership](19-canonical-revision.md#same-load-ownership-and-snapshot-provenance)

Formatting-only definition changes can preserve the revision. M1.06 must define how to handle these external edits when coordinating writers and revalidate authorization and ownership for writes. Synchronous hashing cannot observe an abort callback until the event loop delivers it. [Future save and writer coordination](11-delivery.md#m105-and-m106-persistence-requirements)

## Supply chain and disclosure

Pin npm lockfile, inspect transitive dependencies, avoid install scripts where feasible (test `npm ci --ignore-scripts`; explicitly approve required scripts and explain). Automated audit and SBOM with online CI; offline core stays functional. Pin CI actions to reviewed immutable SHAs. No secrets for untrusted PR workflows. Publish security policy and private disclosure path before release. Track vulnerabilities and update responsibly. Do not claim production-grade security until independently assessed.

# 06 — Scenarios, verification and replay

## M3.1 static HTTP runner

M3.1 introduced the sequential Node HTTP runner, run-owned loopback contexts, private request and decision correlation, assertions and fail-fast cleanup. M3.2 extends that runner with the execution and result contracts below. [ADR-024](16-decisions.md#adr-024--atomic-state-owned-mock-contexts-and-static-http-scenarios) · [M3.1 acceptance](implementation-status.md#m31-final-independent-acceptance)

## M3.2 execution

`runScenario(snapshot, scenarioId, options?)` pins one admitted immutable Workspace v1 snapshot. It prepares the scenario and referenced services before binding. Only referenced services open, on run-owned IPv4 loopback ports assigned by the OS. Each run owns one context. Up to four runs share process admission with the interactive listeners.

Each request uses a fresh direct connection. The runner resolves the service ID to its owned listener, requires a valid origin-form target, and controls Host, framing and connection headers. The longest possible loopback Host participates in the native parser preflight. Responses to redirects are asserted as received. Only registered runner connections can dispatch to these listeners. The runner verifies the decision attached to the connection against the correlation ID received over HTTP. [ADR-025](16-decisions.md#adr-025--typed-captures-shared-templates-and-deterministic-replay)

### Assertions and typed captures

The runner evaluates status, repeated header and typed JSON assertions in declaration order through the first failure. A configured 4xx or 5xx can pass its assertion, including a correlated no-match response. A correlated engine failure terminates with `infrastructure_error`. Unavailable decision correlation and rejected requests also produce safe infrastructure codes.

Each run starts with an empty capture namespace. After a complete correlated response, JSON assertions and captures share one lazily parsed bounded UTF-8 representation. Missing bodies, unsupported media or encodings and invalid JSON return `JSON_BODY_MISSING`, `JSON_BODY_UNSUPPORTED` and `JSON_BODY_INVALID`. Capture pointers distinguish missing own JSON members from a present null. The runner stages captures in declaration order and publishes the batch only after assertions, capture checks and cancellation and deadline checks succeed. A failed stage leaves earlier committed steps' captures available through run cleanup. Capture outcomes report indexes and safe codes. On a failed batch, a passed index records successful staging.

### Request templates

Request `targetTemplate`, `headerTemplates` and `bodyTemplate` use the shared evaluator with pinned `fixture` values and already committed `run` captures. Whole-value lookups preserve JSON types and copy composites. Only a missing lookup uses an explicit default. Interpolation requires a string, including when a lookup has a default. Literal fields, template literal values and defaults remain inert.

Targets encode components independently as UTF-8 percent sequences, leaving the RFC 3986 unreserved ASCII alphabet as-is. Query pairs keep declared order, including repeated names, bare keys and empty values. The empty segment list renders the root path. Trailing slash follows the stored flag. Header names and Content-Type are literal, and repeated header values retain occurrence order. The complete rendered message passes the same transport admission as literal requests. Text bodies send UTF-8 strings. JSON wire bodies use ordinary compact serialization, including the explicit value null. [Persisted grammar](17-validation.md#persisted-templates) · [Target validation](17-validation.md#http-methods-and-targets)

The [checkout reference](../examples/checkout/scenarios/checkout-recovery.json) requests Catalog and Payments, checks 200, 503 and 200 and verifies the final response state. The [typed replay reference](../examples/typed-replay/README.md) demonstrates captures, resolved requests and response sequences. Journal assertions, response schema assertions and external application execution remain future work.

### Limits and deadlines

The runner allows 200 steps, 30 seconds per step and ten minutes per run. Capture admission permits 1,024 entries and 1 MiB of retained compact JSON per run, including names and structural overhead. Four admitted runs bound the combined logical capture size to 4 MiB. A runner step and a listener request each receive one million work units. Listener selection, rendering and state effects share their request budget. Runner template preflight has ten million work units across the scenario and referenced services. Traversal and comparisons charge units. Linear string and byte work charges in blocks of 64. Temporary copies, serializer output, reflection and HTTP buffers contribute to actual process memory separately. [Resource limits](10-security.md#resource-limits)

Real monotonic deadlines govern setup, dispatch and cleanup. Timeouts use `STEP_TIMEOUT` or `RUN_TIMEOUT`. Cancellation takes precedence when observed alongside a deadline. The runner skips remaining steps after a terminal outcome and awaits cleanup. A cleanup failure returns `infrastructure_error` with `CLEANUP_FAILED` and a safe `originalOutcome` containing the preceding terminal status and any applicable stable code.

## Versioned results

Public results carry `formatVersion`, `executionVersion`, revision, scenario ID, ordered steps, observed status if known, indexed assertion and capture outcomes, safe decision references and replay eligibility. The live correlation ID remains available in a decision for matching a report to the HTTP exchange. Raw targets, header values, bodies, capture values, service state and runtime exception details stay private.

Terminal statuses are `passed`, `assertion_failed`, `capture_failed`, `request_render_failed`, `invalid`, `infrastructure_error`, `cancelled` and `timed_out`. An unknown scenario identifier appears in the result only if it is at most 64 ASCII letters, digits or hyphens. Other unknown identifiers produce an empty identifier string. [CLI exit codes](14-api-cli.md#m32-run-command)

Format version 1 defines the result shape and stable fields. Advance it for an incompatible contract change. Execution version 1 identifies the observable engine and runner semantics. Advance it when the same admitted inputs can produce different deterministic execution because of changed rendering, matching, state, assertions, capture, or relevant wire behavior. Replay profile version 1 defines the normalization and hash framing. Advance it when that profile changes. Consumers should check the versions before comparing results.

## Replay profile 1

The public identity consists of the workspace revision, scenario ID, resolved seed, resolved logical start and execution version. Resolve the seed and time independently using explicit run options, then the pinned manifest defaults, then seed 0 and `1970-01-01T00:00:00.000Z`. Seed follows the unsigned 32-bit grammar and logical start follows the strict Workspace UTC timestamp grammar. The fixed logical time supplies the HTTP Date of run-owned responses that have no explicit Date. HTTP Date uses whole seconds. Interactive listeners keep the normal server clock. Seed is part of the identity. Random generation and clock interpolation are deferred.

An expected revision or execution version mismatch fails before any bind. Exact replay requires a matching identity, a matching profile version and two eligible results with matching fingerprints. The CLI uses the current admitted workspace. Obtaining or restoring older revisions remains the caller's responsibility.

Profile 1 begins its SHA-256 stream with the UTF-8 bytes of `api-scenario-studio/replay/1\n`. The identity, each ordered step and the terminal outcome follow as frames. Each frame has the UTF-8 label `identity`, `step` or `terminal`, an ASCII space, the canonical UTF-8 byte count in decimal, an LF, and that many canonical bytes. The encoding uses Storage's canonical JSON profile, including UTF-16 lexical object-key order, preserved array order and its signed-zero representation. [Canonical JSON](19-canonical-revision.md#canonical-output-profile)

- Each step projects its status, safe failure codes, observed HTTP status, assertion and capture outcomes and the stable decision. Rule and sequence identifiers remain over the same pinned revision. For a matched request, include the context-local commit ordinal and digest of the complete committed service state. For a published capture batch, include a digest of the committed batch keyed by name.
- Private request and response digests record method and rendered target or observed status, as applicable, normalized headers and normalized body evidence. Include transmitted configured fields and the selected Content-Type. Header names are lowercase and sorted by the canonical serializer. Values retain occurrence order after removing surrounding SP and HTAB. Exclude Host, Connection, Content-Length, Keep-Alive, TE, Trailer, Transfer-Encoding and the correlation header. Exclude generated Date because logical start is in the identity. Retain an explicit Date.
- Normalize supported JSON bodies from the UTF-8 data with the Storage parser and serializer. JSON member order and whitespace therefore have no effect on a value digest. Hash text and other delivered non-JSON data as UTF-8 or raw bytes, respectively. Zero delivered bytes share the empty marker for absent and empty bodies, including HEAD suppression. JSON null sends four bytes and has its own JSON digest. Plain-text empty bodies can still carry different separately normalized headers.
- Exclude actual wall-clock values, measured durations, live correlation IDs, listener addresses and ports, absolute paths, process IDs and host error messages. Publish the aggregate fingerprint and eligibility with the resolved identity when available. Component digests and raw values remain private.

A run that evaluates a correlation-header assertion or receives a runtime no-match body carrying a live correlation ID is ineligible. A no-match HEAD response can be eligible when the exchange exposes no volatile body or assertion. Timeouts, cancellation, infrastructure and cleanup failures are observational. If bounded canonical admission, response normalization or the remaining work budget prevents completing a digest, the run records `NORMALIZATION_LIMIT` and still reports its execution outcome. Use trusted synthetic data. Deterministic hashes do not guarantee secrecy for low-entropy inputs.

Studio runner integration, editing, OpenAPI import, exports, continue-on-failure scheduling, conditional or parallel execution and snapshot archives remain deferred.

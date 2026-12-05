# 05 — HTTP simulation engine

M2.2 implements the interactive HTTP subset of the Workspace v1 engine described here. [Workspace format and open decisions](04-workspace-format.md#fields-and-semantics)

## M2.2 runtime

`startMockListener(service)` takes an admitted Storage snapshot service and pins it until restart. A listener uses IPv4 loopback and accepts the HTTP methods supported by Node's HTTP parser, with `ANY` as a rule wildcard and CONNECT and upgrades refused. Active listeners are capped at 20, with up to 64 sockets and 64 active requests per listener. Represented headers may use up to 16 KiB. Node's separate 16 KiB parser ceiling counts the request target or response reason phrase as well as field names and values. The native parser rejects at the ceiling. Response admission checks both limits and budgets runtime-generated fields.

The matcher keeps the raw spelling of literal path segments and validates each decoded segment once. Body predicates read bounded UTF-8 JSON only when a candidate reaches body matching. A nonempty body may omit Content-Type or use a supported JSON type. Unsupported types or encodings return 415, malformed JSON returns 400 and JSON limits return 413. An absent body is a missing value. Typed equality compares object members independent of order and preserves array order and JSON types.

Static JSON responses use compact UTF-8. An explicit supported `text/plain` type sends a string verbatim. Response framing, hop-by-hop fields, Host and the correlation header are reserved. Each sequence advances synchronously during selection. An exhausted rule allows the next candidate to match without evaluating the exhausted rule's body predicates. `resetSequences()` clears that listener's counters when it is open and idle, and returns false during active requests or shutdown.

`recentRequests()` returns up to 100 completion-ordered summaries, oldest first. Each summary has a correlation ID, method, status and elapsed time. It includes a configured route pattern and rule ID for a match, a one-based sequence position when applicable, or a no-match reason for a 404. The reason is the furthest stage reached by any candidate. The inspector retains no raw targets, parameter values, headers, query fields or payloads. Parser-level rejections and rejected connections occur outside application inspection. An interrupted response has null status if headers were never sent. Shutdown gives active responses two seconds to finish and releases their sockets and timers at the deadline.

At the M2.2 checkpoint, state predicates, effects, templates and configured connection-close faults were deferred. [M3.1a runtime](#m31a-state-and-contexts)

## M3.1a state and contexts

`openMockContext(snapshot, options?)` pins the supplied revision and starts all or selected service listeners on IPv4 loopback. A listener view exposes its URL and a completion journal with an explicit dropped count. The context adds a completion journal with service IDs. The single-service `startMockListener(service)` supports the same state transitions and retains its sequence reset and completion journal interface. Context reset restores each initial state, counters and journals when idle. Close is idempotent and releases the owned listeners and registry capacity.

Request matching keeps M2.2 priority, ties and the early sequence-exhaustion check. State predicates run after request predicates, including body predicates. When no rule matches, diagnostic precedence from greatest to least is sequence exhaustion, state, body, query, header, method, path and no enabled rules. A reached malformed body keeps its input error behavior. The state predicates share the body operators and distinguish missing from null.

The engine plans the configured response, next sequence position and ordered effects in one synchronous turn. It validates each intermediate state before publication and starts any artificial delay after commit. A failed effect or budget produces a stable 500 engine code without committing the selected rule. The context retains a private ordinal with each committed request in its bounded completion journal. Services share the ordinal within their context. An idle reset clears the journal and restarts the ordinal at one. The ordinal wraps to one after the largest safe integer. The public journal stays in completion order and records completed or interrupted delivery. A disconnect after commit keeps the transition.

The process registry shares 100 context slots, 20 active or reserved listener slots and 32 MiB logical state between interactive listeners and owned contexts. Each context gets 1 MiB of logical state across its services. Each listener records up to 100 completion entries and each context up to 1,000. The per-request budget covers matching and state work. [ADR-024](16-decisions.md#adr-024--atomic-state-owned-mock-contexts-and-static-http-scenarios) · [Resource limits](10-security.md)

## Request lifecycle

Normalize method to uppercase. Parse the raw request target once; preserve query duplicates as arrays, lowercase header names and preserve multiple values. Reject invalid escapes, encoded slashes in path segments, ambiguous duplicate separators and malformed JSON when a JSON predicate is needed. Match case-sensitive paths; `/a` and `/a/` are distinct unless a future explicit normalization option is enabled. Do not treat query order as significant. No implicit GET-to-HEAD fallback in v1; define it explicitly. Enforce body and header limits before evaluating rules.

1. Select service from listener (never from an arbitrary client Host header).
2. Select context from the listener's assigned run, or the interactive context. If explicit context header support is added, validate and authorize it; never create unbounded contexts from arbitrary input.
3. Evaluate rules against normalized request and state snapshot. Evaluate method, path, headers, query, body and state. Each predicate emits a structured result.
4. Sort by descending integer priority and then stored order. First full match wins. Capture path parameters only after successful matching.
5. Resolve response from fixed response or sequence. Render bounded data with injected clock and PRNG. Apply state changes to a copy; reject an invalid effect.
6. Commit state, sequence count and decision trace atomically under per-context lock. Release lock, then simulate latency and send response.
7. On no match, return 404 with `NO_MATCH` and correlation ID, with details available only through the control API. Malformed input returns 400/413/415 as appropriate. Engine failures use 500 and distinct internal error codes.

## Matching operators

V1: method exact or ANY; path literal or segment variable `{id}`; typed JSON Pointer equality, exists, string contains, membership; header/query any value by default (explicit all support later). No coercion between numbers, booleans and strings. Missing is distinct from null. No arbitrary regular expressions in v1; add safe restricted engine only after complexity and security review. A match with no predicates for a source accepts that source. Duplicate variable names and empty template segments fail validation.

The predicate collections use `name` for header and query selectors and `pointer` for body and state selectors. `eq`, `contains` and `oneOf` use `value`, with an array for `oneOf`. `exists` excludes `value`. Equality and membership use strings for headers and queries and JSON values for body and state.

## Response behavior

Support status, content type, safe headers, JSON/text response, bounded delay and an explicit response sequence. Sequence policy: `repeatLast`, `cycle` or `exhaust` (next matching rule is considered when exhausted). Counters scoped to service + rule + context. Exhaustion is traced. Header names and values must reject CR/LF; forbidden transport headers are controlled by runtime. Respect HEAD and empty-body status rules. No HTML rendering in the Studio inspector. V1 fault types: configured 4xx/5xx, latency, controlled connection close in the mock listener (after explicit selection). No network-wide fault injection or interception.

The static rule contract selects exactly one of `response` and `sequence`. A sequence contains `policy` and an ordered `responses` array. The response body uses JSON values. The planned transport uses a supported text content type in `headers` to send a string as plain text. Omission leaves the body absent. Controlled connection-close syntax remains open for M2.

## State and templates

Initial state is JSON object per service, cloned on context creation. Operations: set, remove, increment numeric value. Reject missing increment target, incompatible type, dangerous key names and pointers outside allowed depth. V1 simple declarative template lookup with explicit namespaces `request.path`, `request.query`, `state`, `fixture`, `run`; missing lookup returns deterministic render error unless explicit default is provided. Whole-value substitution preserves types. The proposed validation contract specifies escaping according to the final JSON, header, text or target context. No JS, shell, filesystem or arbitrary network lookup. Seeded synthetic IDs and sample selection use per-context deterministic generator with a versioned algorithm. Logical timestamp is injected; do not call current wall time from pure functions.

Responses support opt-in `bodyTemplate` and `headerTemplates` fields in the model and structural schema. The AST defines typed lookup, explicit defaults and string template parts. Literal bodies and headers keep their existing interpretation. The complete service validator checks response template scope and static invariants. M2/M3 own evaluation, context-specific escaping, post-render validation and atomic publication. [Persisted templates](17-validation.md#persisted-templates)

Each persisted effect uses `op` and `pointer`. `set` carries a JSON `value`, `increment` a numeric `value`, and `remove` excludes `value`. M3.1 checks that the increment result is finite and commits the ordered changes atomically.

## Explainable matching

Trace includes correlationId, runId, serviceId, workspace revision, method, normalized path, ordered candidate rule IDs, predicate outcome codes, selected rule, before/after state summary, sequence index, simulated latency and delivery status. Redact sensitive values before storing. Trace reasons: METHOD_MISMATCH, PATH_MISMATCH, HEADER_MISMATCH, QUERY_MISMATCH, BODY_MISMATCH, STATE_MISMATCH, SEQUENCE_EXHAUSTED, LOWER_PRIORITY, MATCHED, RENDER_ERROR. Limit number of recorded candidates; report truncation. For a failed match show the closest few candidates by count of matched predicates with deterministic tie order; label diagnostic ranking separately from actual selection priority. Do not infer the user's intended rule. Linter detects exact duplicates and possible shadowing; heuristic warnings must not claim proof of every overlap.

## Isolation and reset

Manual testing has a dedicated context. A scenario run allocates its own listeners and state. Runtime-owned context lifecycle includes create, reset (when inactive), snapshot summary and dispose. Limits: 100 contexts, 1 MB state each, configurable within hard caps. Use TTL for inactive manual contexts, never expire a live run. Reset restores initial state, counters and PRNG. A reset during active request processing returns conflict. State mutations are serialized within each context, independent contexts do not block each other except process resource limits.

## Acceptance

Exact matching, deterministic ordering, no match trace, state guard/transition, sequence exhaustion and failure simulation must be covered by unit and real HTTP tests. Run two contexts concurrently and verify independent state and counters. A failing renderer must leave state unchanged. A disconnected request after commit must show failed delivery without rolling back. Test malformed paths, headers, oversized inputs and forbidden template access.

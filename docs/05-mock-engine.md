# 05 — HTTP simulation engine

The engine described here is planned. M1.01 provides the accepted static definitions for the initial Workspace v1 subset. [Workspace format and open decisions](04-workspace-format.md#fields-and-semantics)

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

Each persisted effect uses `op` and `pointer`. `set` carries a JSON `value`, `increment` a numeric `value`, and `remove` excludes `value`. The future engine checks that the increment result is finite and commits the ordered changes atomically.

## Explainable matching

Trace includes correlationId, runId, serviceId, workspace revision, method, normalized path, ordered candidate rule IDs, predicate outcome codes, selected rule, before/after state summary, sequence index, simulated latency and delivery status. Redact sensitive values before storing. Trace reasons: METHOD_MISMATCH, PATH_MISMATCH, HEADER_MISMATCH, QUERY_MISMATCH, BODY_MISMATCH, STATE_MISMATCH, SEQUENCE_EXHAUSTED, LOWER_PRIORITY, MATCHED, RENDER_ERROR. Limit number of recorded candidates; report truncation. For a failed match show the closest few candidates by count of matched predicates with deterministic tie order; label diagnostic ranking separately from actual selection priority. Do not infer the user's intended rule. Linter detects exact duplicates and possible shadowing; heuristic warnings must not claim proof of every overlap.

## Isolation and reset

Manual testing has a dedicated context. A scenario run allocates its own listeners and state. Runtime-owned context lifecycle includes create, reset (when inactive), snapshot summary and dispose. Limits: 100 contexts, 1 MB state each, configurable within hard caps. Use TTL for inactive manual contexts, never expire a live run. Reset restores initial state, counters and PRNG. A reset during active request processing returns conflict. State mutations are serialized within each context, independent contexts do not block each other except process resource limits.

## Acceptance

Exact matching, deterministic ordering, no match trace, state guard/transition, sequence exhaustion and failure simulation must be covered by unit and real HTTP tests. Run two contexts concurrently and verify independent state and counters. A failing renderer must leave state unchanged. A disconnected request after commit must show failed delivery without rolling back. Test malformed paths, headers, oversized inputs and forbidden template access.

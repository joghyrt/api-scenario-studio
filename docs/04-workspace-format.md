# 04 — Workspace file format and schema

## Layout

```text
checkout-demo/
  studio.json
  services/catalog.json
  services/payments.json
  scenarios/checkout-recovery.json
  fixtures/products.json
  contracts/catalog.openapi.yaml
  .gitignore
  .studio-local/                # ignored; logs, reports, lock, preferences
```

Canonical output uses UTF-8, LF, 2-space indent, trailing newline, stable key order, arrays in user-defined semantic order and relative paths. IDs are immutable slugs or UUIDs; names editable. No timestamps in definition files unless semantically necessary. Machine generated metadata stays in local state. Unknown keys fail validation except explicit `extensions` fields. On reading newer schemaVersion, open read-only with actionable message; never silently discard unknown data.

The [checkout reference workspace](../examples/checkout/README.md) uses the proposed v1 subset. Its manifest lists services, scenarios and fixtures. The Catalog response uses a literal copy of the synthetic product body. The OpenAPI document is standalone pending a defined linkage format and will be selected explicitly for import. Production validation, canonical serialization and revision hashing are planned. [Reference decisions](16-decisions.md#checkout-reference-workspace)

## Manifest example (proposed schema v1)

```json
{
  "schemaVersion": 1,
  "id": "checkout-demo",
  "name": "Checkout recovery",
  "services": ["services/catalog.json", "services/payments.json"],
  "scenarios": ["scenarios/checkout-recovery.json"],
  "fixtures": ["fixtures/products.json"],
  "defaults": {"seed": 42, "logicalStart": "2026-01-01T00:00:00.000Z"}
}
```

## Service example

```json
{
  "schemaVersion": 1,
  "id": "payments",
  "name": "Payments",
  "listen": {"port": 0},
  "initialState": {"phase": "ready"},
  "rules": [
    {
      "id": "temporary-failure",
      "priority": 100,
      "match": {"method": "POST", "path": "/payments", "state": [{"pointer": "/phase", "op": "eq", "value": "ready"}]},
      "response": {"status": 503, "body": {"code": "TEMPORARY_FAILURE"}},
      "effects": [{"op": "set", "pointer": "/phase", "value": "recovering"}]
    },
    {
      "id": "payment-recovery",
      "priority": 100,
      "match": {"method": "POST", "path": "/payments", "state": [{"pointer": "/phase", "op": "eq", "value": "recovering"}]},
      "response": {"status": 200, "body": {"paymentId": "synthetic-payment-1", "status": "accepted"}},
      "effects": [{"op": "set", "pointer": "/phase", "value": "complete"}]
    }
  ]
}
```

## Fields and semantics

The M1.01 TypeScript contracts cover the initial v1 subset. The proposals below preserve the checkout wire fields and are pending maintainer review. Properties and ordered definition arrays use readonly types. The existing JSON payload types retain their assignment behavior. An omitted optional field is distinct from an explicit JSON `null`, which is permitted only where the declared type admits it.

| Documented field or requirement | TypeScript and wire representation | Required | Optional | Resolution or deferral |
|---|---|---|---|---|
| Workspace manifest | `WorkspaceManifest` with literal version `1`, string ID and name, readonly lists of relative file strings | `schemaVersion`, `id`, `name`, `services`, `scenarios` | `fixtures`, `defaults`, `extensions` | Retains the checkout shape. The OpenAPI file stays standalone pending contract linkage. |
| Defaults | `WorkspaceDefaults` with a numeric seed and logical timestamp string | — | `seed`, `logicalStart` | Omission leaves default resolution to later layers. |
| Service and listener | `ServiceDefinition` with ordered rules and optional `JsonObject` state. `ListenerConfiguration` has a numeric port | `schemaVersion`, `id`, `name`, `listen`, `rules`. Listener requires `port` | `initialState`, `extensions` on service | Preserves `listen: { "port": 0 }`. Binding is runtime-owned. |
| Rule and response mode | `RuleDefinition` requires exactly one of `response: ResponseDefinition` and `sequence: ResponseSequence` | `id`, `priority`, `match`, one response mode | `effects`, `enabled`, `extensions` | Proposed resolution of the original required-`response` table and the engine's fixed-or-sequence semantics. No extra discriminator. |
| Request matching | `MatchDefinition` with string method/path and ordered predicate collections | `method`, `path` | `headers`, `query`, `body`, `state` | Supports literal paths and segment variables such as `/products/{id}`. `ANY` is reserved for matching. |
| Predicates | `ValuePredicate<T>` combined with `name` for header/query (`T = string`) or `pointer` for body/state (`T = JsonValue`) | Selector and `op`. `eq` requires a scalar or structured value of `T`, `contains` a string, and `oneOf` an array of `T` | —. `exists` excludes `value` | Keeps the checkout state predicate shape. The other selector forms and `oneOf` array under `value` are proposed. |
| Response | `ResponseDefinition`, with `HeaderMap` values of string or readonly string array and body of `JsonValue` | `status` | `headers`, `body`, `delayMs` | Proposed repeated-header representation preserves each value without joining. An omitted body and a JSON null body have distinct meanings. |
| Response sequence | `ResponseSequence` with ordered response definitions and `SequencePolicy` | `policy`, `responses` | — | Proposed object shape with `repeatLast`, `cycle` or `exhaust`. The latter makes the exhausted rule ineligible. Counters belong to runtime. |
| State effects | `StateEffect` discriminated by `op` | `op`, `pointer`. `set` requires a `JsonValue` and `increment` requires a number under `value` | —. `remove` excludes `value` | Keeps checkout `set` and specifies the other two payload shapes. |
| Scenario | `ScenarioDefinition` with ordered steps | `schemaVersion`, `id`, `name`, `steps` | `continueOnFailure`, `extensions` | The runner is planned to execute sequentially and fail fast by default. |
| Step | `ScenarioStep` with ordered assertions and captures | `id`, `request`, `assertions` | `captures`, `extensions` | The step retains checkout fields and owns its proposed capture array. |
| Step request | `ScenarioRequest` with an origin-form request target in `path`, reusable `HeaderMap` and JSON body | `serviceId`, `method`, `path`, `timeoutMs` | `headers`, `body` | The proposed target allows a query string. Routing resolves the service ID to a run-owned loopback listener. |
| Assertion | `ScenarioAssertion` discriminated by `kind`. `status` uses numeric `equals`; `json` uses `pointer` and `eq` or `exists`; `header` uses `name` and a string predicate | `kind` and the selected variant's fields, including `value` where required by its operator | — | Keeps checkout status and JSON equality. The flat header shape is proposed, for example `{ "kind": "header", "name": "Content-Type", "op": "contains", "value": "application/json" }`. |
| Capture | `CaptureDefinition` identifies a response JSON value by pointer and names the run variable | `name`, `pointer` | — | Proposed shape, for example `{ "name": "paymentId", "pointer": "/paymentId" }`. Missing required values fail the step. |
| Extensions | `extensions?: JsonObject` | — | Only at manifest, service, rule, scenario and step | Extensions carry declarative JSON without overriding core fields or bypassing validation. |

Higher rule priority wins. Stored array order breaks ties. Omission of `enabled` means enabled at runtime. Overlap and duplicate matching diagnostics belong to the engine. A mutable service state instance is created from initial state per service and context. State effects are applied to a validated copy and committed atomically. Sequence counters share the service, rule and execution-context scope.

Responses with a body default to `application/json`. A string is rendered as plain text with an explicitly supported text content type in `headers`. Transport normalization and body eligibility are runtime responsibilities. Repeated headers preserve their values as separate entries.

### Runtime validation requirements

The [fields table](#fields-and-semantics) gives the presence and type rules. Input enters future validators as `unknown`. TypeScript catches incompatible typed assignments and excess fields on fresh literals. Structural assignment can still carry extra properties, and readonly is a compile-time contract. The following checks apply to parsed documents and their use. Numeric limits come from the applicable format, [engine](05-mock-engine.md), [runner](06-scenario-runner.md) and [security](10-security.md#resource-limits-initial-targets) specifications.

| Scope | Invariants to enforce | Future enforcement |
|---|---|---|
| All documents and JSON data | Enforce required fields, reject unknown fields outside explicit extension locations, and reject non-JSON values, non-finite numbers, cycles and unsafe keys at any depth. Cap nesting at 64. Write the format only at supported version `1`. Diagnose invalid and older unsupported versions. Preserve newer unsupported bytes for a read-only compatibility flow without discarding unknown data. | M1.02 single-document validation and version classification. M1.03 bounded loading, diagnostics and compatibility flow. |
| Manifest paths and links | Portable relative file syntax with no absolute path, traversal or unsafe separators. Manifest references must be unique and point to existing files of the expected kind. Check real filesystem confinement, including symlink escapes, before opening targets. Workspace file limit 5 MiB, total import budget 25 MiB. | M1.02 lexical validation and duplicate references in one manifest. M1.03 filesystem and cross-file verification. Import budgets apply when import is introduced. |
| IDs and workspace totals | IDs are stable slugs or UUIDs. Check uniqueness of service IDs, scenario IDs, rule IDs per service and step IDs per scenario. Every request `serviceId` must resolve to a declared service. The workspace has a hard cap of 10,000 rules. | M1.02 single-document and semantic checks where the data is in hand. M1.03 cross-file resolution and aggregate limits. Later edits must preserve identity. |
| Defaults | Seed is a finite integer. Logical start is a valid logical timestamp. | M1.02 single-document validation. The runtime resolves omitted defaults. |
| Listener and initial state | Port is integer `0` for OS allocation or `1024–65535`. Enforce loopback binding and the 20-active-service limit. Validate initial state as a safe JSON object. Clone it per service and context and cap context state at 1 MiB. | M1.02 port and JSON validation. M2 listener checks. M3 context state limits and isolation. |
| Rule and match | Priority is integer, exactly one response mode is required, and effects keep stored order. Enforce HTTP method token syntax and the reserved `ANY` sentinel. Require a literal or segment-variable path with no duplicate parameters, ambiguous or unsafe segments, external authority or arbitrary regex. Match paths case-sensitively with no implicit GET-to-HEAD fallback. | M1.02 shape and syntax validation. M2 request normalization, selection and HTTP limits. |
| Match and assertion predicates | Validate selector syntax and safe JSON Pointer tokens. `oneOf` must be nonempty. `contains` operates on strings. Header names are case-insensitive, query names case-sensitive. Header/query predicates match any repeated value by default. Compare without coercion and distinguish missing from JSON null. | M1.02 single-document validation. M2 matcher and M3 runner evaluation. |
| Response and request headers | HTTP header names and values must reject invalid characters and CR/LF. Enforce transport-controlled header policy, 16 KiB header budget and bounded header count. Preserve repeated entries. | M1.02 declared header validation. M2 HTTP and M3 runner transport enforcement. |
| Response | Integer status `200–599`, delay `0–10000` ms, no body for `204` or `304`, and body-free HEAD delivery. Enforce content type rules and the 1 MiB rendered body limit. | M1.02 value and cross-field validation. M2 actual transport behavior, normalization and byte limits. |
| Sequence | Only the three policies in the fields table. `responses` must be nonempty and contain valid responses. Preserve array order. `repeatLast` keeps serving the last response, `cycle` restarts, and `exhaust` permits fallback to another matching rule. | M1.02 shape and entry validation. M2 selection and execution counters. |
| State effects | Validate JSON Pointer syntax/depth and reject prototype-polluting keys. Increment operand and result are finite. A missing or incompatible numeric target causes an error. Publish state changes atomically within the service context. | M1.02 static-data shape and key safety. M3 state traversal, bounds and atomic updates. |
| Scenario, step and request | At most 200 steps. Timeout is a positive integer up to 30,000 ms. Require origin form starting with a single slash. A query string is allowed. Reject external schemes/authorities, fragments and outgoing `ANY`. Resolve existing service IDs and preserve the run-owned loopback boundary, including any redirect handling. Bound request bodies to 1 MiB and enforce runner deadlines. | M1.02 shape, syntax and local bounds. M1.03 cross-file references. M3 runner transport and deadlines. |
| Assertion and capture | Validate status expectations and variant fields. Validate JSON Pointer syntax, bounds and unsafe tokens. Capture names must be safe and unique in the applicable run scope. Captures are ordered, store typed values for the current run and fail the step when missing. Captured values cannot control a URL authority. | M1.02 variant and safe name/pointer checks. M3 cross-step scope and execution checks. |

### Open format decisions

| Decision | Required before |
|---|---|
| Controlled connection-close declaration and how it interacts with response selection | M2 HTTP fault behavior |
| Request count and request order assertion fields, journal selection and failure semantics | M3 journal assertion implementation |
| Response schema assertion representation, dialect and target resolution. Reconcile M3's runner roadmap with M5's import scope and the v0.2 schema-validation roadmap. | M3 runner feature-scope decision, before implementing or advertising schema assertions. M5 must settle any import linkage. |
| Contract linkage in workspace files | M5 contract integration that needs persisted links |
| Final portable path and ID grammar, timestamp acceptance, schema dialect and diagnostics, and any transport policy details beyond the documented bounds | Before their respective enforcement in M1.02, M1.03 or M2 |

## Revision and validation

Compute SHA-256 over sorted relative paths and canonical serialized definitions plus referenced fixture/contract bytes. Include length delimiters to avoid ambiguity. Exclude runtime artifacts, preferences and reports. Schema references are local, bounded and confined to root. Check path traversal, symlinks, duplicate IDs, missing references, unsupported syntax and size limits. Use JSON Schema for public format, validate semantic invariants separately. Migrations are pure transformations plus an explicit transactional save. Never reuse IDs to refer to deleted entities.

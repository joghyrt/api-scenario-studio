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

Workspace input uses strict UTF-8 without a leading BOM and rejects duplicate decoded property names. Canonical output uses UTF-8, LF, 2-space indent, trailing newline, stable key order, arrays in user-defined semantic order and relative paths. IDs are immutable slugs or UUIDs; names editable. No timestamps in definition files unless semantically necessary. Machine generated metadata stays in local state. Unknown keys fail validation except explicit `extensions` fields. On reading newer schemaVersion, open read-only with actionable message; never silently discard unknown data.

Studio edits begin with exact opening text. Editing a field preserves unrelated JSON values, including signed zero, null, omitted properties, repeated occurrences, decoded Unicode code units, extensions and template ASTs. JSON syntax and duplicate keys remain visible in the draft until corrected. Storage validates the complete proposal before replacement. Deterministic definition responses use the workspace revision as a strong ETag. Source formatting and object key order leave those response bytes stable. [Exact-value amendment](25-m42-architecture-proposal.md#m42-a02-exact-json-values)

The [checkout reference workspace](../examples/checkout/README.md) uses the accepted v1 subset. Its manifest lists services, scenarios and fixtures. The Catalog response uses a literal copy of the synthetic product body. The manifest, both services and scenario pass the complete single-document validators, and the product fixture passes the generic JSON safety check. The OpenAPI document follows the planned import path. Canonical serialization and revision hashing belong to M1.04. [Reference decisions](16-decisions.md#checkout-reference-workspace)

## Manifest example (Workspace v1)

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

The maintainer accepted the M1.01 TypeScript contracts for the initial static Workspace v1 subset. The contracts preserve the checkout wire fields. Properties and ordered definition arrays use readonly types. The existing JSON payload types retain their assignment behavior. An omitted optional field is distinct from an explicit JSON `null`, which is permitted only where the declared type admits it. Future runtime behavior and additional wire facilities remain subject to the [open format decisions](#open-format-decisions). [ADR-016](16-decisions.md#adr-016--workspace-v1-domain-contracts)

| Documented field or requirement | TypeScript and wire representation | Required | Optional | Resolution or deferral |
|---|---|---|---|---|
| Workspace manifest | `WorkspaceManifest` with literal version `1`, string ID and name, readonly lists of relative file strings | `schemaVersion`, `id`, `name`, `services`, `scenarios` | `fixtures`, `defaults`, `extensions` | Retains the checkout shape. The OpenAPI file stays standalone pending contract linkage. |
| Defaults | `WorkspaceDefaults` with a numeric seed and logical timestamp string | — | `seed`, `logicalStart` | The runner resolves each field independently from the run override, then the pinned manifest, then the built-in default. |
| Service and listener | `ServiceDefinition` with ordered rules and optional `JsonObject` state. `ListenerConfiguration` has a numeric port | `schemaVersion`, `id`, `name`, `listen`, `rules`. Listener requires `port` | `initialState`, `extensions` on service | Preserves `listen: { "port": 0 }`. Binding is runtime-owned. |
| Rule and response mode | `RuleDefinition` requires exactly one of `response: ResponseDefinition` and `sequence: ResponseSequence` | `id`, `priority`, `match`, one response mode | `effects`, `enabled`, `extensions` | The property names distinguish fixed and sequenced responses. |
| Request matching | `MatchDefinition` with string method/path and ordered predicate collections | `method`, `path` | `headers`, `query`, `body`, `state` | Supports literal paths and segment variables such as `/products/{id}`. `ANY` is reserved for matching. |
| Predicates | `ValuePredicate<T>` combined with `name` for header/query (`T = string`) or `pointer` for body/state (`T = JsonValue`) | Selector and `op`. `eq` requires a scalar or structured value of `T`, `contains` a string, and `oneOf` an array of `T` | —. `exists` excludes `value` | Keeps the checkout state predicate shape. `oneOf` stores its array under `value`. |
| Response | `ResponseDefinition` with literal and template header maps and mutually exclusive literal JSON and template body modes | `status` | `headers`, `headerTemplates`, `body` or `bodyTemplate`, `delayMs` | Repeated header order is preserved. An omitted body and a JSON null body have distinct meanings. |
| Response sequence | `ResponseSequence` with ordered response definitions and `SequencePolicy` | `policy`, `responses` | — | Policies are `repeatLast`, `cycle` and `exhaust`. Exhaustion is intended to make the rule ineligible. Counters belong to runtime. |
| State effects | `StateEffect` discriminated by `op` | `op`, `pointer`. `set` requires a `JsonValue` and `increment` requires a number under `value` | —. `remove` excludes `value` | Keeps checkout `set` and specifies the other two payload shapes. |
| Scenario | `ScenarioDefinition` with ordered steps | `schemaVersion`, `id`, `name`, `steps` | `continueOnFailure`, `extensions` | The runner is planned to execute sequentially and fail fast by default. |
| Step | `ScenarioStep` with ordered assertions and captures | `id`, `request`, `assertions` | `captures`, `extensions` | The step retains checkout fields and owns its capture array. |
| Step request | `ScenarioRequest` with exactly one target mode and the same header and body field forms as a response | `serviceId`, `method`, `timeoutMs`, either `path` or `targetTemplate` | `headers`, `headerTemplates`, `body` or `bodyTemplate` | Both target modes allow query components. Future routing resolves the service ID to a run-owned loopback listener. |
| Assertion | `ScenarioAssertion` discriminated by `kind`. `status` uses numeric `equals`, `json` uses `pointer` and `eq` or `exists`, and `header` uses `name` and a string predicate | `kind` and the selected variant's fields, including `value` where required by its operator | — | Keeps checkout status and JSON equality. A header assertion can use `{ "kind": "header", "name": "Content-Type", "op": "contains", "value": "application/json" }`. |
| Capture | `CaptureDefinition` identifies a response JSON value by pointer and names the run variable | `name`, `pointer` | — | A capture can use `{ "name": "paymentId", "pointer": "/paymentId" }`. A missing value fails the step and leaves that step's capture batch unpublished. |
| Extensions | `extensions?: JsonObject` | — | Only at manifest, service, rule, scenario and step | Extensions carry declarative JSON without overriding core fields or bypassing validation. |

Higher rule priority wins. Stored array order breaks ties. Omission of `enabled` means enabled at runtime. Overlap and duplicate matching diagnostics belong to the engine. A mutable service state instance is created from initial state per service and context. State effects are applied to a validated copy and committed atomically. Sequence counters share the service, rule and execution-context scope.

M3.1 uses an empty object when `initialState` is omitted. Effects resolve existing intermediate containers. An object set may create an own member, and an array set may replace an existing canonical index. Only set with a JSON object can replace the root. Remove requires an existing member or index and compacts an array. Increment accepts finite JavaScript numbers and requires a finite result. The runtime checks intermediate and final state against the depth and compact UTF-8 limits. These execution requirements use the existing Workspace v1 definitions. [Mock runtime](05-mock-engine.md#m31a-state-and-contexts)

Responses with a body default to `application/json`. A string is rendered as plain text with an explicitly supported text content type in `headers`. Transport normalization and body eligibility are runtime responsibilities. Repeated headers preserve their values as separate entries.

### Runtime validation requirements

M1.02 implements bounded own-data inspection and copying, version classification, Draft 2020-12 structure and single-document semantics. ADR-017 approves the opt-in template fields and their presence rules. Literal fields carry literal values. Storage and runtime constraints remain assigned to their owning stages. [Workspace v1 runtime validation](17-validation.md) · [ADR-017](16-decisions.md#adr-017--workspace-v1-runtime-validation-architecture)

M3.2 activates the existing template and capture grammar with Workspace schema version 1. Capture and fixture lookup use admitted data from the pinned snapshot or its run. HTTP rendering, capture publication and seed and logical time resolution belong to the shared runtime. [Runner contract](06-scenario-runner.md#m32-execution) · [Response templates](05-mock-engine.md#state-and-templates)

The [fields table](#fields-and-semantics) gives the presence and type rules. Input enters validators as `unknown`. TypeScript catches incompatible typed assignments and excess fields on fresh literals. Structural assignment can carry extra properties, and readonly is a compile-time contract. The following checks apply to parsed documents and their use. Numeric limits come from the applicable format, engine, runner and security specifications. [Engine](05-mock-engine.md) · [Runner](06-scenario-runner.md) · [Security](10-security.md#resource-limits-initial-targets)

| Scope | Invariants to enforce | Future enforcement |
|---|---|---|
| All documents and JSON data | Enforce required fields, reject unknown fields outside explicit extension locations, and reject non-JSON values, non-finite numbers, cycles and unsafe keys at any depth. Cap nesting at 64. Write the format only at supported version `1`. Diagnose invalid and older unsupported versions. Preserve newer unsupported bytes for a read-only compatibility flow without discarding unknown data. | M1.02 single-document validation and version classification. M1.03 bounded loading, diagnostics and compatibility flow. |
| Manifest paths and links | Portable relative file syntax with no absolute path, traversal or unsafe separators. Manifest references must be unique and point to existing files of the expected kind. Check real filesystem confinement before opening and verify source metadata again before publishing the workspace. Workspace file limit 5 MiB, total import budget 25 MiB. | M1.02 lexical validation and duplicate references in one manifest. M1.03 complete confined loading. Import budgets apply when import is introduced. |
| IDs and workspace totals | IDs are stable slugs or UUIDs. Check uniqueness of service IDs, scenario IDs, rule IDs per service and step IDs per scenario. Every request `serviceId` must resolve to a declared service. The workspace has a hard cap of 10,000 rules. | M1.02 single-document and semantic checks where the data is in hand. M1.03 cross-file resolution and aggregate limits. Later edits must preserve identity. |
| Fixture lookups | Use exact manifest-relative paths as keys. The first decoded JSON Pointer token selects a fixture. The empty pointer selects the namespace. A missing key requires an explicit default. | M1.02 pointer syntax and template context. M1.03 fixture namespace and static key presence. Runtime owns suffix lookup and rendered type checks. |
| Defaults | Seed is a finite integer. Logical start is a valid logical timestamp. | M1.02 single-document validation. The runtime resolves omitted defaults. |
| Listener and initial state | Port is integer `0` for OS allocation or `1024–65535`. Enforce loopback binding and the 20-active-service limit. Validate initial state as a safe JSON object. Clone it per service and context and cap context state at 1 MiB. | M1.02 port and JSON validation. M2 listener checks. M3 context state limits and isolation. |
| Rule and match | Priority is integer, exactly one response mode is required, and effects keep stored order. Enforce HTTP method token syntax and the reserved `ANY` sentinel. Require a literal or segment-variable path with no duplicate parameters, ambiguous or unsafe segments, external authority or arbitrary regex. Match paths case-sensitively with no implicit GET-to-HEAD fallback. | M1.02 shape and syntax validation. M2 request normalization, selection and HTTP limits. |
| Match and assertion predicates | Validate selector syntax and safe JSON Pointer tokens. `oneOf` must be nonempty. `contains` operates on strings. Header names are case-insensitive, query names case-sensitive. Header/query predicates match any repeated value by default. Compare without coercion and distinguish missing from JSON null. | M1.02 single-document validation. M2 matcher and M3 runner evaluation. |
| Response and request headers | HTTP header names and values must reject invalid characters and CR/LF. Enforce transport-controlled header policy, 16 KiB header budget and bounded header count. Preserve repeated entries. | M1.02 declared header validation. M2 HTTP and M3 runner transport enforcement. |
| Response | Integer status `200–599`, delay `0–10000` ms, no body for `204`, `205` or `304`, and body-free HEAD delivery. Enforce content type rules and the 1 MiB rendered body limit. | M1.02b status and delay bounds, M1.02c body/metadata rules. M2 actual transport behavior and byte limits. |
| Sequence | Only the three policies in the fields table. `responses` must be nonempty and contain valid responses. Preserve array order. `repeatLast` keeps serving the last response, `cycle` restarts, and `exhaust` permits fallback to another matching rule. | M1.02 shape and entry validation. M2 selection and execution counters. |
| State effects | Validate JSON Pointer syntax/depth and reject prototype-polluting keys. Increment operand and result are finite. A missing or incompatible numeric target causes an error. Publish state changes atomically within the service context. | M1.02 static-data shape and key safety. M3 state traversal, bounds and atomic updates. |
| Scenario, step and request | At most 200 steps. Timeout is a positive integer up to 30,000 ms. Require origin form starting with a single slash. A query string is allowed. Reject external schemes/authorities, fragments and outgoing `ANY`. Resolve existing service IDs and preserve the run-owned loopback boundary, including any redirect handling. Bound request bodies to 1 MiB and enforce runner deadlines. | M1.02 shape, syntax and local bounds. M1.03 cross-file references. M3 runner transport and deadlines. |
| Assertion and capture | Validate status expectations and variant fields. Validate JSON Pointer syntax, bounds and unsafe tokens. Capture names must be safe and unique in the applicable run scope. Captures are ordered, store typed values for the current run and fail the step when missing. Captured values cannot control a URL authority. | M1.02 variant and safe name/pointer checks. M3 cross-step scope and execution checks. |

### Open format decisions

| Decision | Required before |
|---|---|
| Read-only compatibility with preserved original bytes for newer schemas | M1.03 loading, using the M1.02b classification result |
| Exact identifier and timestamp grammar, and portable lexical relative-path syntax | M1.02 validators for those fields |
| Template substitution and post-render validation in each context | M2 and M3 own evaluation, escaping and rendered bounds. M1.02 checks scope and static invariants for the declared AST. |
| Resource limits and their enforcement layers, using the existing security targets | M1.02 JSON safety and in-memory bounds, M1.03 bounded I/O and workspace totals, M2 and M3 live transport and run budgets, and M5 import limits |
| Filesystem path confinement, symlink protection and cross-file reference resolution | M1.03 before opening referenced files or accepting a loaded workspace |
| Controlled connection-close declaration, its interaction with response selection, and transport-controlled header policy | M2 HTTP fault behavior and transport |
| Request count and request order assertion fields, journal selection and failure semantics | M3 journal assertion implementation |
| Response schema assertion representation, dialect and target resolution. Reconcile M3's runner roadmap with M5's import scope and the v0.2 schema-validation roadmap. | M3 runner feature-scope decision, before implementing or advertising schema assertions. M5 must settle any import linkage. |
| Contract linkage in workspace files | M5 contract integration that needs persisted links |

## Revision and validation

M1.04a implements the [canonical output profile](19-canonical-revision.md#canonical-output-profile) for individual JSON definitions and retains the established strict input profile. A loaded definition can expand beyond the existing raw-file limit during canonical serialization. The serializer exposes that condition separately from input admission.

M1.04b computes a SHA-256 revision over the version 1 binary frame of exact sorted relative paths, canonical serialized definitions and referenced fixtures' original bytes. Runtime artifacts, preferences and reports are outside the hash. Linked contracts remain M5 work. Revisions are read-time snapshot data and add no persisted fields. [Approved revision framing](19-canonical-revision.md#revision-framing-version-1) · [ADR-019](16-decisions.md#adr-019--canonical-json-serialization-and-workspace-revision-identity)

Canonical output can exceed either the per-file raw limit or the complete workspace raw limit even when the input loads successfully. A future save must preflight the complete proposed workspace, including unchanged fixture bytes. The local round-trip tests check both expansion boundaries. [Expansion evidence and follow-up](19-canonical-revision.md#round-trip-and-expansion-evidence)

Schema references are local, bounded and confined to root. Check path traversal, symlinks, duplicate IDs, missing references, unsupported syntax and size limits. Use JSON Schema for public format and validate semantic invariants separately. Migrations are pure transformations plus an explicit transactional save. Never reuse IDs to refer to deleted entities.

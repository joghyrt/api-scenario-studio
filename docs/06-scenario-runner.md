# 06 — Scenarios, verification and replay

## Scenario definition

V1 uses a linear list of named HTTP steps. Each request targets an existing service ID; the runner resolves a run-owned loopback URL and uses an explicit timeout. Support assertions on status, header value, JSON Pointer equality/existence, response schema where available, request count and order in journal. Capture values from response JSON into a run-scoped variable map for later requests. Variables are typed values; avoid substitution into URL authority. A missing required capture fails the step. All examples use synthetic data.

```json
{
  "schemaVersion": 1,
  "id": "checkout-recovery",
  "name": "Payment recovery",
  "steps": [
    {"id":"first-payment","request":{"serviceId":"payments","method":"POST","path":"/payments","body":{"orderId":"demo-001"},"timeoutMs":2000},"assertions":[{"kind":"status","equals":503}]},
    {"id":"retry-payment","request":{"serviceId":"payments","method":"POST","path":"/payments","body":{"orderId":"demo-001"},"timeoutMs":2000},"assertions":[{"kind":"status","equals":200},{"kind":"json","pointer":"/status","op":"eq","value":"accepted"}]}
  ]
}
```

This explicit second request models a recovery scenario; it does not prove that a separate application actually implements retries. A later integration mode will allow an explicitly approved local application-under-test and verification of its outbound calls.

The two requests above are the minimal Payments example. The [full checkout reference scenario](../examples/checkout/scenarios/checkout-recovery.json) follows the static design with a preceding Catalog request. The three ordered requests declare the expected statuses `200`, `503` and `200`, with a fourth assertion on `/status` of the final response. M0.06 verifies the definitions. Future runner tests will exercise the requests and assertions.

The accepted M1.01 static contracts define requests with `serviceId`, `method`, `path` and `timeoutMs`, with optional headers and a JSON body. The origin-form target can carry a query string. The runner must reject outgoing `ANY`, external authorities and fragments before dispatch. Assertions use `kind: "status"` with `equals`, `kind: "json"` with a pointer and equality or existence, or `kind: "header"` with a name and a string predicate. Ordered captures use `name` and `pointer` and are scoped to the run when executed.

Request count and order need journal selection and failure semantics defined in M3. Response schema assertions need a representation and scope decision in M3 aligned with M5 import and the later schema validation roadmap. Runner execution remains planned. [Workspace format and open decisions](04-workspace-format.md#open-format-decisions)

## Proposed request templates

The M1.02b request model and schema support `bodyTemplate`, `headerTemplates` and `targetTemplate`. The latter replaces literal `path` and only describes path and query components. The complete scenario validator checks namespace rules and earlier capture declarations, including declarations referenced by lookups with defaults. The M3 runner will encode components separately, resolve the service ID to its run-owned loopback origin and validate the full rendered target, headers and body budgets before dispatch. [Persisted templates](17-validation.md#persisted-templates) · [Target grammar](17-validation.md#http-methods-and-targets)

## Execution semantics

Validate workspace and scenario before starting. Pin workspace revision, seed, logical start and engine version. Allocate context and start service listeners at available ports (port 0 when run-owned); never overwrite an active listener. Resolve captured variables, send bounded request with cancellation signal, normalize response, evaluate assertions, write trace. Default fail-fast; optional continue-on-failure records skipped dependent steps and avoids unsafe substitutions. No implicit retries. Timeouts and cancelled runs are distinct from assertion failure. At end, stop owned listeners and release context in finally. A run cannot be reset while active. Run limits: 200 steps, 30 s per request max, 10 min total by default; configurable within documented hard caps.

## Results and reporting

States: queued, running, passed, failed, cancelled, infrastructure_error. Each step: pending/running/passed/failed/skipped/cancelled, observed status, durationMs, redacted headers/body summary, assertions (expected/actual or redacted), correlation IDs, failure code. Run manifest records revision, scenario ID, seed, logicalStart, execution version, platform, start/end timestamps and report version. A normalized deterministic fingerprint excludes runtime IDs, ports, wall-clock values and measured durations; include state and rule decisions. Export JSON, JUnit XML and later static HTML, with safe escaping and no secrets. JUnit maps failed assertions to failure, infrastructure errors to error, skipped to skipped. Do not claim deterministic replay of real external dependencies.

## Replay and compare

Replay v0.1 runs the same revision and seed if present; if current revision differs, ask user to choose current configuration or explicitly available saved revision. Never label different inputs exact replay. Compare normalized decisions, assertions, state changes and response body hashes; show measured duration separately. In v0.2 add optional bounded snapshot archives of synthetic definitions, state snapshots and a visual side-by-side run diff. Make comparison accessible as a table as well as a graph.

## Later features

Conditional steps, bounded repeats, matrix data, independent parallel groups and explicit dependency graph; validate acyclicity except bounded loop nodes. Each parallel branch has independent context unless a deliberately shared state scenario declares ordering. Report cancellation and dependency failure explicitly. No generic arbitrary script runner in core.

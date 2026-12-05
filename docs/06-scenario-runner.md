# 06 — Scenarios, verification and replay

## M3.1 static HTTP runner

`runScenario(snapshot, scenarioId, { signal }?)` pins one admitted immutable Workspace v1 snapshot for the run. It preflights every step and referenced service before binding a socket. It opens only referenced services on run-owned IPv4 loopback ports assigned by the OS. A run uses one context through cleanup. The process admits up to four runs concurrently. Interactive listeners have independent state and counters and share the resource registry. [ADR-024](16-decisions.md#adr-024--atomic-state-owned-mock-contexts-and-static-http-scenarios)

The runner sends sequential Node HTTP requests with fresh connections. It requires origin-form targets and a supported concrete HTTP method. The runtime manages Host, framing and connection headers. Preflight uses the longest possible loopback Host and requires the parser's combined target and field bytes to stay below 16 KiB. The runner rejects CONNECT, ANY and upgrade. It passes through a 3xx result for assertions without following Location. It uses no proxy or automatic retry.

Static assertions cover status equality, repeated header values with any-value matching, and typed JSON Pointer equality and existence. The runner evaluates assertions in order and reports outcomes through the first failure. Missing, unsupported and malformed JSON produce `JSON_BODY_MISSING`, `JSON_BODY_UNSUPPORTED` and `JSON_BODY_INVALID` respectively. A mismatch fails that step and skips later steps. Configured 4xx/5xx and a correlated no-match response can be asserted. A correlated engine failure produces `infrastructure_error` even when its HTTP status equals an assertion. Request rejection and a missing decision also produce infrastructure errors.

Reports carry revision, scenario ID, ordered step results, observed status when available, assertion indexes and outcomes, and decision references. Each HTTP decision is bound privately to the fresh client connection and checked against the response correlation ID. Run-owned listeners accept traffic only from a registered runner connection. Reports omit headers, payloads, state values and addresses.

Terminal results are `passed`, `assertion_failed`, `invalid`, `infrastructure_error` and `cancelled`. Limits are 200 steps, up to 30 seconds per step and ten minutes per run. Deadline codes are `STEP_TIMEOUT` and `RUN_TIMEOUT`. Cancellation takes precedence when observed alongside a deadline. The runner closes sockets and timers and returns only after releasing its resources. Captures, templates and enabled continue-on-failure fail preflight. M3.2 retains captures, templates, replay, logical time, seed and richer failure outcomes. M4.2 retains Studio runner integration. [CLI](14-api-cli.md#m31-run-command)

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

The two requests above are the minimal Payments example. The [full checkout reference scenario](../examples/checkout/scenarios/checkout-recovery.json) includes a preceding Catalog request. The three ordered requests declare the expected statuses `200`, `503` and `200`, with a fourth assertion on `/status` of the final response. M0.06 verifies the definitions. M3.1 exercises the requests and assertions through the compiled CLI.

The accepted M1.01 static contracts define requests with `serviceId`, `method`, `path` and `timeoutMs`, with optional headers and a JSON body. The origin-form target can carry a query string. The runner must reject outgoing `ANY`, external authorities and fragments before dispatch. Assertions use `kind: "status"` with `equals`, `kind: "json"` with a pointer and equality or existence, or `kind: "header"` with a name and a string predicate. Ordered captures use `name` and `pointer` and are scoped to the run when executed.

Request count and order need journal selection and failure semantics. Response schema assertions need a representation and scope decision aligned with M5 import and the later schema validation roadmap. [Workspace format and open decisions](04-workspace-format.md#open-format-decisions)

## Proposed request templates

The M1.02b request model and schema support `bodyTemplate`, `headerTemplates` and `targetTemplate`. The latter replaces literal `path` and only describes path and query components. The complete scenario validator checks namespace rules and earlier capture declarations, including declarations referenced by lookups with defaults. The M3 runner will encode components separately, resolve the service ID to its run-owned loopback origin and validate the full rendered target, headers and body budgets before dispatch. [Persisted templates](17-validation.md#persisted-templates) · [Target grammar](17-validation.md#http-methods-and-targets)

## Planned execution beyond M3.1

Validate workspace and scenario before starting. Pin workspace revision, seed, logical start and engine version. Allocate context and start service listeners at available ports (port 0 when run-owned); never overwrite an active listener. Resolve captured variables, send bounded request with cancellation signal, normalize response, evaluate assertions, write trace. Default fail-fast; optional continue-on-failure records skipped dependent steps and avoids unsafe substitutions. No implicit retries. Timeouts and cancelled runs are distinct from assertion failure. At end, stop owned listeners and release context in finally. A run cannot be reset while active. Run limits: 200 steps, 30 s per request max, 10 min total by default; configurable within documented hard caps.

## Planned results and reporting beyond M3.1

States: queued, running, passed, failed, cancelled, infrastructure_error. Each step: pending/running/passed/failed/skipped/cancelled, observed status, durationMs, redacted headers/body summary, assertions (expected/actual or redacted), correlation IDs, failure code. Run manifest records revision, scenario ID, seed, logicalStart, execution version, platform, start/end timestamps and report version. A normalized deterministic fingerprint excludes runtime IDs, ports, wall-clock values and measured durations; include state and rule decisions. Export JSON, JUnit XML and later static HTML, with safe escaping and no secrets. JUnit maps failed assertions to failure, infrastructure errors to error, skipped to skipped. Do not claim deterministic replay of real external dependencies.

## Replay and compare

Replay v0.1 runs the same revision and seed if present; if current revision differs, ask user to choose current configuration or explicitly available saved revision. Never label different inputs exact replay. Compare normalized decisions, assertions, state changes and response body hashes; show measured duration separately. In v0.2 add optional bounded snapshot archives of synthetic definitions, state snapshots and a visual side-by-side run diff. Make comparison accessible as a table as well as a graph.

## Later features

Conditional steps, bounded repeats, matrix data, independent parallel groups and explicit dependency graph; validate acyclicity except bounded loop nodes. Each parallel branch has independent context unless a deliberately shared state scenario declares ordering. Report cancellation and dependency failure explicitly. No generic arbitrary script runner in core.

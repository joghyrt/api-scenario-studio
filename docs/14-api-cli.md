# 14 — Control API and command-line interface

## Control API v1 (proposed)

All endpoints under `/api/v1` on the separate loopback control listener, protected by local session authentication. JSON request/response, no arbitrary path outside open workspace. Mutations use revision preconditions. IDs are opaque stable strings, not filesystem paths. Control API is internal at 0.1; publish its version and compatibility policy before SDKs. UI and CLI share application services rather than duplicating behavior.

| Method + route | Semantics |
|---|---|
| GET /health | Readiness and version, minimal information, no paths/secrets |
| GET /workspace | Validated manifest, revision and diagnostics |
| GET /services | Service summaries and listener status |
| GET /services/:id | Full validated service |
| PUT /services/:id | Replace service definition with `If-Match` revision |
| POST /services | Create validated service, reject duplicate ID |
| DELETE /services/:id | Reject if referenced or running; precondition required |
| POST /services/:id/start | Start interactive listener, return assigned URL |
| POST /services/:id/stop | Stop listener; idempotent |
| POST /services/:id/reset | Reset interactive context; reject active work |
| GET /scenarios | Scenario summaries |
| GET /scenarios/:id | Scenario definition |
| POST /scenarios | Create scenario |
| PUT /scenarios/:id | Validated replacement; precondition required |
| DELETE /scenarios/:id | Delete inactive scenario; precondition required |
| POST /runs | Start scenario with seed and revision; return 202 + runId |
| GET /runs | Bounded paginated list |
| GET /runs/:id | Status, steps, normalized result |
| POST /runs/:id/cancel | Request cooperative cancellation |
| GET /runs/:id/traces | Redacted paginated traces |
| GET /runs/:id/report?format=json or junit | Export bounded report |
| POST /imports/openapi/preview | Local file import, returns proposed change and diagnostics |
| POST /imports/:id/commit | Commit preview against revision; atomic or fail |

Use SSE or polling for run updates; initial release may use polling (stop when terminal, backoff on errors). Pagination cursor opaque and tied to query/snapshot. No arbitrary remote URLs accepted by runner/importer. Request sizes and errors are bounded. Repeated start/stop/cancel actions are idempotent where safe. Explicit state-changing requests require session and CSRF validation. Do not expose internal stack traces.

## Error contract

```json
{
  "error": {
    "code": "REVISION_CONFLICT",
    "message": "The workspace changed since this editor was opened.",
    "correlationId": "example-correlation",
    "details": [{"path": "services/payments.json", "reason": "STALE_REVISION"}]
  }
}
```

HTTP mappings: 400 invalid input, 401 missing session, 403 forbidden origin/path, 404 missing entity, 409 state or revision conflict, 412 invalid precondition if chosen consistently, 413 too large, 422 invalid semantics, 429 resource limit, 500 internal failure. Return 503 for control service unavailable, independent of deliberately simulated 503 on mock listener. JSON schemas for requests/responses are versioned and tested. Error codes stable; human text may change. Log correlation but redact values. Do not expose file locations outside selected root.

## CLI target commands

```sh
studio init ./checkout-demo --example checkout
studio validate ./checkout-demo
studio serve ./checkout-demo --port 0
studio run ./checkout-demo --scenario checkout-recovery --seed 42 --format json
studio run ./checkout-demo --scenario checkout-recovery --report .studio-local/report.xml --format junit
studio explain ./checkout-demo --run <run-id> --request <correlation-id>
studio import openapi ./checkout-demo --file ./checkout-demo/contracts/catalog.openapi.yaml --dry-run
studio ui ./checkout-demo --port 0
studio --version
studio --help
```

`studio` is a provisional executable name; confirm package/name availability. `serve` starts interactive mock listeners and prints service URLs; `ui` starts control/UI listener only until user starts services. `run` starts/stops owned listeners, prints summary and writes report only when explicitly requested. `explain` reads retained redacted journal; unavailable or expired trace returns clear error. No command starts an external network service by default. Exit codes: 0 success, 1 assertion failure, 2 invalid args/config, 3 runtime/infrastructure error, 4 cancelled. Human diagnostics to stderr, machine JSON to stdout without color/log noise; support `NO_COLOR`. `--help` describes actual implemented features. CLI tests use spawned processes and verify exit status/stdout/stderr, not only direct function calls.

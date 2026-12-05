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

### M4.1 local Control checkpoint

`startControlServer(workspacePath, assets?)` accepts a host-selected workspace path. It authorizes the selection and loads one immutable Storage snapshot. Restart to open a different selection or refresh after files change. The API returns workspace identity and revision, service and scenario summaries, full service definitions and bounded mock traces. Storage validation failures return safe diagnostic codes and source slots. The listener binds to `127.0.0.1` on an OS-assigned port and uses separate sockets for mock traffic.

| Method and path | Implemented behavior |
|---|---|
| `POST /api/v1/session` | Exchange the one-time launch fragment token using `X-Studio-Bootstrap` and the exact local Origin. Issues separate session and CSRF tokens. |
| `GET /api/v1/health` | Returns Control listener readiness and API version after session authentication. |
| `GET /api/v1/workspace` | Returns the pinned workspace overview or a safe load diagnostic. |
| `GET /api/v1/services/:id` | Returns a validated service and current mock listener state. |
| `GET /api/v1/services/:id/requests` | Returns the shared mock journal and listener state. The journal lasts for the active mock listener. |
| `POST /api/v1/services/:id/start` | Starts the shared runtime or returns the current address. A service requiring a deferred capability such as templates yields an unsupported-service response. |
| `POST /api/v1/services/:id/stop` | Closes the mock listener. An already stopped service succeeds. A simultaneous lifecycle action or probe yields a conflict until the current operation settles. |
| `POST /api/v1/services/:id/requests/:rule` | Sends an explicit GET to an enabled literal route of the running service's admitted rule. Returns HTTP status, correlation ID and a redacted JSON preview or a fixed omission message. `truncated` indicates a source or output above 32 KiB. |

After exchange, send `Authorization: Bearer <sessionToken>` on every authenticated API request and `X-Studio-Csrf: <csrfToken>` plus the exact Origin on POST. These routes take empty request bodies. Token values have process lifetime and travel outside query strings, server-generated pages and cookies. The browser removes the launch fragment before exchange and keeps credentials in memory. The server serves four explicitly supplied in-memory Studio assets from trusted host code. Absolute workspace paths and file content outside admitted representations stay server-side.

On Node.js 22.21.0, the Control Server reads `IncomingMessage.rawHeaders` and groups field values under lowercase names in a `Map`. It keeps each field occurrence, so repeated Host, Origin, `Sec-Fetch-Site` and credential fields fail their respective checks regardless of casing. It accepts up to 128 field occurrences and 16 KiB of represented header fields under Node.js's 16 KiB parser ceiling. The application returns `CONTROL_HEADER_LIMIT` with HTTP 431 for its header limits. Node.js can return HTTP 431 at the parser boundary before the application can send its JSON error. [Node.js HTTP API](https://nodejs.org/download/release/v22.21.0/docs/api/http.html#messagerawheaders) · [Control security policy](10-security.md#local-control-plane)

The probe accepts a service and rule identifier only. Control derives the GET path from the loaded definition and the port from that service's owned IPv4 loopback listener. It forwards zero browser credentials, takes no redirect and accepts one active probe per service. Studio reads listener state and the journal together. It links a preview to the entry with the returned correlation ID and discards it when that entry is absent. `studio ui <workspace>` prints the one-time link and stops the server and its owned listeners on process shutdown. [Redaction policy and limits](10-security.md#m41-diagnostic-response-previews) · [Architecture decision](16-decisions.md#adr-023--studio-control-boundary) · [Dependency review](24-m41-dependency-review.md)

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

## M3.1 run command

`studio run <root> --scenario <id>` loads the selected workspace once, executes a static scenario and writes one JSON result to stdout. Argument and workspace load diagnostics go to stderr. Ctrl+C cancels the active run and waits for its listeners and requests to close.

| Exit code | Outcome |
|---|---|
| 0 | All executed assertions passed |
| 1 | Assertion failure |
| 2 | Invalid arguments, workspace or scenario, or deferred capability |
| 3 | Infrastructure or engine error, including `STEP_TIMEOUT` or `RUN_TIMEOUT` |
| 4 | Cancelled |

The result includes the pinned revision, scenario ID, ordered steps, observed status, assertion outcomes and decision identifiers. A simulated HTTP 503 can pass when asserted. M4.2 adds runner integration to Studio and the Control API. [Runner contract](06-scenario-runner.md#m31-static-http-runner)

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

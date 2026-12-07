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

### M4.2 editing and run routes

The routes below use `/api/v1` and the existing authenticated loopback session. Every mutation requires the exact local Origin and independent CSRF token. Use the [public editing DTOs](../packages/control-server/src/api.ts) and [run DTOs](../packages/control-server/src/run-api.ts) for the complete fields and discriminants.

| Method and path | Request and response |
|---|---|
| `GET /workspace`, `POST /workspace/refresh` | `EditingOverview` includes the verified revision, freshness, editing availability, defaults and owned listener revisions. Refresh has an empty body and reserves publication. |
| `GET /services/:id/definition`, `GET /scenarios/:id/definition` | Deterministic `Definition<T>` and quoted strong revision ETag. |
| `POST /services/:id/editors`, `POST /scenarios/:id/editors` | Empty body, strong `If-Match` and `X-Studio-Editing: activate` on first confirmed acquisition. Returns 201 `EditorOpening` with exact text. |
| `POST /editors/:id/validate` | Exact draft with strong `If-Match`. Returns `DraftCheck` for a valid or invalid draft. |
| `PUT /services/:id/definition`, `PUT /scenarios/:id/definition` | Exact draft, strong `If-Match`, `X-Studio-Editor` and fresh `X-Studio-Attempt`. Verified success returns `SaveReceipt`. |
| `GET /editors/:id/attempts/:attemptId`, `DELETE /editors/:id` | Look up a pending or settled `SaveReceipt`. DELETE closes the scoped editor with 204 when no operation owns it. |
| `POST /listeners/:id/stop` | Empty body. Stop an owned listener even after its service is removed and return `OwnedListener`. |
| `GET /scenarios` | Revision and `ScenarioList` summaries. |
| `POST /runs` | `RunRequest` with `X-Studio-Run-Request`. Returns 202 `RunSummary` once Control admits a new run. |
| `GET /runs`, `GET /runs/:id` | `RunList` in reverse admission order, or `RunDetail`. Each includes the admitted `requestId`. |
| `POST /runs/:id/cancel`, `POST /runs/:id/replay` | Empty body. Cancel signals the owned execution. Replay uses a retained eligible identity and a new `X-Studio-Run-Request`. Retained equivalent Start or Replay keys resolve to the owned record. |

Draft bodies require `text/plain; charset=utf-8` and a decimal content length of at most 1 MiB. Run creation accepts at most 1 KiB of `application/json` or `application/json; charset=utf-8`. Other routes accept empty bodies. A Start response may be lost after admission. Locate the associated `requestId` in `GET /runs`. An absent record leaves the outcome unknown. A duplicate key with conflicting input returns 409 `RUN_REQUEST_CONFLICT`. A Save response may also be lost after authorization. Check its attempt receipt or refresh and review before a fresh action. Only deterministic definition responses use strong ETags. [Bounds and HTTP codes](25-m42-architecture-proposal.md#e-proposed-control-api-contracts)

A 500 `SAVE_OUTCOME_UNCERTAIN` marks the published snapshot stale and records a historical receipt when the attempt was admitted. The last verified definitions and ETags remain readable. Fresh listener, Start and exact Replay admissions return 503 `WORKSPACE_UNAVAILABLE` until a verified refresh. Owned listeners and runs continue to support Stop and Cancel, and retained request IDs still reconcile. A successful refresh reports verified freshness and may still report `reconciliation-required` for editing. A changed root returns 409 `ROOT_CHANGED` and requires the trusted launcher. Current files that fail verification return 409 `WORKSPACE_CHANGED`, or 409 `WORKSPACE_VERSION` when their version is unsupported. An opening revision that changed on disk returns 412 `STALE_REVISION`. Unsupported draft versions remain draft validation failures. The response shapes and paths are unchanged.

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

M3.1 introduced `studio run <root> --scenario <id>` and used exit 3 for deadline failures. M3.2 changes deadline failures to exit 5 and adds the versioned result fields below. [M3.1 acceptance](implementation-status.md#m31-final-independent-acceptance)

## M3.2 run command

`studio run <root> --scenario <id>` loads the workspace once and writes one versioned JSON result to stdout for an admitted run attempt. Argument and workspace load diagnostics go to stderr. Ctrl+C cancels the active run and waits for owned listeners and requests to close.

| Exit code | Outcome |
|---|---|
| 0 | `passed` |
| 1 | `assertion_failed`, `capture_failed` or `request_render_failed` |
| 2 | `invalid`, including replay mismatch, or invalid CLI arguments or workspace |
| 3 | `infrastructure_error`, including `CLEANUP_FAILED` |
| 4 | `cancelled` |
| 5 | `timed_out`, with `STEP_TIMEOUT` or `RUN_TIMEOUT` |

| Run option | Accepted argument |
|---|---|
| `--seed` | Unsigned 32-bit decimal integer. Default from the manifest or 0. |
| `--logical-start` | Strict UTC timestamp with milliseconds and a trailing `Z`. Default from the manifest or `1970-01-01T00:00:00.000Z`. |
| `--expected-revision` | 64 lowercase hexadecimal characters from a prior eligible result's identity. |
| `--expected-execution-version` | Positive decimal integer. Profile 1 uses execution version 1. |

Use each option at most once and pass its argument explicitly. A revision or execution version mismatch returns exit 2 before binding. Compare the replay fingerprints only when both results are eligible and their identity and profile version match. The [synthetic example](../examples/typed-replay/README.md) shows the default and pinned invocations. [Runner contract](06-scenario-runner.md#versioned-results)

Template plan admission runs before binding. Static request and response plan violations return exit 2. A runtime request template failure retains exit 1 and its primary rendering code. A response template failure with `RESPONSE_RENDER_FAILED` retains exit 3. JSON reports may include `steps[].templateDiagnostic` for request rendering or `steps[].decision.templateDiagnostic` for response engine errors. The optional object carries a fixed category and a structural field with a bounded zero-based component index when available. Replay profile 1 excludes this object. [Template diagnostics](06-scenario-runner.md#versioned-results)

## CLI target commands

```sh
studio init ./checkout-demo --example checkout
studio validate ./checkout-demo
studio serve ./checkout-demo --port 0
studio run ./checkout-demo --scenario checkout-recovery --seed 42
studio run ./checkout-demo --scenario checkout-recovery --report .studio-local/report.xml --format junit
studio explain ./checkout-demo --run <run-id> --request <correlation-id>
studio import openapi ./checkout-demo --file ./checkout-demo/contracts/catalog.openapi.yaml --dry-run
studio ui ./checkout-demo --port 0
studio --version
studio --help
```

`studio` is the current executable name. `serve` starts a loopback mock listener and prints its URL. `ui` starts the control listener and waits for the user to start mock services. `run` owns its listeners and emits JSON to stdout. The other commands and report file export illustrate later work. `--help` lists the implemented options. CLI regression tests use spawned processes to verify exit status, stdout and stderr.

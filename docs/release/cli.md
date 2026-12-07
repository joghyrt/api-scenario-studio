# CLI reference for 0.1.0

| Invocation | Observable behavior |
|---|---|
| `studio --help` or `studio -h` | Prints supported commands and options. |
| `studio serve <workspace> --service <id>` | Starts one service on IPv4 loopback and prints the URL to stdout. Port 0 selects a free port. |
| `studio run <workspace> --scenario <id>` | Runs the scenario on owned loopback listeners and prints one versioned JSON result. |
| `studio ui <workspace>` | Prints a one-time Studio launch URL. Keep the launcher running while using the browser. |

Quote paths containing spaces. Press Ctrl+C in the owning terminal to stop a listener or Studio, or to request cooperative cancellation of a CLI run. Serves and UI sessions that reached startup exit 0 on orderly shutdown. Diagnostics such as invalid command arguments or inability to open a workspace appear on stderr. The installed launcher rejects an unsupported runtime before loading the application with exit 1.

On `run`, use `--seed <uint32>` and `--logical-start <UTC timestamp>` to override defaults. Use `--expected-revision <sha256>` and `--expected-execution-version 1` to require matching run inputs. Specify each option once. A versioned result includes the status, ordered steps, observed response statuses, assertion outcomes, and replay identity and fingerprint when eligible.

| Exit | Result |
|---|---|
| 0 | Run passed, help printed or active listener/UI shut down normally. |
| 1 | Assertion, capture or request rendering failed, or the runtime launcher rejected Node.js. |
| 2 | Invalid input, arguments or configuration. |
| 3 | Infrastructure or internal error. |
| 4 | Cancelled. |
| 5 | Run timed out. |

[Runtime and install guidance](installation.md) · [CLI v1 contract](https://github.com/joghyrt/api-scenario-studio/blob/56b8eec742a557e124f82b44a2cc744bdd8b1f3d/docs/14-api-cli.md#m32-run-command) · [Scenario result contract](https://github.com/joghyrt/api-scenario-studio/blob/56b8eec742a557e124f82b44a2cc744bdd8b1f3d/docs/06-scenario-runner.md#versioned-results)

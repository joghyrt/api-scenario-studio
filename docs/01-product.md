# 01 — Product strategy and requirements

## Vision and differentiation 

A developer should be able to replace unavailable HTTP dependencies, understand every simulated response and reproduce difficult integration failures on a laptop or in CI. The product should bridge the gap between a quick stub and a maintainable service simulation. A single portable workspace is the source of truth for both interactive and automated workflows.

Core product promises: immediate local use; predictable execution; transparent rule decisions; no forced account; version control by design; complete core functionality in the open-source distribution. Do not claim uniqueness without measured comparisons.

## Primary users and jobs to be done

| Persona | Situation | Desired outcome |
|---|---|---|
| Backend engineer | Payment or inventory dependency is unavailable | Run application against realistic, isolated HTTP substitutes |
| Frontend engineer | API implementation is unfinished | Develop UI against spec-consistent success, error and empty states |
| QA automation engineer | Flaky tests depend on shared state | Reproduce an exact sequence with independent run contexts |
| API designer | Contract changes before implementation | Preview mock, identify unsupported constructs and validate samples |
| DevOps engineer | Local behavior differs from CI | Use one versioned artifact and shared execution engine |
| Maintainer | Review changes to API behavior | Inspect minimal configuration diffs and trace failed assertions |

## First-use flow

1. Start locally with a single command and open the UI. No credentials or signup.
2. Choose a bundled synthetic checkout demo or create a workspace.
3. Preview endpoints and state graph, start a loopback mock listener and copy its URL.
4. Execute the demo scenario, including a simulated transient failure and a subsequent recovery.
5. Inspect a failed expectation or an unmatched request. View candidates, failed predicates and relevant state transitions.
6. Edit a response or transition, save it and see a minimal file diff. Rerun with the same seed.
7. Run the same workspace through the CLI; export machine-readable and human-readable reports.

## Release scope

| Capability | 0.1 core | 0.2 | 0.3+ |
|---|---|---|---|
| HTTP server, rules, response sequences | Yes | Expand matchers | TLS, richer streaming |
| Scoped state, seeded data, reset | Yes | Snapshots/branch comparisons | Time travel, external adapters |
| Sequential scenario runner | Yes | Bounded parallel steps | Graph conditions and matrix runs |
| Explain match and trace timeline | Yes | Compare runs, richer diff | CI artifacts and IDE integrations |
| UI editors and command line | Yes | Visual graph editing | Native packaging, optional SDKs |
| OpenAPI | Limited 3.0/3.1 file import with explicit diagnostics | Schema validation and reimport merge | Drift reports, more formats |
| Migrations | Native files | Mockoon/WireMock import subset | Postman/Bruno, HAR (reviewed), export adapters |
| Contract tests | Assertions and basic imported examples | Request/response schema validation | Provider verification integration |
| Webhooks, GraphQL, gRPC, AsyncAPI | No | Research | Separate protocol adapters |
| Cloud/teams/proxy/live recording | No | No automatic network access | Only after a security design review |

### Explicit non-goals

No general-purpose API management gateway, production reverse proxy, distributed tracing platform, arbitrary script engine, penetration testing toolkit, remote traffic interception or production credentials store. No feature parity promise with every commercial product. Start with HTTP and a single-user workspace.

## Signature features

**Explain:** every request has a rule-decision trace and actionable mismatch diagnostics, including state and priority. Redact values before storing or displaying them.

**Reproduce:** run manifest includes workspace content hash, engine version, seed, logical time settings and scenario ID. Replay is deterministic for modeled operations; external systems and real wall-clock scheduling cannot be guaranteed deterministic.

**Isolation:** context-specific state, sequences and deterministic generators prevent test contamination. Runs can execute concurrently using separate loopback listeners or explicit context IDs.

**Portable:** one versioned directory with readable configuration; no opaque database required. Runtime journals, temporary credentials and UI preferences stay outside shared workspace definitions.

**Scenario-as-documentation:** a run timeline links requests, state transitions and assertions to stable IDs and named steps. Export an accessible static report for sharing synthetic examples.

## Success measures (targets, not measured)

- A first-time user can start the synthetic demo and see a passing run within five minutes after installation.
- Core UI and CLI produce equivalent normalized run results for the same workspace revision and seed.
- Ten prospective users can complete the three main flows; target at least eight successful independent attempts, note time and failures.
- Collect opt-in feedback through public discussions, not automatic usage tracking. Track install friction, conversion from demo to own workspace, and recurring usage qualitatively.
- Establish local performance baselines before making speed claims. See quality matrix.

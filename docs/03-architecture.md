# 03 — System architecture

## M4.2 publication and execution

Each launcher owns one current verified Storage snapshot and at most one retiring snapshot. Interactive listeners, their probes and active runs lease the snapshot admitted with the action. Storage's temporary confined acquisition has its own budget. A save publishes the acknowledged snapshot from the same verified replacement or unchanged acquisition. Save and Refresh reserve publication before Storage work and reject another publication while a retiring lease remains. Settled run results and editor receipts carry safe metadata and release their snapshot references. [ADR-026](16-decisions.md#adr-026--studio-editing-snapshot-ownership-and-run-results) · [Publication contract](25-m42-architecture-proposal.md#editing-authority-storage-contracts-and-snapshot-ownership)

An uncertain save leaves the last snapshot available for reference and existing leases. A verified refresh is required before new listener or run admission, including exact replay. Verified freshness can return while Storage continues to require writer recovery. A changed root requires trusted launcher selection.

## Runtime requirement

The maintainer approved Node.js 22 with a minimum of 22.21.0 (supported range: `>=22.21.0 <23.0.0`) for development, testing, builds, CI/CD and production runtime. Dependencies and tools must support the required range. Verify compatibility using package metadata and applicable tests, and use only Node.js APIs available throughout the range. Changing the major version requires explicit maintainer approval and a documented architecture decision. Node.js 22.21.0 and its bundled npm 10.9.4 are the development and CI baseline. The root manifest, npm engine checks and the runtime guard enforce the declared compatibility policy. See [ADR-001](16-decisions.md#adr-001--nodejs-22-runtime).

## Approved foundation

Use strict TypeScript, ESM and npm workspaces under `apps/*` and `packages/*`. Use `@api-scenario-studio/*` for internal packages and install dependencies from the single root `package-lock.json`, with exact dependency versions. The root package is private.

M0.03 installs TypeScript 6.0.3 as a root development dependency. The shared `tsconfig.base.json` sets strict rules, NodeNext ESM resolution, ES2023 and an empty ambient types list. Each package owns its source and output paths. The root TypeScript solution references the model project and builds its ESM and declarations. Future Node.js packages can opt in to Node.js ambient types. Future browser applications will define their own DOM libraries and module resolution while inheriting the strict rules.

## Static code quality

ESLint applies type-aware checks to workspace production TypeScript through the TypeScript project service without requiring build output. Dedicated compile-time fixtures receive syntax linting and use the built package declarations when checked by `tsc`. Node.js development scripts, regression tests and the ESLint config use scoped Node.js globals. The maintainer approved retaining ESLint, EditorConfig and Git text conventions through M1–M3, with dedicated formatting as a prerequisite at the beginning of M4. [ADR-013](16-decisions.md#adr-013--static-code-quality) · [M4 formatter prerequisite](11-delivery.md#m4-formatter-prerequisite)

The model's ES2023 compiler library and empty ambient types keep Node.js and DOM types out of its normal compile environment. `architecture/model-imports` checks declarations and re-exports, including type-only forms. It accepts relative ESM paths within `packages/model/src` after URL and path normalization. It rejects built-ins, package names, absolute or URL imports and paths leaving the source directory. `no-restricted-syntax` blocks dynamic imports, import-equals and inline import types. `@typescript-eslint/no-require-imports` blocks CommonJS loading, and `@typescript-eslint/triple-slash-reference` blocks ambient reference directives. `no-restricted-globals` checks listed host names and direct property access on global objects.

These are static engineering checks. Path checking is lexical and does not resolve symlinks, compiler remappings or custom loaders. The global check covers explicit names and statically identifiable properties. Aliases, reflection or computed names can escape that analysis. Runtime handling of workspace data requires its own controls. Define additional workspace lint boundaries when the affected packages are introduced.

## Proposed stack

React + Vite browser UI, Fastify control server, Node HTTP mock listener or a separately isolated Fastify instance with raw path semantics verified. Prefer Node built-ins for filesystem, crypto, HTTP and CLI parsing. Workspace structural validation uses Ajv 8.20.0 after JSON safety checks. Explicit TypeScript semantic checks run after structural validation. Contract imports require a separately reviewed validator for each supported dialect and a maintained safe YAML parser. Playwright is planned for browser tests. Tailwind is optional. Use semantic CSS variables and components as the foundation. Select compatible versions through testing and license review. No required database, Docker, cloud service, native addon, browser download at runtime or CDN. Use JSON and a filesystem adapter in core.

## Testing foundation

The Node.js Test Runner runs foundation checks and model unit tests. Package-adjacent type fixtures consume generated public declarations under the shared strict compiler configuration. Root integration tests exercise package resolution across a process boundary and scope filesystem and HTTP resources to each test. The test-only HTTP listener and temporary JSON round-trip establish capabilities for future runtime and storage suites.

Foundation CI uses the root `verify` command on three operating systems. A separate Ubuntu job builds the model with the development versions and checks its compiled public entry point and ESM consumption on Node.js 22.21.0. A supply-chain job runs the online npm audit and retains an installed development SBOM. All five jobs passed on the accepted Foundation revision. [CI decision](16-decisions.md#adr-015--foundation-ci-and-supply-chain-verification)

As the packages arrive, keep pure behavior tests with each package and add integration tests around real adapters and composition roots. Contract tests will exercise the control API, CLI machine output, workspace-format compatibility and OpenAPI import. Browser end-to-end tests will exercise the Studio against the real application. Select browser and React component tooling when those entry points exist. [ADR-014](16-decisions.md#adr-014--testing-foundation)

## Workspace monorepo

`@api-scenario-studio/model` exports recursive JSON types, the schema version and predicate, and the Workspace v1 domain contracts. It is platform-independent and has no external runtime dependencies. `@api-scenario-studio/validation` checks untrusted inert JSON and validates the structure and semantics of versioned single documents. Storage owns filesystem authorization, confined reads and cross-file acceptance. Engine, runtime, runner and contract integration will consume definitions through the package exports. Execution state, listeners and scenario variables belong to their owning layers. [Workspace v1 contracts](04-workspace-format.md#fields-and-semantics)

The [checkout reference workspace](../examples/checkout/README.md) is a portable directory of synthetic definitions outside the npm workspace packages. Integration tests check its references and consistency and copy it to a renamed temporary directory. Product packages will use it in their respective milestone tests.

The target layout includes the following packages and directories.

```text
apps/
  studio/              React views and interaction state
  server/              loopback control API, static production UI, lifecycle
  cli/                 command entry points and report output
packages/
  model/               platform-independent domain types
  validation/          Workspace JSON safety, structure and single-document semantics
  engine/              normalized request, matchers, state, response planning
  runtime/             HTTP listener, lifecycle, scoped execution, journal
  runner/              scenario execution and assertions
  storage/             filesystem, transactional commits, workspace loading
  contracts/           spec import and validation, diagnostics
  reporting/           run manifests, JSON/JUnit and static report generation
  ui/                  accessible components and tokens
examples/checkout/     synthetic reference workspace
```

Keep packages small in the initial implementation; merge modules until boundaries justify splitting. Do not create empty packages. `model` has no runtime or browser dependency. `engine` depends only on domain types, injected clock/random and pure helpers. `runtime` adapts HTTP and stores state. `runner` interacts with runtime through a typed transport interface. `storage` is the only layer with filesystem mutation authority. Server and CLI are composition roots; UI calls control API. Reporting reads normalized results, never mutates runtime. Contracts adapter translates validated spec into domain model and reports loss.

```mermaid
flowchart LR
  UI[React UI] --> Control[Control API]
  CLI[CLI] --> App[Application services]
  Control --> App
  App --> Storage[Workspace store]
  App --> Runner[Scenario runner]
  App --> Runtime[Mock HTTP runtime]
  Runner --> Runtime
  Runtime --> Engine[Pure match and response planner]
  Runtime --> State[Scoped state and journal]
  App --> Contracts[Contract adapters]
  Storage --> Validation[Workspace validation]
  Contracts --> Validation
  Runner --> Reports[Reports]
```

## M1.02 validation boundary

Storage consumes `@api-scenario-studio/validation` through its public exports. Validation depends on the platform-independent model and Ajv 8.20.0. It inspects bounded JSON, makes one owned copy, classifies versions, applies packaged Draft 2020-12 schemas and runs local semantic checks. M1.03 Storage owns parsing, filesystem confinement, cross-file identity and stable loaded snapshots. The local Node service is the validation boundary for future CLI and Studio consumers. [ADR-017](16-decisions.md#adr-017--workspace-v1-runtime-validation-architecture) · [Validation contract](17-validation.md)

## M1.03 Storage boundary

The Storage workspace exposes an ES2023-only bounded text parser, an authorized document candidate API and a complete workspace API. Its host modules consume public Model and Validation and narrow Node filesystem, path and decoding APIs. Complete loading checks cross-file requirements, resamples source metadata and publishes immutable owned data. [Storage specification](18-storage.md)

M1.04a canonical output uses generic Validation to admit caller data and a private ES2023 emitter to serialize the owned tree. The Storage wrapper measures UTF-8 bytes under the existing raw-file limit. M1.04b uses the same emitter to measure and hash accepted definitions and frames the original fixture bytes retained from the same confined reads. The complete loader publishes an immutable revision-bearing snapshot after final filesystem verification. [Canonical serialization and revision](19-canonical-revision.md)

## Process and data flow

One local application process opens exactly one explicitly selected workspace root in v0.1. The control/UI listener binds 127.0.0.1 at an available local port. Mock listeners use different ports and cannot route to control handlers. Each named service has its own loopback port and active validated definition snapshot. An app-under-test may use those URLs. The UI can send requests through a restricted runner without exposing an arbitrary proxy endpoint. CLI loads the same services directly. Active runs use an immutable revision of config; edits require explicit reload before later runs. Mock listeners started by a run are cleaned up on completion, failure or cancellation. Manual listeners are managed independently.

## Domain boundaries

- **Workspace:** user-owned configuration with schema version and stable IDs.
- **Service:** listener configuration, endpoint rules and optional initial state. Contract linkage is an open format decision.
- **Rule:** matching predicates, a fixed response or response sequence, and optional state effects.
- **Scenario definition:** ordered requests, assertions and capture declarations. Captured variables live in the run context.
- **Run context:** isolated state, logical clock, PRNG, per-rule counters, bounded journal.
- **Decision trace:** normalized request metadata, candidate outcomes, chosen rule and state mutation reason.
- **Run manifest:** config fingerprint, seed, engine version, scenario and results; no raw secrets.

## Concurrency and determinism

Use an async per-context mutex for state evaluation and transition. Resolve a request, construct its bounded response and commit its state as one logical operation. Release the lock before simulating network latency or writing bytes. A disconnect after commit does not roll back; record delivery failure separately. A failure during planning does not commit state. Independent run contexts share immutable configuration, never mutable state. Manual interactive context is distinct from automated runs. Deterministic output depends on same inputs, seed, logical time and order; concurrent scheduling and actual network time are not deterministic. For first release, scenario runner is sequential; independent runs may overlap.

## Persistence strategy

Use one file per entity, stable formatting and IDs. Read and validate in memory. Atomic single-file write using temp file in same directory then rename, plus fsync where supported. Multi-file imports stage a complete revision and use a recoverable transaction journal; until implemented, prohibit multi-file edits that cannot be safely rolled back. Detect external changes via revision hash and reject stale edits with 409. Never auto-merge external edits invisibly. A writer lock prevents simultaneous processes from corrupting workspace; support read-only access. Runtime logs stay in ignored `.studio-local/` with bounded retention. Preserve user files on migration; backup, dry-run, then explicit commit.

## Observability and portability

Structured logger, no payloads by default. Separate application errors from simulated mock failures. Use correlation and run IDs, monotonic durations and UTC timestamps; display local time in UI. Graceful shutdown closes sockets, cancels delays and releases locks. Use standard Node paths and avoid absolute paths in stored configs. Support Windows, macOS and Linux; test all three in CI when feasible. Browser UI is deliberately chosen over native wrappers for v0.1; desktop packaging can be layered later.

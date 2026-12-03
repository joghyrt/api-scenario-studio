# Engineering instructions for API Scenario Studio

These instructions apply to independent product development. Read the README and relevant specifications before implementing changes. Never use these instructions to bypass any external project's rules.

## Product invariants

- Local-first, no account, no network dependency at runtime for the core features. No telemetry by default.
- The mock runtime and scenario runner are shared by CLI and UI. A UI-only implementation of a runtime feature is a defect.
- Never execute imported scripts or template expressions as arbitrary JavaScript. No eval, shell execution or dynamic imports from workspace data.
- HTTP servers bind to loopback by default. Keep the control API separate from mock traffic. Outbound calls are disabled by default; implement explicit allowlists before introducing them.
- Workspace files contain versioned declarative configuration. No real credentials, production payloads, private code, personal data or generated logs in committed examples. All examples are synthetic.
- Use readable, original code; do not copy implementation from competitors. Verify dependency and asset licenses. Font software retains OFL-1.1.
- Prefer simple, typed modules with explicit contracts. No invented abstraction merely to increase size. Do not treat source line counts as a quality goal.

## Mandatory runtime

- Use Node.js 22 for development, testing, builds, CI/CD and production runtime. The supported runtime range is `>=22.21.0 <23.0.0`. Use Node.js 22.23.5 and npm 10.9.9 for development and baseline CI. Use Node.js 22.21.0 for the separate compiled model compatibility check.
- Verify the active Node.js version and executable, the active npm version and the Node.js version npm reports before implementation or npm operations. If the required toolchain is missing or mismatched, report the environment as blocked and limit work to documentation.
- Run `npm run check:toolchain` to verify the exact active development versions and the repository pins before installing or updating dependencies. Use `check:runtime` to enforce the supported Node.js range at runtime.
- Run `npm run check:runtime` explicitly before `npm ci --ignore-scripts`. npm skips the `preinstall` guard when lifecycle scripts are disabled.
- Verify dependencies and tooling against the required Node.js range using package metadata and applicable tests. Do not bypass engine requirements or suppress Node.js compatibility errors.
- Review changes to exact version pins and document them in the architecture decisions. Changing the Node.js major version requires explicit maintainer approval and a documented architecture decision.

## Implementation process

Read `docs/11-delivery.md` and `docs/15-quality-matrix.md` and follow milestones M0–M6. Implement only the requested task in small, focused, reviewable increments. Identify acceptance criteria, add meaningful tests, implement the feature and run applicable checks. Report actual results, failures, and skipped checks with reasons. Never claim unexecuted tests passed or claim completion based on a mockup or compilation alone. Do not add placeholder tests or fake implementations. Preserve compatibility and existing style. Use English for project documentation, source comments and identifiers. Record significant architecture decisions in `docs/16-decisions.md` for maintainer approval. Do not introduce undocumented architectural decisions or mark an ADR as accepted without authorization.

Use strict TypeScript, ESM and npm workspaces. Maintain a single root `package-lock.json`, centralize npm operations at the root and save dependency versions exactly. New workspace packages must use the required Node.js range and inherit the root npm compatibility policy. Runtime packages must compile and run without browser code. Avoid unnecessary abstractions and empty packages. Dependency changes require an explanation, Node.js compatibility and license review, and a lockfile update. Preserve Windows, macOS and Linux compatibility using cross-platform Node APIs. Do not hardcode user home directories or machine-specific absolute paths. Avoid native build dependencies in the initial release. Keep UI texts in a central typed resource module. Test keyboard interactions and error states.

## TypeScript conventions

- Extend `tsconfig.base.json` in each TypeScript package and preserve its strict checking rules. Keep source and output paths in package configs. Add runtime-specific compiler libraries and ambient types only where needed. Keep shared domain packages independent of Node.js and browser APIs.
- Use ESM with explicit named exports and `.js` extensions for relative imports of TypeScript modules that emit JavaScript. Use `import type` and `export type` for type-only symbols.
- Import workspace packages by their public package names and exports. Avoid deep imports into another package's source and path aliases that bypass export boundaries.
- Avoid `any` and unsafe type assertions. Use `unknown` and narrow untrusted inputs.
- Keep permanent regression tests for existing behavior when changing it. Keep compile-time test fixtures outside production output, and document each expected compiler error in the test.

## Domain model

- Keep persisted definitions declarative and independent of runtime state and platform APIs. Consumers import contracts through public package exports.
- Type-checking applies to typed code. Treat untrusted inputs as `unknown` until validated and document runtime-only invariants in the [Workspace v1 specification](docs/04-workspace-format.md#runtime-validation-requirements).
- Add meaningful public consumer type tests for new contracts, covering valid usage and invalid relationships the compiler can reject.
- Keep the four canonical Workspace v1 schemas under `schemas/v1`. Build the validation package with the root build command so its public schema artifacts match the canonical bytes. Keep additions synchronized with model contracts and public consumer tests.
- Validation may import the public model API, its own modules and the reviewed Ajv 2020 entry point. Register only the four project-owned schema files through static imports. Run JSON safety and ownership, version classification, structural checks and single-document semantics in that order. Keep parsing, filesystem access, cross-file checks and runtime evaluation in their owning layers. [Validation boundary](docs/17-validation.md#package-and-validation-pipeline)

## Code quality and dependency review

- Keep Storage's pure parser independently compilable with empty ambient types. Scope Node types to Storage host and consumer projects. Permit only the reviewed named read-only host imports in their owning Storage modules. Review absolute root selection and source-slot privacy at the public boundary. [Storage contract](docs/18-storage.md)
- Publish a complete snapshot only from the private load after individual validation, cross-file checks and final filesystem verification within the same load budget. Keep public candidates separate from this publication path. [Snapshot contract](docs/18-storage.md#snapshot-ownership)
- Compute revisions after cross-file checks and before final filesystem verification. Feed canonical definition chunks and exact fixture bytes from the same authorized reads into the approved frame. Keep ordinary fixture bytes and the revision builder private to Storage. [Revision contract](docs/19-canonical-revision.md)
- Keep the ADR-020 write grant, same-load continuation, plan, replacement primitives and integrated save private. Only Storage's `fs/replacement.ts` owns the reviewed stage open, rename and unlink operations. Refuse unknown metadata eligibility before staging. Keep test qualification and deterministic fault injection out of application entry points. A verified replacement pairs its immutable snapshot and byte evidence from the same complete post-write load. Public editing requires M1.06 coordination and a qualified production metadata policy. [Persistence contract](docs/20-workspace-persistence.md)
- Keep the ADR-021 admission registry and marker lease private. Only Storage's `fs/writer-marker.ts` may exclusively create and unlink its exact owned marker. The fixed coordination parent must already exist and qualify. Preserve uncertain markers and stages, hold ownership through classification and cleanup, and keep public writes disabled until metadata, recovery and activation gates are approved. [Private writer coordination](docs/21-revision-coordination.md#21-m106c-private-coordinator-checkpoint)

- Start root verification with `npm run check:runtime` and `npm run check:toolchain` before `npm ci --ignore-scripts`. The ESLint workflow is mandatory. `npm run lint` must finish with zero errors and zero warnings, including unused ESLint directives. Use `npm run lint:fix` when applying automatic lint fixes. It modifies files.
- Retain ESLint, `.editorconfig` and `.gitattributes` through M1–M3. Complete the approved dedicated formatter prerequisite at the beginning of M4, before substantial React and UI component implementation. Obtain maintainer approval of the exact distribution before installation. [M4 formatter prerequisite](docs/11-delivery.md#m4-formatter-prerequisite)
- Keep production TypeScript under type-aware ESLint and preserve compiler strictness. Use static relative ESM within model source and keep that package independent of host APIs, environment globals, other packages and dynamic loading. Consume public workspace exports wherever cross-package dependencies are allowed.
- Keep negative type tests in dedicated `*.types.ts` fixtures, with a description for each `@ts-expect-error`. Prohibit blanket lint suppressions and require a specific explanation for any targeted exception.
- Run `npm run verify` after each implementation task. Preserve meaningful regression checks and record results for checks actually run. Browser checks are planned.
- Pin direct dependencies exactly in the root-managed lockfile. Task-specific dependency exclusions apply to direct implementation scope unless explicitly extended. Review legitimate transitive and bundled components under the ordinary project rules, including Node.js compatibility, licenses, integrity, the actual dependency path and advisories. Keep historical verification evidence and document any subsequent clarification.

## Continuous integration

- Use standard GitHub-hosted runners with `contents: read`, checkout credential persistence disabled and every external action pinned to a verified full commit SHA. Record the reviewed release, runner requirements, inputs and license.
- Run untrusted contributions through `pull_request` without repository secrets. Keep event data out of executable scripts. Use bounded jobs, clean lockfile installs and the same maintained verification commands as local development.
- Run both guards before `npm ci --ignore-scripts`. Keep engine checks enabled, disable automatic npm caching and review any proposed lifecycle hook before authorizing it. Run the online audit separately, preserve its exit status and check for tracked-file changes after verification.
- Record local execution and static workflow review separately from actual hosted results. Keep unavailable checks visibly pending and omit placeholder quality commands.

## Testing

- Use the Node.js Test Runner and `node:assert/strict`. Keep unit tests close to the package and cross-package or infrastructure integration tests in `tests/integration/`. Exercise observable behavior with deterministic synthetic data and actionable assertions. Use `*.test.mjs` for these suites and follow the discovery rules in [the delivery plan](docs/11-delivery.md#test-architecture).
- Keep positive consumer examples and documented expected diagnostics in `*.types.ts` fixtures. Compile them against freshly built public declarations using the inherited strict compiler rules.
- Allocate unique temporary resources and register cleanup as soon as they are acquired. Use IPv4 loopback `127.0.0.1` and OS-assigned ports for test listeners. Bound asynchronous requests, processes and tests with explicit timeouts. Close owned listeners and sockets and remove owned files even after assertion failures. Surface cleanup errors.
- Keep required checks fail-fast and propagate their exit status. Missing required tests or build outputs must produce actionable failures. Use no placeholder or misleading tests. Run build and typecheck operations sequentially when they share generated files or caches. Keep package installation and registry audits separate from test execution.

## Reference workspace

- Preserve the checkout reference workspace unless an approved specification justifies a change. Use original synthetic data and keep stable IDs. Document any approved ID change.
- Keep the manifest, services, scenario, product fixture and contract consistent. Maintain the fixture integrity tests and run `npm run verify` after implementing a task.
- Report fixture integrity as evidence for the maintained definitions. Production execution requires the product acceptance tests.

## Git workflow

- Preserve existing user changes and avoid destructive Git operations.
- Obtain explicit approval before committing, pushing or making any other remote change.
- Keep the copied blueprint content local until the maintainer reviews it for publication.

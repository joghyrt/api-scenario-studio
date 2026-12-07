# API Scenario Studio

**Design, simulate, test and debug APIs. Locally.**

API Scenario Studio is a proposed open-source workbench for building reproducible HTTP service simulations and verifying integration behavior. It combines a local visual editor, a deterministic stateful mock engine, a scenario runner, request-level explanations and Git-friendly artifacts. No account or cloud service is required for the core experience.

Start a stateful HTTP mock or run a scenario with typed captures, templates and deterministic replay from a validated Workspace v1 directory. Storage also supports coordinated saves of one existing JSON definition and rejects stale edits while preserving the draft. [Implementation status](docs/implementation-status.md) · [MVP roadmap](docs/23-product-first-mvp.md)

The verified npm package is qualified for restricted internal use. Public installation remains pending. [Internal packaging acceptance](docs/30-m61b-internal-packaging.md#final-independent-acceptance)

## Development prerequisites

Use Node.js **22.21.0** and its bundled npm **10.9.4** for development and CI. The application runtime and workspace packages support Node.js `>=22.21.0 <23.0.0`. `.node-version`, `.nvmrc` and the `packageManager` field record the exact toolchain versions. Automatic selection depends on the tools installed in your environment. The root lockfile pins **TypeScript 6.0.3**, **ESLint 10.16.0**, **@eslint/js 10.0.1**, **typescript-eslint 8.74.0** and **globals 17.15.0** as development dependencies.

From the repository root, confirm the active versions, run both guards, and install from the root lockfile.

```sh
node --version
node -p "process.execPath"
npm --version
npm version --json
npm run check:runtime
npm run check:toolchain
npm ci --ignore-scripts --no-audit
npm ls --all
```

In Windows PowerShell, `npm.cmd` also invokes the npm launcher. `check:runtime` enforces the supported Node.js range. `check:toolchain` verifies the exact development pins, their consistency and the version reported by the active npm CLI. `--ignore-scripts` skips the `preinstall` hook, so run the explicit runtime guard before the clean install.

## Start the Catalog mock

After installing the workspaces, run these commands from the repository root.

```sh
npm run build
npm exec --offline -- studio serve ./examples/checkout --service catalog
```

In another terminal, copy the printed URL into the request below. Catalog uses port `0`, so the operating system selects a port for each launch.

```sh
curl -i http://127.0.0.1:49152/products/1
```

The request returns HTTP 200 and the JSON value from `examples/checkout/services/catalog.json`.

```json
{"available":true,"currency":"EUR","id":1,"name":"Synthetic notebook","priceMinor":1299}
```

Press Ctrl+C to stop the listener. Run `npm exec --offline -- studio --help` for CLI usage. The shared runtime supports method and path matching, request and state predicates, priority, JSON and plain-text responses, delays, sequences and atomic state effects. An unmatched request returns HTTP 404 with `NO_MATCH` and a correlation ID. [Runtime and inspector contract](docs/05-mock-engine.md#m31a-state-and-contexts)

To see a real sequence return HTTP 503, 200 and 200 on loopback, run the demonstration from the repository root. It uses and cleans up a temporary checkout copy.

```sh
npm run build
node --test --test-name-pattern="repeatLast demonstration" tests/integration/mock-runtime.integration.test.mjs
```

## Run checkout recovery

```sh
npm run build
npm exec --offline -- studio run ./examples/checkout --scenario checkout-recovery
```

The CLI starts owned loopback listeners and runs Catalog and Payments over HTTP. The checkout receives 200, 503 and 200, passes four assertions and exits 0. The versioned JSON result includes the workspace revision, ordered steps, correlation IDs and a replay fingerprint for eligible outcomes. The runner closes its listeners and leaves the workspace files intact. [Runner and CLI contracts](docs/14-api-cli.md#m32-run-command)

Run the separate synthetic example to capture JSON values from a response and reuse them in later requests and responses.

```sh
npm exec --offline -- studio run ./examples/typed-replay --scenario typed-replay
```

The example also exercises a response sequence and pre-effect state. Re-run it with the same revision, seed, logical start and execution version to compare fingerprints. Use `--expected-revision` and `--expected-execution-version` to enforce the identity before binding. [Typed replay example](examples/typed-replay/README.md)

## Verification

| Command | What it checks |
|---|---|
| `npm run verify` | Runs the runtime and toolchain guards, read-only formatting, lint, typecheck and the Node test suite |
| `npm run format:check` | Checks Studio and Control Server JS, TS and TSX source and their tests without writing files |
| `npm run format` | Applies ESLint Stylistic fixes to the scoped Studio and Control Server files |
| `npm run test:lightningcss` | Checks the native loader guard across ESM, CommonJS, a Worker and a Node subprocess |
| `npm test` | Forces a fresh production build, then runs foundation, quality, unit, integration and compile-time checks in that order |
| `npm run lint` | Read-only lint with zero warnings. Checks Node.js scripts and tests, type-aware production TypeScript and workspace package boundaries |
| `npm run lint:fix` | Modifies files with applicable ESLint fixes and reports any remaining errors or warnings |
| `npm run test:foundation` | Runtime guard and development toolchain regressions using Node.js's built-in test runner |
| `npm run test:quality` | Checks ESLint diagnostics and file coverage with virtual fixtures |
| `npm run typecheck` | Strict checking of all workspaces using public declarations across package boundaries |
| `npm run build` | Builds the workspace packages and CLI and copies the four authoritative schemas byte-for-byte into validation |
| `npm run test:unit` | Model version, validation, bounded JSON parsing and HTTP matcher tests against the compiled packages |
| `npm run test:integration` | Checks checkout integrity, package and schema exports, temporary filesystem I/O, and real HTTP through the shared runtime and compiled CLI |
| `npm run test:types` | Compiles consumers of generated public declarations, including documented negative cases |
| `npm run test:model` | Forces a fresh build and runs the model unit and compile-time checks |
| `npm run package:internal` and `npm run test:packaging` | Build and verify the restricted internal npm archive, then separately qualify an installed copy in clean prefixes. [Internal packaging](docs/30-m61b-internal-packaging.md) |
| `npm run test:coverage` | Forces a fresh build and reports Node.js coverage for compiled workspace JavaScript during unit, Storage, mock and scenario integration tests |

After installation, run `npm run verify`. For standalone `test:unit`, `test:integration` and `test:types`, first run `npm run build -- --force` to refresh the compiled packages and schema assets. Run these checks sequentially when they share build output.

Use UTF-8, LF and two-space indentation for maintained source. The Studio and Control Server formatting commands use the exact ESLint Stylistic 6.0.1 distribution. Follow `.editorconfig` and `.gitattributes` for CSS, JSON and Markdown. [M4 formatter prerequisite](docs/11-delivery.md#m4-formatter-prerequisite)

## Open Studio

```sh
npm run build
npm exec --offline -- studio ui ./examples/checkout
```

Open the one-time launch link printed by the CLI and keep the process running while using Studio. Open Catalog, start its loopback listener and select **Send request** on an enabled literal GET rule. The inspector shows the live HTTP status, selected rule, correlation ID and bounded response preview. Use **Stop listener** to release the port. Relaunch Studio to issue a fresh launch link.

The CLI serves the bundled browser assets and local notices. Use a disposable checkout copy to try editing. Choose **Edit definition**, select **Activate editing** for the selected local folder, then validate and save an existing definition. Use **Refresh workspace** to load external file changes. Stop and start an affected listener to use the new revision. Run a saved scenario from **Scenarios**. **Runs** shows ordered results and compares retained Profile 1 identities. Run history is session-only, and exact repeat requires the current verified revision. Studio and the compiled CLI use the same local mock runtime and Scenario Runner. [M4.2 acceptance](docs/implementation-status.md#m42-final-independent-acceptance) · [Control API contract](docs/14-api-cli.md#m42-editing-and-run-routes)

## Studio development and browser checks

```sh
npm run studio:dev
npm run test:studio-vite
npm run studio:browser
npm run test:e2e
```

The Vite development server exercises the frontend and hot reload on loopback. Use `studio ui` for the integrated authenticated Control API. The browser test requires a prior build and the explicit headless Chromium installation above. Linux developers missing system libraries can run `npm run studio:browser -- --with-deps`. Browser tests use a synthetic checkout, deny external page traffic, and write 30 screenshots across five screens, two themes and three viewport sizes under the ignored `.cache/studio-screenshots/` directory.

Vite runs through the Lightning CSS loader guard with PostCSS and CSS minification disabled. `npm run test:lightningcss` tests denied loader attempts. `node scripts/check-vite-postcss.mjs .` additionally checks the real installed JS and addon entrypoints. [Dependency qualification](docs/24-m41-dependency-review.md#guarded-postcss-qualification)

## Exercise the local Control API

After building, run its checkout integration suite. It opens the validated synthetic workspace, exchanges a one-time Studio launch token, starts Catalog on an independent loopback port, sends an HTTP request, reads the shared mock journal and stops the listeners. The suite also checks request authorization and workspace diagnostics.

```sh
npm run build
node --test tests/integration/control-server.integration.test.mjs
```


The private `@api-scenario-studio/model` workspace exports JSON types, the schema-version constant and predicate, and Workspace v1 contracts including opt-in template nodes. The model has zero external runtime dependencies. The private `@api-scenario-studio/validation` workspace takes `unknown`, returns an owned JSON copy on success and checks versioned definitions against its packaged Draft 2020-12 schemas with Ajv 8.20.0. Use `validateWorkspaceManifest`, `validateServiceDefinition` and `validateScenarioDefinition` for complete single-document validation. The `validate*Structure` exports cover shape, and `validateJsonValue` covers inert JSON and ownership. ESLint independently uses Ajv 6.15.0. In `@api-scenario-studio/storage`, call `authorizeWorkspaceRoot` with a canonical target approval callback, then pass the returned token to `loadWorkspace`. The package also exports `loadWorkspaceCandidate` for individually validated documents, `parseJsonText` for bounded JSON input and `serializeCanonicalJson` for bounded canonical output. [Workspace format](docs/04-workspace-format.md) · [Validation exports](docs/17-validation.md#schema-dialect-ownership-and-artifacts) · [Storage API](docs/18-storage.md#public-api-diagnostics-and-compatibility) · [Serializer API](docs/19-canonical-revision.md#public-storage-api)

## Foundation CI and dependency checks

The Foundation workflow runs `npm run verify` on Ubuntu 24.04 x64, Windows Server 2025 x64 and macOS 15 arm64. Its minimum-runtime job exercises the built packages, HTTP mocks and CLI scenarios on Node.js 22.21.0. All five jobs passed on the merged Foundation, reviewed M1.01, final M1.02 and merged M1.03 and M1.04 revisions. [Workflow](.github/workflows/ci.yml) · [Foundation CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46736936015) · [Reviewed M1.01 CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46744613978) · [Final M1.02 CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46878908893) · [M1.03 post-merge CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287) · [M1.04 post-merge CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089)

Run the online dependency audit separately from ordinary verification. Generate the development SBOM after installation in the ignored `.cache/` directory. Use a checkout directory named `api-scenario-studio` for SBOM verification. npm derives the root component display name from the directory basename.

```sh
npm audit --include=dev --audit-level=info
node -e "require('node:fs').mkdirSync('.cache', { recursive: true })"
npm sbom --sbom-format=cyclonedx --include=dev > .cache/npm-sbom.cdx.json
node scripts/check-sbom.mjs .cache/npm-sbom.cdx.json .cache/development-sbom.cdx.json
```

In Windows PowerShell, use `cmd.exe /d /c 'npm.cmd sbom --sbom-format=cyclonedx --include=dev > .cache\npm-sbom.cdx.json'` for byte-preserving redirection. The verifier retains installation paths and checks SHA-512 entries against the lockfile. It merges repeated npm references for identical distributions only when their metadata and outgoing edges agree. Release artifacts, bundled meta-schemas and CI tool dependencies have separate attribution or inventory requirements. [Audit and SBOM policy](docs/11-delivery.md#foundation-ci-and-supply-chain)

## Checkout reference workspace

The [synthetic checkout workspace](examples/checkout/README.md) contains the v1 reference manifest, Catalog and Payments services, a three-step recovery scenario, a product fixture and a standalone OpenAPI contract. The development commands above check the integrity of the reference definitions. The checkout CLI reads the literal Catalog response and executes the maintained recovery scenario. Contract import remains planned.

## Try a real workspace save

From the repository root, build and run the Catalog save demonstration. It edits `priceMinor` from 1299 to 1399 on an automatically cleaned-up copy, then verifies the resulting value, revision and canonical JSON through the production Storage API.

```sh
npm run build
node --test --test-name-pattern="public save persists a changed Catalog response" tests/integration/storage-acceptance.integration.test.mjs
```

In Node, call `authorizeWorkspaceRoot` with the selected path and approval callback, pass its token to `openWorkspaceEditing`, and call `openDefinition` with the kind, ID and manifest-relative path of the existing definition. Use the returned editor's `setDraft` and `save` to submit and approve the captured edit. For a conflict, keep the text from `getDraft`, refresh and review it against a fresh editor. Close the editing workspace when done.

Use an ordinary, user-controlled local folder. On Windows, new files use normal parent permission inheritance. File-specific permissions, alternate streams, extended attributes and other extended metadata may change or disappear. An interrupted writer may leave the workspace read-only until manually reconciled. [Save contract](docs/20-workspace-persistence.md#public-editing-in-v01) · [Manual recovery](docs/21-revision-coordination.md#manual-recovery-for-v01)

## The checkout journey

Open a disposable copy of the synthetic checkout in Studio. Start Catalog and Payments, send a request and inspect the rule decision. Edit and save an existing rule, restart the affected listener and run `checkout-recovery`. Inspect the four assertions, compare an eligible repeat and use the compiled CLI to produce the equivalent versioned JSON result. Review the saved definition diff in Git.

## Documentation map

| Document | Purpose |
|---|---|
| [01 Product](docs/01-product.md) | Vision, audiences, user journeys, scope and success metrics |
| [02 Market](docs/02-market.md) | Evidence-based competitor study and opportunities |
| [03 Architecture](docs/03-architecture.md) | Packages, boundaries, execution, persistence |
| [04 Workspace format](docs/04-workspace-format.md) | Versioned domain model, file layout, invariants |
| [05 Mock engine](docs/05-mock-engine.md) | Request matching, state, response generation and fault simulation |
| [06 Scenario runner](docs/06-scenario-runner.md) | Execution, assertions, replay, reports |
| [07 Contracts and integrations](docs/07-contracts.md) | OpenAPI, migration adapters, contract drift |
| [08 UX](docs/08-ux.md) | Information architecture, views, accessibility and interaction |
| [09 Design system](docs/09-design-system.md) | Medeo typography, colors, layout, components |
| [10 Security and reliability](docs/10-security.md) | Threat model, resource budgets, privacy and safe defaults |
| [11 Delivery](docs/11-delivery.md) | Implementation stages, test strategy, release gates |
| [12 Licensing](docs/12-licensing.md) | License decision, dependencies, fonts, provenance |
| [13 Community and growth](docs/13-community.md) | Distribution, documentation, validation and community |
| [14 API and CLI](docs/14-api-cli.md) | Control API, CLI contracts, error model |
| [15 Quality matrix](docs/15-quality-matrix.md) | Traceable functional and non-functional acceptance criteria |
| [16 Decisions](docs/16-decisions.md) | Architecture decisions, trade-offs and unresolved questions |
| [17 Validation](docs/17-validation.md) | Workspace v1 safety, structure, diagnostics, semantics and dependency review |
| [18 Storage](docs/18-storage.md) | Bounded JSON parsing, confined workspace loading and immutable snapshots |
| [Implementation status](docs/implementation-status.md) | Milestones, verification evidence and current blockers |

See [AGENTS.md](AGENTS.md) for implementation conventions, and [design/preview.html](design/preview.html) for a static visual concept. The copied specifications are the working technical reference. The external blueprint remains the original reference snapshot. The specifications remain subject to maintainer review before implementation, and publishing the copied blueprint content requires maintainer review. The repository contains the [Apache-2.0 license](LICENSE). See the [proposed licensing policy](docs/12-licensing.md) for publication and provenance requirements.

# API Scenario Studio

**Design, simulate, test and debug APIs. Locally.**

API Scenario Studio is a proposed open-source workbench for building reproducible HTTP service simulations and verifying integration behavior. It combines a local visual editor, a deterministic stateful mock engine, a scenario runner, request-level explanations and Git-friendly artifacts. No account or cloud service is required for the core experience.

M0 Foundation, M1.01 Workspace v1 contracts and M1.02 single-document validation are accepted. M1.03 authorized read-only Workspace v1 loading is accepted within its reviewed scope. The implementation merged in PR #5 and passed all five post-merge checks. M1.04 bounded canonical JSON output, version 1 revision identity and read-only workspace round trips are accepted. Implementation PR #7 passed independent engineering review and all five required hosted checks before and after the squash merge. M1.05 private single-definition save and verified reload on qualified test resources are accepted. PR #9 was squash-merged and all five required checks passed on `main`. The public Storage API is read-only. M1.06c adds private writer coordination around the editor and its mandatory revision and selected-byte preconditions. [M1.03 acceptance](docs/implementation-status.md#m103-final-implementation-acceptance) · [M1.04 final implementation acceptance](docs/implementation-status.md#m104-final-implementation-acceptance) · [M1.05 final closure](docs/implementation-status.md#m105-final-closure) · [M1.06c private coordination](docs/21-revision-coordination.md#21-m106c-private-coordinator-checkpoint)

## Development prerequisites

Use Node.js **22.23.5** for development and CI and npm **10.9.9** for development. The application runtime and workspace packages support Node.js `>=22.21.0 <23.0.0`. `.node-version`, `.nvmrc` and the `packageManager` field record the exact toolchain versions. Automatic selection depends on the tools installed in your environment. The root lockfile pins **TypeScript 6.0.3**, **ESLint 10.16.0**, **@eslint/js 10.0.1**, **typescript-eslint 8.74.0** and **globals 17.15.0** as development dependencies.

From the repository root, confirm the active versions, run both guards, and install from the root lockfile. This sequence was verified on Windows with npm 10.9.9.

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

## Verification

| Command | What it checks |
|---|---|
| `npm run verify` | Runs the runtime and toolchain guards, lint and typecheck, then the complete test suite |
| `npm test` | Forces a fresh production build, then runs foundation, quality, unit, integration and compile-time checks in that order |
| `npm run lint` | Read-only lint with zero warnings. Checks Node.js scripts and tests, type-aware production TypeScript and workspace package boundaries |
| `npm run lint:fix` | Modifies files with applicable ESLint fixes and reports any remaining errors or warnings |
| `npm run test:foundation` | Runtime guard and development toolchain regressions using Node.js's built-in test runner |
| `npm run test:quality` | Checks ESLint diagnostics and file coverage with virtual fixtures |
| `npm run typecheck` | Strict checking of all three packages. Builds required model declarations before checking validation and Storage source |
| `npm run build` | Builds model, validation and Storage and copies the four authoritative schemas byte-for-byte into the validation package |
| `npm run test:unit` | Model version, validation and bounded JSON parsing tests against the compiled packages |
| `npm run test:integration` | Checks checkout integrity, parsing and validation, package and schema exports, temporary filesystem I/O and loopback HTTP with test listeners |
| `npm run test:types` | Compiles consumers of generated public declarations, including documented negative cases |
| `npm run test:model` | Forces a fresh build and runs the model unit and compile-time checks |
| `npm run test:coverage` | Forces a fresh build and reports experimental Node.js coverage for loaded workspace JavaScript during unit tests and confined Storage integration tests |

After installation, run `npm run verify`. For standalone `test:unit`, `test:integration` and `test:types`, first run `npm run build -- --force` to refresh the compiled packages and schema assets. Run these checks sequentially when they share build output.

Use UTF-8, LF and two-space indentation for maintained source. Follow `.editorconfig` and `.gitattributes` for the documented exceptions. The maintainer approved retaining ESLint and these text conventions through M1–M3. Dedicated formatting is an M4 prerequisite before substantial React and UI component implementation. [M4 formatter prerequisite](docs/11-delivery.md#m4-formatter-prerequisite)

The private `@api-scenario-studio/model` workspace exports JSON types, the schema-version constant and predicate, and Workspace v1 contracts including opt-in template nodes. The model has zero external runtime dependencies. The private `@api-scenario-studio/validation` workspace takes `unknown`, returns an owned JSON copy on success and checks versioned definitions against its packaged Draft 2020-12 schemas with Ajv 8.20.0. Use `validateWorkspaceManifest`, `validateServiceDefinition` and `validateScenarioDefinition` for complete single-document validation. The `validate*Structure` exports cover shape, and `validateJsonValue` covers inert JSON and ownership. ESLint independently uses Ajv 6.15.0. In `@api-scenario-studio/storage`, call `authorizeWorkspaceRoot` with a canonical target approval callback, then pass the returned token to `loadWorkspace`. The package also exports `loadWorkspaceCandidate` for individually validated documents, `parseJsonText` for bounded JSON input and `serializeCanonicalJson` for bounded canonical output. HTTP and scenario execution, template evaluation and the Studio remain planned. [Workspace format](docs/04-workspace-format.md) · [Validation exports](docs/17-validation.md#schema-dialect-ownership-and-artifacts) · [Storage API](docs/18-storage.md#public-api-diagnostics-and-compatibility) · [Serializer API](docs/19-canonical-revision.md#public-storage-api)

## Foundation CI and dependency checks

The Foundation workflow runs `npm run verify` on Ubuntu 24.04 x64, Windows Server 2025 x64 and macOS 15 arm64. Its minimum-runtime job exercises all three built packages, including complete Storage loading, on Node.js 22.21.0. All five jobs passed on the merged Foundation, reviewed M1.01, final M1.02 and merged M1.03 and M1.04 revisions. [Workflow](.github/workflows/ci.yml) · [Foundation CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46736936015) · [Reviewed M1.01 CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46744613978) · [Final M1.02 CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46878908893) · [M1.03 post-merge CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46906133287) · [M1.04 post-merge CI run](https://github.com/joghyrt/api-scenario-studio/actions/runs/46969414089)

Run the online dependency audit separately from ordinary verification. Generate the development SBOM after installation in the ignored `.cache/` directory.

```sh
npm audit --include=dev --audit-level=info
node -e "require('node:fs').mkdirSync('.cache', { recursive: true })"
npm sbom --sbom-format=cyclonedx --include=dev > .cache/development-sbom.cdx.json
```

In Windows PowerShell, use `cmd.exe /d /c 'npm.cmd sbom --sbom-format=cyclonedx --include=dev > .cache\development-sbom.cdx.json'` for byte-preserving redirection. The SBOM covers the installed development and runtime dependency graph, including both Ajv versions. Release artifacts, bundled meta-schemas and CI tool dependencies have separate attribution or inventory requirements. [Audit and SBOM policy](docs/11-delivery.md#foundation-ci-and-supply-chain)

## Checkout reference workspace

The [synthetic checkout workspace](examples/checkout/README.md) contains the v1 reference manifest, Catalog and Payments services, a three-step recovery scenario, a product fixture and a standalone OpenAPI contract. The development commands above check the integrity of the reference definitions. Application commands for opening the workspace, executing the scenario and importing the contract are planned.

## The planned first complete user journey

Open a local workspace. Load the synthetic checkout example. Start the mock server. Send a request, inspect which rule matched and why, run a scenario that includes a temporary upstream failure, and export a repeatable result to CI. Modify an endpoint in the UI and review a small readable diff in Git. The same engine drives UI and CLI.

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

# API Scenario Studio

Build and test HTTP integrations locally. API Scenario Studio is a free desktop workbench for application developers, QA engineers and anyone who needs reproducible mock services. Define rule-based responses, simulate state changes, run scenarios and inspect the requests, responses and assertions that drove each result.

## Download the Experimental Preview

Get API Scenario Studio 0.1.0 from the [official GitHub Releases page](https://github.com/joghyrt/api-scenario-studio/releases) once the preview is published.

| Platform | Architecture | Installer |
|---|---|---|
| Windows | x64 | NSIS Setup.exe |
| macOS | Apple silicon (ARM64) or Intel (x64) | One DMG per architecture |
| Linux | x64 | DEB, targeted at Ubuntu 24.04 |

Verify your download against the published SHA-256 checksum. The Windows installer is unsigned. The macOS application has no Developer ID signature or notarization. Your operating system may warn you or restrict execution, and some managed devices may block the app. Follow the [installation guide](docs/release/desktop-installation.md) for installing, launching, uninstalling or manually upgrading.

The desktop app bundles its runtime and runs offline. Users can run it without installing Node.js, npm, Git or development tools and without creating an account.

## Run the Checkout example

1. Open the app and choose **Copy checkout example**. Choose a name and a location where you can write files.
2. Open **Scenarios**, choose **Checkout recovery** and select **Run scenario**. Expect HTTP 200, 503 and 200 with four passing assertions.
3. Open **Catalog** and choose **Start listener**. Select **Send request** on the enabled GET rule to see the response and inspect the rule match.

To work on your own definitions, create a workspace or choose **Open workspace** and select the folder containing its Workspace v1 manifest, studio.json. Use **Edit definition** to make changes to an existing definition. Workspaces stay in the folders you choose when you upgrade or uninstall. [Workspace format](docs/04-workspace-format.md) · [Studio guide](docs/release/studio.md)

## Preview limitations

Run history is session-only. Exact replay requires a replay-eligible run and the current verified workspace revision. Updates are manual. Public npm distribution, AppImage and RPM are deferred. The release manifest records the tested operating systems and architectures. Manual accessibility qualification is pending.

## Development

Studio and the CLI use the same local mock runtime and Scenario Runner. To contribute, use the pinned Node.js 22.21.0 and npm 10.9.4 toolchain and follow the [contributor setup](CONTRIBUTING.md#development-runtime). See the [implementation status](docs/implementation-status.md) and [delivery plan](docs/11-delivery.md) for architecture, milestone evidence and release gates.

### Start the Catalog mock

After installing the workspaces, run:

~~~sh
npm run build
npm exec --offline -- studio serve ./examples/checkout --service catalog
~~~

Send a GET request to /products/1 using the loopback URL printed by the CLI. You can also run the scenario directly or open the CLI-served Studio:

~~~sh
npm exec --offline -- studio run ./examples/checkout --scenario checkout-recovery
npm exec --offline -- studio ui ./examples/checkout
~~~

[CLI guide](docs/release/cli.md) · [Typed replay example](examples/typed-replay/README.md)

### Try a real workspace save

The Storage acceptance demonstration edits an automatically cleaned-up copy, verifies the saved Catalog bytes and checks the new revision through the production Storage API.

~~~sh
npm run build
node --test --test-name-pattern="public save persists a changed Catalog response" tests/integration/storage-acceptance.integration.test.mjs
~~~

### Verification

Run the runtime and toolchain guards before installing from the root lockfile. Run build and typecheck operations sequentially.

~~~sh
npm run check:runtime
npm run check:toolchain
npm ci --ignore-scripts --no-audit
npm run verify
npm run studio:browser
npm run test:e2e
~~~

[Engineering instructions](AGENTS.md) · [Quality matrix](docs/15-quality-matrix.md) · [Desktop build and qualification](docs/33-m62-desktop-distribution.md)

## Security and license

Report vulnerabilities according to [SECURITY.md](SECURITY.md). API Scenario Studio uses the [Apache-2.0 license](LICENSE). See the [project NOTICE](NOTICE), [third-party notices](THIRD_PARTY_NOTICES.md) and the license inventory accompanying each release.

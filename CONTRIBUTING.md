# Contributing (proposed policy)

## Development runtime

Node.js 22 is mandatory for development, testing, builds, CI/CD and production runtime. The minimum is 22.21.0 (supported range: `>=22.21.0 <23.0.0`). Verify dependency compatibility using package metadata and applicable tests. Changes to the Node.js major version require explicit maintainer approval and a documented architecture decision. Use Node.js 22.21.0 and its bundled npm 10.9.4 for development. Follow the [verified installation steps](README.md#development-prerequisites).

## Contributions

Use the README and engineering specifications as the source of product context. Discuss significant changes with maintainers. Work on small focused changes, preserve stable format compatibility, add tests and describe actual verification. Include synthetic fixtures only. Keep employer, client, NDA and other material you lack permission to license out of contributions. Review substantial AI-assisted material for correctness, security and provenance. Claim authorship or rights only where established. Disclose substantial AI assistance if the maintainer adopts that policy. Preserve the Apache-2.0 project license and third-party notices. Copyright and attribution, permission to publish the copied blueprint, and DCO adoption remain maintainer decisions. Follow the current [security disclosure status](SECURITY.md) for sensitive reports. Respect contributors and avoid harassment or discriminatory conduct.

## Code quality

After confirming the active Node.js and npm versions, run these commands from the repository root.

```sh
node --version
node -p "process.execPath"
npm --version
npm version --json
npm run check:runtime
npm run check:toolchain
npm ci --ignore-scripts --no-audit
npm ls --all
npm run verify
```

PowerShell can invoke the npm command shim as `npm.cmd`. Run the runtime guard explicitly before installation because `--ignore-scripts` skips the `preinstall` hook.

Use `npm test` for the complete test suite with a fresh build. For a narrower run, `test:foundation` and `test:quality` can run before a build. Run `npm run build -- --force` before invoking `test:unit`, `test:integration` or `test:types` individually. `test:model` builds and runs the model unit and type tests. `test:coverage` builds and reports coverage from the model unit tests. Run a specific test file using `node --test path/to/file.test.mjs` after satisfying its build prerequisites. [Discovery and test conventions](docs/11-delivery.md#test-architecture)

Lint requires zero errors and zero warnings and works before a build. `npm run lint:fix` edits source. Typecheck and build write ignored output. Preserve strict TypeScript and use ESLint, `.editorconfig` and `.gitattributes` throughout M1–M3. The maintainer approved dedicated formatter selection and integration for the beginning of M4, with exact-version approval before installation. [M4 formatter prerequisite](docs/11-delivery.md#m4-formatter-prerequisite)

Model production code uses ECMAScript and static relative imports within its source directory. Use type-only ESM imports and exports and consume other workspaces through their public exports where the architecture allows dependencies. Keep lint exceptions narrow and documented. Dedicated `*.types.ts` fixtures can retain unused teaching examples and documented expected compiler errors. See the [architecture boundaries](docs/03-architecture.md#static-code-quality).

Keep exact direct versions and a single npm lockfile. Review license terms, bundled notices, Node.js and peer compatibility, integrity, lifecycle hooks and advisories for the resolved graph. See the [third-party notices](THIRD_PARTY_NOTICES.md) for the current review.

The Foundation workflow checks Ubuntu, Windows and macOS, the built model at the minimum supported Node.js version, the full npm graph online and an installed development SBOM. Record the platform and toolchain used for each result. Use portable Node.js path and process APIs, handle paths with spaces, keep test resources isolated and close owned HTTP listeners. Keep lifecycle scripts disabled during clean installs. [CI and dependency checks](docs/11-delivery.md#foundation-ci-and-supply-chain)

# Third-party notices

## Development tools

| Tool | Version | SPDX license | Upstream | Installed license and notices | Review |
|---|---|---|---|---|---|
| TypeScript | 6.0.3 | Apache-2.0 | [Microsoft TypeScript](https://github.com/microsoft/TypeScript/tree/v6.0.3) | `node_modules/typescript/LICENSE.txt` and `node_modules/typescript/ThirdPartyNoticeText.txt` | Reviewed, direct development, no npm dependencies |
| ESLint | 10.16.0 | MIT | [ESLint](https://github.com/eslint/eslint) | `node_modules/eslint/LICENSE` | Reviewed, direct development |
| @eslint/js | 10.0.1 | MIT | [ESLint JavaScript configs](https://github.com/eslint/eslint/tree/main/packages/js) | `node_modules/@eslint/js/LICENSE` | Reviewed, direct development |
| typescript-eslint | 8.74.0 | MIT | [typescript-eslint](https://github.com/typescript-eslint/typescript-eslint) | `node_modules/typescript-eslint/LICENSE` | Reviewed, direct development |
| globals | 17.15.0 | MIT | [globals](https://github.com/sindresorhus/globals) | `node_modules/globals/license` | Reviewed, direct development |

TypeScript is a root development dependency. The model's runtime output imports no compiler code. The installed third-party notice includes attributions and terms for DefinitelyTyped, Unicode and WebGL material. Preserve the upstream license and notices with any future redistribution of the compiler.

The lockfile resolves TypeScript to the [npm distribution](https://registry.npmjs.org/typescript/-/typescript-6.0.3.tgz) with integrity `sha512-y2TvuxSZPDyQakkFRPZHKFm+KKVqIisdg9/CZwm9ftvKXLP8NRWj38/ODjNbr43SsoXqNuAisEf1GdCxqWcdBw==`.

### Development dependency graph

The root lockfile resolves 98 external distributions, including five direct and 93 transitive development distributions. The Windows installation contains all 98. License declarations are MIT (71), Apache-2.0 (13), BSD-2-Clause (6), ISC (5), BSD-3-Clause (1) and BlueOak-1.0.0 (2). The model has zero external runtime dependencies.

ESLint 10.16.0 requires `ajv@^6.14.0` and resolves Ajv 6.15.0. The installed MIT text is at `node_modules/ajv/LICENSE`. The two exact maintainer-approved BlueOak-1.0.0 exceptions are `minimatch@11.0.10` and `@isaacs/nonrecursive-glob-match@1.1.0`. ESLint, `@eslint/config-array` and `@typescript-eslint/typescript-estree` use minimatch, which depends on the glob matcher. Both official archives contain matching `LICENSE.md` texts and match the lockfile SHA-512 digests. Preserve the license text or link as required for redistribution. [Ajv upstream](https://github.com/ajv-validator/ajv) · [Blue Oak Model License 1.0.0](https://blueoakcouncil.org/license/1.0.0)

To reproduce the inventory, enumerate external `packages` entries in `package-lock.json`, excluding links. For each exact package version, compare the entry with `npm view <package>@<version> engines license dist.integrity dist.tarball dependencies optionalDependencies peerDependencies peerDependenciesMeta scripts --json` on the official npm registry. Check installed manifests and licenses with `npm ls --all` and the lockfile paths. For distributions without a separate license file, inspect readme, source headers and the upstream license. `esrecurse`, `imurmurhash` and `natural-compare` identify their terms in the installed readme or source. `@humanfs/types` declares Apache-2.0 in the installed readme and manifest.

Use `npm explain ajv` and `npm explain @isaacs/nonrecursive-glob-match` to verify the dependency paths. Compare package engine ranges against the project's stable Node.js range and record missing declarations separately. Inspect bundled notices in addition to the npm tree. Review advisories for both resolved and bundled versions. Audit results describe known advisories for the queried inventory at the time of review.

### Deferred Prettier candidate

Prettier 3.10.1 was reviewed as a candidate and left out of the project installation. It is MIT and declares Node.js `>=14`. Its distribution contains `LICENSE` and `THIRD-PARTY-NOTICES.md`. The latter lists `minimatch@11.0.6` and `@isaacs/nonrecursive-glob-match@1.1.0` under BlueOak-1.0.0 and includes their license texts. The bundled minimatch version falls outside the existing exception for 11.0.10. The maintainer deferred dedicated formatter selection and integration to M0.07.

The separate advisory check of the candidate's bundled inventory found two version matches. KaTeX 0.16.47 falls in the low-severity GHSA-238p-pmpm-9mq7 range, fixed in 0.18.2. `postcss-selector-parser@2.2.3` falls in the moderate-severity GHSA-rj75-hqrm-r3gf range, fixed on the older supported branch in 6.1.5. Applicability and exploitability depend on how the formatter uses the component, whether the affected code is reachable and which inputs it receives. The candidate review established version matches and left those workflow questions untested. `npm audit` checks the npm graph and can miss embedded components. M0.07 will review candidate distributions and their bundled license and advisory evidence. [KaTeX advisory](https://github.com/advisories/GHSA-238p-pmpm-9mq7) · [PostCSS selector parser advisory](https://github.com/advisories/GHSA-rj75-hqrm-r3gf) · [Prettier release](https://github.com/prettier/prettier/releases/tag/3.10.1)

### M0.07a formatter review

On 2026-12-01, the npm registry still identified Prettier 3.10.1 as the latest stable release. Its verified npm archive contains MIT terms, a bundled-component notice and no declared install hooks or native addons. It supports JS, TS, JSON and JSX/TSX, with a read-only `--check` mode and published configuration options. The notice lists the bundled TypeScript 6.0.3 parser. OSV queries for its 246 versioned notice entries reproduced the two historical version matches and found three additional matches for bundled `minimatch@11.0.6`. The current project's approved exception covers minimatch 11.0.10. The candidate review established version matches and left reachability and cross-platform behavior untested. [Registry metadata](https://registry.npmjs.org/prettier/3.10.1) · [Prettier CLI](https://prettier.io/docs/cli) · [OSV API](https://google.github.io/osv.dev/api/) · [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) · [GHSA-cf2h-pxjq-68xw](https://github.com/advisories/GHSA-cf2h-pxjq-68xw) · [GHSA-hqmv-qgp3-jx75](https://github.com/advisories/GHSA-hqmv-qgp3-jx75)

The verified `@stylistic/eslint-plugin@6.0.1` archive uses MIT, supports Node.js 22 from 22.13.0 and declares an ESLint 10 peer range. Its five runtime package requirements can use versions already resolved in the development graph. The optional Oxlint peer is unnecessary with ESLint. The archive has no install hooks or native addon. Its `dist/vendor.js` includes code from `@typescript-eslint/utils@8.72.2` and `escape-string-regexp@5.0.0`, also MIT. The archive has a project license file. Separate bundled-component terms and attribution require follow-up before approval. The targeted OSV query found no matches for the plugin and the two identified bundled versions. ESLint Stylistic can lint JS, TS and JSX/TSX and provide a read-only lint check with the existing parser. Using it for JSON requires additional reviewed tooling. TypeScript 6 rule behavior, compatibility with existing lint rules and a deterministic cross-platform formatting pass remain unverified. [Registry metadata](https://registry.npmjs.org/@stylistic%2Feslint-plugin/6.0.1) · [Stylistic documentation](https://eslint.style/guide/getting-started) · [Bundling configuration](https://github.com/eslint-stylistic/eslint-stylistic/blob/v6.0.1/packages/eslint-plugin/tsdown.config.ts)

M0.07a proposed retaining ESLint, EditorConfig and Git text conventions through M3. The maintainer approved that scope in M0.07b and moved the seven historical formatting criteria to the beginning of M4. Prettier 3.10.1 and ESLint Stylistic 6.0.1 remain reviewed candidates outside the installation. The existing BlueOak exceptions cover the same two exact versions. M4 requires approval of the selected exact distribution, its scope, bundled notices and the disposition of advisory findings before adding configuration, commands or CI enforcement. [M4 formatter prerequisite](docs/11-delivery.md#m4-formatter-prerequisite)

### CI actions

The Foundation workflow references three official MIT-licensed GitHub Actions by commit. These are CI tooling outside the npm dependency graph and development SBOM. The reviewed versions and hashes are recorded in the CI decision. [ADR-015](docs/16-decisions.md#adr-015--foundation-ci-and-supply-chain-verification)

## Planned assets and dependencies

The existing design prototype uses system fallback fonts. The project currently bundles no third-party runtime libraries or font files. Update the inventory with final versions, copyright texts, license files and upstream URLs before distributing software.

| Asset/dependency | Proposed version | License status | Required action |
|---|---|---|---|
| Medeo Sans / Mono | 1.1.0 | OFL-1.1 verified upstream | Obtain original WOFF2 and copy upstream OFL.txt and credits; retain separately from software license |
| React / Vite / Fastify | TBD | Audit exact versions and transitives | Record SPDX, source, notices and distributions |
| Ajv / Zod / YAML parser / test tools | TBD | Audit exact versions and transitives | Record SPDX, source, notices and distributions |
| Icons | Original or vetted Lucide | Audit chosen assets | Preserve required license text |

Source: https://github.com/DNFDEVS/medeo-font/blob/main/OFL.txt. Do not ship fonts under Apache-2.0. No copied competitor code in this package.

# Third-party notices

## Development tools

| Tool | Version | SPDX license | Upstream | Installed license and notices | Review |
|---|---|---|---|---|---|
| TypeScript | 6.0.3 | Apache-2.0 | [Microsoft TypeScript](https://github.com/microsoft/TypeScript/tree/v6.0.3) | `node_modules/typescript/LICENSE.txt` and `node_modules/typescript/ThirdPartyNoticeText.txt` | Reviewed, direct development, no npm dependencies |
| ESLint | 10.16.0 | MIT | [ESLint](https://github.com/eslint/eslint) | `node_modules/eslint/LICENSE` | Reviewed, direct development |
| @eslint/js | 10.0.1 | MIT | [ESLint JavaScript configs](https://github.com/eslint/eslint/tree/main/packages/js) | `node_modules/@eslint/js/LICENSE` | Reviewed, direct development |
| typescript-eslint | 8.74.0 | MIT | [typescript-eslint](https://github.com/typescript-eslint/typescript-eslint) | `node_modules/typescript-eslint/LICENSE` | Reviewed, direct development |
| globals | 17.15.0 | MIT | [globals](https://github.com/sindresorhus/globals) | `node_modules/globals/license` | Reviewed, direct development |
| @stylistic/eslint-plugin | 6.0.1 | MIT | [ESLint Stylistic v6.0.1](https://github.com/eslint-stylistic/eslint-stylistic/tree/v6.0.1) | `node_modules/@stylistic/eslint-plugin/LICENSE` and the bundled notices below | Direct development, formatter only |

TypeScript is a root development dependency. The model's runtime output imports no compiler code. The installed third-party notice includes attributions and terms for DefinitelyTyped, Unicode and WebGL material. Preserve the upstream license and notices with any future redistribution of the compiler.

The lockfile resolves TypeScript to the [npm distribution](https://registry.npmjs.org/typescript/-/typescript-6.0.3.tgz) with integrity `sha512-y2TvuxSZPDyQakkFRPZHKFm+KKVqIisdg9/CZwm9ftvKXLP8NRWj38/ODjNbr43SsoXqNuAisEf1GdCxqWcdBw==`.

### Development dependency graph

The development roots reach 100 external distributions, including six direct and 94 transitive development distributions. License declarations for those 100 are MIT (73), Apache-2.0 (13), BSD-2-Clause (6), ISC (5), BSD-3-Clause (1) and BlueOak-1.0.0 (2). The full installed graph contains 104 distinct external distributions. Five are runtime-reachable, including one shared with development.

ESLint 10.16.0 requires `ajv@^6.14.0` and resolves Ajv 6.15.0. The installed MIT text is at `node_modules/ajv/LICENSE`. The two exact maintainer-approved BlueOak-1.0.0 exceptions are `minimatch@11.0.10` and `@isaacs/nonrecursive-glob-match@1.1.0`. ESLint, `@eslint/config-array` and `@typescript-eslint/typescript-estree` use minimatch, which depends on the glob matcher. Both official archives contain matching `LICENSE.md` texts and match the lockfile SHA-512 digests. Preserve the license text or link as required for redistribution. [Ajv upstream](https://github.com/ajv-validator/ajv) · [Blue Oak Model License 1.0.0](https://blueoakcouncil.org/license/1.0.0)

To reproduce the inventory, enumerate external `packages` entries in `package-lock.json`, excluding links. For each exact package version, compare the entry with `npm view <package>@<version> engines license dist.integrity dist.tarball dependencies optionalDependencies peerDependencies peerDependenciesMeta scripts --json` on the official npm registry. Check installed manifests and licenses with `npm ls --all` and the lockfile paths. For distributions without a separate license file, inspect readme, source headers and the upstream license. `esrecurse`, `imurmurhash` and `natural-compare` identify their terms in the installed readme or source. `@humanfs/types` declares Apache-2.0 in the installed readme and manifest.

Use `npm explain ajv` and `npm explain @isaacs/nonrecursive-glob-match` to verify the dependency paths. Compare package engine ranges against the project's stable Node.js range and record missing declarations separately. Inspect bundled notices in addition to the npm tree. Review advisories for both resolved and bundled versions. Audit results describe known advisories for the queried inventory at the time of review.

### Storage Node declarations

| Distribution | Version | License file | Copyright |
|---|---|---|---|
| [@types/node](https://registry.npmjs.org/@types%2fnode/22.20.7) | 22.20.7 | `node_modules/@types/node/LICENSE` (MIT) | Microsoft Corporation |
| [undici-types](https://registry.npmjs.org/undici-types/6.21.0) | 6.21.0 | `node_modules/undici-types/LICENSE` (MIT) | Matteo Collina and Undici contributors |

Storage declares the exact `@types/node` dev dependency. Its only child, `undici-types`, resolves from `~6.21.0` to 6.21.0. Both archive SHA-512 digests matched the registry and lockfile. The archives contain declarations and package metadata with notices. They have no lifecycle scripts or runtime code. Preserve their license and copyright notices in any redistribution. Strict TypeScript 6.0.3 and the isolated audit passed before approval was applied. Node platform APIs are verified separately on the supported runtime.

### Deferred Prettier candidate

Prettier 3.10.1 was reviewed as a candidate and left out of the project installation. It is MIT and declares Node.js `>=14`. Its distribution contains `LICENSE` and `THIRD-PARTY-NOTICES.md`. The latter lists `minimatch@11.0.6` and `@isaacs/nonrecursive-glob-match@1.1.0` under BlueOak-1.0.0 and includes their license texts. The bundled minimatch version falls outside the existing exception for 11.0.10. The maintainer deferred dedicated formatter selection and integration to M0.07.

The separate advisory check of the candidate's bundled inventory found two version matches. KaTeX 0.16.47 falls in the low-severity GHSA-238p-pmpm-9mq7 range, fixed in 0.18.2. `postcss-selector-parser@2.2.3` falls in the moderate-severity GHSA-rj75-hqrm-r3gf range, fixed on the older supported branch in 6.1.5. Applicability and exploitability depend on how the formatter uses the component, whether the affected code is reachable and which inputs it receives. The candidate review established version matches and left those workflow questions untested. `npm audit` checks the npm graph and can miss embedded components. M0.07 will review candidate distributions and their bundled license and advisory evidence. [KaTeX advisory](https://github.com/advisories/GHSA-238p-pmpm-9mq7) · [PostCSS selector parser advisory](https://github.com/advisories/GHSA-rj75-hqrm-r3gf) · [Prettier release](https://github.com/prettier/prettier/releases/tag/3.10.1)

### M0.07a formatter review

On 2026-12-01, the npm registry still identified Prettier 3.10.1 as the latest stable release. Its verified npm archive contains MIT terms, a bundled-component notice and no declared install hooks or native addons. It supports JS, TS, JSON and JSX/TSX, with a read-only `--check` mode and published configuration options. The notice lists the bundled TypeScript 6.0.3 parser. OSV queries for its 246 versioned notice entries reproduced the two historical version matches and found three additional matches for bundled `minimatch@11.0.6`. The current project's approved exception covers minimatch 11.0.10. The candidate review established version matches and left reachability and cross-platform behavior untested. [Registry metadata](https://registry.npmjs.org/prettier/3.10.1) · [Prettier CLI](https://prettier.io/docs/cli) · [OSV API](https://google.github.io/osv.dev/api/) · [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) · [GHSA-cf2h-pxjq-68xw](https://github.com/advisories/GHSA-cf2h-pxjq-68xw) · [GHSA-hqmv-qgp3-jx75](https://github.com/advisories/GHSA-hqmv-qgp3-jx75)

The verified `@stylistic/eslint-plugin@6.0.1` archive uses MIT, supports Node.js 22 from 22.13.0 and declares an ESLint 10 peer range. Its five runtime package requirements can use versions already resolved in the development graph. The optional Oxlint peer is unnecessary with ESLint. The archive has no install hooks or native addon. Its `dist/vendor.js` includes code from `@typescript-eslint/utils@8.72.2` and `escape-string-regexp@5.0.0`, also MIT. The archive has a project license file. Separate bundled-component terms and attribution require follow-up before approval. The targeted OSV query found no matches for the plugin and the two identified bundled versions. ESLint Stylistic can lint JS, TS and JSX/TSX and provide a read-only lint check with the existing parser. Using it for JSON requires additional reviewed tooling. TypeScript 6 rule behavior, compatibility with existing lint rules and a deterministic cross-platform formatting pass remain unverified. [Registry metadata](https://registry.npmjs.org/@stylistic%2Feslint-plugin/6.0.1) · [Stylistic documentation](https://eslint.style/guide/getting-started) · [Bundling configuration](https://github.com/eslint-stylistic/eslint-stylistic/blob/v6.0.1/packages/eslint-plugin/tsdown.config.ts)

M0.07a proposed retaining ESLint, EditorConfig and Git text conventions through M3. The maintainer approved that scope in M0.07b and moved the seven historical formatting criteria to the beginning of M4. The maintainer selected ESLint Stylistic 6.0.1 for M4. [M4 formatter prerequisite](docs/11-delivery.md#m4-formatter-prerequisite)

### ESLint Stylistic 6.0.1 bundled MIT notices

The archive manifest's `inlinedDependencies` and `dist/vendor.js` both identify `@typescript-eslint/utils@8.72.2` and `escape-string-regexp@5.0.0`. OSV returned no matches for the formatter and the two exact bundled versions. Retain the formatter's installed MIT text and the following upstream notices with any copy of the bundled distribution. [@typescript-eslint/utils archive](https://registry.npmjs.org/@typescript-eslint/utils/-/utils-8.72.2.tgz) · [escape-string-regexp archive](https://registry.npmjs.org/escape-string-regexp/-/escape-string-regexp-5.0.0.tgz)

```text
MIT License

@typescript-eslint/utils@8.72.2
Copyright (c) 2019 typescript-eslint and other contributors

escape-string-regexp@5.0.0
Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (https://sindresorhus.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### CI actions

The Foundation workflow references three official MIT-licensed GitHub Actions by commit. These are CI tooling outside the npm dependency graph and development SBOM. The reviewed versions and hashes are recorded in the CI decision. [ADR-015](docs/16-decisions.md#adr-015--foundation-ci-and-supply-chain-verification)

## Application runtime

| Distribution | Version | License | Installed notice |
|---|---|---|---|
| [Ajv](https://github.com/ajv-validator/ajv/releases/tag/v8.20.0) | 8.20.0 | MIT | `packages/validation/node_modules/ajv/LICENSE`. Copyright 2015–2021 Evgeny Poberezkin. See embedded notices below. |
| [fast-deep-equal](https://registry.npmjs.org/fast-deep-equal/3.1.3) | 3.1.3 | MIT | `node_modules/fast-deep-equal/LICENSE`. Copyright 2017 Evgeny Poberezkin. |
| [fast-uri](https://registry.npmjs.org/fast-uri/3.1.9) | 3.1.9 | BSD-3-Clause | `node_modules/fast-uri/LICENSE`. Copyright 2011–2021 Gary Court and 2021–present The Fastify team. |
| [json-schema-traverse](https://registry.npmjs.org/json-schema-traverse/1.0.0) | 1.0.0 | MIT | `packages/validation/node_modules/json-schema-traverse/LICENSE`. Copyright 2017 Evgeny Poberezkin. |
| [require-from-string](https://registry.npmjs.org/require-from-string/2.0.2) | 2.0.2 | MIT | `node_modules/require-from-string/license`. Copyright Vsevolod Strukchinsky. |

Validation directly requires Ajv 8.20.0. The four other distributions are its declared npm dependencies. `fast-deep-equal` is shared with the development graph. `require-from-string` is part of the installed runtime dependency closure and is reached by Ajv's standalone helper, outside the selected 2020 validator entry point. The model has no external runtime dependencies. Retain the component license and copyright notices in source and packaged distributions as required. The exact tarballs matched the registry SHA-512 digests and the root lockfile. The approved graph uses fast-uri 3.1.9. The publication probe that reported 3.1.5 resolved outside its isolated installation. [Registry metadata](https://registry.npmjs.org/ajv/8.20.0) · [Dependency evidence correction](docs/17-validation.md#historical-runtime-resolution-evidence)

The full fast-uri archive includes a private ISC-declared benchmark manifest, benchmark sources and tests beyond its runtime code. Benchmark dependencies are uninstalled and outside the application graph. `test/uri-js.test.js` retains Gary Court's original 2011 BSD-2-Clause-style notice in the source header. Retain that header and reproduce its notice, conditions and disclaimer in accompanying distribution materials if redistributing the test in binary form. Preserve the benchmark manifest and applicable notices if redistributing the full archive. [fast-uri origin and license](https://github.com/fastify/fast-uri/tree/0def70338a0fa2f12a10c83ae8eafc2139ae9a07)

### Ajv 8.20.0 embedded JSON Schema meta-schemas

The archive contains 17 upstream meta-schema JSON files, with parallel copies under `dist/refs/` and `lib/refs/`. Compare parsed JSON against the indicated historical snapshots. The values match for every file. Whitespace and property order can differ.

| Relative paths under each refs directory | Matching JSON Schema specification revision |
|---|---|
| `json-schema-draft-06.json` | [Draft 06 post-tag examples correction, aa20f0b](https://github.com/json-schema-org/json-schema-spec/blob/aa20f0b772e30a73244f7b20341074d01b054d33/schema.json) |
| `json-schema-draft-07.json` | [Draft 07 release, 1afc34b](https://github.com/json-schema-org/json-schema-spec/blob/1afc34b65ead445ff363cfc870a28de0ca56e20f/schema.json) |
| `json-schema-2019-09/schema.json` and `meta/{content,format,meta-data,validation}.json` under that dialect | [Draft 2019-09 core tag, 38e1606](https://github.com/json-schema-org/json-schema-spec/tree/38e1606d71ee848c6cf0490c3457681220c01663) |
| `json-schema-2019-09/meta/applicator.json` | [Applicator revision, e28aeec](https://github.com/json-schema-org/json-schema-spec/blob/e28aeec3946eb436a2d095517f25d39e1a0e78e5/meta/applicator.json) |
| `json-schema-2019-09/meta/core.json` | [Core revision, 8a6c590](https://github.com/json-schema-org/json-schema-spec/blob/8a6c59017791b90253873dedce9d878087f4f49a/meta/core.json) |
| `json-schema-2020-12/schema.json` and `meta/{applicator,content,core,format-annotation,meta-data,unevaluated,validation}.json` under that dialect | [Draft 2020-12 core tag, 0e08f03](https://github.com/json-schema-org/json-schema-spec/tree/0e08f03573753bebe2841023dd6fcc822490ea07) |

The historical README in each matching snapshot declares that repository source material is under AFL or BSD. The upstream July 2022 clarification specifies BSD-3-Clause or AFL-3.0 for historical contributions and documents the OpenJS Foundation counsel recommendation. We select BSD-3-Clause for these files. Today's served schemas differ in vocabulary declarations and Draft 06/07 details. The matching historical copies establish provenance. Keep this BSD notice with redistributed source or reproduce it in binary distribution materials. It does not permit endorsement. Ajv's `data.json`, `json-schema-secure.json`, compiled dialect loaders and JTD implementation are covered by Ajv's retained MIT notice. These embedded artifacts do not have their own npm SBOM component. [Upstream clarification](https://github.com/json-schema-org/json-schema-spec/commit/51326f80900357fe3069beb4f5f575db24c1b9a7) · [OpenJS attribution discussion](https://github.com/json-schema-org/json-schema-spec/issues/1160#issuecomment-1123583441) · [Published Ajv source refs](https://github.com/ajv-validator/ajv/tree/0fba0b8e649909613cfce0999b149cd08f4a4987/lib/refs)

```text
Copyright (c) 2022 JSON Schema Specification Authors

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

1. Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED
TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### Control Server runtime

Fastify 5.12.8 is a direct dependency of the private Control Server workspace. Its MIT text at `node_modules/fastify/LICENSE` carries copyright © 2016–present The Fastify team. Keep the resolved transitive licenses with the installed dependency distributions. `abstract-logging@2.0.1` declares MIT in its manifest and refers to author James Sumners's MIT copyright and terms from its installed `Readme.md`. [Fastify v5.12.8](https://github.com/fastify/fastify/tree/v5.12.8) · [abstract-logging revision](https://github.com/jsumners/abstract-logging/tree/80dfaef91ee87008f4ed2b6e78921d383bccd406) · [Author license](https://jsumners.mit-license.org/) · [Reviewed installed graph](docs/24-m41-dependency-review.md#installed-graph)

## Planned assets and dependencies

The existing design prototype uses system fallback fonts. Update the inventory with final versions, copyright texts, license files and upstream URLs before distributing software.

| Asset/dependency | Proposed version | License status | Required action |
|---|---|---|---|
| Medeo Sans / Mono | 1.1.0 | OFL-1.1 verified upstream | Obtain original WOFF2 and copy upstream OFL.txt and credits; retain separately from software license |
| React / React DOM / Vite | 19.3.1 / 19.3.1 / 8.4.1 | MIT root packages | Resolve Vite's native dependency gates and preserve exact browser artifact notices |
| Playwright Core | 1.65.2 | Apache-2.0 with bundled component sidecars | Test-only. Retain the distribution notices and sidecars with the development tool. |
| Google Chrome for Testing Headless Shell | 159.0.8154.6, Playwright revision 1255 | Chromium BSD terms and bundled licenses | Test-only. The vendor archives carry `ABOUT` (Google LLC and Chromium attribution) and `LICENSE.headless_shell` (Chromium Authors and bundled notices). Preserve both with any copy of the binary. |
| Contract validator / YAML parser / test tools | TBD | Audit exact versions and transitives | Record SPDX, source, notices and distributions |
| Icons | Original or vetted Lucide | Audit chosen assets | Preserve required license text |

The maintainer approved the Lightning CSS 1.33.0 build-time exception and the bundled Playwright `minimatch@10.2.5` exception. The Cargo component findings, Playwright advisory ranges and residual risks are recorded in the [M4.1 dependency review](docs/24-m41-dependency-review.md).

The maintainer approved MPL-2.0 exceptions for `cssparser@0.37.0`, `cssparser-color@0.5.0` and `cssparser-macros@0.7.0` inside the Lightning CSS 1.33.0 build dependency only. The archives retain their upstream source headers and share the preserved license text. The exact revision, manifest attribution and executable-form conditions are in the [Servo exception table](docs/24-m41-dependency-review.md#exact-servo-exceptions-for-review). [Preserved MPL text](docs/licenses/servo-MPL-2.0.txt) · [Native graph follow-up](docs/24-m41-dependency-review.md#rolldown-and-oxc-follow-up)

## Studio browser distribution

The Vite-generated `third-party-licenses.txt` accompanies the CLI's frontend assets and opens in a separate local browser tab. It retains the full MIT terms and copyright © Meta Platforms, Inc. and affiliates for React 19.3.1, React DOM 19.3.1 and Scheduler 0.28.0. The archive license texts are `node_modules/react/LICENSE`, `node_modules/react-dom/LICENSE` and `node_modules/scheduler/LICENSE`. The Vite and Rolldown build notices and Playwright Core package sidecars remain in their development/test distributions. Playwright's separate browser preparation can also provision FFmpeg revision 1013 (the Windows archive includes `COPYING.LGPLv2.1`) and Winldd revision 1007 on Windows. The application runtime and screenshots contain no test binaries. [React 19.3.1 source](https://github.com/facebook/react/tree/v19.3.1) · [Browser provenance and notices](docs/24-m41-dependency-review.md#chrome-headless-shell-provenance-and-risk)

Source: https://github.com/DNFDEVS/medeo-font/blob/main/OFL.txt. Do not ship fonts under Apache-2.0. No copied competitor code in this package.

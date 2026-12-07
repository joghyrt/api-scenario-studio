# M6.1a — Hosted action supply-chain evidence

Observed 2026-12-07 at the three existing SHA pins. These matches concern hosted source verification and evidence upload. The actions and their Node 24 runtime are absent from the proposed release artifact. Preserve the current pins pending maintainer review of any exact upgrades. [Hosted action disposition](27-m61a-release-qualification.md#release-build-and-test-dependencies)

| Action | Exact source-lock evidence and compiled distribution |
|---|---|
| checkout 7.0.1 | 24 external production-lock distributions. Shipped main and post entry use the same bundle, with Undici code markers. [Source lock](https://github.com/actions/checkout/blob/3d3c42e5aac5ba805825da76410c181273ba90b1/package-lock.json) · [Entry point](https://github.com/actions/checkout/blob/3d3c42e5aac5ba805825da76410c181273ba90b1/action.yml) |
| setup-node 7.1.0 | 59 external production-lock distributions. Main and post bundles have Undici, XML, TOML and glob code markers. [Source lock](https://github.com/actions/setup-node/blob/949feb2413d6458794dcd2491c4babbbce0c15c1/package-lock.json) · [Entry points](https://github.com/actions/setup-node/blob/949feb2413d6458794dcd2491c4babbbce0c15c1/action.yml) |
| upload-artifact 7.0.2 | 141 external production-lock distributions. The upload bundle contains Undici, XML and glob markers. The exact inclusion and use of individual transitive functions still needs review. [Source lock](https://github.com/actions/upload-artifact/blob/cf430e030ddbb5b0abf93d22962f4752f3646cd9/package-lock.json) · [Entry point](https://github.com/actions/upload-artifact/blob/cf430e030ddbb5b0abf93d22962f4752f3646cd9/action.yml) |

| Boundary | Applicability and residual risk |
|---|---|
| Undici HTTP, TLS and encodings | Bundles contain transport code. Git on the runner normally fetches checkout, with a JavaScript archive fallback when Git is unavailable. setup-node may download trusted Node binaries, and upload-artifact talks to the hosted service and blob endpoint. Trust TLS policy, vendor endpoints and clean hosted runner settings. Avoid caller-controlled mirrors and proxies. Specific Agent TLS-option paths and interceptors still need bundled call-site review. Require an upstream action bundle fixed for each reachable HTTP/TLS finding. The 6.x fixes in the reviewed set extend through 6.29.1. |
| Undici WebSocket, EventSource, cookies and upgrade options | The maintained workflows do not request these interfaces, set cookie policy on caller input or accept caller-defined transport options. Version and code inclusion remain evidence for requalification if the workflow expands. |
| XML parser and builder | Bundled dependencies handle XML through service SDK paths and may parse service responses. The workflow supplies no caller-selected XML source or endpoint. Review actual SDK operations, fixed parser and builder versions and any remaining trusted remote response exposure before using these pins for release qualification. |
| TOML | setup-node has code for toolchain metadata/discovery. The maintained invocation explicitly uses the tracked Node version file and disables package-manager caching. Caller-controlled TOML parsing was not established. Qualify an upstream fixed bundle or explicitly approve the retained narrow path. |
| Glob, minimatch and brace expansion | upload-artifact processes repository files under the fixed workflow allowlist. setup-node's caching features are disabled. Keep paths fixed and uploads limited to synthetic screenshots and the development SBOM. The bundle retains pattern and filesystem risk. Use a reviewed patched upstream bundle before authorizing different inputs or candidate transfer. |
| cross-spawn and lodash | The upload is hosted on Linux with fixed arguments. No Windows invocation or caller-controlled Lodash template/import structure or property traversal was established. The exact lock matches still require scope review on upgrades. |

The source locks and module markers do not identify all shipped call paths. Empty action-repository advisory feeds do not clear bundled-version matches. Preserve read-only pull-request verification, no persisted credentials, pinned configs and finite retention. Review the upstream release provenance and exact bundled dependencies before changing any action SHA. For release builds, obtain explicit maintainer approval for any remaining trusted-source, registry, hosted network or artifact handling risks.

| Distribution | Matched versions by action | Affected range(s) | Advisory |
|---|---|---|---|
| `brace-expansion` | upload-artifact `1.1.12`, `2.0.2`, `5.0.3` | `>=3.0.0 <5.0.7`, `<1.1.16`, `>=2.0.0 <2.1.2` | CVE-2026-13149 · [GHSA-3jxr-9vmj-r5cp](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp) |
| `brace-expansion` | upload-artifact `1.1.12`, `2.0.2`, `5.0.3` | `>=4.0.0 <5.0.10`, `>=3.0.0 <3.0.7`, `>=2.0.0 <2.1.5`, `<1.1.19` | CVE-2026-102276 · [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p) |
| `brace-expansion` | upload-artifact `1.1.12`, `2.0.2`, `5.0.3` | `>=4.0.0 <5.0.5`, `>=3.0.0 <3.0.2`, `>=2.0.0 <2.0.3`, `<1.1.13` | CVE-2026-33750 · [GHSA-f886-m6hf-6m8v](https://github.com/advisories/GHSA-f886-m6hf-6m8v) |
| `brace-expansion` | upload-artifact `5.0.3` | `>=5.0.0 <5.0.6` | CVE-2026-45149 · [GHSA-jxxr-4gwj-5jf2](https://github.com/advisories/GHSA-jxxr-4gwj-5jf2) |
| `brace-expansion` | upload-artifact `1.1.12`, `2.0.2`, `5.0.3` | `>=4.0.0 <5.0.8`, `>=3.0.0 <3.0.3`, `>=2.0.0 <2.1.3`, `<1.1.17` | CVE-2026-14257 · [GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg) |
| `brace-expansion` | upload-artifact `1.1.12`, `2.0.2`, `5.0.3` | `>=4.0.0 <5.0.12`, `>=3.0.0 <3.0.9`, `>=2.0.0 <2.1.7`, `<1.1.21` | CVE-2026-102277 · [GHSA-q2hr-2g5m-vwhr](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) |
| `brace-expansion` | upload-artifact `1.1.12`, `2.0.2`, `5.0.3` | `>=4.0.0 <5.0.11`, `>=3.0.0 <3.0.8`, `>=2.0.0 <2.1.6`, `<1.1.20` | CVE-2026-102278 · [GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7) |
| `brace-expansion` | upload-artifact `1.1.12`, `2.0.2`, `5.0.3` | `<1.1.18`, `>=2.0.0 <2.1.4`, `>=3.0.0 <3.0.6`, `>=4.0.0 <5.0.9` | CVE-2026-69152 · [GHSA-rgw5-rvv9-x895](https://github.com/advisories/GHSA-rgw5-rvv9-x895) |
| `cross-spawn` | upload-artifact `7.0.6` | `>=7.0.0 <7.1.0`, `<6.0.7` | CVE-2026-137199 · [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) |
| `cross-spawn` | upload-artifact `7.0.6` | `>=7.0.4 <7.1.0`, `>=6.0.6 <6.0.7` | CVE-2026-137198 · [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) |
| `cross-spawn` | upload-artifact `7.0.6` | `>=7.0.0 <7.1.1`, `<6.0.8` | CVE-2026-137197 · [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) |
| `fast-xml-builder` | upload-artifact `1.0.0` | `<1.1.7` | CVE-2026-44665 · [GHSA-5wm8-gmm8-39j9](https://github.com/advisories/GHSA-5wm8-gmm8-39j9) |
| `fast-xml-parser` | setup-node `5.7.2`<br>upload-artifact `5.4.1` | `<5.12.0` | CVE-2026-126066 · [GHSA-474x-hrwr-fgx4](https://github.com/advisories/GHSA-474x-hrwr-fgx4) |
| `fast-xml-parser` | setup-node `5.7.2`<br>upload-artifact `5.4.1` | `<5.12.1` | CVE-2026-141469 · [GHSA-7cfw-w2rf-f3jc](https://github.com/advisories/GHSA-7cfw-w2rf-f3jc) |
| `fast-xml-parser` | upload-artifact `5.4.1` | `>=5.0.0 <5.5.6`, `>=4.0.0-beta.3 <4.5.5` | CVE-2026-33036 · [GHSA-8gc5-j5rx-235r](https://github.com/advisories/GHSA-8gc5-j5rx-235r) |
| `fast-xml-parser` | upload-artifact `5.4.1` | `>=5.0.0 <5.7.0`, `<4.5.7` | CVE-2026-41650 · [GHSA-gh4j-gqv2-49f6](https://github.com/advisories/GHSA-gh4j-gqv2-49f6) |
| `fast-xml-parser` | upload-artifact `5.4.1` | `>=4.0.0-beta.3 <4.5.5`, `>=5.0.0 <5.5.7` | CVE-2026-33349 · [GHSA-jp2q-39xq-3w4g](https://github.com/advisories/GHSA-jp2q-39xq-3w4g) |
| `glob` | upload-artifact `10.5.0` | `>=14.0.0 <14.0.2`, `>=9.0.0 <13.0.7` | CVE-2026-118773 · [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) |
| `glob` | upload-artifact `10.5.0` | `<14.0.6` | CVE-2026-144291 · [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) |
| `lodash` | upload-artifact `4.17.23` | `>=4.17.23 <4.18.1` | CVE-2026-2950 · [GHSA-f23m-r3pf-42rh](https://github.com/advisories/GHSA-f23m-r3pf-42rh) |
| `lodash` | upload-artifact `4.17.23` | `>=4.0.0 <4.18.0` | CVE-2026-4800 · [GHSA-r5fr-rjxr-66jc](https://github.com/advisories/GHSA-r5fr-rjxr-66jc) |
| `minimatch` | setup-node `10.2.6`<br>upload-artifact `10.2.4`, `9.0.8` | `>=7.4.0 <11.0.8` | CVE-2026-140006 · [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) |
| `minimatch` | setup-node `10.2.6`<br>upload-artifact `10.2.4`, `9.0.8` | `>=7.0.0 <11.0.1` | CVE-2026-118764 · [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) |
| `smol-toml` | setup-node `1.7.1` | `<1.9.0` |  · [GHSA-r4xh-jqrq-34v2](https://github.com/advisories/GHSA-r4xh-jqrq-34v2) |
| `undici` | checkout `6.27.0`<br>setup-node `6.29.0`<br>upload-artifact `6.23.0` | `>=4.0.0 <6.29.1`, `>=7.0.0 <7.30.1`, `>=8.0.0 <8.12.2` | CVE-2026-109383 · [GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx) |
| `undici` | upload-artifact `6.23.0` | `<6.24.0`, `>=7.0.0 <7.24.0` | CVE-2026-1525 · [GHSA-2mjp-6q6p-2qxm](https://github.com/advisories/GHSA-2mjp-6q6p-2qxm) |
| `undici` | upload-artifact `6.23.0` | `<6.27.0`, `>=7.0.0 <7.28.0`, `>=8.0.0 <8.5.0` | CVE-2026-6733 · [GHSA-35p6-xmwp-9g52](https://github.com/advisories/GHSA-35p6-xmwp-9g52) |
| `undici` | checkout `6.27.0` | `>=6.25.0 <6.28.1`, `>=7.28.0 <7.29.1`, `>=8.1.0 <8.10.2` | CVE-2026-85024 · [GHSA-3wwx-pv8p-q78v](https://github.com/advisories/GHSA-3wwx-pv8p-q78v) |
| `undici` | upload-artifact `6.23.0` | `<6.24.0`, `>=7.0.0 <7.24.0` | CVE-2026-1527 · [GHSA-4992-7rv2-5pvq](https://github.com/advisories/GHSA-4992-7rv2-5pvq) |
| `undici` | checkout `6.27.0`<br>setup-node `6.29.0`<br>upload-artifact `6.23.0` | `>=6.5.0 <6.29.1`, `>=7.0.0 <7.30.1`, `>=8.0.0 <8.12.2` | CVE-2026-109924 · [GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685) |
| `undici` | checkout `6.27.0`<br>upload-artifact `6.23.0` | `<6.28.0`, `>=7.0.0 <7.29.0`, `>=8.0.0 <8.9.0` | CVE-2026-16728 · [GHSA-8xcm-r25x-g524](https://github.com/advisories/GHSA-8xcm-r25x-g524) |
| `undici` | checkout `6.27.0`<br>setup-node `6.29.0`<br>upload-artifact `6.23.0` | `>=5.15.0 <6.29.1`, `>=7.0.0 <7.30.1`, `>=8.0.0 <8.12.2` | CVE-2026-109932 · [GHSA-9fm3-97px-rjf6](https://github.com/advisories/GHSA-9fm3-97px-rjf6) |
| `undici` | upload-artifact `6.23.0` | `>=6.0.0 <6.24.0`, `>=7.0.0 <7.24.0` | CVE-2026-1528 · [GHSA-f269-vfmq-vjvj](https://github.com/advisories/GHSA-f269-vfmq-vjvj) |
| `undici` | upload-artifact `6.23.0` | `<6.27.0`, `>=7.0.0 <7.28.0`, `>=8.0.0 <8.5.0` | CVE-2026-11525 · [GHSA-g8m3-5g58-fq7m](https://github.com/advisories/GHSA-g8m3-5g58-fq7m) |
| `undici` | checkout `6.27.0`<br>upload-artifact `6.23.0` | `<6.28.0`, `>=7.0.0 <7.29.0`, `>=8.0.0 <8.9.0` | CVE-2026-15157 · [GHSA-m8rv-5g2x-5cg5](https://github.com/advisories/GHSA-m8rv-5g2x-5cg5) |
| `undici` | upload-artifact `6.23.0` | `<6.27.0`, `>=7.0.0 <7.28.0`, `>=8.0.0 <8.5.0` | CVE-2026-9679 · [GHSA-p88m-4jfj-68fv](https://github.com/advisories/GHSA-p88m-4jfj-68fv) |
| `undici` | checkout `6.27.0`<br>setup-node `6.29.0`<br>upload-artifact `6.23.0` | `>=4.2.1 <6.29.1`, `>=7.0.0 <7.30.1`, `>=8.0.0 <8.12.2` | CVE-2026-87018 · [GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm) |
| `undici` | checkout `6.27.0`<br>upload-artifact `6.23.0` | `<6.28.1`, `>=7.0.0 <7.29.1`, `>=8.0.0 <8.10.2` | CVE-2026-18540 · [GHSA-r53p-7pc4-xj5r](https://github.com/advisories/GHSA-r53p-7pc4-xj5r) |
| `undici` | checkout `6.27.0`<br>upload-artifact `6.23.0` | `>=6.7.0 <6.28.1`, `>=7.0.0 <7.29.1`, `>=8.0.0 <8.10.2` | CVE-2026-19534 · [GHSA-rfgv-xxqx-mfg5](https://github.com/advisories/GHSA-rfgv-xxqx-mfg5) |
| `undici` | checkout `6.27.0`<br>upload-artifact `6.23.0` | `<6.28.0`, `>=7.0.0 <7.29.0`, `>=8.0.0 <8.9.0` | CVE-2026-16729 · [GHSA-v3r7-h72x-cjcm](https://github.com/advisories/GHSA-v3r7-h72x-cjcm) |
| `undici` | upload-artifact `6.23.0` | `<6.24.0`, `>=7.0.0 <7.24.0` | CVE-2026-2229 · [GHSA-v9p9-hfj2-hcw8](https://github.com/advisories/GHSA-v9p9-hfj2-hcw8) |
| `undici` | upload-artifact `6.23.0` | `<6.24.0`, `>=7.0.0 <7.24.0` | CVE-2026-1526 · [GHSA-vrm6-8vpv-qv8q](https://github.com/advisories/GHSA-vrm6-8vpv-qv8q) |
| `undici` | upload-artifact `6.23.0` | `<6.27.0`, `>=7.0.0 <7.28.0`, `>=8.0.0 <8.5.0` | CVE-2026-12151 · [GHSA-vxpw-j846-p89q](https://github.com/advisories/GHSA-vxpw-j846-p89q) |
| `undici` | checkout `6.27.0`<br>setup-node `6.29.0`<br>upload-artifact `6.23.0` | `>=6.23.0 <6.29.1`, `>=7.18.0 <7.30.1`, `>=8.0.0 <8.12.2` | CVE-2026-109869 · [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c) |

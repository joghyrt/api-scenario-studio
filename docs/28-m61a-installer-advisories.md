# M6.1a — npm bundled advisory appendix

Observed 2026-12-07. Exact OSV matches for the official npm 10.9.4, 10.9.9, 10.9.11, 11.21.3 and 12.2.3 archives identified in the [qualification record](27-m61a-release-qualification.md#exact-archive-inventory-and-active-path). Read the exact installation path separately. A version match establishes inventory evidence. Versions after an exclusive upper bound can contain the named fix on that branch. Each primary advisory supplies the full branch detail.

| Boundary | Applicability, controls and remediation |
|---|---|
| Archive | Pacote parses and extracts local archive bytes during package installation, including scripts-disabled and offline flows. Match only a preverified release hash and normalized entry plan. Use fresh unprivileged confinement and independent resource bounds. Link filtering narrows link exposure, and the archive still reaches the parser and extractor. Release requires a fixed reviewed upstream bundle or explicit acceptance of reachable installer risk. |
| Synchronous unpack, archive update and archive member selection | These rows retain the specific function or option boundary. The reviewed reify path calls async extraction with no caller-supplied member list and performs no archive update. Recheck all chosen installer operations, including metadata extraction. Upgrade the upstream bundled library and reassess before expanding operations. |
| Archive, codec support | The archive remains an input. The reviewed release format is gzip and the reviewed Node 22 builds have native zstd support. Keep the approved format fixed and review the exact npm/Node pairing on each platform. |
| Git | Pacote's affected Git-spec path is avoided by a fixed local file argument, an offline clean cache and a production closure with no Git fetches. Update upstream Pacote and requalify any introduced Git input. |
| Pattern and Glob CLI | Pattern helpers may operate on internal paths or dependency metadata. Keep archive contents and names to the trusted contract, use fixed arguments and abstain from user-supplied globs, patch input and glob shell-command mode. Upgrade affected helpers in the upstream bundle. Residual risk persists where internal paths or metadata reach matching. |
| Spawn | The Windows cross-spawn findings require process invocation with the relevant command or argument forms. Keep lifecycle scripts disabled, call the approved CLI directly and avoid caller-controlled scripts or shell arguments. Command shims are invoked by the operator after installation. Review exact spawn call sites and adopt a fixed bundled version before widening invocation. |
| Patch | Local install does not consume caller-supplied diff/patch data. Keep patch and diff tooling outside the install procedure and adopt an upstream fixed bundle. |
| Address | Fixed local paths, no registry traffic and no caller-selected proxies or address allowlist inputs in end-user installation. Development HTTPS and proxy/audit paths require their own operator controls and upstream fixes. Keep HTML formatting paths out of the installation procedure. |
| CSS | npm's bundled selector parser matches do not identify the separately reviewed Vite CSS dependency. Local archive installation does not load caller-supplied CSS into this npm helper. Update the upstream bundle and review new entry points separately. |
| Signature | These matches concern bundled signature verification, outside the fixed ordinary install. Independently authenticate release provenance with approved tooling; an affected npm CLI cannot be the sole verifier. Reassess bundled Sigstore/verifier before authorizing any use. |

No material residual risk is cleared by an ordinary install or an inventory scan. Approval applies to a named installer distribution and workflow after the appropriate three-platform evidence.

| Bundled distribution and matched version(s) | Affected range(s) | Execution boundary | Advisory |
|---|---|---|---|
| `@sigstore/core` `2.0.0` | `<3.2.1` | Signature | CVE-2026-48758 · [GHSA-jfc7-64v2-mr8c](https://github.com/advisories/GHSA-jfc7-64v2-mr8c) |
| `brace-expansion` `2.0.2` | `>=3.0.0 <5.0.7`, `<1.1.16`, `>=2.0.0 <2.1.2` | Pattern | CVE-2026-13149 · [GHSA-3jxr-9vmj-r5cp](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp) |
| `brace-expansion` `2.0.2` | `>=4.0.0 <5.0.10`, `>=3.0.0 <3.0.7`, `>=2.0.0 <2.1.5`, `<1.1.19` | Pattern | CVE-2026-102276 · [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p) |
| `brace-expansion` `2.0.2` | `>=4.0.0 <5.0.5`, `>=3.0.0 <3.0.2`, `>=2.0.0 <2.0.3`, `<1.1.13` | Pattern | CVE-2026-33750 · [GHSA-f886-m6hf-6m8v](https://github.com/advisories/GHSA-f886-m6hf-6m8v) |
| `brace-expansion` `2.0.2` | `>=4.0.0 <5.0.8`, `>=3.0.0 <3.0.3`, `>=2.0.0 <2.1.3`, `<1.1.17` | Pattern | CVE-2026-14257 · [GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg) |
| `brace-expansion` `2.0.2` | `>=4.0.0 <5.0.12`, `>=3.0.0 <3.0.9`, `>=2.0.0 <2.1.7`, `<1.1.21` | Pattern | CVE-2026-102277 · [GHSA-q2hr-2g5m-vwhr](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) |
| `brace-expansion` `2.0.2` | `>=4.0.0 <5.0.11`, `>=3.0.0 <3.0.8`, `>=2.0.0 <2.1.6`, `<1.1.20` | Pattern | CVE-2026-102278 · [GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7) |
| `brace-expansion` `2.0.2` | `<1.1.18`, `>=2.0.0 <2.1.4`, `>=3.0.0 <3.0.6`, `>=4.0.0 <5.0.9` | Pattern | CVE-2026-69152 · [GHSA-rgw5-rvv9-x895](https://github.com/advisories/GHSA-rgw5-rvv9-x895) |
| `cross-spawn` `7.0.6` | `>=7.0.0 <7.1.0`, `<6.0.7` | Spawn | CVE-2026-137199 · [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) |
| `cross-spawn` `7.0.6` | `>=7.0.4 <7.1.0`, `>=6.0.6 <6.0.7` | Spawn | CVE-2026-137198 · [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) |
| `cross-spawn` `7.0.6` | `>=7.0.0 <7.1.1`, `<6.0.8` | Spawn | CVE-2026-137197 · [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) |
| `diff` `5.2.0` | `>=6.0.0 <8.0.3`, `>=5.0.0 <5.2.2`, `>=4.0.0 <4.0.4`, `<3.5.1` | Patch | CVE-2026-24001 · [GHSA-73rr-hh4g-fpgx](https://github.com/advisories/GHSA-73rr-hh4g-fpgx) |
| `glob` `10.4.5`, `10.5.0`, `13.0.6` | `>=14.0.0 <14.0.2`, `>=9.0.0 <13.0.7` | Pattern | CVE-2026-118773 · [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) |
| `glob` `10.4.5` | `>=11.0.0 <11.1.0`, `>=10.2.0 <10.5.0` | Glob CLI | CVE-2025-64756 · [GHSA-5j98-mcp5-4vw2](https://github.com/advisories/GHSA-5j98-mcp5-4vw2) |
| `glob` `10.4.5`, `10.5.0`, `13.0.6` | `<14.0.6` | Pattern | CVE-2026-144291 · [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) |
| `glob` `13.0.6` | `>=13.0.5 <14.0.6` | Pattern | CVE-2026-137196 · [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) |
| `ip-address` `10.1.0`, `9.0.5` | `<10.7.1` | Address | CVE-2026-101911 · [GHSA-h3mg-xc3c-68pw](https://github.com/advisories/GHSA-h3mg-xc3c-68pw) |
| `ip-address` `10.1.0`, `9.0.5` | `<10.7.1` | Address | CVE-2026-101912 · [GHSA-j6r3-76f7-8jcv](https://github.com/advisories/GHSA-j6r3-76f7-8jcv) |
| `ip-address` `10.1.0`, `9.0.5` | `<10.3.1` | Address | CVE-2026-69192 · [GHSA-mwp4-54f8-5fhr](https://github.com/advisories/GHSA-mwp4-54f8-5fhr) |
| `ip-address` `10.1.0`, `9.0.5` | `<10.5.1` | Address | CVE-2026-101913 · [GHSA-rpw4-54j3-4h4q](https://github.com/advisories/GHSA-rpw4-54j3-4h4q) |
| `ip-address` `10.1.0`, `9.0.5` | `<10.7.4` | Address | CVE-2026-111997 · [GHSA-rxp7-6hxx-x8q5](https://github.com/advisories/GHSA-rxp7-6hxx-x8q5) |
| `ip-address` `10.1.0`, `9.0.5` | `<10.1.1` | Address | CVE-2026-42338 · [GHSA-v2v4-37r5-5v8g](https://github.com/advisories/GHSA-v2v4-37r5-5v8g) |
| `minimatch` `9.0.5` | `>=10.0.0 <10.2.3`, `>=9.0.0 <9.0.7`, `>=8.0.0 <8.0.6`, `>=7.0.0 <7.4.8`, `>=6.0.0 <6.2.2`, `>=5.0.0 <5.1.8`, `>=4.0.0 <4.2.5`, `<3.1.4` | Pattern | CVE-2026-27904 · [GHSA-23c5-xmqv-rm74](https://github.com/advisories/GHSA-23c5-xmqv-rm74) |
| `minimatch` `9.0.5` | `>=10.0.0 <10.2.1`, `>=9.0.0 <9.0.6`, `>=8.0.0 <8.0.5`, `>=7.0.0 <7.4.7`, `>=6.0.0 <6.2.1`, `>=5.0.0 <5.1.7`, `>=4.0.0 <4.2.4`, `<3.1.3` | Pattern | CVE-2026-26996 · [GHSA-3ppc-4f35-3m26](https://github.com/advisories/GHSA-3ppc-4f35-3m26) |
| `minimatch` `9.0.5` | `>=10.0.0 <10.2.3`, `>=9.0.0 <9.0.7`, `>=8.0.0 <8.0.6`, `>=7.0.0 <7.4.8`, `>=6.0.0 <6.2.2`, `>=5.0.0 <5.1.8`, `>=4.0.0 <4.2.5`, `<3.1.3` | Pattern | CVE-2026-27903 · [GHSA-7r86-cg39-jmmj](https://github.com/advisories/GHSA-7r86-cg39-jmmj) |
| `minimatch` `10.2.5`, `9.0.5`, `9.0.9` | `>=7.4.0 <11.0.8` | Pattern | CVE-2026-140006 · [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) |
| `minimatch` `10.2.5`, `9.0.5`, `9.0.9` | `>=7.0.0 <11.0.1` | Pattern | CVE-2026-118764 · [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) |
| `pacote` `19.0.1`, `19.0.2`, `19.0.3`, `20.0.0`, `20.0.1` | `>=11.2.7 <21.5.1` | Git | CVE-2026-9496 · [GHSA-w4pp-8pjf-rmxw](https://github.com/advisories/GHSA-w4pp-8pjf-rmxw) |
| `picomatch` `4.0.2`, `4.0.3` | `>=4.0.0 <4.0.4`, `>=3.0.0 <3.0.2`, `<2.3.2` | Pattern | CVE-2026-33672 · [GHSA-3v7f-55p6-f55p](https://github.com/advisories/GHSA-3v7f-55p6-f55p) |
| `picomatch` `4.0.2`, `4.0.3` | `>=4.0.0 <4.0.4`, `>=3.0.0 <3.0.2`, `<2.3.2` | Pattern | CVE-2026-33671 · [GHSA-c2c7-rcm5-vvqj](https://github.com/advisories/GHSA-c2c7-rcm5-vvqj) |
| `postcss-selector-parser` `7.1.0`, `7.1.1` | `>=7.0.0 <7.1.6`, `<6.1.5` | CSS | CVE-2026-104844 · [GHSA-rj75-hqrm-r3gf](https://github.com/advisories/GHSA-rj75-hqrm-r3gf) |
| `postcss-selector-parser` `7.1.0`, `7.1.1` | `>=6.1.0 <6.1.3`, `>=7.1.0 <7.1.3` | CSS | CVE-2026-9358 · [GHSA-w9m9-85wc-3x92](https://github.com/advisories/GHSA-w9m9-85wc-3x92) |
| `sigstore` `3.1.0` | `<4.1.1` | Signature | CVE-2026-48815 · [GHSA-52v5-jr5w-gjxr](https://github.com/advisories/GHSA-52v5-jr5w-gjxr) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.19` | Archive | CVE-2026-59873 · [GHSA-23hp-3jrh-7fpw](https://github.com/advisories/GHSA-23hp-3jrh-7fpw) |
| `tar` `7.5.22` | `>=7.5.22 <8.0.0` | Synchronous unpack | CVE-2026-140252 · [GHSA-25mm-r35j-6hgm](https://github.com/advisories/GHSA-25mm-r35j-6hgm) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140118 · [GHSA-343g-5v7x-x325](https://github.com/advisories/GHSA-343g-5v7x-x325) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.7` | Archive | CVE-2026-24842 · [GHSA-34x7-hfp2-rc4v](https://github.com/advisories/GHSA-34x7-hfp2-rc4v) |
| `tar` `7.5.22` | `>=7.5.5 <8.0.0` | Archive | CVE-2026-140250 · [GHSA-3wwj-8j6r-q339](https://github.com/advisories/GHSA-3wwj-8j6r-q339) |
| `tar` `7.5.22` | `>=7.5.5 <8.0.0` | Archive | CVE-2026-140249 · [GHSA-4pf9-5fpx-xmr6](https://github.com/advisories/GHSA-4pf9-5fpx-xmr6) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140119 · [GHSA-5qxq-cgm8-6j7r](https://github.com/advisories/GHSA-5qxq-cgm8-6j7r) |
| `tar` `7.5.22` | `>=7.5.22 <8.0.0` | Archive | CVE-2026-140248 · [GHSA-6wwr-g865-f46r](https://github.com/advisories/GHSA-6wwr-g865-f46r) |
| `tar` `7.5.22` | `>=7.5.22 <8.0.0` | Archive, codec support | CVE-2026-140241 · [GHSA-72fp-85cc-g945](https://github.com/advisories/GHSA-72fp-85cc-g945) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.2` | Archive | CVE-2026-140240 · [GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.8` | Archive | CVE-2026-26960 · [GHSA-83g3-92jg-28cx](https://github.com/advisories/GHSA-83g3-92jg-28cx) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.3` | Archive | CVE-2026-23745 · [GHSA-8qq5-rm4j-mr97](https://github.com/advisories/GHSA-8qq5-rm4j-mr97) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.18` | Archive update | CVE-2026-59874 · [GHSA-8x88-c5mf-7j5w](https://github.com/advisories/GHSA-8x88-c5mf-7j5w) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140229 · [GHSA-9239-v992-p74f](https://github.com/advisories/GHSA-9239-v992-p74f) |
| `tar` `7.5.22` | `>=7.5.22 <8.0.0` | Archive | CVE-2026-140251 · [GHSA-98v3-7xjr-fg83](https://github.com/advisories/GHSA-98v3-7xjr-fg83) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140231 · [GHSA-9hmx-4f52-v64x](https://github.com/advisories/GHSA-9hmx-4f52-v64x) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.11` | Archive | CVE-2026-31802 · [GHSA-9ppj-qmqm-q256](https://github.com/advisories/GHSA-9ppj-qmqm-q256) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140239 · [GHSA-ffhw-4r4q-5cwv](https://github.com/advisories/GHSA-ffhw-4r4q-5cwv) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140247 · [GHSA-gvrf-jx37-rjv5](https://github.com/advisories/GHSA-gvrf-jx37-rjv5) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.17` | Archive | CVE-2026-59875 · [GHSA-gvwx-54wh-qm9j](https://github.com/advisories/GHSA-gvwx-54wh-qm9j) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140246 · [GHSA-hqgx-p3r3-2cfg](https://github.com/advisories/GHSA-hqgx-p3r3-2cfg) |
| `tar` `7.5.22` | `>=7.5.5 <8.0.0` | Archive | CVE-2026-140245 · [GHSA-jmj2-9c5q-vw73](https://github.com/advisories/GHSA-jmj2-9c5q-vw73) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140244 · [GHSA-mhqm-9wj8-w7r4](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140238 · [GHSA-mpg7-vg3p-wc3m](https://github.com/advisories/GHSA-mpg7-vg3p-wc3m) |
| `tar` `7.4.3`, `7.5.22` | `>=7.0.0 <8.0.0` | Archive | CVE-2026-140237 · [GHSA-p96f-8xj2-g85p](https://github.com/advisories/GHSA-p96f-8xj2-g85p) |
| `tar` `7.4.3`, `7.5.22` | `>=7.0.0 <7.5.24` | Archive | CVE-2026-140242 · [GHSA-ph3c-p786-j4rp](https://github.com/advisories/GHSA-ph3c-p786-j4rp) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.10` | Archive | CVE-2026-29786 · [GHSA-qffp-2rhf-9h96](https://github.com/advisories/GHSA-qffp-2rhf-9h96) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140236 · [GHSA-qv2w-fc3h-pm27](https://github.com/advisories/GHSA-qv2w-fc3h-pm27) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.21` | Archive member selection | CVE-2026-73566 · [GHSA-r292-9mhp-454m](https://github.com/advisories/GHSA-r292-9mhp-454m) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.4` | Archive | CVE-2026-23950 · [GHSA-r6q2-hw4h-h46w](https://github.com/advisories/GHSA-r6q2-hw4h-h46w) |
| `tar` `7.5.22` | `>=7.5.0 <8.0.0` | Archive | CVE-2026-140235 · [GHSA-rgjp-p5j7-w36x](https://github.com/advisories/GHSA-rgjp-p5j7-w36x) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.16` | Archive | CVE-2026-53655 · [GHSA-vmf3-w455-68vh](https://github.com/advisories/GHSA-vmf3-w455-68vh) |
| `tar` `6.2.1`, `7.4.3` | `<7.5.18` | Archive | CVE-2026-59871 · [GHSA-w8wr-v893-vjvp](https://github.com/advisories/GHSA-w8wr-v893-vjvp) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140234 · [GHSA-wpwg-r92p-fjjh](https://github.com/advisories/GHSA-wpwg-r92p-fjjh) |
| `tar` `6.2.1`, `7.4.3`, `7.5.22` | `<8.0.0` | Archive | CVE-2026-140230 · [GHSA-xm6h-2993-3ch9](https://github.com/advisories/GHSA-xm6h-2993-3ch9) |

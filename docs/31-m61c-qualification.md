# M6.1c qualification

## Independent review history

The independent review requested changes on commit `9d6d2de72278e3827f9d9bf0091026ed1c47d56f`, tree `7866070d0fdd583d43a1ef3f2e5755f9ee4056cc`. The committed Windows resource run failed at the fifth concurrent admission because the harness read `code` at the response root. The supplemental diagnostic retry inspected `error.code` and observed HTTP 429 `RUN_CAPACITY` and HTTP 409 `SNAPSHOT_BUSY` for both variants. The original failure and supplemental retry are historical evidence. Final qualification requires the corrected committed harness.

The reviewed Windows archive SHA-256 was `b20fc96e605b6aa767cc1995f4d7ecce50ae5734e2235084e970695772a9bb04`. It contained 2,330 files, 48 external distributions at 57 install paths and 12 generated Windows shims. The compressed and inflated sizes were 1,426,583 and 9,444,864 bytes. The runtime SBOM contained 73 components plus the root and 100 edges. The inventory SHA-256 was `e7c399b3df771d238cdc151ad3ef445c6d5e9362e6565ed3ab8e10fe1d4ccbd8`. The runtime SBOM SHA-256 was `3152cd04f163f9a9a35169180f01002708703abe3dd3d5abc8bf90dc2000581a`. The release manifest also binds the source commit and tree, so its digest changes with source identity independently of archive bytes.

After the resource harness correction, Foundation failed the installed editor's invalid JSON recovery check on all three platforms at `925bf6543717255ba7d947ca6ec714bce0d9ab3f`. The next correction verified recovery at the parser diagnostic, and Foundation passed at `7f7146785148d39f0676e7efdb35304eda461833`. The Windows installer exceeded its 60-second deadline at `ee389428a8d61c3f670373c005d40ea6d7005a73` and again on attempt 1 at the final reviewed head. Its retry passed. The exact installer operation and underlying cause remain unresolved under M61B-R06. [Editor failure](https://github.com/joghyrt/api-scenario-studio/actions/runs/48048614613) · [Editor correction](https://github.com/joghyrt/api-scenario-studio/actions/runs/48049504998) · [Earlier Windows timeout](https://github.com/joghyrt/api-scenario-studio/actions/runs/48050521000/job/147422753807) · [Reviewed Windows timeout](https://github.com/joghyrt/api-scenario-studio/actions/runs/48052162854/job/147428364963)

## Final independent acceptance

The independent decision for PR #23 is **APPROVE WITH CONDITIONS** at head `ca6b34dceb384e52e36822c76ec187e68af174df`, Git tree `2f8ef078697a861368f7d8884a5690066c6522ed`, based on `56b8eec742a557e124f82b44a2cc744bdd8b1f3d`. M61C-R01, M61C-R02, M61C-R03 and M61C-R04 are **closed**. The reviewer accepted the automated installed-product and resource qualification. The reviewed corrections cover the Control error envelope and bounded resource workloads, installed editor keyboard recovery, and Windows process exit and teardown verification. Manual accessibility and console shutdown remain release gates. [PR #23](https://github.com/joghyrt/api-scenario-studio/pull/23)

All five Foundation checks passed on attempt 2. Foundation checked out temporary merge `9e8841383a66b5eab61d9d7ccd55a713b46029a5`, whose tree equals the reviewed head tree. All three installed resource jobs passed on attempt 1 and checked out the exact reviewed head. [Foundation attempt 2](https://github.com/joghyrt/api-scenario-studio/actions/runs/48052162854/attempts/2) · [Resource qualification](https://github.com/joghyrt/api-scenario-studio/actions/runs/48052154481)

| Foundation job | Independently confirmed results |
|---|---|
| Verify (windows-2025) | 534 project tests passed, one platform skip. |
| Verify (ubuntu-24.04) | 533 project tests passed, two platform skips. |
| Verify (macos-15) | 533 project tests passed, two platform skips. |
| Model on Node.js 22.21.0 | 412 compiled cases passed, two platform skips. Six native loader guard cases passed. |
| Dependency audit and development SBOM | Both online npm audits reported zero known findings. The development SBOM contained 175 components and 290 dependency edges. |

Each of the three platform jobs passed 17 guarded Control cases, 12 browser cases and the installed checkout and replay parity journey. The separate reviewed local coverage was 96.22% lines, 89.76% branches and 97.51% functions.

### Installed archive identities

| Profile | Compressed bytes | Inflated bytes | Files | SHA-256 |
|---|---:|---:|---:|---|
| Windows Server 2025 x64 | 1,426,583 | 9,444,864 | 2,330 | `b20fc96e605b6aa767cc1995f4d7ecce50ae5734e2235084e970695772a9bb04` |
| Ubuntu 24.04 x64 and macOS 15 ARM64 | 1,426,587 | 9,444,864 | 2,330 | `f45e5a135e5f9399290b408e6a6c4133c36b0df11f34f492c828749d60057df4` |

The production closure contains five private runtime modules, 48 external distributions at 57 external install paths, four canonical schemas and the existing compiled Studio assets. The runtime SBOM has 73 components plus the root and 100 dependency edges. Ubuntu and macOS reported inventory SHA-256 `f7f0bf7cdfa6b8325ea8b666f65a5e8e1c4a053a2a8a47a704c13f7c4eaf2a18` and runtime SBOM SHA-256 `f581d9f48d56c607a386699b38446644e4e3df74152d5eba432c79fa08d74a97`. The builds and installs were platform-local. Qualification of a transferred canonical Ubuntu archive remains open.

### Installed resource results

All profiles used Node.js 22.21.0, npm 10.9.4, Chromium 159.0.8154.6 and normal OS file caching. The runner job logs retain the raw profile and sample summaries.

| Profile | OS release | CPU | Logical CPUs | Host memory (bytes) | Reported filesystem type | Job |
|---|---|---|---:|---:|---:|---|
| Windows Server 2025 x64 | `10.0.26100` | AMD EPYC 7763 | 4 | 17,174,360,064 | `0` | [Windows](https://github.com/joghyrt/api-scenario-studio/actions/runs/48052154481/job/147428337544) |
| Ubuntu 24.04 x64 | `7.0.0-1020-azure` | AMD EPYC 9V74 | 4 | 16,760,320,000 | `61267` | [Ubuntu](https://github.com/joghyrt/api-scenario-studio/actions/runs/48052154481/job/147428338210) |
| macOS 15 ARM64 | `24.6.0` | Apple M1 (Virtual) | 3 | 7,516,192,768 | `26` | [macOS](https://github.com/joghyrt/api-scenario-studio/actions/runs/48052154481/job/147428337933) |

The maintained checkout listener workload SHA-256 was `905dc57d1da6dc7ad4f1985abb2ecdd1c4a481035d90bd4bed65e7339d5822bf` on Windows and `c19e430adc9259637881d3a29b3c1b6d5a3b950536036c61f647b44f429e9fbb` on Ubuntu and macOS. The concurrent workload SHA-256 values were `35192b916d57a7c91f30cd63fd078324f6abd2bfe4397ae8fd575c8b7cd8fb15` for three steps and `860aea4dadfc99fda172830ec6b5480d3514cd2592d58757b8521f74a90c321c` for 200 steps on each platform.

| Profile | URL p95 (ms) | Authenticated ready p95 (ms) | Navigation p95 (ms) | HTTP transport p95 (ms) | Retained journal p95 (ms) | Requests/sec |
|---|---:|---:|---:|---:|---:|---:|
| Windows | 837 | 2,073 | 401 | 4.11 | 0.58 | 459.9 |
| Ubuntu | 402 | 1,037 | 135 | 4.01 | 0.39 | 765.8 |
| macOS | 750 | 2,377 | 455 | 3.20 | 0.45 | 652.2 |

Each 100-request workload completed with zero errors and zero in-window Node RSS samples. The separate batched memory observation captured all reported traffic-window samples while a batch was outstanding.

| Profile | Batched requests | Window (ms) | Samples | Highest sampled RSS (bytes) | 200-step run samples | Highest sampled 200-step run RSS (bytes) |
|---|---:|---:|---:|---:|---:|---:|
| Windows | 2,336 | 3,001 | 6 | 93,155,328 | 42 | 126,664,704 |
| Ubuntu | 4,000 | 2,119 | 4 | 120,971,264 | 41 | 155,148,288 |
| macOS | 4,000 | 2,238 | 5 | 113,246,208 | 41 | 170,377,216 |

In both scenario variants, each platform admitted four runs, returned HTTP 429 `RUN_CAPACITY` for the fifth, returned HTTP 409 `SNAPSHOT_BUSY` while the retiring snapshot was leased, and published successfully after settlement. The 200-step variant used 8,388,798 fixture bytes and serialized each result to 60,790 bytes. It recorded 201 passing assertions per run and 800 unique step correlations. All eight run-owned listeners closed and refused later connections. Each platform observed 800 client attempts, connections and closures and 800 server accepts and closures. The two intentional 10-second Payments delays account for the roughly 20-second settlement observations in these variants. The memory figures describe the recorded samples for these workloads. The 100-rule performance budget, 1,000-rule benchmark and 100-cycle gate remain open.

The separate 250 ms request-timeout case settled as `timed_out` with step outcomes `passed`, `timed_out` and `skipped`. Both run-owned listeners closed and refused reconnects on every platform, with two server accepts and closures. The induced browser wait failure separately verified the installed launcher and four observed Chromium processes exited and both open ports closed on every platform.

### Screenshot acceptance

The independent reviewer downloaded and verified the Foundation screenshot artifact, SHA-256 `e1bdbf9dce18472a78f77f165628cc40d2d15f354662c1e680620b6b2d3c9975`. Its ZIP contains 36 PNG files. The reviewer visually inspected and accepted all six installed run-result screenshots at 1440 × 900, 1024 × 768 and 390 × 844 in light and dark. [Screenshot artifact](https://github.com/joghyrt/api-scenario-studio/actions/runs/48052162854/artifacts/16164500383)

## Repeatable checks

Run the normal package journey from a clean checkout with Node.js 22.21.0, npm 10.9.4 and the reviewed local headless Chromium. Set `STUDIO_PACKAGING_BROWSER=1` for the installed browser, recovery and six screenshot checks. The Foundation workflow retains the five required jobs. Run `STUDIO_PACKAGING_RESOURCES=1 npm run test:packaging` separately. In PowerShell, set `$env:STUDIO_PACKAGING_RESOURCES = '1'` before invoking npm. Place the consumer prefix outside the checkout with no ancestor `node_modules`.

The installed resource workflow runs from a push to the trusted M6.1c branch on Ubuntu 24.04, Windows Server 2025 and macOS 15. It verifies the event commit and tree, runs the same guarded install path for each platform and binds its bounded evidence to the installed archive SHA-256. It retains a 20-minute job limit, a 720-second harness limit and a 60-second installer limit. Archive and installer logs stay private. The six synthetic screenshots remain in the Foundation screenshot artifact.

## Measurement definitions

- Startup records spawn to the announced URL, spawn to authenticated navigation readiness and navigation start to the same readiness point. Readiness requires a successful session exchange and a visible Catalog navigation control. Ten fresh launcher/browser pairs each span at least 30 seconds from first to last idle Node memory sample, with a 500 ms target cadence. The harness reports observed counts, actual intervals and gaps above 750 ms. Each sample has a relative monotonic child timestamp. Local runs can set `STUDIO_PACKAGING_RESOURCE_SAMPLES` to a private JSONL path to retain individual samples and parent receipt offsets. The nearest-rank p95 is the maximum for ten samples.
- Chromium observations match CDP process IDs to a host process query. They report missing, departing and newly appeared processes, and distinguish incomplete coverage from an unavailable query. Working-set sums may count shared pages more than once. Node maxima and Chromium observations describe observed samples. Neither supplies a guaranteed peak. Shutdown checks cover observed browser identities and report their count.
- HTTP latency uses the maintained checkout, normal OS caching and 100 sequential real requests with connection close. The report distinguishes transport timings from retained journal durations. The separate memory workload issues at most 4,000 requests in batches of four for approximately three seconds. It reports samples in the traffic window and samples received while a batch was outstanding. A short observation may have no sample. The maintained checkout does not establish either the 100-rule performance budget or the 1,000-rule benchmark. Ten listener cycles do not establish the 100-cycle quality gate. [Quality targets](15-quality-matrix.md)
- Each concurrent workload admits four real HTTP runs. Both Payments responses use the supported 10-second delay so the two-step payment sequence gives a bounded interval for the capacity and snapshot checks. The harness confirms all four original revisions are active before the relevant requests. It counts from admission request start to four admission responses and from admission completion to the last polling observation of settlement. Polling, observed post-settlement refresh, listener stop and port closure, launcher termination and browser shutdown have distinct measures. The variants report their own workload hashes, fixture bytes and serialized result sizes.
- The test-only Node probe observes server listeners and client/server socket events within its owned launcher. It checks Control closure, interactive mock closure and each run-owned mock port after settlement. It checks a real request timeout and an installed browser failure with listeners still open. On Windows the long-lived browser fixture owns the installed Node process directly, so cleanup never depends on a command wrapper relaying termination. The generated shims retain their independent file and invocation checks. Physical Ctrl+C remains a console check.

## Manual accessibility and shutdown

Reported local Windows evidence from a headed browser includes actual 200% browser zoom, visible focus on **Run scenario**, a passing checkout and equal exact replay. The full keyboard-only journey, headed dialog and conflict recovery, measured contrast, screen-reader labels and announcements on each supported OS, physical Windows Ctrl+C through the installed shim, and the remaining platform-specific zoom and focus observations are pending. Each open check requires explicit disposition before public release.

Record browser, OS, assistive technology, archive SHA-256 and pass or fail for each step. Use a disposable copy of the packaged checkout. Keep each profile pending until its outstanding observations are recorded with a supported headed browser and console.

1. Launch the installed shim against the copy. Open the one-time link in a headed supported Chromium browser. Using Tab, Shift+Tab, Enter, Space, arrow keys and Escape, move through Catalog and Payments, start a listener, send a request, read the inspector and stop the listener. Check visible focus at every stop in both themes and verify that the focus order follows the page.
2. Using only the keyboard, open the editor activation dialog, cycle focus in both directions, dismiss with Escape and verify focus returns to its opener. Reopen, activate, enter malformed JSON, validate, follow the error to the field, correct the draft and save. In a separate editor session, change the file outside Studio before saving, then verify the draft can be recovered and applied while preserving the external edit. Record validation focus and dialog focus on return.
3. Use the keyboard to admit a checkout run, read its result, repeat it exactly and select the other run in the comparison. Verify that controls remain reachable during a run and after settlement.
4. Set zoom to 200% in the browser menu. Repeat the navigation, editor and result checks in both themes. Recheck validation, dialog buttons and comparison for clipping and horizontal page overflow. At normal zoom and 200%, review the actual text, error, control and focus indicator colors against the applicable WCAG 2.2 AA contrast criteria. Record measured ratios and the elements checked.
5. Use NVDA or Narrator on Windows, VoiceOver on macOS, or Orca on Ubuntu where supported. Record announcements for the navigation, editor labels, invalid JSON field, activation dialog, conflict recovery, run status, result and comparison. Verify reading order and that status updates are announced while focus remains elsewhere.
6. On Windows, run `studio ui` in an interactive console through the installed shim, start both mock listeners, and press Ctrl+C in that console. Check for normal process exit, Control and both mock ports refusing connections, and no owned launcher remaining. Record the console and shell used.

## Remaining release gates

PR #23 integration requires the final head and its five Foundation and three resource successes, followed by an authorized protected squash merge, matching Git trees, five merged-main Foundation successes, unchanged branch protection and a clean synchronized local main. Retain the final-head resource run and bind it to the merged tree. A failure in merged-main verification leaves integration acceptance incomplete.

Keep platform-local qualification and canonical same-archive transfer and qualification separately evidenced. Public release remains blocked on the manual checklist, the maintained external Node.js recommendation, upstream npm installer qualification, the portable ZIP decision, build and browser risks, hosted-action risks, rights, naming, signing and publication approvals. M61B-R06 is approved as separate maintenance after PR #23 integration and before final candidate qualification. M6.1d is approved for restricted internal pipeline implementation after integration. [Approved increment boundaries](26-m61-release-architecture-proposal.md#independent-increments-and-decision-gates)

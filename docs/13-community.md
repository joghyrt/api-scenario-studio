# 13 — Community, distribution and growth

## Launch positioning

Start with a narrow, demonstrable promise: reproducible local HTTP simulations with transparent rule matching. A useful first release can compete on this workflow without matching all enterprise API tooling. Public demo uses fictional checkout services and shows one failure/recovery, a rule explanation and identical CLI output. No claims of fastest, safest or market-leading until benchmarked.

## Adoption channels

- Repository: clear README, real screenshots after implementation, quickstart with one runnable demo, architecture and known limitations, tagged releases and changelog.
- Distribution: npm CLI package and built local Studio UI; platform-specific bundles later. No mandatory external runtime calls. Verify package namespace before release.
- Documentation: quickstart, tutorials, reference schema, CLI exit codes, migration guide, privacy model, troubleshooting, accessibility and version compatibility. Maintain docs by version; do not promise unsupported protocols.
- Community: GitHub discussions, public roadmap, contribution guide, code of conduct, private security disclosure channel, clear maintainer expectations. Keep onboarding approachable for first-time contributors. No unnecessary account creation to use local software.
- Outreach: publish measured comparison and practical tutorial after release. Ask developers to try demo and report their own workflows. Avoid spam or invented testimonials. Consider integrations with .NET samples, JS clients and CI to reach backend engineers.

## Validation plan

Recruit 5–10 developers across backend/frontend/QA. Observe installation and a real existing testing workflow with synthetic data. Ask about difficulties, existing tools and switching costs before showing features. Record time to first mock, confusion around state, success of CI export and actual repeatability. Ask permission to publish anonymized feedback. Do not collect real API payloads. Treat requests as hypotheses, prioritize repeated observed problems and implementation cost. Track public issue resolution, release cadence and actual contributor retention, not star count alone.

## Sustainability

Core simulation, deterministic replay, local CLI, formats and explanation remain open source. Potential funding: sponsorships, donations, paid support/training or optional independently developed team deployment. Avoid designing a paywall into core workflow or obligating cloud signup. Any later hosted feature needs separate privacy, security, license and operating model review. Document governance and contribution ownership before changing license or commercialization plans.

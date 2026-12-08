# Security policy

API Scenario Studio runs its core features offline against trusted local workspaces. Control and mock traffic use separate IPv4 loopback listeners. Treat Studio's one-time launch link and session tokens as secrets. The 0.1.0 packaging evidence covers restricted internal use. [Internal installation scope](docs/release/installation.md)

Open the repository's [Security Advisories page](https://github.com/joghyrt/api-scenario-studio/security/advisories) and choose **Report a vulnerability** to submit a private report. Keep vulnerability details, credentials, private payloads and personal data out of public issues.

Include the affected version, reproduction using synthetic inputs, observed impact and any mitigation. Maintainers should acknowledge reports and coordinate disclosure. Response-time commitments depend on staffing. [GitHub private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)

Storage checks static filesystem layout and rejects observable changes during a load of a trusted local directory. Sequential metadata checks leave time-of-check/time-of-use windows. Hostile local writers are outside the portable threat model. The successful result owns immutable in-memory data. The filesystem can change during gaps between samples and after publication. [Filesystem threat model](docs/18-storage.md#filesystem-threat-model-and-supported-scope) · [Security design and CI controls](docs/10-security.md)

The private save path refuses byte-changing writes when metadata eligibility is unknown. Its qualified integration runs use controlled test files. It checks observed source evidence before one same-directory rename and performs a fresh complete verification after confirmed replacement. Abrupt termination can leave an orphan stage. Public writes require an approved metadata policy and writer coordination. [Persistence scope and threat model](docs/20-workspace-persistence.md#22-security-threat-model)

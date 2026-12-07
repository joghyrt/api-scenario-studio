# Scope and limitations of 0.1.0

The package is approved for restricted internal use with trusted local Workspace v1 directories. Core functionality works without an account or external connection. Mock listeners and Control bind to IPv4 loopback. Keep the launch URL and session data private. Use synthetic workspaces for reports and testing.

Studio edits existing definitions. IDs, file paths and workspace topology remain fixed in Studio. Use **Exact draft JSON** for supported optional edits without a form control. Retained run history lasts only for the session, with bounded eviction. Exact repeat requires an eligible result and the current verified revision. Workspace write qualification is limited to the documented ordinary-file policy and cooperating writers.

The local installation includes `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` and the browser attributions at `dist/studio/third-party-licenses.txt`. See [security reporting](../../SECURITY.md) for private disclosure and [installation](installation.md) for the approved internal scope. The maintained external runtime and installer, public names and publication rights, signing and canonical same-archive qualification retain their separate release gates.

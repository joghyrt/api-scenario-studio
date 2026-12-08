# API Scenario Studio

This internal qualification package contains the local Studio, mock runtime and scenario runner. It requires Node.js `>=22.21.0 <23.0.0`.

Copy the packaged `examples/checkout` to a user-owned folder and run the installed shim with `studio run "<checkout-copy>" --scenario checkout-recovery`. Expect HTTP 200, 503 and 200 with four passing assertions. [Install](docs/release/installation.md) · [Quickstart](docs/release/quickstart.md) · [CLI](docs/release/cli.md) · [Workspace](docs/release/workspace.md) · [Studio](docs/release/studio.md) · [Scenarios](docs/release/scenarios.md) · [Replay](docs/release/replay.md) · [Troubleshooting](docs/release/troubleshooting.md) · [Limitations](docs/release/limitations.md)

The package and installer are for restricted internal qualification. See `SECURITY.md`, `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md` for reporting and offline attributions.

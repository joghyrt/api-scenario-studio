# Scenarios in 0.1.0

A scenario runs its ordered steps against owned loopback services. Each run starts with its own scenario state. Interactive requests sent to an already-running listener have separate state. The checkout recovery demonstration exercises Catalog then Payments, observing 200, 503 and 200 with four passing assertions.

A typed capture takes a JSON value from an observed response at a configured pointer. Later request or response templates can use a prior capture, with typed values preserved where the template takes a whole value. Capture and templating behavior is declarative. Try the maintained `typed-replay` example and the `defaults-and-literals` companion scenario.

Open the run timeline to inspect decisions and contributing assertions. A cancellation is cooperative. Wait for the terminal status before assuming an owned operation released its resources. Studio retains a bounded session-only history. Save CLI result JSON yourself if you need a persistent result. [Version 1 scenario semantics](https://github.com/joghyrt/api-scenario-studio/blob/56b8eec742a557e124f82b44a2cc744bdd8b1f3d/docs/06-scenario-runner.md) · [CLI reference](cli.md)

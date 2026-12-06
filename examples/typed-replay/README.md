# Typed captures and replay

From the repository root, build and run the synthetic sample.

```sh
npm run build
npm exec --offline -- studio run ./examples/typed-replay --scenario typed-replay
```

The first response renders a pinned fixture. The runner captures a Unicode path component, a JSON object and explicit null. The next requests render targets and bodies from those captures. A response sequence uses decoded path and query values, pre-effect state, the pinned fixture and earlier captures. The final request verifies the committed count.

The results are HTTP 200, 200, 202 and 200. Profile 1's reference fingerprint is `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`. This command pins every execution input.

```sh
npm exec --offline -- studio run ./examples/typed-replay --scenario typed-replay --seed 31 --logical-start 2026-01-03T04:05:06.000Z --expected-revision 34b8f6eaef68253b5ed86f302ac70c6b3f64fd45f22e9f6c718885f1365e0a3c --expected-execution-version 1
```

To see the interactive fixture response, run `studio serve ./examples/typed-replay --service sample` and request `/source` on the printed loopback address. `/interactive` shows the default used with an empty interactive capture namespace. [Runner and replay contract](../../docs/06-scenario-runner.md#replay-profile-1)

Run the `defaults-and-literals` scenario to see a missing lookup use its default and a lookup-shaped JSON object stay literal through capture.

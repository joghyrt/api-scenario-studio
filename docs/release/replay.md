# Replay Profile 1 in 0.1.0

Exact replay compares the normalized execution identity and the result fingerprint. Pin the verified workspace revision, execution semantics version, scenario, seed and logical start. Incidental observations such as correlation IDs and assigned listener ports are excluded by the profile. A cancelled, invalid or otherwise ineligible outcome may lack a fingerprint. Review the reason shown in Studio before repeating.

```sh
studio run "<typed-replay-copy>" --scenario typed-replay --seed 31 --logical-start 2026-01-03T04:05:06.000Z --expected-revision 34b8f6eaef68253b5ed86f302ac70c6b3f64fd45f22e9f6c718885f1365e0a3c --expected-execution-version 1
```

The maintained typed replay fingerprint for these inputs is `486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3`. Studio can repeat an eligible run when the current verified revision matches and compare it with a retained result using **Compare with**. An evicted result requires rerunning with known original inputs to produce new evidence. [Replay Profile 1 contract](https://github.com/joghyrt/api-scenario-studio/blob/56b8eec742a557e124f82b44a2cc744bdd8b1f3d/docs/06-scenario-runner.md#versioned-results)

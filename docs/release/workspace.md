# Workspace v1 for 0.1.0

Open a local directory containing `studio.json`. Its version 1 manifest references service definitions, scenarios and fixtures using workspace-relative paths. The packaged checkout contains `services/catalog.json`, `services/payments.json`, `scenarios/checkout-recovery.json`, `fixtures/products.json` and an illustrative contract beside the manifest. Copy the whole example before editing it. The separate `examples/typed-replay` workspace illustrates captures, templates and versioned replay.

The installed validation package ships the four schema exports `common.schema.json`, `workspace.schema.json`, `service.schema.json` and `scenario.schema.json` under `@api-scenario-studio/validation/schemas/v1/`. Runtime validation also checks semantics and references across files. Use ordinary local definition files and keep their topology stable during editing.

Studio loads an immutable revision of the validated Workspace. It edits one existing definition at a time under the authorized workspace root. File and stable ID changes require an appropriate external edit and a new verified load. [Workspace v1 specification](https://github.com/joghyrt/api-scenario-studio/blob/56b8eec742a557e124f82b44a2cc744bdd8b1f3d/docs/04-workspace-format.md) · [Studio editing](studio.md)

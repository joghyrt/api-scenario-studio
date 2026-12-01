# 04 — Workspace file format and schema

## Layout

```text
checkout-demo/
  studio.json
  services/catalog.json
  services/payments.json
  scenarios/checkout-recovery.json
  fixtures/products.json
  contracts/catalog.openapi.yaml
  .gitignore
  .studio-local/                # ignored; logs, reports, lock, preferences
```

Canonical output uses UTF-8, LF, 2-space indent, trailing newline, stable key order, arrays in user-defined semantic order and relative paths. IDs are immutable slugs or UUIDs; names editable. No timestamps in definition files unless semantically necessary. Machine generated metadata stays in local state. Unknown keys fail validation except explicit `extensions` fields. On reading newer schemaVersion, open read-only with actionable message; never silently discard unknown data.

The [checkout reference workspace](../examples/checkout/README.md) uses the proposed v1 subset. Its manifest lists services, scenarios and fixtures. The Catalog response uses a literal copy of the synthetic product body. The OpenAPI document is standalone pending a defined linkage format and will be selected explicitly for import. Production validation, canonical serialization and revision hashing are planned. [Reference decisions](16-decisions.md#checkout-reference-workspace)

## Manifest example (proposed schema v1)

```json
{
  "schemaVersion": 1,
  "id": "checkout-demo",
  "name": "Checkout recovery",
  "services": ["services/catalog.json", "services/payments.json"],
  "scenarios": ["scenarios/checkout-recovery.json"],
  "fixtures": ["fixtures/products.json"],
  "defaults": {"seed": 42, "logicalStart": "2026-01-01T00:00:00.000Z"}
}
```

## Service example

```json
{
  "schemaVersion": 1,
  "id": "payments",
  "name": "Payments",
  "listen": {"port": 0},
  "initialState": {"phase": "ready"},
  "rules": [
    {
      "id": "temporary-failure",
      "priority": 100,
      "match": {"method": "POST", "path": "/payments", "state": [{"pointer": "/phase", "op": "eq", "value": "ready"}]},
      "response": {"status": 503, "body": {"code": "TEMPORARY_FAILURE"}},
      "effects": [{"op": "set", "pointer": "/phase", "value": "recovering"}]
    },
    {
      "id": "payment-recovery",
      "priority": 100,
      "match": {"method": "POST", "path": "/payments", "state": [{"pointer": "/phase", "op": "eq", "value": "recovering"}]},
      "response": {"status": 200, "body": {"paymentId": "synthetic-payment-1", "status": "accepted"}},
      "effects": [{"op": "set", "pointer": "/phase", "value": "complete"}]
    }
  ]
}
```

## Fields and semantics

| Entity | Required | Constraints |
|---|---|---|
| Manifest | schemaVersion, id, name, services, scenarios | referenced files unique; all below root |
| Service | schemaVersion, id, name, listen, rules | port 0 or 1024–65535; loopback enforced outside config |
| Rule | id, priority, match, response | unique ID per service; integer priority; optional effects and sequence |
| Match | method, path | exact method or explicit ANY; template path; optional header/query/body/state predicates |
| Predicate | source-defined selector, op | eq, exists, contains or oneOf with typed value where required |
| Response | status, optional headers/body/delayMs | 200–599 in v1; no body for 204/304/HEAD; bounded body/delay |
| Effect | op, pointer | set/remove/increment; JSON Pointer; finite JSON values only |
| Scenario | schemaVersion, id, name, steps | ordered unique step IDs; local service references only in v1 |
| Step | id, request, assertions | explicit timeout; method/path; no external host in v1 |

Rule order is meaningful only as specified in mock engine. Higher priority wins. Equal priority uses stored array order. An overlapping rule linter flags possible shadowing; exact duplicates should fail publish unless intentionally disabled. Initial state is scoped to service + context; cross-service data is carried through runner variables, not hidden mutable global state. All effects are applied to a validated copy and commit atomically.

## Revision and validation

Compute SHA-256 over sorted relative paths and canonical serialized definitions plus referenced fixture/contract bytes. Include length delimiters to avoid ambiguity. Exclude runtime artifacts, preferences and reports. Schema references are local, bounded and confined to root. Check path traversal, symlinks, duplicate IDs, missing references, unsupported syntax and size limits. Use JSON Schema for public format, validate semantic invariants separately. Migrations are pure transformations plus an explicit transactional save. Never reuse IDs to refer to deleted entities.

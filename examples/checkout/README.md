# Checkout recovery reference workspace

This portable workspace describes the first synthetic checkout demo for API Scenario Studio. Copy the whole directory to keep its relative manifest paths intact. All product, order and payment data is fabricated. The workspace contains no real payment or personal data.

| File | Purpose |
|---|---|
| `studio.json` | Proposed v1 manifest with seed `42` and logical start `2026-01-01T00:00:00.000Z` |
| `services/catalog.json` | Catalog rule with a literal `GET /products/1` path and a fixed product response |
| `services/payments.json` | Payments rules with predicates and effects on the `/phase` state |
| `scenarios/checkout-recovery.json` | Ordered requests and assertions for checkout recovery |
| `fixtures/products.json` | Synthetic notebook priced at 1299 EUR minor units. Catalog repeats this product as a literal response body. |
| `contracts/catalog.openapi.yaml` | Standalone OpenAPI 3.1.0 description of the Catalog operation and its response example |
| `.gitignore` | Excludes the future `.studio-local/` runtime directory |

Both services declare port `0` for future run-owned listeners. Payments starts in `ready`. The first payment request is expected to return `503` and set the phase to `recovering`. The explicit second payment request is expected to return `200` with `status: accepted` and set the phase to `complete`. Both requests use the same synthetic order ID.

| Step | Service | Request | Expected response | Assertions |
|---|---|---|---|---|
| Load product | catalog | GET /products/1 | 200 | 1 |
| First payment | payments | POST /payments | 503 | 1 |
| Retry payment | payments | POST /payments | 200 | 2 |

The four expected assertions cover the three statuses and the final JSON field `/status`. Each step has a 2000 ms timeout. The second payment is a separate scenario step.

These are acceptance targets for the future mock engine and scenario runner. Production workspace loading, validation and storage are planned for M1, HTTP execution begins in M2, and the stateful engine and scenario runner follow in M3. The future M5 importer will take the contract as an explicitly selected file.

From the repository root, `npm run verify` checks the reference files, their consistency and relocation to a temporary directory. The contract check inspects targeted text in the YAML file. Full YAML parsing and OpenAPI schema validation are outside this check.

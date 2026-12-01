# 07 — Contracts, imports and ecosystem integration

## Standards and initial support

OpenAPI reference: https://spec.openapis.org/oas/v3.1.html and https://spec.openapis.org/oas/ (version index). Start with a declared subset of OpenAPI 3.0.x and 3.1.x. Do not silently interpret 3.0 nullable or exclusiveMinimum as 3.1 JSON Schema. Use correct validation dialect; 3.1 uses JSON Schema 2020-12 with OAS dialect considerations. OpenAPI 3.2 and Swagger 2 conversion are later adapters. Maintain feature coverage matrix and fixtures per dialect. No remote $ref resolution by default, no arbitrary file references outside workspace root, no YAML custom tags. Bound input bytes, alias expansion, nesting, references, operations and generated sample size; cycles must terminate with diagnostics.

## Import wizard and CLI

The [synthetic Catalog contract](../examples/checkout/contracts/catalog.openapi.yaml) describes one OpenAPI 3.1 operation and uses the same product example as the Catalog service. The standalone contract is intended for explicit local file selection. M0.06 checks its encoding, operation text and example consistency. Full parsing, OpenAPI validation and import are planned for M5.

Select local file, parse and validate, identify version, enumerate operations and methods, offer selection, map paths to rules, preview imported service and diagnostics, then explicitly commit. Preserve original contract file and use operationId where stable; generate deterministic fallback IDs from method + normalized path with collision checks. Example preference: explicit response example, named example selection, schema-derived bounded deterministic sample, or clear manual-required diagnostic. No unbounded expansion of schemas. Mark unsupported media types, security schemes, callbacks, webhooks, oneOf ambiguity and schema constructs that cannot be modeled. No accidental conversion of imported example data to executable templates. An invalid import leaves the existing workspace unchanged. Never silently drop operations; output counts for imported, skipped and unsupported items. Expose identical importer and diagnostics in CLI/UI.

## Validation and drift

V0.2: resolve local refs, validate incoming request body and response by operation + status + content type. Report JSON Pointer and rule ID for violations. Distinguish invalid instance, unsupported construct, invalid schema and missing operation. Modes: off, warn, strict; strict failure is explicitly configured, not an invisible fallback. Validate parameters according to supported serialization styles, report unsupported styles. Do not imply full OpenAPI conformance until test coverage demonstrates it. Contract drift report compares declared operations, observed synthetic requests and mock mappings; it does not guarantee real provider behavior. For re-import show conflicts and proposed changes; never overwrite user-edited rules automatically. Preserve native state/sequence definitions and imported origin metadata.

## Migration plan

- V0.2: Mockoon JSON and WireMock stub mappings, static routes and simple matchers first. Report unrepresentable state or templates. Keep original input outside generated definitions when requested.
- V0.3: Postman Collection v2.1 / OpenCollection / Bruno, examples and basic variables. Scripts must remain inert text, explicitly reported as unsupported; no automatic execution or arbitrary translation into unsafe code. Support export of portable subset and produce loss report.
- Later: Pact interaction import/export and provider verification adapter, separate from simple schema validation; MSW handler export; GraphQL/AsyncAPI/gRPC with protocol-specific semantics after validation.

Version each adapter independently. Use synthetic golden fixtures and round-trip tests. Do not claim format compatibility from one successful sample. Preserve stable IDs across repeated import. Check source license and data sensitivity before using any third-party sample.

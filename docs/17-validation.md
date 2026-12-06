# 17 — Workspace v1 runtime validation

M1.02a completed architecture evaluation. M1.02b implements JSON safety, version classification, structural validation, schema assets and the diagnostic contract under ADR-017. M1.02c implements single-document semantics. Storage and runtime milestones own the checks that require execution context or filesystem access. [Static contracts and fields](04-workspace-format.md#fields-and-semantics) · [ADR-017](16-decisions.md#adr-017--workspace-v1-runtime-validation-architecture)

## Package and validation pipeline

```text
storage ─────────► validation ─────────► model
contracts adapters ─────┘        └──────► Ajv 8.20.0
```

Keep the validator in private `@api-scenario-studio/validation`. It takes one definition or JSON value at a time. CLI and Studio use it through shared application services. It loads trusted schema assets through static module-relative JSON imports during initialization. Validation of caller data is synchronous and in memory. It does no filesystem traversal, mutation, network access or runtime composition. Model remains independent of validation and platform APIs. Validation has no dependency on storage, engine, transport, runner, UI or app entry points.

| Stage | Responsibility |
|---|---|
| 1. JSON safety | Inspect a bounded input tree and build an owned JSON copy. Run before version classification and before Ajv. |
| 2. Version | For manifest, service and scenario roots, classify the safe own `schemaVersion`. Only the supported version proceeds. |
| 3. Structure | Validate against the matching trusted Draft 2020-12 root. Project Ajv diagnostics onto the application contract. |
| 4. Semantics | Check typed syntax, scope, local uniqueness, applicable budgets and field relationships. |
| 5. Result | Return the owned definition on success or bounded application diagnostics on failure. |

Keeping validation inside model adds runtime and platform concerns to a clean domain API. A separate schemas-only package adds a packaging and version boundary with no independent implementation consumer today. Public schema subpaths meet the editor and downstream use case. Zod can express shape and refinements, but its API would become a third representation or require a schema export/compatibility layer. A handwritten structural validator would duplicate public schema rules and require separate proof of shape parity. Use explicit semantic functions where schema expressions would obscure local rules or add costly comparisons.

## Schema dialect, ownership and artifacts

Use [JSON Schema Draft 2020-12](https://json-schema.org/draft/2020-12). `$defs` and local `$ref` model recursive JSON and shared records. Close every defined record with `additionalProperties: false` and mark required members explicitly. Extension fields are declared objects with JSON values, as are variable-key dictionaries where appropriate. Use standard `oneOf` and scalar discriminants or `if`/`then` for response modes, effects, assertions, predicates and template nodes. Declare properties in the applicable branch for Ajv `strictRequired`. Prefer simple closed branches, referencing child definitions without relying on merging closed property lists across `allOf`. For recursive JSON use explicitly typed scalar, array and object branches. Accept repeated arbitrary array values. Keep shared payload equality, uniqueness by key and grammar checks in TypeScript.

Draft-07 can express the current basic shapes but uses older reference and definition conventions. Draft 2019-09 adds modern vocabularies and `$defs`. Draft 2020-12 standardizes the current tuple split and dynamic reference vocabulary and aligns with the base of OpenAPI 3.1's dialect. Workspace v1 needs only ordinary recursive references and avoids dynamic refs. Ajv needs the dedicated 2020 entry and a separate instance for incompatible dialects. Editors need Draft 2020-12 support to give authoritative structural feedback. Editor validation covers portable structure and the documented semantic checks still run in application services. Select and test actual Studio editor support in M4. OpenAPI 3.0 has its own schema subset and nullable/bounds rules. OpenAPI 3.1 layers the OAS vocabulary on 2020-12 and may select dialects. M5 must classify the OAS version and separately approve supported dialects, local-reference policies and handling of untrusted contract schemas. [Ajv dialects](https://ajv.js.org/json-schema.html) · [OpenAPI 3.0.4](https://spec.openapis.org/oas/v3.0.4.html) · [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)

The maintained JSON Schemas are authoritative for persisted structure, this specification for semantics. Keep the accepted, hand-authored TypeScript API and coordinate changes to schemas, TypeScript, documentation and examples in one reviewed increment. Schema-first generation would change how the public API is authored. TypeScript-first tooling would still need explicit support for closed records, presence, difference between omitted and null, and JSON Schema refinements. A shared builder obscures the independently consumable artifacts. Maintain a field and variant matrix that drives positive and paired negative runtime cases, compile typed consumer cases against fresh declarations and run structurally equivalent parsed fixtures through public validators. Include at least one valid and one malformed case for every union variant, a parity test for every literal checkout example that also exercises the actual files, and explicit tests for constraints TypeScript cannot encode. Compare editor assets and shipped bytes. `compile<T>()`, consumer compilation alone and successful samples alone do not prove parity.

```text
schemas/v1/                        # authoritative files
packages/validation/dist/
  packages/validation/src/        # ESM and declarations
  schemas/v1/                     # byte-identical exported schema artifacts
```

| File in `schemas/v1` | Stable `$id` |
|---|---|
| `common.schema.json` | `urn:api-scenario-studio:schemas:workspace:v1:common` |
| `workspace.schema.json` | `urn:api-scenario-studio:schemas:workspace:v1:workspace` |
| `service.schema.json` | `urn:api-scenario-studio:schemas:workspace:v1:service` |
| `scenario.schema.json` | `urn:api-scenario-studio:schemas:workspace:v1:scenario` |

Same-file links use `#/$defs/…`. Cross-file links use the full URN and fragment. All four declare the official Draft 2020-12 URI. Each file is exposed through `@api-scenario-studio/validation/schemas/v1/<file>`. The package compiler mirrors project-relative paths so trusted static JSON imports resolve identically before and after emit. The root build copies the four authoritative JSON files after TypeScript emission and verifies their SHA-256 contents. The artifact test checks bytes, local references and ESM use from a separate directory. Local editors can register all four assets by URN. Generic JSON validation enforces the memory and ownership rules in addition to the portable schema shapes. OpenAPI YAML follows its own import path.

## Ajv configuration and trusted compilation

Use `import { Ajv2020 } from 'ajv/dist/2020.js'` internally. Ajv installs its Draft 2020-12 meta-schema and vocabularies from packaged data. Register common and root artifacts by stable ID and compile each root once at initialization, before handling workspace input. Apply strict meta-schema validation and fail on invalid packaged schema, duplicate ID or unresolved reference. Keep instances and raw errors private. No `compileAsync`, `loadSchema`, user schemas or user keywords, `$data`, runtime plugins, user patterns, custom formats, external includes or remote fetch. The required URI in `$schema` identifies the embedded dialect. Build/CI inspects every reference against the package allowlist. Ajv generates functions from trusted schemas only, with untrusted values passed as instance data. Never route workspace strings into schema code generation.

```typescript
{
  strict: true,
  strictSchema: true,
  strictTypes: true,
  strictTuples: true,
  strictRequired: true,
  strictNumbers: true,
  validateSchema: true,
  validateFormats: false,
  allowUnionTypes: false,
  meta: true,
  ownProperties: true,
  allErrors: false,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  $data: false,
  verbose: false,
  messages: false,
  logger: false,
  discriminator: false,
  code: { es5: false, esm: false, source: false, lines: false, optimize: 1 },
}
```

Use strict defaults explicitly at adoption, permit no `format` keywords in maintained schemas while validation is disabled, use no Ajv format extensions and use explicit semantic grammars. Fixed project-authored patterns, if needed, must be anchored, linear for bounded strings and tested. Keep diagnostics independent of Ajv message text and logs. Review transitive generated helpers and loaded paths on version changes. Do not select any package exports that load arbitrary string code.

| Strategy | Trade-off and decision |
|---|---|
| A. Trusted compile-once in Node.js | Offline with packaged inputs. Adds bounded startup work and ships the Ajv runtime graph. Native NodeNext consumes the tested CJS entry via ESM named import. Selected for M1.02. |
| B. Standalone build output | Moves compilation into the pinned build and can remove runtime dynamic compilation. Generated source and helper dependencies still need licensing, import, startup and deterministic-output tests. Ajv `code.esm` alone may leave CommonJS helpers. Adds packaging and release verification. |
| C. Node service with optional browser standalone | Studio initially calls the local control service, which runs the same shared Node validator. If browser-local validation is needed later, emit standalone code from the same artifacts, test helper linkage without runtime generation, build twice and compare bytes, and verify in a real browser under restrictive CSP. Keep generated provenance, input and tool hashes, and actual required notice files. |

Keep `unsafe-eval` out of Studio CSP. No browser build or standalone source is needed for M1.02. [Ajv options](https://ajv.js.org/options) · [Ajv security guidance](https://ajv.js.org/security.html) · [Standalone documentation](https://ajv.js.org/standalone.html)

## Input domain and ownership

The public input type is `unknown`. Supported inputs are bounded JSON parse results and equivalent inert same-realm data. Accept null, booleans, strings, finite JavaScript numbers, plain objects whose prototype is `Object.prototype` or `null` and dense arrays whose prototype is `Array.prototype`. A record's own properties must be enumerable string-keyed data descriptors. Arrays may have only the standard own length descriptor and enumerable own data indices `0` through `length - 1`. Frozen data descriptors are valid. Inherited properties do not count as data. Reject custom prototypes and cross-realm containers at this boundary. Reject undefined, BigInt, symbols, functions, non-finite numbers, dates, classes, Map, Set, accessor properties, symbol keys, non-enumerable record/element fields, sparse arrays, extra array fields, cycles and repeated object references. Each object/array identity must occur once, as in a parsed JSON tree.

Inspect descriptors using safe own-property operations. Count depth/length before allocating child work. Walk iteratively with bounded work, checking all object keys, including extension and payload keys. Keep an identity set. Never access properties via ordinary getters and never call input `toJSON`. Build null-prototype own-property records and fresh dense arrays. The structural and semantic stages read only this owned copy. Callers may mutate the result where public model types permit, with no aliases back to the input. Successful results do not imply deep runtime immutability. Storage must capture exclusive snapshot ownership and freeze or otherwise prevent later edits before revision hashing or association with a run. Runtime context state is cloned independently.

Arbitrary JavaScript Proxy objects are outside the supported input contract. Prototype, keys and descriptor reflection can execute traps and cannot provide a general JavaScript sandbox. Contain ordinary inspection failures in data diagnostics when safe, with fixed messages. A parser feeds this layer bounded inert JSON, never hostile executable objects. Direct programmatic callers must avoid Proxies. Even enumeration of an ordinary object can allocate for all of its own keys before counting, so hostile in-process objects are outside the bounded parser claim.

At every object depth reject exact own keys `__proto__`, `constructor` and `prototype`. Apply the same case-sensitive denylist to decoded JSON Pointer lookup tokens, path-variable and capture names and decoded template lookup tokens. This includes keys in extensions, initial state, request and response data, fixture payloads and template literals. Use own-only traversal and null-prototype dictionaries at all later reads and writes, including normalized map keys. Header maps apply the policy to their ASCII-lowercased keys as well. Query names used to construct lookup dictionaries apply it after decoding. Keep legitimate `toString`, `valueOf`, names containing punctuation and other safe JSON keys. Avoid JavaScript object conversion and equality helpers that invoke methods on payloads.

At M1.03 reject duplicate keys when parsing original input, including names with equivalent JSON escapes, in every object even in newer documents. Enforce file byte and nesting budgets before allocation grows. Perform duplicate-aware parsing at every file or control API ingress that needs this guarantee. An object validator cannot recover parse-time duplicate keys. Strict UTF-8 input must be decoded without replacement before JSON parsing. Storage owns byte ingress and the BOM policy. M1.03a implements the decoded-text parser and rejection of trailing non-JSON data. M1.03b rejects a leading UTF-8 BOM at the byte boundary. Store bytes separately for compatibility flow. [Storage input contract](18-storage.md#raw-byte-decoding)

## Resource limits and enforcement

Limits are inclusive. MiB and KiB are binary units. Count the root as depth 0, each property value or array element one edge deeper. Depth 64 is accepted and 65 fails. Bounds apply to unknown versions as well. Compact JSON UTF-8 sizes count the escaped serialization of safe own data, or an equivalent streaming count without invoking user methods. Use exact safe compact JSON measurements for nested subjects and stop once the limit is exceeded. Preserve type and value without Unicode normalization. Finite negative zero is valid JSON data at the in-memory boundary. Compact JSON accounting charges one byte for either sign of zero. Storage's independent canonical output preserves negative zero as `-0`. [Canonical resource accounting](19-canonical-revision.md#input-and-output-budgets)

| Existing limit | Enforcement |
|---|---|
| 5 MiB per workspace file | M1.03 count raw bytes as read before decoding, accepting exactly 5,242,880 and failing on the next byte. Use the same gate for fixture files. |
| 25 MiB total import | M5 count original input bytes across one explicit import, including all resolved files, ahead of expansion. Separate expanded-data gates also apply. |
| JSON depth 64 | M1.02 counts edges on the owned snapshot. The M1.03a parser checks depth independently. |
| 10,000 rules/workspace | M1.02b caps rules in one service at 10,000. M1.03 sums rules once across the workspace and rejects 10,001 even across individually valid services. |
| 1 MiB request or rendered response | M1.02c checks literal and fully static template body bytes in their selected content mode. M2/M3 count actual serialized JSON UTF-8 or UTF-8 text bytes before sending, when reading and after rendering. |
| 16 KiB headers | M1.02c sums each declared field occurrence as ASCII name + 2 bytes for `: ` + value + 2 bytes for CRLF plus final 2 bytes. M2/M3 use total actual field bytes including generated fields. Bound start-line and transport parser overhead independently. |
| 1 MiB context state | M1.02c rejects a single oversized initial state using compact UTF-8 bytes. M3 enforces total state across services in one context and rejects overflowing updates atomically. |
| Delay 0–10,000 ms | M1.02b integer check per fixed or sequence response. M2 uses timers bounded by lifecycle/cancellation. |
| 200 steps and 30,000 ms/request | M1.02b cap steps/timeout, M3 enforce actual step deadline and existing 10-minute default run budget. |
| 20 active listeners and 100 contexts | M2/M3 enforce live capacities across relevant process-owned resources. |

| Additional bounds | Rationale and test boundary |
|---|---|
| 200,001 values and 200,000 property/element edges per call | Root is one visit and each child is one edge. Reserve the collection's edges before descent. In a tree the number of values equals the edge count plus one, so the two exact boundaries coincide. The edge check detects excess before the additional visit. |
| 1 MiB UTF-16 code units per string or key and 5 MiB aggregate compact UTF-8 JSON | Bound scans and memory even when `unknown` lacks raw input bytes. Check raw lengths before scanning or byte counting. Test 1,048,576 vs 1,048,577 code units and compact 5 MiB vs one byte over with multibyte and escaped data. |
| 64 JSON Pointer tokens and 4,096 UTF-16 code units in a pointer | Align traversal depth with JSON. Bound token creation and lookup work. Measure the stored pointer before decode and count decoded tokens. |
| 128 header field occurrences per request/response | Each repeated array entry consumes one slot. Count even empty string values. Check static and eventual rendered/wire entries. |
| 8,192 ASCII bytes for an HTTP target | Bound splitting, percent scanning and rendering. Apply to stored raw targets, rule paths and final rendered targets. Treat request line and transport budgets independently. |
| 32 displayed diagnostics, including a truncation marker, with 512 UTF-16 code units per path and 240 per message | Bound output while keeping fixed text and usable locations. Reserve the last slot for a marker only when discovering a 33rd issue. Test 32 vs 33 and overlong paths. |

Capture and path-variable names use the 64-character grammar below. Renderers must maintain byte/item budgets incrementally for expansion of repeated lookups, including template literals and defaults. Reject oversized renderings before state commit or HTTP dispatch. Fail fast at JSON safety and schema-version stages. Ajv `allErrors: false` stops after a failed route where possible, and still emits branch errors. Keep recursive disjunctions simple, forbid expensive arbitrary-data comparison keywords, avoid combinatorial branch revalidation and test worst valid work and first invalid branch with bounded fixtures. Semantic scans should be linear with sets and stop after detecting truncation. Synchronous JavaScript has no Promise deadline. For hard latency isolation if later profiling requires it, use an owned worker and parent-enforced termination, with bounded messaging and lifecycle. Worker integration and profiling thresholds remain later decisions.

## Version classification

On a safe record, classify the own `schemaVersion` as follows. A non-record root is `INVALID_TYPE` at `""`. Preserve `WORKSPACE_SCHEMA_VERSION`, `WorkspaceSchemaVersion` and `isSupportedWorkspaceSchemaVersion` as the model API. Use the constant and predicate after checking the version domain.

| Input | Result |
|---|---|
| Own property absent | `SCHEMA_VERSION_MISSING`, `/schemaVersion` |
| String, boolean, null, object, array, fraction, negative, zero or unsafe integer | `SCHEMA_VERSION_INVALID`, `/schemaVersion` |
| Non-finite value or explicit undefined | `INVALID_JSON_VALUE` in the earlier JSON safety stage |
| Positive safe integer below the supported version | `SCHEMA_VERSION_UNSUPPORTED_OLDER`. No such value exists when current is 1. |
| Exactly `1` | Validate against the chosen v1 root |
| Positive safe integer above the supported version | `SCHEMA_VERSION_UNSUPPORTED_NEWER`. Skip v1 shape and semantics. |

Newer input still passes the same safety and resource preflight. Storage decides whether it can present a safe newer workspace in read-only mode. Preserve original bytes and unknown fields and prohibit writes and execution in that mode. Invalid input is reported before compatibility presentation. Migration policy is outside the validator.

## Identifiers, numbers and timestamps

Match the whole string. The identifier slug grammar is `[a-z0-9]+(?:-[a-z0-9]+)*`, length 1–64 ASCII characters. A lowercase canonical UUID has groups 8-4-4-4-12, a version nibble `[1-8]` and RFC variant nibble `[89ab]`. Reserve the 8-4-4-4-12 hex-shaped namespace for UUIDs and test it before slug matching. Reject Nil, Max, other variants and malformed UUID-shaped identifiers. Reject uppercase, whitespace, Unicode, leading/trailing and repeated hyphens and reserved unsafe names. Examples `catalog`, `checkout-demo` and `550e8400-e29b-41d4-a716-446655440000` pass. `Catalog`, `a--b`, `constructor` and `00000000-0000-0000-0000-000000000000` fail. Compare byte-exact and preserve IDs across edits. Display names remain editable Unicode strings with nonempty ECMAScript-trimmed content. Preserve the source text. [RFC 9562](https://www.rfc-editor.org/rfc/rfc9562)

The workspace has one ID. Service IDs are unique among services and scenario IDs among scenarios after cross-file loading. Rule IDs are unique within each service and step IDs within each scenario. Capture names and path-variable names match `[A-Za-z_][A-Za-z0-9_]{0,63}` with the unsafe-name rule and compare case-sensitively. A path has unique variable names. Captures are unique throughout the one scenario's declarations, which gives each a single defining step. Runtime values are run-local. References to captures use earlier step declarations. A later execution failure can still make an earlier capture unavailable.

| Field | Rule |
|---|---|
| Seed | Safe unsigned 32-bit integer 0 through 4,294,967,295. This defines a wire range including zero. The deterministic PRNG algorithm, mapping and version are M3 decisions. |
| Rule priority | Safe integer from −9,007,199,254,740,991 to +9,007,199,254,740,991. |
| Listen port | Safe integer 0 or 1024 through 65535. |
| Response status | Integer 200 through 599. Status assertions may expect integer 100 through 599. Interim-response observability is a runner question. |
| Delay and timeout | Delay integer 0 through 10,000 ms. Required request timeout integer 1 through 30,000 ms. |
| Increment and arbitrary JSON numbers | Finite JavaScript numbers, including fractions. Runtime verifies finite increment result. Preserving arbitrary decimal text or integer precision beyond JavaScript Number is outside v1. |

`logicalStart` is optional. When present it must match `YYYY-MM-DDTHH:mm:ss.sssZ` in ASCII, year 0001–9999, Gregorian calendar including leap-day validation, hours 00–23, minutes and seconds 00–59. Exactly three fractional digits and uppercase `T`/`Z`. Reject offsets, missing or extra fractional digits, leap seconds, expanded/zero years, invalid dates and normalization. Test `2026-01-01T00:00:00.000Z` and `2024-02-29T23:59:59.999Z` against `2026-02-29T00:00:00.000Z` and `2026-01-01T00:00:00+00:00`. Explicitly validate calendar fields without relying on `Date.parse` alone. Omitted values remain omitted.

## Portable manifest references

A reference is one or more nonempty slash-separated ASCII segments. Each segment uses `[A-Za-z0-9._-]+`. The last segment names a file. File kind comes from the manifest list and the loaded content, with no extension requirement in this grammar. Reject absolute, drive-qualified, drive-relative, UNC and device paths. Reject backslash, colon, percent, spaces, NUL, controls, empty segments, `.`, `..`, trailing periods and trailing separators. The ASCII profile avoids Unicode normalization discrepancies. Check the stem up to the first dot case-insensitively against Windows device names `CON`, `PRN`, `AUX`, `NUL`, `COM0` through `COM9`, `LPT0` through `LPT9`, `CONIN$` and `CONOUT$`. The last two also fail the allowed alphabet. Reject a case-insensitive `.studio-local` segment at any depth. Do not URL-decode or normalize. Accept `services/catalog.json` and `fixtures/part_10.data`. Reject `/catalog.json`, `C:file.json`, `services//a.json`, `a/NUL.json`, `fixtures/a.json.` and `data/%2e%2e/a.json`.

Use one ASCII-lowercased key set across `services`, `scenarios` and `fixtures` to reject identical and case-colliding references while retaining exact source spelling. Path length is subject to the in-memory string limit. Storage handles filesystem-specific component and full path limits. M1.03 must enforce realpath/root confinement, file type and symlink policy before opening each referenced target. It must defend the open operation against path changes and validate file kinds, identities and links. Lexical success conveys no filesystem authorization.

## HTTP methods and targets

Method is a nonempty ASCII HTTP `token` using letters, digits and the punctuation set ``!#$%&'*+-.^_`|~``. Reject whitespace, colon, slash, Unicode and controls. Compare using ASCII uppercase normalization without rewriting the definition. Accept extension methods such as `PROPFIND` and `Foo-Bar`. The normalized sentinel `ANY` is valid for rule matching only. There is no implicit GET-to-HEAD fallback. Dispatch of methods that require different target forms, including CONNECT, is addressed by M2/M3 before use.

A literal path is `/` or `/` followed by nonempty slash-separated segments with an optional single trailing slash. Raw segment characters are RFC 3986 `pchar`, including valid `%HH` escapes, with ASCII hex case accepted. Reject raw backslash, spaces, controls and non-ASCII text. Validate percent-decoded segment bytes once as strict UTF-8. Reject decoded slash, backslash, controls (U+0000–001F and U+007F–009F), empty segments and exact `.`/`..` segments. Do not decode a second time. Compare literal paths case-sensitively using the stored/raw segment spelling, so `/a` and `/a/` differ and `/%61` and `/a` are distinct. Captured path variables receive the once-decoded string. No URL normalization changes raw spelling, dot segments or separators.

A rule may also use an entire segment `{name}` with the variable-name grammar, no duplicates and no mixed text. Rule paths have no query or fragment. Incoming HTTP parsing is a separate boundary that enforces the same raw path rules before matching and keeps query occurrences.

A scenario target is path plus optional `?` and RFC 3986 `query` characters (`pchar` plus `/` and `?`). For the nonempty query split on raw `&`, then on the first raw `=`. Reject empty pairs and empty names. Bare keys and `name=` both provide a matching empty value while preserving the original spelling. Accept an empty query after `?` and repeated names. Validate escapes and decode components once as strict UTF-8 with no decoded controls. `+` is a literal plus. Spaces use `%20`. Apply the unsafe-name rule to decoded query names. Slash and backslash in decoded query values do not become path separators. No fragment, authority, scheme, authority-form or asterisk-form target. Store and dispatch the original validated bytes. For template targets validate each component and revalidate the rendered full target before the runner resolves it against a known run-owned service origin. M3 defines redirect behavior and must preserve loopback confinement. Examples `/a/` and `/a?tag=one&tag=two` pass. `//a`, `/a//b`, `/a/%2F`, `/a/%5C`, `/a/%2e%2e`, `/a?x=%ZZ`, `/a#test` and `https://service/a` fail. [RFC 3986](https://www.rfc-editor.org/rfc/rfc3986) · [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) · [RFC 9112](https://www.rfc-editor.org/rfc/rfc9112)

## JSON Pointer

Follow [RFC 6901](https://www.rfc-editor.org/rfc/rfc6901) string syntax. Reject the URI fragment form. `""` denotes root. Every non-root pointer begins `/`, splits on literal slash and decodes each `~0` to tilde and `~1` to slash exactly once. Reject other tilde sequences. An empty token is a legitimate object key. Reject unsafe decoded tokens and enforce length/depth. `/a~1b/~0key/` selects keys `a/b`, `~key` and the empty string. `/~2`, `#/a` and `/constructor` fail. Array indices are `0` or `[1-9][0-9]*`, checked against length without unsafe integer conversion. Leading-zero strings remain ordinary object keys where the target is an object. `-` is an ordinary object key and never a valid array index or append instruction.

| Use | Root, traversal and missing |
|---|---|
| Body/state predicates, JSON assertions, captures | Root allowed. An absent value differs from JSON null. Traversal uses existing own members and only valid array indices. A missing capture fails the step. |
| Template lookup | Root allowed for `state` and `fixture` only. `request.path`, `request.query` and `run` require a first token naming a variable. Follow own data only. |
| State `set` | Root replacement requires a JSON object. Else require an existing parent. An object member can be created or replaced. An array element must already exist. |
| State `remove` and `increment` | Root rejected. Resolve an existing target. For arrays, remove an indexed element and preserve a dense array by shifting later elements. Increment requires a finite numeric target and result. |
| Diagnostics | Use pointer escaping and `""` root. Privacy policy below can shorten a path. Diagnostic paths never act as traversal instructions. |

Validation checks syntax without inspecting future runtime targets. State engine owns pointer traversal, atomic ordered changes, state size checks and comparison semantics.

## Persisted templates

Keep existing JSON bodies, headers and paths literal, including strings such as `"{{state:/phase}}"` and objects with keys `kind` or `source`. Add explicitly template-bearing fields. Within these fields use a small tagged JSON tree. Restricted string placeholders would need collision/escaping rules everywhere and a special whole-value mode. Inline tagged objects inside arbitrary JSON would require reserving an otherwise legal shape. The explicit fields plus narrow tree give a separate grammar, exact diagnostic locations, typed replacement and editor affordances.

The following notation describes persisted JSON shapes. All shown properties are required except those marked `?`. Every record is closed. `JsonValue` includes arbitrary safe JSON and `Token` is a string template part.

```typescript
type Source = 'request.path' | 'request.query' | 'state' | 'fixture' | 'run';
type Lookup = { kind: 'lookup'; source: Source; pointer: string; default?: JsonValue };
type StringLookup = { kind: 'lookup'; source: Source; pointer: string; default?: string };
type Token = string | StringLookup;
type StringTemplate = readonly [Token, ...Token[]];

type TemplateNode =
  | { kind: 'literal'; value: JsonValue }
  | Lookup
  | { kind: 'string'; parts: StringTemplate }
  | { kind: 'array'; items: readonly TemplateNode[] }
  | { kind: 'object'; fields: Readonly<Record<string, TemplateNode>> };

type HeaderTemplates = Readonly<Record<string,
  { kind: 'single'; parts: StringTemplate } |
  { kind: 'repeat'; values: readonly [StringTemplate, ...StringTemplate[]] }
>>;
type TargetTemplate = {
  segments: readonly StringTemplate[];
  trailingSlash?: boolean;
  query?: readonly { name: string; value?: StringTemplate }[];
};
```

`ResponseDefinition` adds optional `bodyTemplate` (exclusive with `body`) and `headerTemplates`. `ScenarioRequest` adds the same fields and selects exactly one of `path` and `targetTemplate`. The exported types are structural unions. Consumers must narrow the body or target mode before assuming that `body`, `bodyTemplate`, `path` or `targetTemplate` is present. Code that extends the former interfaces or assumes `path` is always present may require changes. Existing literal files need no conversion. Structural validation checks both header map shapes. M1.02c checks disjoint case-folded names and requires literal `Content-Type`. Preserve occurrence order within each header. Every template-bearing field is opt-in. Template nodes inside `literal.value` and lookup defaults are inert JSON.

```json
{
  "status": 200,
  "headers": {"content-type": "application/json"},
  "bodyTemplate": {
    "kind": "object",
    "fields": {
      "phase": {"kind": "lookup", "source": "state", "pointer": "/phase", "default": null},
      "label": {"kind": "string", "parts": ["Product ", {"kind": "lookup", "source": "request.path", "pointer": "/id"}]},
      "literal": {"kind": "literal", "value": "{{state:/phase}}"}
    }
  }
}
```

```json
{
  "serviceId": "catalog",
  "method": "GET",
  "timeoutMs": 2000,
  "targetTemplate": {
    "segments": [["products"], [{"kind": "lookup", "source": "run", "pointer": "/productId"}]],
    "query": [{"name": "tag", "value": ["summer sale"]}, {"name": "active"}]
  },
  "headerTemplates": {
    "x-demo": {"kind": "single", "parts": ["sample-", {"kind": "lookup", "source": "run", "pointer": "/label", "default": "none"}]}
  }
}
```

A whole-value lookup returns the JSON type, with fresh ownership for composite values, and uses an explicitly present default only when lookup is missing. Present null stays null, so interpolation rejects it. Interpolation concatenates literal string parts and present string lookups. A type mismatch is an error even with a default. There is no implicit object formatting or numeric coercion. JSON output escapes using its final serialization, text/header rendering uses the corresponding grammar, and targets percent-encode each component once using UTF-8 and leaving only RFC 3986 unreserved ASCII unchanged. No placeholder escaping grammar is needed inside literal strings. This refines the engine's initial interpolation sketch with context-specific escaping.

Response templates can read `request.path`, `request.query`, `state`, `fixture` and `run`. `request.path` maps safe names to decoded strings. `request.query` maps decoded names to ordered arrays of strings, so `/tag/0` retrieves the first value. `state` is the current service snapshot before rule effects. `fixture` is a bounded, already-loaded namespace keyed by exact manifest-relative paths. `run` is the available typed run-scoped capture map, empty for an interactive request without a run. Scenario request templates can read `run` and `fixture`. Verify earlier declarations for scenario capture references even when a fallback is present. A response lookup into `request.path` names a variable declared in its match path. A `request.query` lookup may select the full array in a JSON value or a canonical index for a string. Response capture availability is runtime context. No method, URL authority, filesystem path, remote source or arbitrary expression may be constructed by lookup.

Validation checks the full JSON Pointer syntax, unsafe decoded tokens, allowed sources and declared default type where the template uses string parts. Storage validates fixture namespace presence in executable template fields. A nonempty pointer selects the exact decoded first token and a missing key requires an explicit default. An empty pointer identifies the whole namespace. Deeper lookup, application of defaults and rendered value types belong to runtime. [Storage fixture contract](18-storage.md#fixtures-and-cross-file-validation)

| Field | Allowed syntax |
|---|---|
| Response body and scenario request body | Literal JSON via `body` or whole-value/nested substitution via `bodyTemplate`. Text mode requires a string result. |
| Response and request header values | Literal string/repeat arrays or interpolation via `headerTemplates`. Names, including map keys and `Content-Type`, are literal. |
| Scenario request path/query | Literal origin form or component-only interpolation via `targetTemplate`. Query names are literal. |
| State effect `set`/`increment` values | Literal only for the proposed v1. Revisit only with a documented engine use case. |
| Predicate/ assertion values, identifiers, manifest paths, methods, numeric fields, extension values and fixture data | Literal only. |
| Object keys and structural field names | Literal only, subject to key safety. |

M3.2 evaluates the admitted template fields in the shared mock runtime. Complete validators still check local semantics and Storage checks admitted fixture references. Runtime uses the validated tree and decoded pointer tokens, applies bounded rendering, and admits the complete HTTP message before dispatch or state commit. Seed and logical start syntax use the same pure Model predicates for manifest defaults and run overrides. [Runner contract](06-scenario-runner.md#m32-execution) · [Runtime response contract](05-mock-engine.md#state-and-templates)

Static validation checks shape and depth of nodes, scope, pointer and name grammar, defaults, type-independent invariants, absence/exclusivity and selected content mode. Static template string chunks cannot contain invalid header/target characters for their destination. Target path segments may use Unicode for encoding. Reject path-separator or control characters in path chunks and controls/ill-formed Unicode in query chunks. Empty literal chunks are allowed within a template. Resolved path segments must be nonempty and not dot segments. Empty segment list renders `/`. Absent or false `trailingSlash` is valid at root and true is rejected for the empty list. Query entries preserve order and duplicate names. A blank query list adds no delimiter. Missing `value` renders a bare query key. Validate any static rendered result for which all parts are literal. At render time check every lookup result, post-substitution type and character constraints, node/byte/count budgets and the complete target/headers/body again before state commit or dispatch.

## Headers and bodies

Apply declared header checks independently to response and request. Names use the HTTP token alphabet, compare ASCII-insensitively, and cannot collide after folding across literal and template maps. Values are one string or a nonempty ordered array of strings. Empty strings are allowed. Validate only HTAB, SP and printable ASCII U+0021–007E. Reject CR/LF, DEL, other controls and all non-ASCII values to avoid encoding-dependent transport behavior. Preserve value multiplicity and original definition spelling. Count each occurrence and exact declared bytes as described above. Header predicate and assertion selectors must have valid names. Their string candidates obey the same character policy. Query selectors use nonempty decoded Unicode scalar text with case-sensitive spelling and no controls or unsafe names. Query predicates take strings without coercion.

`Content-Type` has exactly one field occurrence, including when written as a one-item repeat array. When there is a body, a missing type means UTF-8 JSON. For an explicit type, support `application/json`, `application/<nonempty token prefix>+json` and `text/plain`. Trim SP or HTAB at the ends. Type and subtype compare ASCII-insensitively. Permit at most one optional parameter, `charset=utf-8`, with optional SP or HTAB around the semicolon and equals and an optionally quoted `"utf-8"` value. Reject unsupported modes or parameters with a body. Without a body, keep the declared singleton header value under general header rules. Media negotiation is deferred. UTF-8 JSON serializes any safe JSON including strings as quoted JSON and null as `null`. Text mode requires a string and valid Unicode scalar text for UTF-8 transport. Omitted `body` and `bodyTemplate` mean no body. A JSON null remains a present body. Charge the exact selected serialized bytes. Response statuses 204 and 304 disallow both body modes, including null. Apply the same restriction to 205 under the no-content semantics of RFC 9110. A configured HEAD rule can carry a representation. M2 always suppresses actual HEAD delivery and handles permitted metadata.

M2 defines per-direction control of framing, connection and routing fields. The minimum runtime reservation gives transport sole ownership of `Content-Length`, `Transfer-Encoding`, `Connection` and hop-by-hop/connection-nominated fields. The runner must choose `Host` from the run-owned origin. Preserve valid declared fields at M1.02 and apply the transport's final policy before starting or dispatching a request. M2/M3 must count generated headers, honor body-free status rules and never forward a connection upgrade or tunnel from a definition without a reviewed implementation. [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) · [RFC 9112](https://www.rfc-editor.org/rfc/rfc9112)

## Definition check matrix

Use the accepted field list for required and optional properties. Single-document validation preserves data and never applies defaults. Template changes apply to the explicitly opted-in fields. M1.02b covers the structural column and local schema bounds. M1.02c covers the semantic column.

| Subject | Structural checks | Single-document semantic checks |
|---|---|---|
| All definitions | Safe v1 root, required fields and correct types, closed records. `extensions` allowed only on manifest, service, rule, scenario and step. Explicit null admitted only for a JSON value, never for a typed record, array or string field. | ID/name syntax, deterministic order. Extension data cannot override core fields. |
| Manifest and defaults | Required `schemaVersion`, `id`, `name`, `services` and `scenarios`. Optional `fixtures`, `defaults` and `extensions`. Required lists may be empty. Integer seed when supplied. | Portable paths, case-collision and duplicate check across all lists, seed range and strict logical timestamp. |
| Service and listener | Required `schemaVersion`, `id`, `name`, `listen.port` and `rules`. Optional JSON-object `initialState` and `extensions`. Zero rules allowed, maximum 10,000. | Port range, initial-state size, rule ID uniqueness. Listener binding is execution work. |
| Rule and match | Required `id`, integer `priority`, `match.method` and `match.path`. Exactly one of `response` or `sequence`. Optional `effects`, `enabled` and `extensions`. Predicate arrays and effects may be empty. | Safe priority range, method token and match path grammar, unique path variables. Overlap and shadowing diagnostics are engine lint. |
| Predicates | Named header/query selectors and pointer body/state selectors. `eq` requires a string or JSON value for its source. `contains` requires string. `exists` forbids `value`. `oneOf` requires a nonempty ordered array of the source's value type. | Selector syntax and safety, no data coercion. Runtime uses typed comparison, preserving missing versus null and any-value matching for repeated headers/query. |
| Response and sequence | Response status integer 200–599, optional delay integer 0–10,000, approved header/body forms. Sequence `policy` is `repeatLast`, `cycle` or `exhaust`. `responses` is nonempty and ordered. Validate each entry. | Header safety and counts/bytes, explicit text versus JSON mode, static body bytes and body-free statuses. Validate every sequence entry with the same checks. Runtime owns counters, fallback, delay and delivery. |
| State effects | Ordered `set` requires `value` (arbitrary JSON), `remove` forbids it, `increment` requires finite numeric `value`. All require a pointer. | Pointer restrictions and root `set` object requirement. Runtime checks existing targets, resulting state type/size and atomic changes. |
| Scenario and step | Required `schemaVersion`, `id`, `name`, `steps` and each step's `id`, `request` and `assertions`. Up to 200 steps, including zero. Optional `continueOnFailure`, `captures` and explicit extensions. Assertions and captures may be empty. | Unique step and capture names. Preserve declared order. No run variable value or service resolution. |
| Request | Required `serviceId`, `method`, `timeoutMs` and one target mode. Body and headers optional. Timeout integer 1–30,000. | Service ID syntax, method including outgoing `ANY` rejection, origin form, header/body semantics, earlier capture declaration check and permitted template scopes. |
| Assertions and captures | Status uses `kind: "status"` and `equals` integer 100–599. JSON uses `kind: "json"`, `pointer` and `eq` or `exists`. Header uses `kind: "header"` and named string predicate variants. Capture requires `name` and `pointer`. | Validate names, pointer grammar and header candidates. Runner evaluates assertions and records typed captures. |
| Fixture | One safe JSON input of any shape without document-version classification. | Referenced file kind and fixture namespace resolution in storage. |

An empty manifest services or scenarios list, empty service rule list and empty scenario step list are valid definitions. Engine and runner decide readiness to start or execute empty configurations. Validate workspace aggregate rules, reference identities, referenced relative files and request-to-service links in M1.03. Do not model request count/order, schema assertions, controlled close, OpenAPI linkage or transport policies beyond their stated milestones. Keep source-file selection, revision hashing, writes and migrations in storage. Q14 still requires production checkout execution with real HTTP, assertions and observable transitions.

## Diagnostics and public API

```typescript
import type {
  JsonValue, ScenarioDefinition, ServiceDefinition, WorkspaceManifest,
} from '@api-scenario-studio/model';

export interface ValidationDiagnostic {
  readonly code: ValidationDiagnosticCode;
  readonly path: string;
  readonly pathExact: boolean;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export type ValidationFailure = {
  readonly ok: false;
  readonly diagnostics: readonly [ValidationDiagnostic, ...ValidationDiagnostic[]];
  readonly truncated: boolean;
};
export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T; readonly diagnostics: readonly []; readonly truncated: false }
  | ValidationFailure;

export function validateWorkspaceStructure(input: unknown): ValidationResult<WorkspaceManifest>;
export function validateServiceStructure(input: unknown): ValidationResult<ServiceDefinition>;
export function validateScenarioStructure(input: unknown): ValidationResult<ScenarioDefinition>;
export function validateJsonValue(input: unknown): ValidationResult<JsonValue>;
export function validateWorkspaceManifest(input: unknown): ValidationResult<WorkspaceManifest>;
export function validateServiceDefinition(input: unknown): ValidationResult<ServiceDefinition>;
export function validateScenarioDefinition(input: unknown): ValidationResult<ScenarioDefinition>;
```

Success owns a defensive copy and returns an empty diagnostics tuple. Failure returns one or more errors and has no value. Reserve warning for future nonblocking diagnostics and keep engine lint separate. The three named structural APIs verify the input boundary, version and persisted shape. The returned model types describe that shape. The complete `validateWorkspaceManifest`, `validateServiceDefinition` and `validateScenarioDefinition` entry points run single-document semantics on the already owned, structurally valid copy. `validateJsonValue` applies only JSON safety and ownership. A complete success leaves referenced-file existence and authorization, cross-file IDs and service resolution, port availability, lookup results, rendered output and actual execution to their owning layers.

The APIs are synchronous and use fixed limits. Compiling invalid trusted schemas throws a sanitized `ValidationInternalError` with phase `initialization`. A malformed module or missing JSON asset is an ESM startup failure that the importing application handles at its internal boundary. An unexpected structural or diagnostic-projection fault uses phase `structure`. An unexpected semantic fault uses the additive phase `semantics`. The class exposes fixed text and the phase, with no underlying cause or stack. Ordinary input failures use the result union. Storage can route on version diagnostic codes after safety has run. The classifier stays internal.

| Stage | Codes and mapping |
|---|---|
| JSON safety | `INVALID_JSON_VALUE` for unsupported own data, cycles, aliases and disallowed container shape. `UNSAFE_PROPERTY` for reserved own keys. `RESOURCE_LIMIT_EXCEEDED` for depth, node/edge, string or byte budgets. |
| Version | `SCHEMA_VERSION_MISSING`, `SCHEMA_VERSION_INVALID`, `SCHEMA_VERSION_UNSUPPORTED_OLDER`, `SCHEMA_VERSION_UNSUPPORTED_NEWER` as specified above. |
| Structure | `REQUIRED_PROPERTY_MISSING` for a trusted missing field. `UNKNOWN_PROPERTY` for a closed record's extra field. `INVALID_TYPE` for type mismatch. `INVALID_VALUE` for failed enum, literal or bound. `RESPONSE_MODE_CONFLICT` when both or neither response modes are present, including rules with other valid fields. `TEMPLATE_MODE_CONFLICT` for invalid literal/template combinations. Use `RESOURCE_LIMIT_EXCEEDED` for explicit project resource caps. |
| Semantics | `INVALID_IDENTIFIER`, `DUPLICATE_IDENTIFIER`, `INVALID_RELATIVE_PATH`, `DUPLICATE_REFERENCE`, `INVALID_TIMESTAMP`, `INVALID_HTTP_METHOD`, `INVALID_REQUEST_TARGET`, `INVALID_JSON_POINTER`, `INVALID_HEADER`, `INVALID_TEMPLATE`, `INCOMPATIBLE_RESPONSE_BODY` or `INVALID_VALUE` for the specific failure. Use `UNSAFE_PROPERTY` for unsafe decoded lookup tokens/names and `RESOURCE_LIMIT_EXCEEDED` for size/depth limits. |
| Output | `DIAGNOSTICS_TRUNCATED` with severity `error` at root when retained problems omit additional issues. |

The initial `ValidationDiagnosticCode` union is exactly the codes in the table. Use stable codes and localizable fixed English resource strings by code. No expected or received input values, raw property names, authorization data, schema paths, package errors or absolute paths in messages. Map required keyword params to allowlisted schema field names, add safe missing-field tokens to the parent and escape `~` and `/`. Union errors identify the selected discriminator's issue or the enclosing field/presence conflict. Collapse redundant condition and branch errors. Copy trusted schema/keyword data synchronously before reusing Ajv, and never leak raw error objects.

A path is an RFC 6901 instance pointer with `""` denoting root. Only static known structural field tokens and genuine array indices may appear, never arbitrary object keys. For an unknown field, extension, header, fixture or other private key, return the nearest safe ancestor and set `pathExact: false`. The same applies to oversized paths, shortening only at token boundaries. An exact parent/root issue can use `pathExact: true`. Treat the paths and fixed messages as text when rendering. Storage attaches sanitized file context. Logs and telemetry default to code, stage and aggregate count, with paths omitted because they can still reveal structure. Correlation is application-owned.

Return diagnostics for the first failed stage. Preflight uses depth-first traversal, own-key order from the ECMAScript operation and ascending array indices. Version yields one diagnostic. Structural checks follow fail-fast schema evaluation order and choose the applicable discriminator branch. The adapter collapses Ajv condition summaries and repeated projected issues in encounter order. Structural field paths are allowlisted by record location. Emit at most 32 entries. On detecting a 33rd issue, keep the first 31 and the marker and set `truncated: true`. Distinct semantic errors may retain the same public path and code after redaction. Without truncation the result still describes observed issues under fail-fast evaluation. A root-specific type predicate narrows the owned input after the actual matching schema succeeds. Semantic checks visit document fields and arrays in fixed order. They check literal headers before templated headers, with each bounded map visited in ASCII-lowercase lexical order.

## Exact dependency review

The official registry identified `8.20.0` as latest stable on 2026-12-02 and `6.15.0` as legacy. The release tag, registry `gitHead` and commit match at `0fba0b8e649909613cfce0999b149cd08f4a4987`. GitHub published the tag release at 2026-04-24T13:24:27Z and npm published the distribution at 2026-04-24T15:22:16.529Z. The Ajv archive has 466 files, npm `unpackedSize` 1,033,496 bytes, SHA-1 `304b3636add88ba7d936760dd50ece006dea95f9` and SHA-512 SRI `sha512-Thbli+OlOj+iMPYFBVBfJ3OmCAnaSyNn4M1vz9T6Gka5Jt9ba/HIR56joy65tY6kx/FCF5VXNB819Y7/GUrBGA==`. Registry signature metadata is present. The experiment verified tarball bytes against the SHA-512 registry and temporary lock entry. The upstream release added Node.js 22/24 CI coverage and a declaration compatibility fix. [Registry metadata](https://registry.npmjs.org/ajv/8.20.0) · [Ajv release](https://github.com/ajv-validator/ajv/releases/tag/v8.20.0)

M1.02b reverified all five official archives and their SHA-512 digests before installation. Ajv declares four dependencies without further runtime children in the resolved graph. The private validation workspace declares one exact direct external dependency and one exact internal dependency on model `0.1.0`.

| Distribution | Ajv requirement / resolved version | SPDX and archive notice | Registry declared Node.js |
|---|---|---|---|
| Ajv | application pin `8.20.0` | MIT, `LICENSE`, Evgeny Poberezkin (2015–2021) | No `engines` |
| fast-deep-equal | `^3.1.3` / `3.1.3` | MIT, `LICENSE`, Evgeny Poberezkin (2017) | No `engines` |
| fast-uri | `^3.0.1` / `3.1.9` | BSD-3-Clause, `LICENSE`, Gary Court (2011–2021) and the Fastify team (2021–present) | No `engines` |
| json-schema-traverse | `^1.0.0` / `1.0.0` | MIT, `LICENSE`, Evgeny Poberezkin (2017) | No `engines` |
| require-from-string | `^2.0.2` / `2.0.2` | MIT, `license`, Vsevolod Strukchinsky | `>=0.10.0` |

The official tarballs matched the candidate lockfile integrity. They declare no installation hooks, optional/peer packages or npm bundles, OS/CPU constraints or native addons. Ajv has an upstream `prepublish` build script. The isolated install used `npm ci --ignore-scripts`. The candidate runs with TypeScript 6.0.3 NodeNext and `skipLibCheck: false`, and native ESM on Windows x64 at 22.23.5 and 22.21.0. Missing `engines` is metadata only. The runtime evidence covers these endpoints and the exercised paths. Require the compiled public package to pass the baseline OS matrix and minimum job in M1.02b. Ajv uses `require-from-string` from `standalone/instance.js`, outside the selected 2020 entry point. Keep application imports restricted to the trusted 2020 validator path. Retain all license/copyright notices on redistribution, include BSD terms, disclaimer and non-endorsement condition, and record actual artifacts in the inventory after approval.

The Ajv archive contains helper schemas and 17 historic upstream meta-schemas split across Draft 06, Draft 07, 2019-09 and 2020-12. M1.02b matched each to a historical upstream revision with the historical dual-license declaration. The project selects the BSD-3-Clause option confirmed in the upstream retrospective clarification and retains its exact notice. The embedded artifacts have their own notice scope outside the npm SBOM component list. The fast-uri benchmark manifest and test notices are separately inventoried. The two existing exact BlueOak exceptions retain their scope. [Installed notices and provenance](../THIRD_PARTY_NOTICES.md#application-runtime)

### Graph result

The M1.02 lockfile generated by npm 10.9.9 preserved all 98 preexisting external paths, exact versions, resolved URLs and integrity entries. ESLint 10.16.0 still resolved root Ajv 6.15.0 with json-schema-traverse 0.4.1. The root fast-deep-equal 3.1.3 lost its dev-only flag because it was shared. New root entries were fast-uri 3.1.9 and require-from-string 2.0.2. Ajv 8.20.0 and json-schema-traverse 1.0.0 resolved under `packages/validation/node_modules`. The full graph had 102 unique external distributions, of which five were runtime-reachable and 97 development-only. The two internal workspaces were model and validation. Model had zero external dependencies. The five exact direct development pins stayed the same.

### Historical runtime resolution evidence

The publication report attributed fast-uri 3.1.5 to the retained M1.02b runtime-only installation. The probe anchored Ajv resolution at the temporary project root. With no Ajv at that root, Node resolved a parent installation outside the experiment, where Ajv reached fast-uri 3.1.5. The retained root lockfile matches the maintained lockfile byte for byte. Its npm-installed lock metadata and resolution anchored at `packages/validation/package.json` both identify fast-uri 3.1.9 inside the isolated tree. The retained files establish the versions and the resolution error. The exact command that created the historical installation and the origin of the parent installation could not be established.

Use the publication run's fresh `npm ci --omit=dev --ignore-scripts --no-audit` from the approved lockfile as replacement execution evidence. Resolution from the validation workspace stayed inside the isolated tree and found Ajv 8.20.0, fast-deep-equal 3.1.3, fast-uri 3.1.9, json-schema-traverse 1.0.0 and require-from-string 2.0.2. The public ESM validator passed and the temporary directory was removed. Use the full CycloneDX graph and its dependency edges to corroborate the closure. npm 10.9.9's `sbom --omit=dev` on the full installation omits shared fast-deep-equal and its edge. [Publication and review record](implementation-status.md#m102-independent-review-and-hosted-acceptance)

### Advisories and upstream issue

Ajv `GHSA-2g4f-4pwh-qvx6` / `CVE-2025-69873` affects versions below 6.14.0 and `>=7.0.0-alpha.0 <8.18.0`. The 8.18.0 pattern fix uses the configured regular-expression engine. Version 8.19.0 fixes the upstream `$data` plus `format` prototype-pollution path in PR #2607. The reviewed advisory query did not assign a separate GHSA or affected interval to that fix. The historical `GHSA-v88g-cgmw-v5xw` / `CVE-2020-15366` affects Ajv `<6.12.3`. Both installed candidate versions lie outside reported ranges. Disable `$data`, formats, external references and user patterns independently. [ReDoS advisory](https://github.com/advisories/GHSA-2g4f-4pwh-qvx6) · [historical pollution advisory](https://github.com/advisories/GHSA-v88g-cgmw-v5xw) · [8.18.0](https://github.com/ajv-validator/ajv/releases/tag/v8.18.0) · [8.19.0](https://github.com/ajv-validator/ajv/releases/tag/v8.19.0) · [PR #2607](https://github.com/ajv-validator/ajv/pull/2607)

Issue #2624 remains open. The schemas use scalar `enum`/`const` and exclude `uniqueItems`. The maintained keyword audit and structural test exercise nested payloads, arrays and predicate operands with ordinary own `toString` and `valueOf` data. The mitigation applies to this schema set and approved Ajv entry point. M1.02c must use own-data sets for semantic uniqueness. Execution-time equality needs its own review and bounded type-aware implementation. [Ajv issue #2624](https://github.com/ajv-validator/ajv/issues/2624)

Exact OSV queries returned zero matches for the five runtime distributions. GitHub's reviewed package query returned two Ajv records and 17 fast-uri records, no matches for the other three packages. Fast-uri `3.1.9` is outside all 17 reviewed ranges. The parent installation’s `3.1.5` falls within the affected ranges of four October advisories that list 3.1.9 as the fix on the 3.x line. Require the exact reviewed resolution and keep the module's URI handling limited to application schema IDs and refs. Workspace targets and pointers use project grammars. The isolated full npm audit returned zero findings and exit 0. Review re-resolutions, archive contents, actual dependency paths, future impact and advisories again before installation or release. Residual concerns include embedded artifact notices, sync cost on bounded near-limit inputs, comparison keyword regressions, and future unsafe expansion into user-supplied OpenAPI schemas. [GHSA-333x-w4r6-6crp](https://github.com/fastify/fast-uri/security/advisories/GHSA-333x-w4r6-6crp) · [GHSA-wjr9-j795-jxcr](https://github.com/fastify/fast-uri/security/advisories/GHSA-wjr9-j795-jxcr) · [GHSA-xhq7-xmqj-769h](https://github.com/fastify/fast-uri/security/advisories/GHSA-xhq7-xmqj-769h) · [GHSA-w74x-v6f9-j3xg](https://github.com/fastify/fast-uri/security/advisories/GHSA-w74x-v6f9-j3xg) · [Fast-uri advisories](https://github.com/fastify/fast-uri/security/advisories) · [OSV query API](https://google.github.io/osv.dev/api/)

### Isolated behavior evidence

Both Windows binaries passed 21/21 Node.js Test Runner cases with a process-level import guard for common network/process modules and blocked fetch/WebSocket. The minimum executable was downloaded into the isolated directory from Node.js distribution, matched the published SHA-256 and carried a valid OpenJS Foundation Authenticode signature. NodeNext declaration check passed with `skipLibCheck: false`. The schema roots compiled in approximately 68 and 71 ms respectively on the local host. The 32 repeated checks of a small failing recursive union took approximately 0.30 and 0.33 ms respectively and each returned 13 internal branch errors. They checked invariance across trailing valid siblings. This sample measures only the experiment. It does not measure production schema startup, worst-case workload, CSP or OS-wide offline isolation. A separate packaging experiment found that TypeScript rewrote the sample JSON bytes on emit. An explicit byte copy restored the hash, and the compiled native JSON import ran on both versions. Standalone generation was outside the selected compile-once approach. The PoC does not contribute to maintained test totals.

## Permanent verification

The M1.02 suites use the Node.js Test Runner and strict assertions. They cover JSON safety, version, structure, semantics, diagnostic bounds, package boundaries and the actual checkout JSON. M1.03 adds parser, confined candidate loading and complete workspace acceptance tests. [Local evidence](implementation-status.md#m103c-complete-workspace-loading)

| Stage | Permanent cases |
|---|---|
| M1.02b JSON safety | Positive primitives, null-prototype/frozen records and dense arrays. Reject accessors without invocation, symbol/non-enumerable keys, sparse/extra properties, exotic prototypes, cycles, aliases, nonfinite numbers and unsafe keys at all depths and subjects. Deep-copy alias/mutation tests, including preservation of order and genuine `toString`/`valueOf` data. Test root depth 0, depth 64/65, precise string/edge/byte thresholds and oversize newer inputs. |
| M1.02b version and structure | Actual manifest, Catalog, Payments and checkout scenario, with corresponding parsed positive consumer examples and targeted structural mutations. Classify absent, malformed, valid and newer versions without v1 rejection for newer data. Cover every response mode, sequence policy, predicate operator, effect, assertion, capture and approved template variant. Test missing/extra fields, false/null/omission, no coercion/default/mutation, malformed union shapes, 10,000/10,001 rules and 200/201 steps. |
| M1.02b boundaries and consumer | Packaged schema IDs, meta-schema validation and fixed local reference catalog, offline ESM and generated declarations via a child process with timeout, export/subpath containment, diagnostics path/privacy and stable shape, no Ajv leaks. Strict negative consumer cases validate union relationships independently. Execute compiled model and validation public tests on Node.js 22.21.0. |
| M1.02c semantics | Exact valid/invalid boundary tests for port 0/1023/1024/65535/65536, seed 0/max/one-over, priority safe endpoints, status/delay/timeouts, timestamp calendar, UUID/slug, duplicate IDs and refs, file paths, raw target/query/tooling, pointer depth/length, names and template scopes/defaults/conflicts. Preserve repeated array values and test safe comparison-key payloads. Validate all maintained definitions through public validators and `products.json` as JSON. |
| M1.02c diagnostics and resource limits | Apply the bounded diagnostic contract to semantic validation ordering and truncation. Check header values, duplicate fold, 128/129 occurrences, exact 16 KiB plus one, 1 MiB body/state plus one, Unicode byte counts and body-free statuses. |
| M1.03 storage | Real read budgets, strict UTF-8/duplicate keys, symlink/root confinement, case collisions, wrong file kinds, duplicate cross-file IDs, aggregate rule total, fixture aliases, referenced IDs, immutable snapshots and original newer bytes. |
| M2 HTTP and M3 runner/state | Raw target and method semantics, generated/forbidden headers, rendered sizes, 204/205/304 and HEAD behavior. Typed captures/default/missing/null, namespace restrictions, run-owned origin, cancellation and deadline, post-render checks, atomic state, listener/context caps and real Q14 checkout. |
| M5 OpenAPI | Own version/dialect cases for 3.0/3.1, bounded import, local-reference permission, no remote access or unreviewed schema execution. Current YAML fixture integrity remains a separate baseline. |

## M1.02b and M1.02c implementation sequence

M1.02b implements the approved package on `feat/m1-02-runtime-validation`. It keeps the canonical schemas at the root and exposes byte-identical built copies. The three explicitly named structural APIs and the generic JSON API are covered by runtime, consumer declaration and artifact tests. The build references and typecheck run in dependency order. ESLint enforces both package boundaries. The CI jobs retain their five required names and their immutable action pins. The primary jobs exercise the expanded verification, the minimum job executes both packages, and the full SBOM checks development and runtime dependency paths. [Local evidence and hosted status](implementation-status.md#m102b-json-safety-and-structural-validation)

M1.02c completed the semantic surface on the same branch. The following steps summarize implementation and local verification. Independent source review and hosted verification passed on the published implementation and all five checks passed after merge. [Review and hosted evidence](implementation-status.md#m102-independent-review-and-hosted-acceptance)

1. Complete pure field grammars, uniqueness and cross-field checks in the specified order. Validate syntax and authorization of templates and earlier capture references. Keep rendering and execution with M2/M3.
2. Connect all three definition entry points to safety, version, structure and semantics. Stabilize diagnostics, truncation and the public result types. Verify consumer compilation and native ESM and dependency boundary checks.
3. Run real definition validation on every maintained JSON reference file. Exercise the security/resource, compatibility and minimum-runtime suite. Re-run the local baseline, report hosted status separately, verify the approved graph, record notices and M1.02 evidence. Then prepare one reviewed M1.02 PR with explicit maintainer authorization for remote actions.

ADR-017 remains accepted for its established architecture. The accepted implementation covers structural shape and applicable single-document semantics. Storage owns filesystem access and cross-file guarantees. Template rendering must recheck the resolved values and final output before dispatch or state changes. Ajv compiles only the project-owned schema catalog. [Future storage requirements](11-delivery.md#m103-storage-requirements)

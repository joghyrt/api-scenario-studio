# 18 — Workspace storage

## Status and package boundary

M1.03 is accepted for authorized read-only loading with cross-file acceptance, sampled final consistency verification and immutable workspace snapshots. The implementation passed independent engineering source review and all five required hosted checks before and after merge. M1.04a implements bounded canonical output for individual JSON values. M1.04b implements version 1 revisions in the complete loader under the accepted ADR-019. [M1.03 acceptance](implementation-status.md#m103-final-implementation-acceptance) · [ADR-018](16-decisions.md#adr-018--workspace-storage-architecture-bounded-parsing-and-filesystem-confinement) · [Canonical output and revision](19-canonical-revision.md)

Storage consumes the public Model and Validation packages. Validation owns individual document checks and uses the reviewed Ajv entry point. The pure parser and canonical emitter have an independent ES2023 compilation check with empty ambient types. Storage host modules use named, file-scoped imports for read-only file and path access, strict decoding, byte measurement and SHA-256. Descriptor, reader, framing and final verification test operations remain private to the package.

## Implemented decoded-text parser

`parseJsonText(text: string): JsonParseResult` accepts already decoded text and rejects input longer than 5,242,880 UTF-16 code units before scanning. This is derived from the accepted raw UTF-8 byte budget. The separate byte ingress verifies the actual UTF-8 byte count. The result is a discriminated union of `{ ok: true, value: JsonValue }` and `{ ok: false, diagnostic: JsonParseDiagnostic }`. The result owns newly parsed inert JSON data. Apply the public validation API afterward for compact-size enforcement, defensive ownership and applicable version, structure and semantics.

An original recursive-descent preflight recognizes the [RFC 8259 grammar](https://www.rfc-editor.org/rfc/rfc8259.html): one value, only space, tab, LF and CR as whitespace, strict delimiters and literals, standard quoted strings and escapes, and the decimal number grammar. It rejects trailing input, comments, trailing commas, controls and malformed escapes. A successful preflight authorizes native `JSON.parse` without a reviver. Native syntax disagreement raises `JsonParserInternalError` with a fixed message. Other unexpected errors propagate separately. The application borrows decoded key uniqueness from [I-JSON](https://www.rfc-editor.org/rfc/rfc7493.html) and retains the established Workspace v1 Unicode and numeric policies.

The preflight scans monotonically, tests depth before entering each value's container and decodes each verified key token once using native parsing. A separate set per open object compares decoded names by exact UTF-16 string equality. Quoting style, slash escapes, Unicode escapes and escaped supplementary pairs cannot hide a duplicate. Case and normalization remain significant. At any depth, reject decoded own names `__proto__`, `constructor` and `prototype`, and permit `toString` and `valueOf` as inert data. Duplicate and unsafe-name diagnostics point at the opening quote. The scanner allocates no secondary syntax tree. A complete handwritten parser would also own object construction, escapes and conversion. A third-party parser would require approval and proof of equivalent grammar, decoded key, limit and diagnostic behavior. The chosen design keeps native conversion and incurs a second linear pass plus bounded per-object key storage.

| Boundary | Measurement and handling |
|---|---|
| Approved raw byte limit | M1.03b reader counts up to 5,242,880 bytes plus one EOF probe byte. The decoder accepts only admitted bytes. |
| Depth and document size | Root depth 0, child depth plus one, maximum 64. One root plus up to 200,000 property values or array elements yields 200,001 values and 200,000 edges. Keys add no values or edges. |
| String and key length | Preflight permits 1,048,576 decoded UTF-16 code units each. A literal supplementary character counts as two units. Each escape contributes one unit. |
| Number | Valid number tokens must convert to finite IEEE 754 binary64. Native rounding, underflow and negative zero are preserved. Finite unsafe integers in arbitrary payloads can round. Field-specific integer rules still come from Validation. Canonical output preserves the binary64 value and the sign of zero. |
| Compact JSON size | Existing validation enforces 5,242,880 compact UTF-8 bytes after parse, including any compact expansion of escaped lone surrogate units. |

With the required caller bound, scanner work is proportional to the text length, including failure-coordinate calculation and decoding of disjoint key and number tokens. Set entries are bounded by member counts and input size. These logical bounds constrain work and data volume. Engine representation, temporary allocations and native parsing still affect memory and CPU.

The parser returns a single fail-fast diagnostic with the stable code, fixed message, error severity, zero-based UTF-16 offset and one-based line and UTF-16 column. CRLF counts as one break, as do CR and LF alone. EOF is at `text.length`. String overflow points to the first disallowed unit or the escape's backslash. Non-finite conversion points to the start of the number. Syntax failures point where the expected grammar first fails. Codes are `JSON_TEXT_LIMIT_EXCEEDED`, `INVALID_JSON_SYNTAX`, `DUPLICATE_JSON_KEY`, `UNSAFE_PROPERTY`, `INVALID_JSON_VALUE` and `RESOURCE_LIMIT_EXCEEDED`. The latter carries `depth`, `values-and-edges` or `string-length`. Shared validation codes retain their meanings. Source excerpts, property names, JSON Pointers and native errors are absent. Offsets describe the supplied decoded text.

## Raw-byte decoding

The reader admits at most 5,242,880 raw bytes. The decoder verifies the cap again and rejects a leading UTF-8 BOM with `UTF8_BOM_NOT_ALLOWED`. Node's `TextDecoder('utf-8', { fatal: true, ignoreBOM: true })` rejects malformed, truncated and overlong byte sequences and encoded surrogate code points. `INVALID_UTF8` carries a source slot and fixed text. Byte offsets are unavailable. Valid bytes that fail the grammar, including unescaped NUL, produce parser diagnostics. UTF-16 and UTF-32 are unsupported. The decoder preserves legal U+FEFF inside strings. The parser preserves escaped Unicode code units. [Node.js TextDecoder contract](https://nodejs.org/download/release/v22.21.0/docs/api/util.html#class-utiltextdecoder)

## Filesystem threat model and supported scope

The accepted portable v0.1 contract assumes a trusted local user selects a stable directory on a supported ordinary local filesystem. Treat persisted content and static in-root layout as untrusted. Prevent static path and link escapes before open, check the opened object before reading, and abort on observed changes. Hostile concurrent mutation requires isolation beyond the portable Node path API. Protection against hostile writers requires a stronger isolation mechanism.

| Threat | Handling and residual risk |
|---|---|
| Malicious document content | Validated reference grammar, size/syntax/ownership checks and no executable data. |
| Malicious static layout | Inspect traversed components and canonical containment before opening. Check object type and identity before a read. |
| Links and junctions | Reject detected links at every in-root segment, even if they resolve inside. Reject detectable redirected or unsupported objects. |
| Hard-link aliases | Require reliable identity and exactly one hard link for regular files. Reject repeated identities across workspace references. This depends on filesystem reporting. |
| Ordinary concurrent editor changes | Compare handle, path, ancestor and final-pass evidence. Abort on discrepancies. A multi-file load has no filesystem-wide atomicity. |
| Concurrent file or directory replacement | Changes may occur between separate inspections and a pathname open. Detect persistent identity or metadata differences. Detection is best effort. |
| Hostile local process with write access | Outside supported portable guarantee. Temporary replacement and restoration can escape sampled checks. Enable loading in that threat model only after approved native confinement or OS isolation. |
| Compromised OS or privileged local attacker | Outside the Storage trust boundary. |
| Network, virtual and unusual filesystems | Unsupported initially where stable identity, regular-file behavior or path semantics cannot be established. Portable Node metadata can identify only some unsupported cases. |

### Root selection and filesystem objects

A trusted composition root supplies the explicit selection with a callback that approves the actual canonical directory. Relative input is resolved once against the caller's working directory. Storage accepts spaces and Unicode in the selected directory. It rejects empty/NUL and unsupported UNC, device and drive-relative forms. On Linux, `statfs` identifies selected known network and virtual filesystems. Mapped network drives and other filesystems that provide indistinguishable metadata remain outside the supported local contract.

Canonicalizing a link in the selection or its absolute ancestry is allowed. The callback sees only the canonical path for approval. Storage rechecks the selection and canonical directory identity before returning a capability. A private weak map binds the token to the selected and canonical paths and BigInt identity. The loader rechecks the anchor and refuses a changed selection. No workspace contents select the root.

Allow directories for traversal and regular files for documents. Require positive `dev` and `ino` and the root device throughout traversal. Regular files require `nlink = 1`. Reject detectable symbolic links and junctions in the root, special file types, unsupported identities and cross-volume transitions. Same-device bind mounts and some reparse or network forms can remain undetectable. The policy requires a supported local filesystem. A canonical spelling alone provides no proof of identity.

### Historical M1.03a Node.js 22.21.0 capability probe

| Capability | Windows | Linux | macOS |
|---|---|---|---|
| `realpath`, `lstat`, `open`, `FileHandle.stat/read/close` | Exercised on x64 NTFS | Documented API, unavailable at this checkpoint | Documented API, unavailable at this checkpoint |
| BigInt `dev`, `ino`, `nlink`, `size`, `mtimeNs`, `ctimeNs` | Identity, link counts and timestamp types observed | Documented, FS-dependent reliability | Documented, FS-dependent reliability |
| `O_NOFOLLOW` | Constant absent in tested binary | Expected where exported, final component only | Expected where exported, final component only |
| `O_NONBLOCK` and `O_NOCTTY` | Constants absent in tested binary | Used where exported, untested at this checkpoint | Used where exported, untested at this checkpoint |
| Link checks | File/directory symlinks and junction detected by `lstat` | POSIX symlink expected | POSIX symlink expected |
| Directory opened read-only | Returned a handle. Type check rejects it. | Type check required regardless of open outcome | Type check required regardless of open outcome |

The Windows synthetic probe on 22.21.0 checked ordinary nested regular files, path-relative sibling containment, internal/external symlinks, a symlinked intermediate directory, a junction, a hard-link alias, descriptor/path identity, regular-file and parent replacement, truncation/growth, decoder behavior and cleanup. An open handle kept its original file after rename. The same file identity persisted over sizes 4, 1 and 6. Linux and macOS were unavailable locally at this checkpoint. The Node and vendored libuv sources establish supported contracts and platform distinctions. Exported flags supplement component checks. [Node filesystem](https://nodejs.org/download/release/v22.21.0/docs/api/fs.html) · [Windows libuv](https://github.com/nodejs/node/blob/v22.21.0/deps/uv/include/uv/win.h) · [Unix libuv](https://github.com/nodejs/node/blob/v22.21.0/deps/uv/include/uv/unix.h)

### Cross-platform filesystem verification

The merged implementation's hosted suites exercised real checkout and relocated checkout loading, symlink rejection for file and intermediate components, hard-link and wrong-object rejection, and authorized-root replacement on Windows, Ubuntu and macOS. The real junction test passed on Windows. The earlier M1.03c local verification also ran on Windows NTFS and Debian Linux in Docker. Deterministically scheduled changes to real temporary files and directories exercised observable changes during the final pass.

Deterministic adapter tests separately supplied descriptor and device metadata, controlled short reads, and exercised I/O errors, cleanup and cancellation at chosen operation boundaries. The additional real FIFO, socket and mount experiments remain M1.07 requirements. [Hosted evidence](implementation-status.md#m103-final-implementation-acceptance) · [M1.07 requirements](11-delivery.md#m107-filesystem-security-regression-requirements)

### Confined read sequence and consistency

1. Read the reserved `studio.json` through the same confined path as other documents. A complete supported manifest validator authorizes portable path syntax. After validating reference counts, reject any reference to the manifest before opening references.
2. Before opening each file, recheck the selected root. Inspect each in-root component with `lstat`. Check canonical containment with host-relative paths. Save directory identities and leaf metadata. Reject known aliases using the load-wide file identity set.
3. Open once read-only with only available `O_NOFOLLOW`, `O_NONBLOCK` and `O_NOCTTY` flags. Verify the descriptor's regular file type, identity and metadata. Reinspect the path and ancestors before the first byte. A protective open failure terminates that operation.
4. Allocate the admitted starting size. Read positioned chunks of at most 64 KiB, count actual positive short reads and detect an early EOF. Request a single probe byte after the expected size. A positive probe indicates a change or an exceeded byte budget. An exact boundary with EOF is accepted.
5. Compare the descriptor's metadata after reading and take a third path sample. Verify `dev`, `ino`, mode, `nlink`, size, `mtimeNs` and `ctimeNs` where relevant. Ignore `atime`. Close every acquired handle in `finally`. A reported close failure takes precedence over an earlier failure on that handle.

Abort checkpoints cover resolution, authorization, path sampling, opening, chunk boundaries, documents, cross-file checks, revision records and chunks, final verification and publication. Cleanup is awaited before a cancellation result. In-flight filesystem operations and the trusted authorization callback may delay cancellation. Synchronous decoding, validation, hashing and freezing can delay delivery of abort callbacks. Cancellation is cooperative and has no hard wall-clock deadline. A signal cancelled after publication leaves the accepted snapshot usable.

### Final filesystem consistency

Complete loading records each successful read's path sample and safe source slot once its handle is closed. After cross-file acceptance and any supported-workspace revision computation, it inspects the manifest and referenced sources in load order. Each inspection verifies the selected root, link and object policies, same-device components and canonical containment. It compares every in-root ancestor by device and inode, and the leaf by canonical path, `dev`, `ino`, mode, link count, size, `mtimeNs` and `ctimeNs`. A final root check follows. Files are inspected by metadata without reopening or rereading contents. A vanished, replaced or observably modified source reports `WORKSPACE_CHANGED_DURING_LOAD` with a safe slot and discards any computed revision. Other failures follow the ordinary error policy.

`realpath`, `lstat` and descriptor checks are separate samples. Standard Node lacks portable descriptor-relative traversal. Coverage extends to malicious static layouts and ordinary changes that remain observable at a sample. Restored changes, changes after a source's last sample, undetectable bind mounts and hostile concurrent writers remain outside the guarantee. The supported scope assumes a trusted local user and an ordinary stable local filesystem. Snapshot ownership covers the in-memory data after publication.

## Approved aggregate budgets

| Resource | Inclusive limit |
|---|---:|
| References / total documents | 512 / 513 |
| Services / scenarios / fixtures | 128 / 128 / 256 |
| Raw bytes / compact JSON UTF-8 bytes | 33,554,432 each |
| JSON values / edges | 1,000,000 each |
| Rules across supported services | 10,000 |
| Returned diagnostics | 128, including a truncation marker |
| Logical component inspections | 8,192 |
| Concurrent document reads per load | 1 |

The manifest contributes to all four input budgets. Each parsed tree contributes one fewer edge than values. The equal value ceiling dominates the edge ceiling for nonempty document sets. Compact bytes are measured once per parsed tree. Pre-open size rejection and actual reads enforce raw limits. Each in-root `lstat` counts once during pre-open, post-open, post-read and final inspection. Root and OS-internal `realpath` work have no component charges and are bounded by the document plan.

A steady-state complete load requires `4 × (1 + sum of reference component counts)` visits. For example, 512 four-component references require 8,196 visits, exceeding the 8,192 budget. With one of those references shortened by one component the work fits exactly. These limits apply jointly, so a valid reference count can still exceed the work budget.

The loader retains ordered validated data and only the source bytes required for compatibility. Existing values, the current raw bytes, decoded text, parser output, temporary compact serialization and validator-owned copies can overlap. Logical limits describe admitted data and work. Heap use also depends on runtime representation. The 25 MiB import budget and 20 active listeners are independent. Global snapshot retention belongs to the future workspace manager.

## Public API, diagnostics and compatibility

```typescript
const authorized = await authorizeWorkspaceRoot(selection, approveCanonicalTarget, { signal });
if (authorized.status === 'authorized') {
  const result = await loadWorkspace(authorized.root, { signal });
  if (result.status === 'loaded') {
    const catalog = result.snapshot.getService('catalog');
    const revision = result.snapshot.revision;
  }
}
```

The package exports `authorizeWorkspaceRoot`, `loadWorkspace`, `loadWorkspaceCandidate`, `parseJsonText` and `JsonParserInternalError`. `authorizeWorkspaceRoot` returns `authorized` after canonical target approval and identity verification. Both load operations require the genuine opaque token and accept `{ signal }`. `WorkspaceLoadResult` has `loaded` with a `WorkspaceSnapshot`, `compatibility` with original-byte copy access, or a failure (`invalid`, `filesystem-error`, `aborted` or `internal-error`). Resource rejections are `invalid`. Expected failures and unexpected internal errors carry sanitized diagnostics.

`serializeCanonicalJson` admits and owns generic JSON through Validation, emits the Storage output profile and returns text plus its exact UTF-8 length. The 5 MiB file limit applies independently of input admission and loading. [Serializer API](19-canonical-revision.md#public-storage-api)

Successful read-only loading also permits inputs whose combined canonical representations exceed the 32 MiB raw-source limit. If a separate canonicalized workspace exceeds that limit, the same loader rejects it through the existing raw-byte policy. Test-only round trips cover this boundary without adding persistence operations. [Round-trip and expansion evidence](19-canonical-revision.md#round-trip-and-expansion-evidence)

`loadWorkspaceCandidate` uses the same individual-document pipeline and returns `candidate` with owned ordered document entries on supported input. Candidate values retain the established Model mutability where applicable. This operation's guarantees end at document validation and per-read checks. The complete loader creates its own private candidate and exposes no finalization operation to callers.

Fixed codes and safe source slots identify root, manifest or collection kind and zero-based index. Parser diagnostics retain decoded UTF-16 coordinates. Validation diagnostics retain their original code, safe pointer, `pathExact` and document truncation. Cross-file diagnostics report duplicate IDs, unresolved service references and missing fixture lookups with structural pointers. Arbitrary header and field names stop the pointer at their container and set `pathExact` to false. The 129th observed issue replaces slot 128 with a truncation marker and stops further semantic discovery. Fatal filesystem, cancellation, internal and resource errors terminate processing earlier. Public diagnostics omit canonical paths, workspace identifiers, payload excerpts and raw exceptions.

A newer manifest passes byte, parser, compact and generic validation gates. Only its original bytes are retained and its unknown references are never followed. Under a supported manifest, newer referenced definitions retain only their own original bytes, including whitespace and unknown fields. `copyOriginalBytes()` returns a fresh copy. Definite invalidity and failures take precedence over compatibility. A missing supported service ID is indeterminate when a newer service could supply it. A newer scenario alone leaves the service index complete for supported requests. Complete compatibility checks all successfully read sources in its final filesystem pass. Compatibility carries no runnable data.

## Fixtures and cross-file validation

The namespace is a null-prototype dictionary keyed by exact, case-sensitive manifest-relative paths. `fixtures/catalog/products.json` and `fixtures/payments/products.json` are separate keys, and `fixtures/part_10.data` retains its extension. Own-property lookup preserves an explicit fixture root of `null` and accepts any safe JSON root. Unsafe complete keys are rejected before traversal.

`/fixtures~1products.json/products/0/id` selects the exact key `fixtures/products.json`. The complete loader decodes the first RFC 6901 token once, preserving case and spelling. Empty pointers select the namespace. A missing key requires an explicit own `default` property. A JSON `null` default is present for a compatible template context. Every declared fixture still has to load and validate. Runtime owns suffix lookup, application of defaults and rendered types.

Storage visits fixed and sequence response body and header templates, request body and header templates, and request target segment and query value templates. Within these fields it visits the template AST, interpolation parts and repeated headers. Literal values, defaults, fixtures, initial state, predicates, assertions and extensions remain inert.

| Check | Implemented behavior |
|---|---|
| Reference uniqueness | Existing manifest validation covers exact and ASCII case-collisions across lists. Storage rejects references back to `studio.json` or an identical filesystem object, repeated paths in different kinds and detectable aliases. |
| File existence and kind | Load only explicitly referenced files, by manifest category. Service/scenario public validators check the expected kind. Fixtures accept arbitrary safe JSON. Missing/invalid files prevent a supported snapshot. |
| IDs | Validate unique IDs within each service/scenario namespace across files, reporting the later source. Permit the same text in the two separate namespaces. |
| Scenario requests | Resolve every request `serviceId` against loaded services. |
| Rules and budgets | Count each supported service's rules, including disabled rules, and count a sequence as one rule. Reject 10,001. |
| Fixtures | Construct the namespace and check static key prerequisites. JSON Pointer syntax is a single-document check. |

Cross-file diagnostics follow a deterministic order after individual validation: service IDs and rule budget, scenario IDs, request service references, then fixture lookups in service and scenario order. Unreferenced files including checkout OpenAPI YAML are skipped. M5 owns persisted contract linkage. Q14 requires future HTTP and scenario execution.

## Snapshot ownership

`WorkspaceSnapshot` exposes a deep-readonly manifest, ordered service and scenario arrays, the fixture namespace and a frozen source list. Each source carries its kind, logical manifest slot when applicable, and relative path. `getService`, `getScenario` and `getFixture` provide exact lookup with `undefined` for an absent entry. `getFixture` returns `null` for a present JSON null. Private maps hold service and scenario indexes. Returned definitions are the same frozen objects exposed through the public collections.

The complete loader never publishes its intermediate data. Validation supplies fresh inert JSON trees, so the snapshot freezes them in place within the admitted depth and value bounds. It also freezes the required readonly `revision`, a 64-digit lowercase SHA-256 content identity. Consumers constructing snapshot-shaped values must supply that field. Such structural values carry only the type's shape. The authorized complete loader establishes provenance through private revision computation, final verification and cancellation checks.

The snapshot owns data independently of callers, previous candidates and future loads. The source list omits host paths, filesystem handles and sampled metadata. Exact fixture bytes come from the original confined reads and stay private until hashing finishes. Ordinary fixture bytes, revision records and final-pass observations are absent from returned results. Compatibility preserves only each newer source's owned bytes through defensive copy access. Candidate, compatibility and failure results carry no ordinary accepted revision. [Revision ownership and provenance](19-canonical-revision.md#same-load-ownership-and-snapshot-provenance)

## Node declaration dependencies

Storage adds exact development-only `@types/node@22.20.7` with `undici-types@6.21.0` resolved from `~6.21.0`. Registry SHA-512 matched both archives, which contained MIT texts and declarations with no lifecycle hooks, additional transitive packages or runtime payload. The isolated strict TS 6.0.3 probe and advisory audit passed before the projected workspace lock was accepted. Host and consumer configurations opt in to Node types. Model, Validation and the standalone parser check have empty ambient types. The runtime package graph adds only a link to the public Validation package. [Notices](../THIRD_PARTY_NOTICES.md#storage-node-declarations)

## Delivery and approval gates

The M1.03b and M1.03c local checkpoints established candidate and complete loading respectively. Independent source review and successful PR and main runs closed the implementation gates for the approved read-only scope. Product-level filesystem acceptance still requires the later delivery and quality gates. [Local M1.03c checkpoint](implementation-status.md#m103c-complete-workspace-loading) · [Final implementation acceptance](implementation-status.md#m103-final-implementation-acceptance) · [Quality matrix](15-quality-matrix.md#product-acceptance-criteria)

# 19 — Canonical JSON and workspace revision

M1.04a implements bounded canonical JSON output in Storage. The accepted [strict UTF-8 input profile](18-storage.md#implemented-decoded-text-parser) remains the file-loading contract. M1.04b implements the approved revision framing, same-load source-byte ownership and trusted snapshot provenance under [ADR-019](16-decisions.md#adr-019--canonical-json-serialization-and-workspace-revision-identity). Saving and conflict detection belong to later tasks.

## Canonical output profile

| Aspect | Rule |
|---|---|
| Encoding | Encode the returned text as UTF-8 with no leading BOM. Use LF for formatting and exactly one LF after the root value. Add no other trailing whitespace. |
| Containers | Indent each level with two ASCII spaces. Put each member or element of a nonempty container on its own line. Indent its closing delimiter to the container's depth. Use one ASCII space after a property colon and zero before a colon or comma. Omit trailing commas. Emit empty objects as `{}` and empty arrays as `[]`. |
| Object order | Sort decoded keys recursively in lexicographic UTF-16 code-unit order. Use the same comparison for numeric-looking keys, for example `10` before `2`. Preserve exact case and Unicode spelling. |
| Array order | Emit stored order, including repeated elements. |
| Scalars | Emit `null`, `true`, `false`, a quoted string or a finite binary64 number. Any of these is valid as a standalone generic root. |

Use the ECMAScript number-to-string operation for finite numbers and explicitly emit binary64 negative zero as `-0`. Positive zero emits `0`. Different source spellings of the same signed value produce the same bytes. Parsing already rounds to binary64, for example `9007199254740993` rounds to `9007199254740992`. Underflow can produce signed zero, for example `-1e-9999` becomes `-0`. The output represents the value, with no preserved source number lexeme or additional decimal precision. Field-specific integer and range checks remain in Validation. [ECMAScript Number::toString](https://tc39.es/ecma262/2025/multipage/ecmascript-data-types-and-values.html#sec-numeric-types-number-tostring)

Use ECMAScript's well-formed JSON quoting on primitive strings for both keys and values. Escape quotes, backslashes and U+0000–U+001F, including the standard short escapes. Unicode escapes use lowercase hex. Ordinary non-ASCII scalars and valid surrogate pairs remain literal. An isolated UTF-16 surrogate unit uses an escaped JSON sequence, for example `"\ud800"`, so the emitted bytes are valid UTF-8 and parsing restores the original unit. U+FEFF inside a string, U+2028 and U+2029 remain literal. Solidus and HTML-significant characters receive no special escape. Unicode normalization and case folding are absent. Existing transport text-mode constraints continue to apply where Validation selects that mode. [ECMAScript JSON quoting](https://tc39.es/ecma262/2025/multipage/structured-data.html#sec-quotejsonstring) · [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259.html)

For example, the input `{"z":-0,"2":"two","10":"ten","a":{"b":2,"a":1}}` emits the following text with a final LF.

```json
{
  "10": "ten",
  "2": "two",
  "a": {
    "a": 1,
    "b": 2
  },
  "z": -0
}
```

Independent byte vectors below use hexadecimal, including the final `0a`.

| Input value | Hex bytes |
|---|---|
| `null` | `6e756c6c0a` |
| `true` | `747275650a` |
| Negative zero | `2d300a` |
| Positive zero | `300a` |
| `{}` | `7b7d0a` |
| `[]` | `5b5d0a` |
| String `é中😀` | `22c3a9e4b8adf09f9880220a` |
| String with the single code unit U+D800 | `225c7564383030220a` |

### Evaluated alternatives

| Approach | Assessment |
|---|---|
| Sort into a new object then use whole-object `JSON.stringify` | Enumeration puts array-index properties in ascending numeric order, losing the requested lexical order. The native number policy loses negative zero. Whole-object stringification can consult `toJSON` and allocates its output before the caller can enforce a byte budget. |
| Explicit container emitter with native primitive formatting | Selected. Storage controls the traversal and spacing, preserves the sign of zero, and can stop at the byte limit. Native quoting still handles escaping. |
| Custom numeric and string implementation | Duplicates standard conversion code and adds rounding, escaping and Unicode verification work. |
| RFC 8785 JCS or an external package | JCS uses compact output, ECMAScript number serialization for negative zero and rejects lone surrogates. This profile requires indentation and trailing LF, preserves the sign of zero and escapes lone surrogates. The UTF-16 key comparison is shared with JCS. The project makes no JCS conformance claim and uses no canonicalization dependency. |

[ECMAScript JSON.stringify](https://tc39.es/ecma262/2025/multipage/structured-data.html#sec-json.stringify) · [ECMAScript property order](https://tc39.es/ecma262/2025/multipage/ordinary-and-exotic-objects-behaviours.html#sec-ordinaryownpropertykeys) · [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html)

## Public Storage API

`serializeCanonicalJson(input: unknown): CanonicalSerializationResult` accepts mutable JSON and deeply readonly individual snapshot definitions. A success has readonly `ok: true`, `text` and UTF-8 `byteLength`. A failure has readonly `ok: false`, one diagnostic and `truncated`. It exposes neither partial text nor a host buffer. Serialize individual file data and apply the applicable definition validator when definition validity matters. A workspace snapshot includes runtime lookups and is outside the JSON data boundary.

| Diagnostic code | Meaning and details |
|---|---|
| `INVALID_JSON_INPUT` | Validation rejected the input as unsafe or unsupported. The diagnostic retains its safe nested Validation diagnostics and the result preserves the admission truncation flag. |
| `JSON_INPUT_LIMIT_EXCEEDED` | Validation rejected an input resource limit. Nested details follow the same contract. |
| `CANONICAL_OUTPUT_LIMIT_EXCEEDED` | Canonical output would exceed the existing per-file raw limit. The diagnostic includes `limitBytes: 5242880`. |
| `CANONICAL_SERIALIZATION_INTERNAL_ERROR` | An unexpected internal failure occurred. The diagnostic exposes a fixed message. |

All messages are application-owned. Generic Validation exposes safe array indices and redacts arbitrary property names. The serializer provides no raw exceptions, values or source excerpts.

### Admission, ownership and round trips

The public wrapper calls `validateJsonValue` and emits exclusively the returned owned tree. Validation accepts plain and null-prototype objects and dense arrays holding own enumerable data. It rejects the reserved keys `__proto__`, `constructor` and `prototype`, accessors, symbols, unsupported prototypes, exotic objects, unsupported values, sparse or augmented arrays, cycles and shared container identities. A legitimate JSON-valued `toJSON`, `valueOf` or `toString` property is data. The serializer never calls these input hooks or changes the input. Existing limitations apply to reflective Proxy traps and compromised intrinsics. [Validation ownership](17-validation.md#input-domain-and-ownership)

The internal emitter takes readonly owned data and a synchronous text-chunk sink. It uses ES2023 with no host or Validation imports and compiles with empty ambient types. The public wrapper has no trust flag. The public serializer and the private revision module measure output using `Buffer.byteLength(chunk, 'utf8')`. A quoted key or string is always one chunk, so independent UTF-8 encoding preserves supplementary pairs.

For each successful output, strict reparsing preserves own object membership, array order, string code units, explicit null, absence of optional properties and finite numbers including signed zero. Object insertion order is irrelevant to equality. Unknown fields and template-shaped values remain data. Re-serialization produces identical bytes. Schema and cross-file semantics remain distinct stages. Only the canonical result is required to meet the raw output budget.

## Input and output budgets

Generic Validation retains its inclusive limits of 5,242,880 compact UTF-8 bytes, depth 64 starting at zero, 200,001 values, 200,000 edges and 1,048,576 UTF-16 code units per string or key. The single-document diagnostic budget is 32. Generic admission reports its first issue. Compact accounting uses standard number tokens, charging one byte for either zero sign. String accounting includes quotes and escapes, including six bytes for a lone surrogate and four bytes for a supplementary pair.

The file serializer independently accepts at most 5,242,880 canonical UTF-8 bytes, including escaped data, indentation, separators and the final LF. It measures each emitted chunk before retaining it and promptly stops on overflow. A compact, accepted definition can expand beyond the file budget and still load successfully. In that case the file serializer returns the canonical output limit diagnostic. This distinction preserves read-only workspace eligibility and revision computation.

Validation may hold reflection results, traversal state and an owned copy. Emission retains sorted key references for active objects, stack frames, bounded output chunks and one in-progress quoted token. Joining chunks can briefly retain both chunks and assembled text. An individual quoted token is bounded by the admitted compact budget. These are logical limits, with engine-dependent heap use and execution time. Traversal and token processing cover bounded bytes and values. Sorting also uses comparisons, with common prefixes increasing per-comparison work. For a comparison sort using `O(k log k)` comparisons over an object of `k` keys, the comparison work is bounded by `O(k log k × L)` for key length bound `L`. ECMAScript specifies order rather than a sorting complexity guarantee. The serializer as a whole has no linear-time guarantee.

### Derived emission bounds

Compact JSON already accounts for delimiters, object keys, escapes, commas, colons and finite number tokens. Each edge adds at most 130 bytes for its LF, up to 128 spaces and the optional post-colon space. At depth 64 a container must be empty. Every nonempty container therefore adds at most 127 bytes for its closing LF and indentation, and can be charged to one of its own edges. Each negative zero adds one byte. Counting at most one negative zero per value is sufficient. Include one final LF per document.

```text
canonical bytes ≤ compact bytes + 257 × edges + values + 1
per definition ≤ 5,242,880 + 257 × 200,000 + 200,001 + 1 = 56,842,882
all definitions ≤ 33,554,432 + 257 × 1,000,000 + 1,000,000 + 513
                = 291,554,945
```

For one tree, values equal edges plus one. For a load, the existing independent aggregate value and edge ceilings both equal 1,000,000. The 513 final LFs conservatively cover all definition roots, which are objects. The revision path checks both definition bounds during its first pass and counts each chunk again during hashing. It requires the second pass to emit precisely the first pass's byte count. Both passes reuse the same emitter. The hashing pass supplies each chunk directly to SHA-256 without accumulating the expanded output. Only active traversal state, sorted key lists, a quoted token and bounded temporary encoding allocations are needed. Both passes repeat the enumeration, sorting and quoting work. The bounds apply to logical emitted bytes.

The separate aggregate raw budget bounds fixture bodies at 33,554,432 bytes. Each reference's ASCII path bytes are included in the manifest's compact size, so allow up to 5,242,880 reference path bytes plus 11 for `studio.json`. Add the 43-byte header and up to 513 × 9 bytes of record framing. The resulting conservative maximum hashed frame is 330,356,928 bytes. Measurement and hashing remain available when a definition exceeds the public serializer's 5 MiB output limit.

## Revision framing version 1

Hash the flat byte stream using Node.js `createHash('sha256')`. Hash the binary fields followed by their exact UTF-8 path and content bytes. Format version 1 is independent of Workspace `schemaVersion`.

| Field | Encoding |
|---|---|
| Domain separator | ASCII `API Scenario Studio workspace revision` followed by one NUL. The 39 bytes are `415049205363656e6172696f2053747564696f20776f726b7370616365207265766973696f6e00`. |
| Framing version | Unsigned 16-bit big-endian `00 01`. |
| Document count | Unsigned 16-bit big-endian. The count includes the manifest and ranges from 1 to 513. The fixed header is 43 bytes. |
| Document kind | Unsigned byte `01` for the manifest, `02` for a service, `03` for a scenario and `04` for a fixture. `05` is reserved for future linked contracts. |
| Path length and bytes | Unsigned 32-bit big-endian byte length followed by the exact UTF-8 path. Use `studio.json` for the manifest. |
| Content length and bytes | Unsigned 32-bit big-endian byte length followed by canonical definition bytes including the final LF or the exact original fixture bytes. The fixed overhead per record is nine bytes. |
| Digest representation | Exactly 64 lowercase hexadecimal digits. |

Sort all records together by unsigned lexicographic UTF-8 path byte order, with a shorter prefix first. Every admitted path is ASCII, so ordinal string order gives the same result. Preserve case, slashes, extensions and manifest spelling. This order applies only to the frame. The canonical manifest and public snapshot preserve their stored array order. Framing checks integer ranges and rejects unknown kinds, duplicate paths and broken reference associations.

The stream covers the manifest and its referenced services, scenarios and fixtures. It excludes the standalone checkout OpenAPI YAML, other unreferenced files, absolute roots, filesystem IDs and timestamps, preferences, runtime state, journals, reports and editor artifacts. M5 owns persisted contract linkage. Relocation and equivalent formatting of definitions preserve the revision. Fixture whitespace, line endings and numeric lexemes remain significant, as do logical paths, stored array order, explicit optional fields and the sign of definition zero.

## Same-load ownership and snapshot provenance

The complete authorized load transfers each successfully validated fixture's newly allocated read array into private load state. Decoding and validation use the same bytes. Retaining those arrays adds no filesystem I/O and consumes no second raw input budget. The loader releases their references after hashing, before complete compatibility verification, or on exit after error or cancellation. The snapshot only retains the frozen parsed values, logical source metadata and revision. Reference release permits normal garbage collection. Compatibility retains only the original bytes of newer sources and provides defensive copies on demand.

The loader hashes privately after document and cross-file checks. It then verifies the existing root and source samples with the same load context and budget, constructs the frozen snapshot and checks cancellation before publication. Observed changes during the final verification reject the load and discard the computed hash. Revision processing checks cancellation between records and emitted chunks. Synchronous work observes cancellation only once the signal has been delivered. The sequential filesystem checks retain their existing sampling and TOCTOU limitations. [Filesystem scope](18-storage.md#filesystem-threat-model-and-supported-scope)

Only a successful complete load publishes the required readonly `WorkspaceSnapshot.revision`. Candidate, compatibility, aborted and failed results carry no ordinary revision. TypeScript's structural interface describes shape. Genuine provenance comes from private computation in the authorized loader. The digest identifies content and grants no authorization. Unexpected revision records, missing private bytes, framing overflow, emission mismatches, derived bound violations and crypto failures result in a sanitized Storage internal error.

## Round-trip and expansion evidence

The test round trip authorizes and loads the source, serializes the four checkout definitions and copies the original fixture bytes into a separate temporary workspace. It authorizes and loads that workspace through the same public APIs. It compares exact JSON values, source order, lookups, revision and canonical bytes on re-serialization. A synthetic case also verifies exact property membership, binary64 edge values, signed zero, UTF-16 key ordering, normalization distinctions, isolated surrogate units and nested template and state data.

The empty-workspace manifest contributes 98 canonical bytes to a 161-byte frame. Its fixed revision is `96f815a0de537d75245372d58d4b9e81d03286dab77994c2128cbf639627ba7b`. Five additional independently built framing vectors cover mixed record kinds, signed zero, length framing and Unicode. The fixture and definition bytes in the checkout yield the fixed digest `42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed`.

| Kind | Checkout frame path in byte order | Path bytes | Content bytes |
|---|---|---:|---:|
| 04 | `fixtures/products.json` | 22 | 162 |
| 03 | `scenarios/checkout-recovery.json` | 32 | 1,212 |
| 02 | `services/catalog.json` | 21 | 486 |
| 02 | `services/payments.json` | 22 | 1,284 |
| 01 | `studio.json` | 11 | 355 |

The 3,695-byte frame contains a 43-byte header, 153 bytes of paths and record fields, 162 fixture bytes and 3,337 canonical definition bytes. The checkout LF attributes preserve the exact fixture representation in ordinary Git checkouts.

The individual expansion test hashes a definition that emits 5,510,440 canonical bytes and exceeds the public serializer's limit. The aggregate expansion test starts with 26,347,050 source bytes and a fixed revision of `ce43a52d4eb65f59b4f2b721f2b62e25aec1291d0ec878c966f4c86c7f56ff1a`. Its three canonical definitions occupy 273, 4,331,445 and 4,331,445 bytes. All three fit individually. The five unchanged fixture bodies bring the temporary canonical workspace to 34,877,563 bytes, so the existing 33,554,432-byte raw budget rejects that representation.

### Independently reproduced primary revision vectors

| Workspace | Source or canonical sizes | Frame bytes | SHA-256 |
|---|---|---:|---|
| Empty | 98 canonical manifest bytes | 161 | `96f815a0de537d75245372d58d4b9e81d03286dab77994c2128cbf639627ba7b` |
| Reference checkout | 3,337 canonical definition bytes and 162 original fixture bytes | 3,695 | `42e759adeb64b72a09c4c31be48379b877bedbc7033479924e75dfbf0ecc52ed` |
| Individual expansion | 5,510,440 canonical definition bytes | 5,510,503 | `5595da39c3bbe7e097e5be73442a69458e492d460a8d6aed1975d2213ee2aaa2` |
| Aggregate expansion | 26,347,050 original source bytes and 34,877,563 canonical workspace bytes | 34,877,782 | `ce43a52d4eb65f59b4f2b721f2b62e25aec1291d0ec878c966f4c86c7f56ff1a` |

The independent reviewer reproduced all four vectors. The original hosted PR run passed the checkout round trip and both expansion regressions on Windows, Ubuntu, macOS and the minimum Node.js runtime. [Hosted test results and durations](implementation-status.md#m104-final-implementation-acceptance) · [M1.05 and M1.06 requirements](11-delivery.md#m105-and-m106-persistence-requirements)

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { MAX_AGGREGATE_BYTES, MAX_WORKSPACE_DOCUMENTS } from './budget.js';
import { emitCanonicalJson } from './canonical/emitter.js';
import { checkAbort, manifestSource, rootSource } from './diagnostics.js';
import type { DocumentSource } from './diagnostics.js';
import { MAX_SOURCE_BYTES } from './json/limits.js';
import type { ReadonlyJsonValue } from './json/readonly-value.js';
import type { WorkspaceDocumentCandidate } from './load.js';
import type { DeepReadonly } from './snapshot.js';

export const WORKSPACE_MANIFEST_PATH = 'studio.json';
const domain = 'API Scenario Studio workspace revision\0';
const maxDefinitionBytes = 56_842_882;
const maxAllDefinitionBytes = 291_554_945;
const maxAllPathBytes = MAX_SOURCE_BYTES + WORKSPACE_MANIFEST_PATH.length;
const kinds = { manifest: 0x01, service: 0x02, scenario: 0x03, fixture: 0x04 } as const;

type RevisionRecord = { readonly path: string } & (
  | { readonly kind: 'fixture'; readonly bytes: Uint8Array }
  | { readonly kind: 'manifest' | 'service' | 'scenario'; readonly value: ReadonlyJsonValue }
);

function checkedSize(size: number, max: number): number {
  if (!Number.isSafeInteger(size) || size < 0 || size > max) {
    throw new Error('Workspace revision size invariant failed.');
  }
  return size;
}

/** Internal binary integer helpers also allow exercising range checks without large allocations. */
export function writeFrameLength(bytes: Buffer, offset: number, size: number, width: 2 | 4): void {
  if (width === 2) bytes.writeUInt16BE(checkedSize(size, 0xffff), offset);
  else bytes.writeUInt32BE(checkedSize(size, 0xffff_ffff), offset);
}

function countCanonicalBytes(
  value: ReadonlyJsonValue, limit: number, signal: AbortSignal | undefined, source: DocumentSource,
  write?: (chunk: string) => void,
): number {
  let length = 0;
  emitCanonicalJson(value, (chunk) => {
    checkAbort(signal, source);
    length = checkedSize(length + Buffer.byteLength(chunk, 'utf8'), limit);
    write?.(chunk);
  });
  return length;
}

/** Package-private framing. Only the complete loader supplies production records. */
export function hashRevisionRecords(records: readonly RevisionRecord[], signal: AbortSignal | undefined): string {
  checkAbort(signal, rootSource);
  checkedSize(records.length, MAX_WORKSPACE_DOCUMENTS);
  const hash = createHash('sha256');
  const header = Buffer.alloc(43);
  header.write(domain, 0, 'ascii');
  writeFrameLength(header, 39, 1, 2);
  writeFrameLength(header, 41, records.length, 2);
  hash.update(header);

  // Admitted reference names are ASCII, so ordinal comparison is UTF-8 byte order.
  const sorted = [...records].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const foldedPaths = new Set<string>();
  const fields = Buffer.alloc(5);
  let hasManifest = false;
  let pathBytes = 0;
  let fixtureBytes = 0;
  let definitionBytes = 0;
  for (const record of sorted) {
    checkAbort(signal, manifestSource);
    const { kind, path } = record;
    const folded = path.toLowerCase();
    if (!Object.hasOwn(kinds, kind) || foldedPaths.has(folded) || !/^[A-Za-z0-9._/-]+$/.test(path)
      || path.split('/').some((part) => part === '' || part.endsWith('.'))
      || (kind === 'manifest' ? path !== WORKSPACE_MANIFEST_PATH : folded === WORKSPACE_MANIFEST_PATH)) {
      throw new Error('Workspace revision record invariant failed.');
    }
    foldedPaths.add(folded);
    if (kind === 'manifest') hasManifest = true;

    pathBytes = checkedSize(pathBytes + path.length, maxAllPathBytes);
    fields[0] = kinds[kind];
    writeFrameLength(fields, 1, path.length, 4);
    hash.update(fields);
    hash.update(path, 'utf8');

    if (kind === 'fixture') {
      const length = checkedSize(record.bytes.byteLength, MAX_SOURCE_BYTES);
      fixtureBytes = checkedSize(fixtureBytes + length, MAX_AGGREGATE_BYTES);
      writeFrameLength(fields, 0, length, 4);
      hash.update(fields.subarray(0, 4));
      hash.update(record.bytes);
      continue;
    }
    const limit = Math.min(maxDefinitionBytes, maxAllDefinitionBytes - definitionBytes);
    const length = countCanonicalBytes(record.value, limit, signal, manifestSource);
    definitionBytes += length;
    writeFrameLength(fields, 0, length, 4);
    hash.update(fields.subarray(0, 4));
    const emitted = countCanonicalBytes(record.value, length, signal, manifestSource, (chunk) => {
      hash.update(chunk, 'utf8');
    });
    if (emitted !== length) throw new Error('Workspace revision emission length changed.');
  }
  if (!hasManifest) throw new Error('Workspace revision is missing its manifest.');
  checkAbort(signal, rootSource);
  return hash.digest('hex');
}

export function hashAcceptedWorkspace(
  documents: DeepReadonly<WorkspaceDocumentCandidate>, fixtureSources: ReadonlyMap<string, Uint8Array>,
  signal: AbortSignal | undefined,
): string {
  const { manifest, services, scenarios, fixtures } = documents;
  const records: RevisionRecord[] = [{ kind: 'manifest', path: WORKSPACE_MANIFEST_PATH, value: manifest }];
  const references = {
    service: manifest.services, scenario: manifest.scenarios, fixture: manifest.fixtures ?? [],
  };
  for (const [kind, collection] of [['service', services], ['scenario', scenarios], ['fixture', fixtures]] as const) {
    const paths = references[kind];
    if (paths.length !== collection.length) throw new Error('Workspace revision reference count changed.');
    for (const [index, document] of collection.entries()) {
      const { path, value } = document;
      if (path !== paths[index]) throw new Error('Workspace revision reference path changed.');
      if (kind === 'fixture') {
        const bytes = fixtureSources.get(path);
        if (bytes === undefined) throw new Error('Workspace revision fixture bytes are missing.');
        records.push({ kind, path, bytes });
      } else {
        records.push({ kind, path, value });
      }
    }
  }
  if (fixtureSources.size !== fixtures.length) throw new Error('Unexpected workspace revision fixture bytes.');
  return hashRevisionRecords(records, signal);
}

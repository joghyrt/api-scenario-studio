import { Buffer } from 'node:buffer';
import type { JsonValue, WorkspaceManifest } from '@api-scenario-studio/model';
import { manifestSource, StorageFailure } from './diagnostics.js';
import type { DocumentSource, WorkspaceResource } from './diagnostics.js';

export const MAX_AGGREGATE_BYTES = 33_554_432;
export const MAX_PATH_COMPONENTS = 8192;
export const MAX_WORKSPACE_DOCUMENTS = 513;
const MAX_VALUES = 1_000_000;
const MAX_EDGES = 1_000_000;
const MAX_RULES = 10_000;

export function resourceFailure(resource: WorkspaceResource, source: DocumentSource): StorageFailure {
  return new StorageFailure('invalid', { code: 'RESOURCE_LIMIT_EXCEEDED', resource }, source);
}

export function checkPlan(manifest: WorkspaceManifest): void {
  const fixtures = manifest.fixtures?.length ?? 0;
  const references = manifest.services.length + manifest.scenarios.length + fixtures;
  if (references >= MAX_WORKSPACE_DOCUMENTS) throw resourceFailure('references', manifestSource);
  // One manifest plus this plan is at most 513 documents.
  if (manifest.services.length > 128) throw resourceFailure('services', manifestSource);
  if (manifest.scenarios.length > 128) throw resourceFailure('scenarios', manifestSource);
  if (fixtures > 256) throw resourceFailure('fixtures', manifestSource);
}

export class LoadBudget {
  private raw = 0;
  private compact = 0;
  private values = 0;
  private edges = 0;
  private components = 0;
  private rules = 0;

  get rawRemaining(): number {
    return MAX_AGGREGATE_BYTES - this.raw;
  }

  get rawUsed(): number {
    return this.raw;
  }

  readBytes(size: number, source: DocumentSource): void {
    this.raw += size;
    if (this.raw > MAX_AGGREGATE_BYTES) throw resourceFailure('raw-bytes', source);
  }

  inspectComponent(source: DocumentSource): void {
    this.components += 1;
    if (this.components > MAX_PATH_COMPONENTS) throw resourceFailure('path-components', source);
  }

  admitRules(count: number, source: DocumentSource): void {
    this.rules += count;
    if (this.rules > MAX_RULES) throw resourceFailure('rules', source);
  }

  admitJson(value: JsonValue, count: number, source: DocumentSource): number {
    this.admitCounts(count, source);
    // Parser output is inert. Serialization here measures the existing compact JSON profile.
    const compact = Buffer.byteLength(JSON.stringify(value), 'utf8');
    this.admitCompact(compact, source);
    return compact;
  }

  admitMeasuredJson(compact: number, count: number, source: DocumentSource): void {
    this.admitCounts(count, source);
    this.admitCompact(compact, source);
  }

  private admitCounts(count: number, source: DocumentSource): void {
    this.values += count;
    if (this.values > MAX_VALUES) throw resourceFailure('values', source);
    this.edges += count - 1;
    if (this.edges > MAX_EDGES) throw resourceFailure('edges', source);
  }

  private admitCompact(compact: number, source: DocumentSource): void {
    this.compact += compact;
    if (this.compact > MAX_AGGREGATE_BYTES) throw resourceFailure('compact-bytes', source);
  }
}

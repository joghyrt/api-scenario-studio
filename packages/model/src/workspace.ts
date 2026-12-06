import type { JsonObject } from './json.js';
import type { WorkspaceSchemaVersion } from './schema-version.js';

export interface WorkspaceDefaults {
  readonly seed?: number;
  readonly logicalStart?: string;
}

export interface WorkspaceManifest {
  readonly schemaVersion: WorkspaceSchemaVersion;
  readonly id: string;
  readonly name: string;
  readonly services: readonly string[];
  readonly scenarios: readonly string[];
  readonly fixtures?: readonly string[];
  readonly defaults?: WorkspaceDefaults;
  readonly extensions?: JsonObject;
}

const timestamp = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.[0-9]{3}Z$/;

export function isWorkspaceSeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 0xffff_ffff;
}

export function isWorkspaceLogicalStart(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = timestamp.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day >= 1 && day <= (days[month - 1] ?? 0) &&
    Number(match[4]) <= 23 && Number(match[5]) <= 59 && Number(match[6]) <= 59;
}

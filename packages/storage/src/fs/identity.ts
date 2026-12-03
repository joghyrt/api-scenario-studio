import type { BigIntStats } from 'node:fs';

export function sameIdentity(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

export function hasIdentity(stat: BigIntStats): boolean {
  return stat.dev > 0n && stat.ino > 0n;
}

export function sameMetadata(a: BigIntStats, b: BigIntStats): boolean {
  return sameIdentity(a, b) && a.mode === b.mode && a.nlink === b.nlink
    && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

export function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    && /^E[A-Z0-9]{1,31}$/.test(error.code) ? error.code : undefined;
}

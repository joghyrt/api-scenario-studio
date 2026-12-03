import type { BigIntStats } from 'node:fs';
import { userInfo } from 'node:os';
import { platform } from 'node:process';
import { errorCode } from './identity.js';

export const ordinaryMode = platform === 'win32' ? 'windows' : 'posix';
export const directorySync = platform === 'win32' ? 'unavailable' : 'supported';

function owned(stat: BigIntStats): boolean {
  return stat.uid === BigInt(userInfo().uid);
}

export function ordinaryDirectory(stat: BigIntStats): boolean {
  return stat.isDirectory() && (ordinaryMode === 'windows'
    || (owned(stat) && (stat.mode & 0o7022n) === 0n && (stat.mode & 0o700n) === 0o700n));
}

export function ordinaryDefinition(stat: BigIntStats): boolean {
  return stat.isFile() && stat.nlink === 1n && (ordinaryMode === 'windows'
    ? (stat.mode & 0o200n) !== 0n
    : owned(stat) && (stat.mode & 0o600n) === 0o600n && (stat.mode & 0o7133n) === 0n);
}

// Only an unsupported sync syscall is an unavailable barrier. Opening, identity
// checks and actual I/O failures still fail in their respective phase.
export function directorySyncUnavailable(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'EINVAL' || code === 'ENOTSUP' || code === 'EOPNOTSUPP' || code === 'ENOSYS';
}

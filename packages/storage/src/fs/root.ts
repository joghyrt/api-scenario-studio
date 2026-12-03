import type { BigIntStats } from 'node:fs';
import { lstat, realpath, statfs } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { platform } from 'node:process';
import { checkAbort, Diagnostics, rootSource, StorageFailure } from '../diagnostics.js';
import type { StorageFailureResult } from '../diagnostics.js';
import { errorCode, hasIdentity, sameIdentity } from './identity.js';

const rootBrand: unique symbol = Symbol('AuthorizedWorkspaceRoot');

export type AuthorizedWorkspaceRoot = { readonly [rootBrand]: true };
export type WorkspaceLoadOptions = { readonly signal?: AbortSignal };
export type RootAuthorizationResult =
  | { readonly status: 'authorized'; readonly root: AuthorizedWorkspaceRoot }
  | StorageFailureResult;

export interface RootAnchor {
  readonly selected: string;
  readonly canonical: string;
  readonly identity: BigIntStats;
}

const roots = new WeakMap<AuthorizedWorkspaceRoot, RootAnchor>();
// Linux statfs magic values for selected known network and virtual filesystems.
const unsupportedLinuxTypes = new Set([0x6969n, 0xff534d42n, 0xfe534d42n, 0x517bn, 0x01021997n,
  0x65735546n, 0x9fa0n, 0x62656572n, 0x73757245n, 0x5346414fn]);

function invalidRoot(): StorageFailure {
  return new StorageFailure('filesystem-error', { code: 'WORKSPACE_ROOT_INVALID' }, rootSource);
}

function supportedPath(selection: string): boolean {
  if (selection.length === 0 || selection.includes('\0') || /^[\\/]{2}/.test(selection)) return false;
  if (platform !== 'win32') return !/^[a-z]:/i.test(selection);
  const driveAbsolute = /^[a-z]:[\\/]/i.test(selection);
  if (isAbsolute(selection) && !driveAbsolute) return false;
  const path = driveAbsolute ? selection.slice(2) : selection;
  if (path.includes(':')) return false;
  const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[. ]|$)/i;
  return !path.split(/[\\/]/).some((part) => device.test(part));
}

function rootChanged(): StorageFailure {
  return new StorageFailure('filesystem-error', { code: 'WORKSPACE_CHANGED_DURING_LOAD' }, rootSource);
}

export function withinRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

export function requireAnchor(root: AuthorizedWorkspaceRoot): RootAnchor {
  const anchor = roots.get(root);
  if (anchor === undefined) {
    throw new StorageFailure('filesystem-error', { code: 'WORKSPACE_ROOT_NOT_AUTHORIZED' }, rootSource);
  }
  return anchor;
}

export async function verifyRoot(anchor: RootAnchor, signal: AbortSignal | undefined): Promise<BigIntStats> {
  try {
    checkAbort(signal, rootSource);
    const canonical = await realpath(anchor.selected);
    checkAbort(signal, rootSource);
    if (relative(anchor.canonical, canonical) !== '') throw rootChanged();
    const current = await lstat(anchor.canonical, { bigint: true });
    checkAbort(signal, rootSource);
    if (!current.isDirectory() || !sameIdentity(anchor.identity, current)) throw rootChanged();
    return current;
  } catch (error) {
    if (errorCode(error) !== undefined) throw rootChanged();
    throw error;
  }
}

/** Resolve one trusted selection, ask the caller to approve its actual target, then recheck it. */
export async function authorizeWorkspaceRoot(
  selection: string,
  approveCanonicalTarget: (canonicalPath: string) => boolean | Promise<boolean>,
  options: WorkspaceLoadOptions = {},
): Promise<RootAuthorizationResult> {
  const { signal } = options;
  try {
    checkAbort(signal, rootSource);
    if (!supportedPath(selection)) throw invalidRoot();
    const selected = resolve(selection);
    if (!supportedPath(selected)) throw invalidRoot();
    let anchor: RootAnchor;
    try {
      const canonical = await realpath(selected);
      checkAbort(signal, rootSource);
      if (!supportedPath(canonical)) throw invalidRoot();
      const identity = await lstat(canonical, { bigint: true });
      checkAbort(signal, rootSource);
      if (!identity.isDirectory() || !hasIdentity(identity)) throw invalidRoot();
      if (platform === 'linux') {
        const filesystem = await statfs(canonical, { bigint: true });
        checkAbort(signal, rootSource);
        if (unsupportedLinuxTypes.has(BigInt.asUintN(32, filesystem.type))) {
          throw new StorageFailure('filesystem-error', { code: 'UNSUPPORTED_FILESYSTEM_OBJECT' }, rootSource);
        }
      }
      anchor = { selected, canonical, identity };
    } catch (error) {
      if (errorCode(error) !== undefined) throw invalidRoot();
      throw error;
    }
    const approved = await approveCanonicalTarget(anchor.canonical);
    checkAbort(signal, rootSource);
    if (approved !== true) {
      throw new StorageFailure('filesystem-error', { code: 'WORKSPACE_ROOT_NOT_AUTHORIZED' }, rootSource);
    }
    await verifyRoot(anchor, signal);
    const root: AuthorizedWorkspaceRoot = Object.freeze({ [rootBrand]: true });
    roots.set(root, anchor);
    return { status: 'authorized', root };
  } catch (error) {
    return new Diagnostics().failure(error, rootSource);
  }
}

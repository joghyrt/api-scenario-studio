import { performance } from 'node:perf_hooks';
import { checkAbort, rootSource } from '../diagnostics.js';
import { requireAnchor, verifyRoot } from '../fs/root.js';
import type { AuthorizedWorkspaceRoot, RootAnchor, WorkspaceLoadOptions } from '../fs/root.js';
import { continueAuthorizedLoad } from '../load.js';
import type { IndexedWorkspaceDocuments } from '../load.js';
import { WORKSPACE_MANIFEST_PATH } from '../revision.js';
import { byteEvidence } from './source-evidence.js';
import type { ByteEvidence } from './source-evidence.js';

const grantBrand: unique symbol = Symbol('WorkspaceWriteGrant');
const baseBrand: unique symbol = Symbol('WorkspaceEditBase');
const lifetimeMs = 300_000;

export type WorkspaceWriteGrant = { readonly [grantBrand]: true };
export type WorkspaceEditBase = { readonly [baseBrand]: true };

export type DefinitionTarget =
  | { readonly kind: 'manifest'; readonly id: string; readonly path?: never }
  | { readonly kind: 'service' | 'scenario'; readonly id: string; readonly path: string };

interface WriteApproval {
  readonly canonicalRoot: string;
  readonly target: DefinitionTarget;
  readonly operation: 'replace-existing-v1-definition';
  readonly placement: 'same-parent';
  readonly metadataPolicy: 'qualified-ordinary-files-only';
}

interface EditBaseEvidence extends ByteEvidence {
  readonly root: AuthorizedWorkspaceRoot;
  readonly target: DefinitionTarget;
  readonly revision: string;
}

export interface ClaimedWrite {
  readonly root: AuthorizedWorkspaceRoot;
  readonly anchor: RootAnchor;
  readonly target: DefinitionTarget;
  check(): void;
}

interface GrantRecord {
  readonly root: AuthorizedWorkspaceRoot;
  readonly anchor: RootAnchor;
  readonly target: DefinitionTarget;
  readonly issued: number;
  claimed: boolean;
  revoked: boolean;
}

type AuthorizationFailure = { readonly status: 'rejected' | 'aborted' };
type WriteAuthorizationResult = AuthorizationFailure | {
  readonly status: 'authorized';
  readonly grant: WorkspaceWriteGrant;
  readonly editBase: WorkspaceEditBase;
};

export function targetPath(target: DefinitionTarget): string {
  return target.kind === 'manifest' ? WORKSPACE_MANIFEST_PATH : target.path;
}

function sameTarget(left: DefinitionTarget, right: DefinitionTarget): boolean {
  return left.kind === right.kind && left.id === right.id && left.path === right.path;
}

function copyTarget(target: unknown): DefinitionTarget | undefined {
  try {
    if (typeof target !== 'object' || target === null || Array.isArray(target)) return undefined;
    const prototype: unknown = Object.getPrototypeOf(target);
    if (prototype !== null && prototype !== Object.prototype) return undefined;
    const kind = Object.getOwnPropertyDescriptor(target, 'kind');
    const id = Object.getOwnPropertyDescriptor(target, 'id');
    const path = Object.getOwnPropertyDescriptor(target, 'path');
    if (!ownData(kind) || !ownData(id) || (path !== undefined && !ownData(path))) return undefined;

    const kindValue: unknown = kind.value;
    const idValue: unknown = id.value;
    const pathValue: unknown = path?.value;
    if (typeof idValue !== 'string') return undefined;
    if (kindValue === 'manifest' && pathValue === undefined) return Object.freeze({ kind: kindValue, id: idValue });
    if ((kindValue === 'service' || kindValue === 'scenario') && typeof pathValue === 'string') {
      return Object.freeze({ kind: kindValue, id: idValue, path: pathValue });
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function ownData(descriptor: PropertyDescriptor | undefined): descriptor is PropertyDescriptor {
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}

export function admitsTarget(documents: IndexedWorkspaceDocuments, target: DefinitionTarget): boolean {
  if (target.kind === 'manifest') return documents.manifest.id === target.id;
  const collection = target.kind === 'service' ? documents.services : documents.scenarios;
  return collection.some(({ path, value }) => path === target.path && value.id === target.id);
}

export class WriteNotAuthorized extends Error {}

/** Separate authority instances support deterministic clocks in private tests. */
export function createWriteAuthorization(now: () => number) {
  const grants = new WeakMap<WorkspaceWriteGrant, GrantRecord>();
  const bases = new WeakMap<object, EditBaseEvidence>();

  function verify(grant: GrantRecord): void {
    const elapsed = now() - grant.issued;
    if (grant.revoked || !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= lifetimeMs) {
      throw new WriteNotAuthorized();
    }
  }

  return {
    async request(
      root: AuthorizedWorkspaceRoot, requested: DefinitionTarget,
      approve: (selection: WriteApproval) => boolean | Promise<boolean>, options: WorkspaceLoadOptions = {},
    ): Promise<WriteAuthorizationResult> {
      const { signal } = options;
      try {
        const target = copyTarget(requested);
        if (target === undefined) return { status: 'rejected' };
        const anchor = requireAnchor(root);
        const path = targetPath(target);
        let selected: ByteEvidence | undefined;
        const loaded = await continueAuthorizedLoad(root, options, {
          observe({ bytes, evidence }) {
            if (evidence.source.kind === target.kind && evidence.path === path) selected = byteEvidence(bytes);
          },
          prepare({ documents, revision }) {
            return selected !== undefined && admitsTarget(documents, target)
              ? { ...selected, revision, root, target } : undefined;
          },
        });
        if (loaded.status === 'aborted') return { status: 'aborted' };
        if (loaded.status !== 'continued' || loaded.value === undefined) return { status: 'rejected' };
        const approved = await approve(Object.freeze({
          canonicalRoot: anchor.canonical, target, operation: 'replace-existing-v1-definition',
          placement: 'same-parent', metadataPolicy: 'qualified-ordinary-files-only',
        }));
        checkAbort(signal, rootSource);
        if (approved !== true) return { status: 'rejected' };
        await verifyRoot(anchor, signal);
        const grant: WorkspaceWriteGrant = Object.freeze({ [grantBrand]: true });
        const editBase: WorkspaceEditBase = Object.freeze({ [baseBrand]: true });
        grants.set(grant, { root, anchor, target, issued: now(), claimed: false, revoked: false });
        bases.set(editBase, loaded.value);
        return { status: 'authorized', grant, editBase };
      } catch {
        return { status: signal?.aborted ? 'aborted' : 'rejected' };
      }
    },

    revoke(grant: WorkspaceWriteGrant): void {
      const record = grants.get(grant);
      if (record !== undefined) record.revoked = true;
    },

    claim(root: AuthorizedWorkspaceRoot, grant: WorkspaceWriteGrant): (requested: unknown) => ClaimedWrite {
      const record = grants.get(grant);
      if (record === undefined || record.claimed) throw new WriteNotAuthorized();
      record.claimed = true;
      verify(record);
      if (record.root !== root) throw new WriteNotAuthorized();
      return (requested) => {
        const target = copyTarget(requested);
        if (target === undefined || !sameTarget(record.target, target)) throw new WriteNotAuthorized();
        return { root: record.root, anchor: record.anchor, target: record.target, check: () => verify(record) };
      };
    },

    matchesBase(
      base: unknown, root: AuthorizedWorkspaceRoot, target: DefinitionTarget,
      revision: string, current: ByteEvidence,
    ): boolean {
      const previous = typeof base === 'object' && base !== null ? bases.get(base) : undefined;
      return previous !== undefined && previous.root === root && sameTarget(previous.target, target)
        && previous.revision === revision && previous.length === current.length && previous.sha256 === current.sha256;
    },
  };
}

export type WriteAuthorization = ReturnType<typeof createWriteAuthorization>;
export const writeAuthorization = createWriteAuthorization(() => performance.now());

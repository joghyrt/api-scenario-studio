import { Buffer } from 'node:buffer';
import { authorizeWorkspaceRoot, openWorkspaceEditing } from '@api-scenario-studio/storage';
import type { StorageDiagnostic, StorageSource, WorkspaceSnapshot } from '@api-scenario-studio/storage';
import type { FastifyReply } from 'fastify';
import type { ControlDiagnostic, EditingOverview } from './api.js';
import { controlError, fail } from './security.js';

type EditingWorkspace = Extract<ReturnType<typeof openWorkspaceEditing>, { status: 'opened' }>;
interface Published {
  readonly snapshot: WorkspaceSnapshot;
  leases: number;
}

export interface SnapshotLease {
  readonly snapshot: WorkspaceSnapshot;
  release(): void;
}

export interface ControlWorkspace {
  readonly current: WorkspaceSnapshot | undefined;
  readonly manager: EditingWorkspace | undefined;
  readonly canonicalRoot: string | undefined;
  readonly signal: AbortSignal;
  readonly closing: boolean;
  load(): Promise<boolean>;
  publish(snapshot: WorkspaceSnapshot): boolean;
  blocked(reply: FastifyReply): FastifyReply;
  presentation(): Pick<EditingOverview, 'freshness' | 'editing' | 'diagnostics' | 'truncated'>;
  failure(reply: FastifyReply): FastifyReply;
  refreshFailure(reply: FastifyReply): FastifyReply;
  markEditingFailure(code: string): void;
  canEdit(reply: FastifyReply): boolean;
  reserve(reply: FastifyReply, publication: boolean): (() => void) | undefined;
  pin(reply: FastifyReply): SnapshotLease | undefined;
  close(): Promise<void>;
  release(): void;
}

type SafeStorageDiagnostic = { readonly source: StorageSource; readonly code: string };
const maxDiagnosticBytes = 16 * 1024;
const maxDiagnosticRows = 32;

function projectDiagnostic(entry: StorageDiagnostic | SafeStorageDiagnostic): ControlDiagnostic {
  const source = 'index' in entry.source ? `${entry.source.kind}[${String(entry.source.index)}]` : entry.source.kind;
  if (!('stage' in entry)) return { source, code: entry.code, message: 'Check the referenced workspace definition.' };
  if (entry.stage === 'parser') {
    const { code, message, line, column } = entry.diagnostic;
    return { source, code, message, location: { kind: 'text', line, column } };
  }
  const diagnostic = entry.stage === 'validation' ? entry.diagnostic : entry;
  const { code, message, path, pathExact } = diagnostic;
  return {
    source,
    code,
    message,
    ...(path !== undefined && pathExact !== undefined && { location: { kind: 'field', pointer: path, exact: pathExact } }),
  };
}

export function projectDiagnostics(entries: readonly (StorageDiagnostic | SafeStorageDiagnostic)[], truncated = false) {
  const diagnostics: ControlDiagnostic[] = [];
  let bytes = 2;
  for (const entry of entries) {
    const diagnostic = projectDiagnostic(entry);
    if (diagnostic.code === 'DIAGNOSTICS_TRUNCATED'
      || ('stage' in entry && entry.stage === 'validation' && entry.documentTruncated)) truncated = true;
    bytes += Buffer.byteLength(JSON.stringify(diagnostic)) + Number(diagnostics.length > 0);
    if (diagnostics.length >= maxDiagnosticRows || bytes > maxDiagnosticBytes) return { diagnostics, truncated: true };
    diagnostics.push(diagnostic);
  }
  return { diagnostics, truncated };
}

export async function createWorkspace(path: string, requireCanonicalRoot = false): Promise<ControlWorkspace> {
  let canonicalRoot: string | undefined;
  const root = await authorizeWorkspaceRoot(path, (canonical) => {
    canonicalRoot = canonical;
    return !requireCanonicalRoot || canonical === path;
  });
  let manager: EditingWorkspace | undefined;
  let current: Published | undefined;
  let retiring: Published | undefined;
  let freshness: EditingOverview['freshness'] = 'stale';
  let editing: EditingOverview['editing'] = 'unavailable';
  let diagnostics = root.status === 'authorized' ? projectDiagnostics([]) : projectDiagnostics(root.diagnostics, root.truncated);
  let loadStatus = 'invalid';
  let reserved = false;
  let operation: Promise<void> | undefined;
  let publishing = false;
  let closing = false;
  const shutdown = new AbortController();

  function publish(snapshot: WorkspaceSnapshot): boolean {
    if (closing) return false;
    if (current !== undefined && current.snapshot !== snapshot && current.leases > 0) retiring = current;
    if (current?.snapshot !== snapshot) current = { snapshot, leases: 0 };
    freshness = 'verified';
    if (editing !== 'reconciliation-required') editing = 'available';
    diagnostics = projectDiagnostics([]);
    return true;
  }

  async function load(): Promise<boolean> {
    if (root.status !== 'authorized') return false;
    if (manager === undefined) {
      const opened = openWorkspaceEditing(root.root, { launcherSession: true });
      if (opened.status !== 'opened') return false;
      manager = opened;
    }
    const result = await manager.refresh({ signal: shutdown.signal });
    if (closing) return false;
    loadStatus = result.status;
    if (result.status === 'loaded') {
      editing = result.recoveryRequired ? 'reconciliation-required' : 'available';
      return publish(result.snapshot);
    }
    markFreshnessFailure(result.status === 'root-changed' ? 'ROOT_CHANGED' : 'WORKSPACE_CHANGED');
    if (editing !== 'reconciliation-required') editing = 'refresh-required';
    if ('diagnostics' in result) diagnostics = projectDiagnostics(result.diagnostics, result.truncated);
    if (current === undefined) {
      await manager.close();
      manager = undefined;
    }
    return false;
  }

  await load();

  function blocked(reply: FastifyReply): FastifyReply {
    if (closing) return fail(reply, 503, 'CONTROL_CLOSING', 'Studio is shutting down.');
    if (publishing) return fail(reply, 409, 'SNAPSHOT_BUSY', 'Wait for workspace publication to finish.');
    if (freshness === 'root-changed') return fail(reply, 409, 'ROOT_CHANGED', 'Reopen the workspace from the trusted launcher.');
    return fail(reply, 503, 'WORKSPACE_UNAVAILABLE', 'Refresh the workspace before starting new work.');
  }

  function markFreshnessFailure(code: string): void {
    if (code === 'ROOT_CHANGED') freshness = 'root-changed';
    else if (freshness !== 'root-changed' && ['STALE_REVISION', 'WORKSPACE_CHANGED', 'WORKSPACE_VERSION', 'TARGET_CHANGED', 'SAVE_OUTCOME_UNCERTAIN'].includes(code)) freshness = 'stale';
  }

  return {
    get current() { return current?.snapshot; },
    get manager() { return manager; },
    get canonicalRoot() { return canonicalRoot; },
    get signal() { return shutdown.signal; },
    get closing() { return closing; },
    load,
    publish,
    blocked,
    presentation() {
      return {
        freshness,
        editing,
        ...((diagnostics.diagnostics.length > 0 || diagnostics.truncated) && diagnostics),
      };
    },
    failure(reply: FastifyReply) {
      return reply.code(loadStatus === 'internal-error' ? 500 : 422).send({
        error: controlError(loadStatus === 'compatibility' ? 'WORKSPACE_VERSION' : 'WORKSPACE_UNAVAILABLE', 'Studio could not open this workspace. Check the diagnostics and refresh.', {
          details: diagnostics.diagnostics,
          truncated: diagnostics.truncated,
        }),
      });
    },
    refreshFailure(reply: FastifyReply) {
      const code = freshness === 'root-changed' ? 'ROOT_CHANGED'
        : loadStatus === 'compatibility' ? 'WORKSPACE_VERSION' : 'WORKSPACE_CHANGED';
      const message = code === 'ROOT_CHANGED' ? 'Reopen the workspace from the trusted launcher.'
        : code === 'WORKSPACE_VERSION' ? 'The current workspace uses an unsupported format.'
          : 'Studio could not verify the workspace. Review its diagnostics and refresh.';
      return reply.code(409).send({
        error: controlError(code, message, {
          details: diagnostics.diagnostics,
          truncated: diagnostics.truncated,
        }),
      });
    },
    markEditingFailure(code: string): void {
      if (closing) return;
      markFreshnessFailure(code);
      if (code === 'SAVE_OUTCOME_UNCERTAIN' || code === 'RECONCILIATION_REQUIRED') editing = 'reconciliation-required';
      else if (editing !== 'reconciliation-required' && (freshness !== 'verified' || code === 'SELECTED_BYTES_CHANGED')) {
        editing = 'refresh-required';
      }
    },
    canEdit(reply: FastifyReply): boolean {
      if (editing === 'available' && !closing) return true;
      if (closing) blocked(reply);
      else if (freshness === 'root-changed') blocked(reply);
      else if (editing === 'reconciliation-required') {
        fail(reply, 503, 'RECONCILIATION_REQUIRED', 'Review the workspace and follow the Storage recovery instructions.');
      }
      else fail(reply, 503, 'WRITE_UNAVAILABLE', 'Refresh the workspace before opening or submitting an editor.');
      return false;
    },
    reserve(reply: FastifyReply, publication: boolean): (() => void) | undefined {
      if (closing) {
        blocked(reply);
        return undefined;
      }
      if (reserved || (publication && retiring !== undefined)) {
        fail(reply, 409, 'SNAPSHOT_BUSY', 'A workspace version is in use. Finish the active work and try again.');
        return undefined;
      }
      reserved = true;
      publishing = publication;
      let finish: (() => void) | undefined;
      operation = new Promise<void>((resolve) => { finish = resolve; });
      return () => { reserved = false; publishing = false; operation = undefined; finish?.(); };
    },
    pin(reply: FastifyReply): SnapshotLease | undefined {
      const slot = current;
      if (closing || publishing || freshness !== 'verified' || slot === undefined) {
        blocked(reply);
        return undefined;
      }
      slot.leases += 1;
      let held = true;
      return {
        snapshot: slot.snapshot,
        release() {
          if (!held) return;
          held = false;
          slot.leases -= 1;
          if (retiring === slot && slot.leases === 0) retiring = undefined;
        },
      };
    },
    async close(): Promise<void> {
      closing = true;
      shutdown.abort();
      const owned = operation;
      const storage = manager;
      let outcome = await storage?.close();
      await owned;
      while (outcome === 'pending') outcome = await storage?.close();
      if (outcome === 'recovery-required') throw new Error('Storage requires writer recovery.');
    },
    release(): void {
      current = undefined;
      retiring = undefined;
    },
  };
}

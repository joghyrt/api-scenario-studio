import { randomBytes } from 'node:crypto';
import { serializeCanonicalJson } from '@api-scenario-studio/storage';
import type { WorkspaceDefinitionEditor, WorkspaceDefinitionTarget } from '@api-scenario-studio/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ControlError, DraftCheck, EditorOpening, SaveReceipt } from './api.js';
import { controlError, editLimit, fail, field, useBodyParser } from './security.js';
import type { createSecurity } from './security.js';
import { projectDiagnostics } from './workspace.js';
import type { ControlWorkspace } from './workspace.js';

type Target = Exclude<WorkspaceDefinitionTarget, { kind: 'manifest' }>;
interface Editor {
  readonly storage: WorkspaceDefinitionEditor;
  readonly target: Target;
  readonly attempts: Map<string, SaveReceipt>;
  touched: number;
  busy: boolean;
}

const idle = 30 * 60 * 1000;
const handlePattern = /^[0-9a-f]{32}$/u;
const revisionPattern = /^"[0-9a-f]{64}"$/u;

export function newHandle(): string {
  return randomBytes(16).toString('hex');
}

export function isHandle(value: unknown): value is string {
  return typeof value === 'string' && handlePattern.test(value);
}

function condition(request: FastifyRequest, reply: FastifyReply): string | undefined {
  const tag = field(request, 'if-match');
  if (tag === undefined) {
    fail(reply, 428, 'PRECONDITION_REQUIRED', 'Supply the opening workspace revision.');
    return undefined;
  }
  if (!revisionPattern.test(tag)) {
    fail(reply, 400, 'INVALID_PRECONDITION', 'Supply one strong workspace revision tag.');
    return undefined;
  }
  return tag.slice(1, -1);
}

const errors: Readonly<Record<string, readonly [number, string, string]>> = {
  INVALID_DRAFT: [422, 'INVALID_DRAFT', 'Correct the draft diagnostics before saving.'],
  UNSUPPORTED_VERSION: [422, 'INVALID_DRAFT', 'Use the supported Workspace v1 format.'],
  IDENTITY_CHANGED: [422, 'IDENTITY_CHANGED', 'Keep the existing definition and child IDs.'],
  TOPOLOGY_CHANGED: [422, 'IDENTITY_CHANGED', 'Keep the existing workspace file topology.'],
  CANONICAL_LIMIT: [422, 'EDIT_SIZE_LIMIT', 'The canonical definition exceeds the editing limit.'],
  PROPOSED_WORKSPACE_INVALID: [422, 'PROPOSED_WORKSPACE_INVALID', 'The draft would make the workspace invalid.'],
  STALE_REVISION: [412, 'STALE_REVISION', 'Refresh the workspace and review your draft against the current definition.'],
  OPENING_REVISION_MISMATCH: [412, 'EDIT_BASE_EXPIRED', 'Reopen the editor and review your draft.'],
  SELECTED_BYTES_CHANGED: [409, 'SELECTED_BYTES_CHANGED', 'The selected file bytes changed. Refresh and reopen the editor.'],
  SOURCE_CHANGED: [409, 'WORKSPACE_CHANGED', 'The workspace changed during verification. Refresh before editing.'],
  CURRENT_WORKSPACE_INVALID: [409, 'WORKSPACE_CHANGED', 'The current workspace could not be verified.'],
  CURRENT_WORKSPACE_UNSUPPORTED_VERSION: [409, 'WORKSPACE_VERSION', 'The current workspace uses an unsupported format.'],
  EDIT_BASE_CONFLICT: [409, 'EDIT_BASE_EXPIRED', 'Reopen the editor and review your draft.'],
  EDIT_BASE_EXPIRED: [409, 'EDIT_BASE_EXPIRED', 'Reopen the editor and review your draft.'],
  UNRELATED_EDIT_BASE: [409, 'EDIT_BASE_EXPIRED', 'Reopen the editor and review your draft.'],
  ROOT_CHANGED: [409, 'ROOT_CHANGED', 'Reopen the workspace from the trusted launcher.'],
  TARGET_CHANGED: [409, 'TARGET_CHANGED', 'The selected definition changed. Refresh and review your draft.'],
  OWNER_BUSY: [409, 'WRITER_BUSY', 'Another writer owns the workspace. Try again after it completes.'],
  QUEUE_FULL: [409, 'WRITER_BUSY', 'The workspace writer is busy.'],
  QUEUE_TIMEOUT: [409, 'WRITER_BUSY', 'The workspace writer did not become available.'],
  ABORTED: [503, 'WRITE_UNAVAILABLE', 'The Storage operation was interrupted.'],
  EDITOR_CLOSED: [503, 'WRITE_UNAVAILABLE', 'The Storage editor is unavailable. Reopen it before saving.'],
  WRITE_NOT_AUTHORIZED: [503, 'WRITE_UNAVAILABLE', 'Storage could not authorize this exact save.'],
  INVALID_SUBMISSION: [503, 'WRITE_UNAVAILABLE', 'The submitted edit is unavailable.'],
  CONSENT_EXPIRED: [503, 'WRITE_UNAVAILABLE', 'Save authorization expired.'],
  UNSUPPORTED_METADATA: [503, 'WRITE_UNAVAILABLE', 'This file does not meet the ordinary-file editing requirements.'],
  SNAPSHOT_BUSY: [409, 'SNAPSHOT_BUSY', 'Wait for the active workspace operation to finish.'],
  SAVE_IN_PROGRESS: [409, 'SAVE_IN_PROGRESS', 'Wait for the current edit operation to finish.'],
};

function storageError(reason: string, uncertain: boolean, closing: boolean) {
  if (uncertain) return [500, 'SAVE_OUTCOME_UNCERTAIN', 'Keep your draft and review the current workspace before taking another action.'] as const;
  if (closing) return [503, 'CONTROL_CLOSING', 'Studio is shutting down.'] as const;
  return Object.hasOwn(errors, reason) ? errors[reason] ?? ioError : ioError;
}

const ioError = [500, 'SAVE_IO_FAILED', 'Storage could not complete the edit operation.'] as const;

export function serializeDefinition(definition: unknown): string {
  const encoded = serializeCanonicalJson(definition, { compact: true });
  if (!encoded.ok) throw new Error('Verified definition could not be serialized.');
  return encoded.text;
}

export function registerEditors(app: FastifyInstance, workspace: ControlWorkspace, security: ReturnType<typeof createSecurity>) {
  const editors = new Map<string, Editor>();
  let activated = false;

  function closeEditor(id: string, editor: Editor): void {
    editor.storage.close();
    editors.delete(id);
  }

  function sweep(): void {
    const now = performance.now();
    for (const [id, editor] of editors) {
      if (!editor.busy && now - editor.touched >= idle) closeEditor(id, editor);
    }
  }
  const timer = setInterval(sweep, 60_000);
  timer.unref();

  function find(id: string | undefined, reply: FastifyReply): Editor | undefined {
    if (!isHandle(id)) {
      fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid editor identifier.');
      return undefined;
    }
    sweep();
    const editor = editors.get(id);
    if (editor === undefined) fail(reply, 404, 'EDITOR_NOT_FOUND', 'This editor is no longer available.');
    else editor.touched = performance.now();
    return editor;
  }

  function expectCurrent(revision: string, reply: FastifyReply): boolean {
    if (workspace.current?.revision === revision) return true;
    const current = workspace.current?.revision;
    const error = controlError('STALE_REVISION', 'Review the draft against the current workspace revision.', current === undefined ? {} : { revisionConflict: { expected: revision, current } });
    reply.code(412).send({ error });
    return false;
  }

  for (const [segment, kind] of [['services', 'service'], ['scenarios', 'scenario']] as const) {
    const path = `/api/v1/${segment}/:id`;
    app.get<{ Params: { id: string } }>(path + '/definition', ({ params }, reply) => {
      const snapshot = workspace.current;
      if (snapshot === undefined) return workspace.failure(reply);
      const definition = kind === 'service' ? snapshot.getService(params.id) : snapshot.getScenario(params.id);
      if (definition === undefined) return fail(reply, 404, 'DEFINITION_NOT_FOUND', 'This definition is absent from the opened workspace.');
      return reply.header('etag', `"${snapshot.revision}"`).type('application/json; charset=utf-8')
        .send(`{"revision":"${snapshot.revision}","definition":${serializeDefinition(definition)}}`);
    });

    app.post<{ Params: { id: string } }>(path + '/editors', async (request, reply) => {
      const { id } = request.params;
      const revision = condition(request, reply);
      if (revision === undefined || !workspace.canEdit(reply) || !expectCurrent(revision, reply)) return reply;
      const activation = field(request, 'x-studio-editing');
      if (activation !== undefined && activation !== 'activate') {
        return fail(reply, 400, 'INVALID_REQUEST', 'The editing activation value is invalid.');
      }
      if (!activated && activation !== 'activate') {
        return fail(reply, 503, 'WRITE_UNAVAILABLE', 'Confirm editing for the selected local workspace first.');
      }
      sweep();
      if (editors.size >= 4) return fail(reply, 429, 'EDIT_CAPACITY', 'Close an editor before opening another.');
      const snapshot = workspace.current;
      const definitions = kind === 'service' ? snapshot?.services : snapshot?.scenarios;
      const index = definitions?.findIndex((definition) => definition.id === id);
      const relativePath = snapshot?.sources.find((source) => source.kind === kind && source.index === index)?.path;
      if (relativePath === undefined) return fail(reply, 404, 'DEFINITION_NOT_FOUND', 'This definition is absent from the opened workspace.');
      const release = workspace.reserve(reply, false);
      if (release === undefined) return reply;
      try {
        const target = { kind, id, path: relativePath };
        const opening = await workspace.manager?.openDefinition(target, {
          expectedRevision: revision,
          maxCanonicalBytes: editLimit,
          signal: workspace.signal,
        });
        if (opening?.status === 'opened') {
          if (workspace.closing) {
            opening.editor.close();
            return workspace.blocked(reply);
          }
          activated = true;
          const editorId = newHandle();
          editors.set(editorId, { storage: opening.editor, target, attempts: new Map(), touched: performance.now(), busy: false });
          const result: EditorOpening = { editorId, revision: opening.editor.revision, text: opening.text };
          return reply.code(201).send(result);
        }
        return sendOpeningError(reply, workspace, opening?.status);
      }
      finally {
        release();
      }
    });
  }

  app.get<{ Params: { id: string; attemptId: string } }>('/api/v1/editors/:id/attempts/:attemptId', ({ params }, reply) => {
    if (!isHandle(params.attemptId)) return fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid attempt identifier.');
    const editor = find(params.id, reply);
    if (editor === undefined) return reply;
    const receipt = editor.attempts.get(params.attemptId);
    if (receipt === undefined) return fail(reply, 404, 'ATTEMPT_NOT_FOUND', 'This save attempt is no longer available.');
    return reply.send(receipt);
  });

  app.delete<{ Params: { id: string } }>('/api/v1/editors/:id', ({ params }, reply) => {
    if (workspace.closing) return workspace.blocked(reply);
    if (!isHandle(params.id)) return fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid editor identifier.');
    sweep();
    const editor = editors.get(params.id);
    if (editor?.busy) return fail(reply, 409, 'SAVE_IN_PROGRESS', 'Wait for the current edit operation to finish.');
    if (editor !== undefined) closeEditor(params.id, editor);
    return reply.code(204).send();
  });

  function draftRoute(handler: (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply, text: string) => Promise<FastifyReply>) {
    return async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      try {
        const body: unknown = request.body;
        if (typeof body !== 'string' && (body !== undefined || field(request, 'content-length') !== '0')) {
          return fail(reply, 400, 'INVALID_REQUEST', 'Studio could not read this UTF-8 draft.');
        }
        return await handler(request, reply, body ?? '');
      }
      finally {
        security.releaseBody(request);
      }
    };
  }

  app.register((scope, _opts, done) => {
    useBodyParser(scope);
    const options = { bodyLimit: editLimit, config: { bodyPolicy: 'draft' as const } };
    scope.post<{ Params: { id: string } }>('/api/v1/editors/:id/validate', options, draftRoute(async (request, reply, text) => {
      const revision = condition(request, reply);
      if (revision === undefined) return reply;
      const editor = find(request.params.id, reply);
      if (editor === undefined || !workspace.canEdit(reply) || !expectCurrent(revision, reply)) return reply;
      if (editor.storage.revision !== revision) return fail(reply, 412, 'STALE_REVISION', 'The editor revision does not match.');
      const release = workspace.reserve(reply, false);
      if (release === undefined) return reply;
      editor.busy = true;
      try {
        const result = await editor.storage.validateDraft(text, { maxCanonicalBytes: editLimit, signal: workspace.signal });
        if (result.status === 'valid' || result.status === 'invalid') {
          const projected = result.status === 'valid' ? projectDiagnostics([]) : projectDiagnostics(result.diagnostics, result.truncated);
          const diagnostics: DraftCheck = {
            status: result.status,
            ...projected,
            ...(result.status === 'invalid' && projected.diagnostics.length === 0 && {
              diagnostics: [{ source: editor.target.kind, code: result.reason, message: storageError(result.reason, false, false)[2] }],
            }),
          };
          return reply.send(diagnostics);
        }
        const [status, code, message] = storageError(result.reason, result.status === 'uncertain', workspace.closing);
        workspace.markEditingFailure(code);
        return fail(reply, status, code, message);
      }
      finally {
        editor.busy = false;
        editor.touched = performance.now();
        release();
      }
    }));

    for (const [segment, kind] of [['services', 'service'], ['scenarios', 'scenario']] as const) {
      scope.put<{ Params: { id: string } }>(`/api/v1/${segment}/:id/definition`, options, draftRoute(async (request, reply, text) => {
        const revision = condition(request, reply);
        const editorId = field(request, 'x-studio-editor');
        const attemptId = field(request, 'x-studio-attempt');
        if (revision === undefined) return reply;
        if (editorId === undefined) return fail(reply, 428, 'PRECONDITION_REQUIRED', 'Supply the editor association.');
        if (!isHandle(attemptId)) return fail(reply, 400, 'INVALID_REQUEST', 'Supply a valid save attempt identifier.');
        const editor = find(editorId, reply);
        if (editor === undefined) return reply;
        if (editor.target.kind !== kind || editor.target.id !== request.params.id) {
          return fail(reply, 404, 'EDITOR_NOT_FOUND', 'This editor is absent for the supplied definition.');
        }
        if (editor.attempts.has(attemptId)) return fail(reply, 409, 'ATTEMPT_ALREADY_USED', 'Read the existing save receipt.');
        if (editor.attempts.size >= 8) return fail(reply, 409, 'ATTEMPT_CAPACITY', 'Reopen the editor and review your draft before saving.');
        if (!workspace.canEdit(reply) || !expectCurrent(revision, reply)) return reply;
        if (editor.storage.revision !== revision) return fail(reply, 412, 'STALE_REVISION', 'The editor revision does not match.');
        const release = workspace.reserve(reply, true);
        if (release === undefined) return reply;
        editor.busy = true;
        editor.attempts.set(attemptId, { attemptId, status: 'pending' });
        function settle(status: number, error: ControlError['error'], uncertain = false) {
          if (workspace.closing) return reply.code(status).send({ error });
          workspace.markEditingFailure(error.code);
          editor?.attempts.set(attemptId ?? '', { attemptId: attemptId ?? '', status: uncertain ? 'uncertain' : 'rejected', error });
          return reply.code(status).send({ error });
        }
        try {
          if (!editor.storage.setDraft(text)) {
            return settle(409, controlError('EDIT_BASE_EXPIRED', 'Reopen the editor and review your draft.', { attemptId }));
          }
          let approved = false;
          const target = editor.target;
          const result = await editor.storage.save((selection) => {
            if (approved || workspace.closing || !activated || editor.attempts.get(attemptId)?.status !== 'pending'
              || selection.canonicalRoot !== workspace.canonicalRoot || selection.target.kind !== target.kind
              || selection.target.id !== target.id || selection.target.path !== target.path || selection.text !== text
              || editor.storage.revision !== revision || workspace.current?.revision !== revision) return false;
            approved = true;
            return true;
          }, { includeVerifiedSnapshot: true, maxCanonicalBytes: editLimit, signal: workspace.signal });
          if ('reason' in result) {
            if (result.rootChanged) workspace.markEditingFailure('ROOT_CHANGED');
            const uncertain = result.status === 'uncertain';
            const [status, code, message] = storageError(result.reason, uncertain, workspace.closing);
            const { diagnostics, truncated } = projectDiagnostics(result.diagnostics ?? [], result.truncated);
            return settle(status, controlError(code, message, { attemptId, truncated, details: diagnostics }), uncertain);
          }
          if (!workspace.publish(result.snapshot)) {
            return settle(500, controlError('SAVE_OUTCOME_UNCERTAIN', 'Verify the current workspace after restarting Studio.', { attemptId }), true);
          }
          const receipt: SaveReceipt = {
            attemptId,
            status: result.status,
            revision: result.revision,
            ...(result.directorySync !== undefined && { directorySync: result.directorySync }),
            warnings: (result.warnings ?? []).map((code) => ({
              source: kind,
              code,
              message: 'Storage verified the save with a filesystem synchronization warning.',
            })),
          };
          editor.attempts.set(attemptId, receipt);
          return reply.send(receipt);
        }
        catch {
          return settle(500, controlError('SAVE_OUTCOME_UNCERTAIN', 'Verify the current workspace before submitting another save.', { attemptId }), true);
        }
        finally {
          editor.busy = false;
          editor.touched = performance.now();
          release();
        }
      }));
    }
    done();
  });

  return {
    stop() { clearInterval(timer); },
    release() { editors.clear(); activated = false; },
  };
}

function sendOpeningError(reply: FastifyReply, workspace: ControlWorkspace, state: string | undefined) {
  switch (state) {
    case 'revision-mismatch':
      workspace.markEditingFailure('STALE_REVISION');
      return fail(reply, 412, 'STALE_REVISION', 'Refresh before reopening the editor.');
    case 'root-changed':
      workspace.markEditingFailure('ROOT_CHANGED');
      return fail(reply, 409, 'ROOT_CHANGED', 'Reopen the workspace from the trusted launcher.');
    case 'edit-size-limit':
      return fail(reply, 422, 'EDIT_SIZE_LIMIT', 'This definition exceeds the editing limit.');
    case 'reconciliation-required':
      workspace.markEditingFailure('RECONCILIATION_REQUIRED');
      return fail(reply, 503, 'RECONCILIATION_REQUIRED', 'Review the workspace before editing.');
    case 'busy':
      return fail(reply, 409, 'SNAPSHOT_BUSY', 'Wait for the current workspace operation to finish.');
    case 'invalid':
    case 'filesystem-error':
    case 'internal-error':
      workspace.markEditingFailure('WORKSPACE_CHANGED');
      return fail(reply, 409, 'WORKSPACE_CHANGED', 'Refresh before reopening the editor.');
    case 'compatibility':
      workspace.markEditingFailure('WORKSPACE_VERSION');
      return fail(reply, 409, 'WORKSPACE_VERSION', 'The current workspace uses an unsupported format.');
    case 'target-changed':
      workspace.markEditingFailure('TARGET_CHANGED');
      return fail(reply, 409, 'TARGET_CHANGED', 'Refresh before reopening the editor.');
    default:
      return fail(reply, 503, 'WRITE_UNAVAILABLE', 'Storage could not open this editor.');
  }
}

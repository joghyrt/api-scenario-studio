import type {
  ControlDiagnostic,
  ControlSession,
  DraftCheck,
  EditingOverview,
  EditorOpening,
  ListenerStatus,
  OwnedListener,
  ProbeResult,
  RunDetail,
  RunList,
  RunRequest,
  RunSummary,
  SaveReceipt,
  ScenarioDefinitionView,
  ServiceDetails,
  ServiceRequests,
} from '@api-scenario-studio/control-server';
import { editText } from './edit-text.js';
import { text } from './text.js';

export class StudioError extends Error {
  constructor(message: string, readonly diagnostics: readonly ControlDiagnostic[] = [], readonly code?: string, readonly truncated = false) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type RequestOptions = { readonly body?: string; readonly asText?: boolean; readonly headers?: Record<string, string> };
export type DefinitionTarget = { readonly kind: 'services' | 'scenarios'; readonly id: string };

function definitionPath(target: DefinitionTarget) { return `/${target.kind}/${target.id}`; }

function requireUtf8Draft(body: string): void {
  if (/[\uD800-\uDFFF]/u.test(body)) throw new StudioError(editText.utf8Draft, [], 'INVALID_DRAFT');
}

export function opaqueId(): string {
  return crypto.randomUUID().replaceAll('-', '');
}

async function request(path: string, headers: HeadersInit, method: Method, signal?: AbortSignal, options?: RequestOptions): Promise<unknown> {
  const timeout = AbortSignal.timeout(method === 'GET' ? 5_000 : 15_000);
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    ...(options?.body !== undefined && { body: options.body }),
    signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
  });
  if (response.status === 204) return undefined;
  if (response.ok && options?.asText === true) return response.text();
  const data: unknown = await response.json();
  if (response.ok) return data;
  if (response.status === 401) throw new StudioError(text.disconnected);
  if (!isRecord(data) || !isRecord(data.error) || typeof data.error.message !== 'string') {
    throw new StudioError(text.serverError);
  }
  const details: unknown = data.error.details;
  const diagnostics = Array.isArray(details) ? details.filter((item: unknown): item is ControlDiagnostic =>
    isRecord(item) && typeof item.source === 'string' && typeof item.code === 'string' && typeof item.message === 'string') : [];
  throw new StudioError(data.error.message, diagnostics, typeof data.error.code === 'string' ? data.error.code : undefined, data.error.truncated === true);
}

export function launchToken(): string | null {
  const fragment = window.location.hash;
  const token = new URLSearchParams(fragment.slice(1)).get('bootstrap');
  if (token !== null) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

export async function connect(token: string): Promise<StudioClient> {
  const data = await request('/session', { 'x-studio-bootstrap': token }, 'POST');
  if (!isRecord(data) || typeof data.sessionToken !== 'string' || typeof data.csrfToken !== 'string') {
    throw new StudioError(text.launch);
  }
  return new StudioClient({ sessionToken: data.sessionToken, csrfToken: data.csrfToken });
}

export class StudioClient {
  private readonly actions = new Map<string, Promise<unknown>>();

  constructor(private readonly session: ControlSession) {}

  // These responses come from the same-origin, authenticated Control API. The
  // server validates and owns workspace data before constructing these DTOs.
  private async send<T>(path: string, method: Method, signal?: AbortSignal, options?: RequestOptions): Promise<T> {
    return await request(path, {
      authorization: `Bearer ${this.session.sessionToken}`,
      ...(method === 'GET' ? {} : { 'x-studio-csrf': this.session.csrfToken }),
      ...options?.headers,
    }, method, signal, options) as T;
  }

  workspace() { return this.send<EditingOverview>('/workspace', 'GET'); }
  scenario(id: string, signal: AbortSignal) {
    return this.send<ScenarioDefinitionView>(`/scenarios/${id}/definition`, 'GET', signal);
  }
  refresh() { return this.send<EditingOverview>('/workspace/refresh', 'POST'); }
  stopOwned(id: string) { return this.send<OwnedListener>(`/listeners/${id}/stop`, 'POST'); }
  async definitionSource(target: DefinitionTarget) {
    const text = await this.send<string>(definitionPath(target) + '/definition', 'GET', undefined, { asText: true });
    const opening = /^\{"revision":"([0-9a-f]{64})","definition":/u.exec(text);
    const revision = opening?.[1];
    if (opening === null || revision === undefined || !text.endsWith('}')) throw new StudioError(editText.reviewUnavailable);
    return { revision, text: text.slice(opening[0].length, -1) };
  }
  openEditor(target: DefinitionTarget, revision: string, activate: boolean) {
    return this.send<EditorOpening>(definitionPath(target) + '/editors', 'POST', undefined, {
      headers: { 'if-match': `"${revision}"`, ...(activate && { 'x-studio-editing': 'activate' }) },
    });
  }
  async validateDraft(editor: EditorOpening, body: string) {
    requireUtf8Draft(body);
    return this.send<DraftCheck>(`/editors/${editor.editorId}/validate`, 'POST', undefined, {
      body,
      headers: { 'if-match': `"${editor.revision}"`, 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  async saveDraft(target: DefinitionTarget, editor: EditorOpening, attempt: string, body: string) {
    requireUtf8Draft(body);
    return this.send<SaveReceipt>(definitionPath(target) + '/definition', 'PUT', undefined, {
      body,
      headers: {
        'if-match': `"${editor.revision}"`,
        'content-type': 'text/plain; charset=utf-8',
        'x-studio-editor': editor.editorId,
        'x-studio-attempt': attempt,
      },
    });
  }
  closeEditor(id: string) { return this.send<void>(`/editors/${id}`, 'DELETE'); }
  receipt(id: string, attempt: string) { return this.send<SaveReceipt>(`/editors/${id}/attempts/${attempt}`, 'GET'); }
  runs(signal: AbortSignal) { return this.send<RunList>('/runs', 'GET', signal); }
  run(id: string, signal: AbortSignal) { return this.send<RunDetail>(`/runs/${id}`, 'GET', signal); }
  startRun(body: RunRequest, requestId: string) {
    return this.send<RunSummary>('/runs', 'POST', undefined, {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-studio-run-request': requestId },
    });
  }
  repeatRun(id: string, requestId: string) {
    return this.send<RunSummary>(`/runs/${id}/replay`, 'POST', undefined, {
      headers: { 'x-studio-run-request': requestId },
    });
  }
  cancelRun(id: string) { return this.send<RunSummary>(`/runs/${id}/cancel`, 'POST'); }
  service(id: string, signal: AbortSignal) { return this.send<ServiceDetails>(`/services/${id}`, 'GET', signal); }
  history(id: string, signal?: AbortSignal) { return this.send<ServiceRequests>(`/services/${id}/requests`, 'GET', signal); }
  pendingServiceAction(id: string) { return this.actions.get(id); }

  private serviceAction<T>(id: string, path: string): Promise<T> {
    if (this.actions.has(id)) return Promise.reject(new StudioError(text.working));
    // Keep ownership across view changes until the server response settles.
    const operation = this.send<T>(`/services/${id}/${path}`, 'POST').finally(() => { this.actions.delete(id); });
    this.actions.set(id, operation);
    return operation;
  }

  lifecycle(id: string, action: 'start' | 'stop') { return this.serviceAction<ListenerStatus>(id, action); }
  probe(id: string, rule: string) { return this.serviceAction<ProbeResult>(id, `requests/${rule}`); }
}

export function describe(error: unknown): StudioError {
  return error instanceof StudioError ? error : new StudioError(text.disconnected);
}

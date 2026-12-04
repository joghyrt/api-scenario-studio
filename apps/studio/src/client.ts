import type {
  ControlDiagnostic,
  ControlSession,
  ListenerStatus,
  ProbeResult,
  ServiceDetails,
  ServiceRequests,
  WorkspaceOverview,
} from '@api-scenario-studio/control-server';
import { text } from './text.js';

export class StudioError extends Error {
  constructor(message: string, readonly diagnostics: readonly ControlDiagnostic[] = []) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function request(path: string, headers: HeadersInit, method: 'GET' | 'POST', signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(method === 'POST' ? 15_000 : 5_000);
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
  });
  const data: unknown = await response.json();
  if (response.ok) return data;
  if (!isRecord(data) || !isRecord(data.error) || typeof data.error.message !== 'string') {
    throw new StudioError(text.serverError);
  }
  const details: unknown = data.error.details;
  const diagnostics = Array.isArray(details) ? details.filter((item: unknown): item is ControlDiagnostic =>
    isRecord(item) && typeof item.source === 'string' && typeof item.code === 'string' && typeof item.message === 'string') : [];
  throw new StudioError(data.error.message, diagnostics);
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
  constructor(private readonly session: ControlSession) {}

  // These responses come from the same-origin, authenticated Control API. The
  // server validates and owns workspace data before constructing these DTOs.
  private async send<T>(path: string, method: 'GET' | 'POST', signal?: AbortSignal): Promise<T> {
    return await request(path, {
      authorization: `Bearer ${this.session.sessionToken}`,
      ...(method === 'POST' ? { 'x-studio-csrf': this.session.csrfToken } : {}),
    }, method, signal) as T;
  }

  workspace() { return this.send<WorkspaceOverview>('/workspace', 'GET'); }
  service(id: string, signal: AbortSignal) { return this.send<ServiceDetails>(`/services/${id}`, 'GET', signal); }
  history(id: string, signal?: AbortSignal) { return this.send<ServiceRequests>(`/services/${id}/requests`, 'GET', signal); }
  lifecycle(id: string, action: 'start' | 'stop') { return this.send<ListenerStatus>(`/services/${id}/${action}`, 'POST'); }
  probe(id: string, rule: string) { return this.send<ProbeResult>(`/services/${id}/requests/${rule}`, 'POST'); }
}

export function describe(error: unknown): StudioError {
  return error instanceof StudioError ? error : new StudioError(text.disconnected);
}

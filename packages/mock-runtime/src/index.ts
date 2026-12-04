import { Buffer, isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import type { ServiceDefinition } from '@api-scenario-studio/model';
import { parseJsonText } from '@api-scenario-studio/storage';
import type { DeepReadonly } from '@api-scenario-studio/storage';
import { contentMode, MAX_BODY_BYTES, MAX_HEADER_BYTES, requestHeaders } from './http-message.js';
import type { PreparedResponse } from './http-message.js';
import { MAX_TARGET_LENGTH, parseRequestTarget } from './request-target.js';
import { prepareRules, selectResponse } from './rules.js';
import type { NoMatchReason, RequestBody } from './rules.js';

export { UnsupportedServiceError } from './rules.js';
export type { NoMatchReason } from './rules.js';

const host = '127.0.0.1';
const shutdownGraceMs = 2_000;
const maxActiveListeners = 20;
const maxActiveRequests = 64;
const inspectorCapacity = 100;
let activeListeners = 0;

interface RequestDecision {
  readonly route?: string;
  readonly matchedRuleId?: string;
  readonly sequencePosition?: number;
  readonly noMatchReason?: NoMatchReason;
}

export interface RequestRecord extends RequestDecision {
  readonly correlationId: string;
  readonly method: string;
  /** Null if the connection closed before a response was sent. */
  readonly status: number | null;
  readonly durationMs: number;
}

export interface MockListener {
  readonly url: string;
  /** Completed requests in completion order, oldest first. */
  recentRequests(): readonly RequestRecord[];
  /** Return false while a request is active or the listener is closing. */
  resetSequences(): boolean;
  close(): Promise<void>;
}

function sendError(response: ServerResponse, correlationId: string, status: number, code: string): void {
  const body = JSON.stringify({ code, correlationId });
  if (status !== 404) response.setHeader('connection', 'close');
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'x-correlation-id': correlationId,
  });
  response.end(body);
}

function sendResponse(response: ServerResponse, correlationId: string, selected: PreparedResponse): void {
  for (const [name, values] of selected.headers) {
    response.setHeader(name, values.length === 1 ? values[0] ?? '' : values);
  }
  response.setHeader('x-correlation-id', correlationId);
  response.writeHead(selected.status);
  // Node also suppresses payload delivery for HEAD while keeping representation headers.
  response.end(selected.body);
}

function parseBody(chunks: readonly Buffer[], bytes: number, headers: ReadonlyMap<string, readonly string[]>): RequestBody {
  if (bytes === 0) return { ok: true, value: undefined };
  const type = headers.get('content-type');
  const encoding = headers.get('content-encoding');
  if ((type !== undefined && (type.length !== 1 || contentMode(type[0] ?? '') !== 'json')) ||
      (encoding !== undefined && (encoding.length !== 1 || encoding[0]?.toLowerCase() !== 'identity'))) {
    return { ok: false, status: 415, code: 'UNSUPPORTED_JSON_BODY_FORMAT' };
  }
  const raw = Buffer.concat(chunks, bytes);
  if (!isUtf8(raw)) return { ok: false, status: 400, code: 'INVALID_JSON_BODY' };
  const parsed = parseJsonText(raw.toString('utf8'));
  if (parsed.ok) return parsed;
  if (parsed.diagnostic.code === 'RESOURCE_LIMIT_EXCEEDED') {
    return { ok: false, status: 413, code: 'JSON_BODY_LIMIT_EXCEEDED' };
  }
  return { ok: false, status: 400, code: 'INVALID_JSON_BODY' };
}

/** Start a loopback listener for a service from an admitted Workspace v1 snapshot. */
export async function startMockListener(service: DeepReadonly<ServiceDefinition>): Promise<MockListener> {
  if (activeListeners >= maxActiveListeners) throw new Error('The active mock listener limit is 20.');
  const rules = prepareRules(service);
  const usesBody = rules.some(({ match }) => match.body.length > 0);
  const positions = new Map<string, number>();
  const recent: RequestRecord[] = [];
  const sockets = new Map<Socket, Set<() => void>>();
  let authority = '';
  let activeRequests = 0;
  let closing: Promise<void> | undefined;

  const handle = (request: IncomingMessage, response: ServerResponse, expectation?: 'continue' | 'reject') => {
    const correlationId = randomUUID();
    const fail = (status: number, code: string) => { sendError(response, correlationId, status, code); };
    if (activeRequests >= maxActiveRequests) return fail(503, 'LISTENER_BUSY');
    activeRequests += 1;
    const method = request.method?.toUpperCase() ?? '';
    const started = performance.now();
    let decision: RequestDecision = {};
    let deliveryTimer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const chunks: Buffer[] = [];
    const pending = sockets.get(request.socket);
    const finish = () => {
      if (finished) return;
      finished = true;
      pending?.delete(finish);
      activeRequests -= 1;
      clearTimeout(deliveryTimer);
      chunks.length = 0;
      recent.push(Object.freeze({
        ...decision, correlationId, method, status: response.headersSent ? response.statusCode : null,
        durationMs: performance.now() - started,
      }));
      if (recent.length > inspectorCapacity) recent.shift();
    };
    pending?.add(finish);
    response.once('finish', finish);
    response.once('close', finish);
    request.on('error', () => { response.destroy(); });

    if (expectation === 'reject') return fail(417, 'UNSUPPORTED_EXPECTATION');
    const rawTarget = request.url ?? '';
    if (rawTarget.length > MAX_TARGET_LENGTH) return fail(414, 'REQUEST_TARGET_TOO_LONG');
    const target = parseRequestTarget(rawTarget);
    if (target === undefined) return fail(400, 'INVALID_REQUEST_TARGET');
    // Node bounds parser bytes independently. The complete raw field list preserves repeats.
    const headers = requestHeaders(request.rawHeaders);
    if (headers === 'too-many') return fail(431, 'TOO_MANY_HEADERS');
    if (headers === 'too-large') return fail(431, 'REQUEST_HEADERS_TOO_LARGE');
    if (headers === 'invalid') return fail(400, 'INVALID_REQUEST_HEADERS');
    const hosts = headers.get('host');
    if (hosts?.length !== 1 || hosts[0] !== authority) return fail(400, 'INVALID_HOST');
    if (headers.has('upgrade')) return fail(501, 'UNSUPPORTED_UPGRADE');
    if (Number(headers.get('content-length')?.[0]) > MAX_BODY_BYTES) return fail(413, 'REQUEST_TOO_LARGE');

    if (expectation === 'continue') response.writeContinue();
    let bytes = 0;
    request.on('data', (chunk: Buffer) => {
      if (response.writableEnded || response.destroyed) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) return fail(413, 'REQUEST_TOO_LARGE');
      if (usesBody) chunks.push(chunk);
    });
    request.on('end', () => {
      if (response.writableEnded || response.destroyed) return;
      try {
        const selected = selectResponse(rules, positions, method, target, headers, () => parseBody(chunks, bytes, headers));
        if (selected.kind === 'invalid-body') return fail(selected.error.status, selected.error.code);
        if (selected.kind === 'no-match') {
          decision = { noMatchReason: selected.reason };
          return fail(404, 'NO_MATCH');
        }
        const { route, ruleId, sequencePosition } = selected;
        decision = { route, matchedRuleId: ruleId, ...(sequencePosition === undefined ? {} : { sequencePosition }) };
        const send = () => {
          try {
            sendResponse(response, correlationId, selected.response);
          } catch {
            response.destroy();
          }
        };
        if (selected.response.delayMs === 0) send();
        else deliveryTimer = setTimeout(send, selected.response.delayMs);
      } catch {
        if (!response.headersSent) fail(500, 'MOCK_RUNTIME_ERROR');
        else response.destroy();
      } finally {
        chunks.length = 0;
      }
    });
  };

  const server = createServer({
    maxHeaderSize: MAX_HEADER_BYTES,
    headersTimeout: 5_000,
    requestTimeout: 10_000,
    connectionsCheckingInterval: 1_000,
    keepAliveTimeout: 5_000,
  }, handle);
  server.maxHeadersCount = 0; // A nonzero Node limit drops fields before the handler can reject them.
  server.maxConnections = 64;
  // The socket timeout must allow the maximum configured delay after the request is received.
  server.setTimeout(12_000);
  server.on('checkContinue', (request, response) => { handle(request, response, 'continue'); });
  server.on('checkExpectation', (request, response) => { handle(request, response, 'reject'); });
  server.on('connect', (_request, socket) => {
    socket.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\n\r\n');
  });
  server.on('connection', (socket) => {
    const pending = new Set<() => void>();
    sockets.set(socket, pending);
    socket.once('close', () => {
      for (const finish of pending) finish();
      sockets.delete(socket);
    });
  });

  activeListeners += 1;
  try {
    server.listen({ host, port: service.listen.port });
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('Expected a TCP listening address.');
    authority = `${host}:${String(address.port)}`;
  } catch (error) {
    activeListeners -= 1;
    server.close();
    throw error;
  }

  return {
    url: `http://${authority}`,
    recentRequests: () => recent.slice(),
    resetSequences() {
      if (activeRequests > 0 || closing !== undefined) return false;
      positions.clear();
      return true;
    },
    close() {
      closing ??= new Promise<void>((resolve, reject) => {
        const deadline = setTimeout(() => {
          for (const [socket, pending] of sockets) {
            for (const finish of pending) finish();
            socket.destroy();
          }
        }, shutdownGraceMs);
        server.close((error) => {
          clearTimeout(deadline);
          activeListeners -= 1;
          if (error === undefined) resolve();
          else reject(error);
        });
      });
      return closing;
    },
  };
}

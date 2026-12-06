import { Buffer, isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import { parseJsonText } from '@api-scenario-studio/storage';
import type { ReadonlyJsonValue } from '@api-scenario-studio/storage';
import type { MockListenerView, RequestDecision, RequestRecord, ScenarioDecision } from './contracts.js';
import { contentMode, MAX_BODY_BYTES, MAX_HEADER_BYTES, requestHeaders } from './http-message.js';
import type { PreparedResponse } from './http-message.js';
import { journal } from './journal.js';
import { CleanupFailure, RuntimeFailure, WorkBudget } from './limits.js';
import { matchedVariables } from './matching.js';
import { MAX_TARGET_LENGTH, parseRequestTarget } from './request-target.js';
import { committedStateDigest } from './replay-canonical.js';
import { renderResponse } from './response.js';
import { selectResponse } from './rules.js';
import type { PreparedRule, RequestBody } from './rules.js';
import { copyState, planState } from './state.js';
import type { State } from './state.js';

export const LOOPBACK = '127.0.0.1';
const shutdownGraceMs = 2_000;
const maxActiveRequests = 64;
const inspectorCapacity = 100;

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

export interface ListenerConfiguration {
  readonly port: number;
  readonly rules: readonly PreparedRule[];
  readonly initial: State;
}

export interface RunListenerOptions {
  readonly captureValues: () => ReadonlyJsonValue;
  readonly logicalDate: string;
  readonly checkAdmission: () => void;
}

interface ContextCallbacks {
  readonly run?: RunListenerOptions;
  readonly fixture: ReadonlyJsonValue;
  accepting(): boolean;
  checkState(delta: number): void;
  commit(delta: number): number;
  record(entry: RequestRecord, commitOrder: number | undefined): void;
}

export interface DecisionEvidence {
  readonly ordinal: number;
  readonly stateDigest: string | undefined;
  readonly explicitDate: boolean;
}

type ReceiveDecision = (decision: ScenarioDecision, evidence?: DecisionEvidence) => void;

export interface OwnedListener {
  readonly view: MockListenerView;
  readonly port: number;
  idle(): boolean;
  resetSequences(this: void): boolean;
  reset(): void;
  expectDecision(port: number, receive: ReceiveDecision): () => void;
  close(): Promise<void>;
}

export async function listen(
  configuration: ListenerConfiguration, context: ContextCallbacks, signal?: AbortSignal,
): Promise<OwnedListener> {
  signal?.throwIfAborted();
  const { port } = configuration;
  let { rules, initial } = configuration;
  let state = copyState(initial.value);
  const usesBody = rules.some(({ match }) => match.body.length > 0);
  const positions = new Map<string, number>();
  const recent = journal<RequestRecord>(inspectorCapacity);
  const sockets = new Map<Socket, Set<() => void>>();
  const expected = new Map<number, ReceiveDecision>();
  let authority = '';
  let activeRequests = 0;
  let closing: Promise<void> | undefined;

  const handle = (request: IncomingMessage, response: ServerResponse, expectation?: 'continue' | 'reject') => {
    const correlationId = randomUUID();
    if (context.run !== undefined) response.setHeader('date', context.run.logicalDate);
    const remotePort = request.socket.remotePort;
    const receive = remotePort === undefined ? undefined : expected.get(remotePort);
    if (remotePort !== undefined && receive !== undefined) expected.delete(remotePort);
    const fail = (status: number, code: string, outcome: ScenarioDecision = { kind: 'request_error', correlationId }) => {
      receive?.(outcome);
      sendError(response, correlationId, status, code);
    };
    if (context.run !== undefined && receive === undefined) return fail(403, 'RUN_REQUEST_REQUIRED');
    if (!context.accepting() || activeRequests >= maxActiveRequests) return fail(503, 'LISTENER_BUSY');
    activeRequests += 1;
    const method = request.method?.toUpperCase() ?? '';
    const started = performance.now();
    let decision: RequestDecision = {};
    let commitOrder: number | undefined;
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
      const record = Object.freeze({
        ...decision, correlationId, method, status: response.headersSent ? response.statusCode : null,
        durationMs: performance.now() - started,
        delivery: response.writableFinished ? 'completed' : 'interrupted',
      } as const);
      recent.add(record);
      context.record(record, commitOrder);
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
      if (finished || response.writableEnded || response.destroyed || !request.complete || request.socket.destroyed) return;
      try {
        const budget = new WorkBudget();
        budget.bulk(bytes + rawTarget.length + request.rawHeaders.reduce((size, value) => size + value.length, 0));
        const selected = selectResponse(rules, positions, method, target, headers, () => {
          // A bounded parser visits each character. Charge the expensive UTF-8 conversion and parse together.
          budget.bulk(bytes * 3);
          return parseBody(chunks, bytes, headers);
        }, state.value, budget);
        if (selected.kind === 'invalid-body') return fail(selected.error.status, selected.error.code);
        if (selected.kind === 'no-match') {
          decision = { noMatchReason: selected.reason };
          return fail(404, 'NO_MATCH', { kind: 'no_match', correlationId, reason: selected.reason });
        }
        const { route, ruleId, sequencePosition, nextPosition } = selected;
        decision = { route, matchedRuleId: ruleId };
        // All fallible planning precedes synchronous publication. The transport runs after publication.
        const namespaces = 'templates' in selected.response ? {
          'request.path': matchedVariables(selected.match, target, budget),
          'request.query': Object.fromEntries(target.query),
          state: state.value,
          fixture: context.fixture,
          run: context.run?.captureValues() ?? {},
        } : {};
        const rendered = renderResponse(selected.response, namespaces, budget);
        const candidate = planState(state, selected.effects, budget, (size) => context.checkState(size - state.bytes));
        const stateDigest = receive === undefined ? undefined : committedStateDigest(candidate.value, budget);
        commitOrder = context.commit(candidate.bytes - state.bytes);
        state = candidate;
        if (nextPosition !== undefined) positions.set(ruleId, nextPosition);
        if (sequencePosition !== undefined) decision = { ...decision, sequencePosition };
        receive?.({
          kind: 'matched', correlationId, matchedRuleId: ruleId,
          ...(sequencePosition === undefined ? {} : { sequencePosition }),
        }, { ordinal: commitOrder, stateDigest, explicitDate: rendered.headers.has('date') });
        const send = () => {
          try {
            sendResponse(response, correlationId, rendered);
          } catch {
            response.destroy();
          }
        };
        if (rendered.delayMs === 0) send();
        else deliveryTimer = setTimeout(send, rendered.delayMs);
      } catch (error) {
        const code = error instanceof RuntimeFailure ? error.code : 'RESPONSE_PREPARATION_FAILED';
        const diagnostic = error instanceof RuntimeFailure ? error.templateDiagnostic : undefined;
        const metadata = diagnostic === undefined ? {} : { templateDiagnostic: diagnostic };
        decision = { ...decision, engineError: code, ...metadata };
        const { matchedRuleId } = decision;
        if (!response.headersSent) fail(500, code, {
          kind: 'engine_error', correlationId, code, ...metadata, ...(matchedRuleId === undefined ? {} : { matchedRuleId }),
        });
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

  const close = () => {
    closing ??= new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => {
        for (const [socket, pending] of sockets) {
          socket.destroy();
          for (const finish of pending) finish();
        }
      }, shutdownGraceMs);
      server.close((error) => {
        clearTimeout(deadline);
        state = initial = { value: {}, bytes: 2 };
        rules = [];
        positions.clear();
        expected.clear();
        if (error === undefined) resolve();
        else reject(error);
      });
    });
    return closing;
  };

  let boundPort: number;
  try {
    server.listen({ host: LOOPBACK, port });
    await once(server, 'listening');
    signal?.throwIfAborted();
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('Expected a TCP listening address.');
    boundPort = address.port;
    authority = `${LOOPBACK}:${String(boundPort)}`;
  } catch (error) {
    if (server.listening) {
      try {
        await close();
      } catch {
        throw new CleanupFailure(error);
      }
    }
    throw error;
  }

  const idle = () => activeRequests === 0 && closing === undefined;
  return {
    view: Object.freeze({ url: `http://${authority}`, recentRequests: recent.recent }),
    port: boundPort,
    idle,
    resetSequences() {
      if (!idle()) return false;
      positions.clear();
      return true;
    },
    reset() {
      state = copyState(initial.value);
      positions.clear();
      recent.clear();
    },
    expectDecision(clientPort, receive) {
      expected.set(clientPort, receive);
      return () => {
        if (expected.get(clientPort) === receive) expected.delete(clientPort);
      };
    },
    close,
  };
}

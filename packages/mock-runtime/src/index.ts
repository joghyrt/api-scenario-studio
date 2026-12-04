import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, METHODS } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { ServiceDefinition } from '@api-scenario-studio/model';
import { serializeCanonicalJson } from '@api-scenario-studio/storage';
import type { DeepReadonly } from '@api-scenario-studio/storage';
import { literalPath, MAX_TARGET_LENGTH } from './request-target.js';

const host = '127.0.0.1';
const maxBodyBytes = 1_048_576;
const maxHeaderCount = 128;
const shutdownGraceMs = 2_000;

interface FixedResponse {
  readonly status: number;
  readonly body: string | undefined;
  readonly length: number;
}

export interface MockListener {
  readonly url: string;
  close(): Promise<void>;
}

export class UnsupportedServiceError extends Error {
  constructor(serviceId: string, detail: string) {
    super(`Service "${serviceId}" is unsupported in M2.1. ${detail}`);
    this.name = 'UnsupportedServiceError';
  }
}

function routeKey(method: string, path: string): string {
  return `${method} ${path}`;
}

function prepareRoutes(service: DeepReadonly<ServiceDefinition>): Map<string, FixedResponse> {
  const routes = new Map<string, FixedResponse>();
  const unsupported = (detail: string) => new UnsupportedServiceError(service.id, detail);
  if (service.initialState !== undefined) throw unsupported('Initial state requires stateful execution.');

  for (const rule of service.rules) {
    if (rule.enabled === false) continue;
    const { match, response } = rule;
    const refuse = (detail: string) => unsupported(`Rule "${rule.id}" ${detail}`);
    if (!METHODS.includes(match.method) || match.method === 'CONNECT') {
      throw refuse('requires an unsupported HTTP method. Use an exact uppercase method.');
    }
    if (literalPath(match.path) !== match.path) throw refuse('requires a literal path.');
    if (match.headers !== undefined || match.query !== undefined || match.body !== undefined ||
        match.state !== undefined) throw refuse('requires unsupported request predicates.');
    if (rule.effects !== undefined) throw refuse('requires unsupported state effects.');
    if (response === undefined) throw refuse('requires an unsupported response sequence.');
    if (response.bodyTemplate !== undefined || response.headerTemplates !== undefined) {
      throw refuse('requires unsupported response templates.');
    }
    if (response.delayMs !== undefined) throw refuse('requires an unsupported response delay.');
    if (response.headers !== undefined) throw refuse('requires unsupported custom response headers.');

    const key = routeKey(match.method, match.path);
    if (routes.has(key)) throw refuse('shares a method and path with another enabled rule. Priority is unsupported.');
    if (response.body === undefined) {
      routes.set(key, { status: response.status, body: undefined, length: 0 });
      continue;
    }
    const body = serializeCanonicalJson(response.body);
    if (!body.ok || body.byteLength > maxBodyBytes) throw refuse('exceeds the 1 MiB JSON response limit.');
    routes.set(key, { status: response.status, body: body.text, length: body.byteLength });
  }
  return routes;
}

function sendError(response: ServerResponse, status: number, code: string): void {
  const correlationId = randomUUID();
  const body = JSON.stringify({ code, correlationId });
  if (status !== 404) response.setHeader('connection', 'close');
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'x-correlation-id': correlationId,
  });
  response.end(body);
}

function sendFixed(response: ServerResponse, { status, body, length }: FixedResponse): void {
  if (status !== 204 && status !== 304) response.setHeader('content-length', length);
  if (body !== undefined) response.setHeader('content-type', 'application/json; charset=utf-8');
  response.writeHead(status);
  response.end(body);
}

/** Start a loopback listener for a service from an admitted Workspace v1 snapshot. */
export async function startMockListener(service: DeepReadonly<ServiceDefinition>): Promise<MockListener> {
  const routes = prepareRoutes(service);
  const sockets = new Set<Socket>();
  let authority = '';

  const handle = (request: IncomingMessage, response: ServerResponse, expectContinue = false) => {
    const target = request.url ?? '';
    if (target.length > MAX_TARGET_LENGTH) return sendError(response, 414, 'REQUEST_TARGET_TOO_LONG');
    const path = literalPath(target);
    if (path === undefined) return sendError(response, 400, 'INVALID_REQUEST_TARGET');
    // Let the parser enforce header bytes. Count all fields before inspecting individual headers.
    if (request.rawHeaders.length > maxHeaderCount * 2) return sendError(response, 431, 'TOO_MANY_HEADERS');
    const localHost = request.headers.host;
    if (request.headersDistinct.host?.length !== 1 ||
        (localHost !== authority && !(localHost === host && authority === `${host}:80`))) {
      return sendError(response, 400, 'INVALID_HOST');
    }
    if (request.headers.upgrade !== undefined) return sendError(response, 501, 'UNSUPPORTED_UPGRADE');
    if (Number(request.headers['content-length']) > maxBodyBytes) return sendError(response, 413, 'REQUEST_TOO_LARGE');

    if (expectContinue) response.writeContinue();
    let bytes = 0;
    request.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBodyBytes && !response.writableEnded) sendError(response, 413, 'REQUEST_TOO_LARGE');
    });
    request.on('error', () => { response.destroy(); });
    request.on('end', () => {
      if (response.writableEnded || response.destroyed) return;
      const match = routes.get(routeKey(request.method ?? '', path));
      if (match === undefined) sendError(response, 404, 'NO_MATCH');
      else sendFixed(response, match);
    });
  };

  const server = createServer({
    maxHeaderSize: 16_384,
    headersTimeout: 5_000,
    requestTimeout: 10_000,
    connectionsCheckingInterval: 1_000,
    keepAliveTimeout: 5_000,
  }, handle);
  server.maxHeadersCount = 0; // A nonzero Node limit drops fields before the handler can reject them.
  server.maxConnections = 64;
  server.setTimeout(10_000);
  server.on('checkContinue', (request, response) => { handle(request, response, true); });
  server.on('checkExpectation', (_request, response) => { sendError(response, 417, 'UNSUPPORTED_EXPECTATION'); });
  server.on('connect', (_request, socket) => {
    socket.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => { sockets.delete(socket); });
  });

  const listening = once(server, 'listening');
  server.listen({ host, port: service.listen.port });
  await listening;
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Expected a TCP listener address.');
  authority = `${host}:${address.port}`;

  let closing: Promise<void> | undefined;
  return {
    url: `http://${authority}`,
    close() {
      closing ??= new Promise<void>((resolve, reject) => {
        const deadline = setTimeout(() => {
          for (const socket of sockets) socket.destroy();
        }, shutdownGraceMs);
        server.close((error) => {
          clearTimeout(deadline);
          if (error === undefined) resolve();
          else reject(error);
        });
      });
      return closing;
    },
  };
}

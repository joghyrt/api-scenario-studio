import { Buffer } from 'node:buffer';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ControlDiagnostic, ControlError, ControlSession } from './api.js';

export const host = '127.0.0.1';
export const maxHeaderBytes = 16_384;
const sessionPath = '/api/v1/session';
const maxHeaderCount = 128;
const maxBodyBytes = 1_024;
export const editLimit = 1024 * 1024;
export const runLimit = 1024;
const unsafeHeaderNames = new Set(['__proto__', 'constructor', 'prototype']);
const singleHeaders = ['if-match', 'x-studio-editing', 'x-studio-editor', 'x-studio-attempt', 'x-studio-run-request'];
const draftType = /^text\/plain[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8")[ \t]*$/iu;
const runType = /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*$/iu;
const requestHeaders = new WeakMap<FastifyRequest, ReadonlyMap<string, readonly string[]>>();
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

declare module 'fastify' {
  interface FastifyContextConfig {
    bodyPolicy?: 'draft' | 'run';
  }
}

function normalizeHeaders(raw: readonly string[]): ReadonlyMap<string, readonly string[]> | 'invalid' | 'limit' {
  if (raw.length > maxHeaderCount * 2) return 'limit';
  const headers = new Map<string, string[]>();
  let bytes = 2; // The terminating CRLF.
  for (let index = 0; index < raw.length; index += 2) {
    const rawName = raw[index];
    const value = raw[index + 1];
    if (rawName === undefined || value === undefined) return 'invalid';
    const name = rawName.toLowerCase();
    if (unsafeHeaderNames.has(name)) return 'invalid';
    // The HTTP/1 parser exposes header octets as one-byte characters.
    bytes += rawName.length + value.length + 4; // Colon, space and CRLF.
    if (bytes > maxHeaderBytes) return 'limit';
    const values = headers.get(name);
    if (values === undefined) headers.set(name, [value]);
    else values.push(value);
  }
  return headers;
}

function rejectHeaders(reply: FastifyReply, reason: 'limit' | 'invalid'): FastifyReply {
  return reason === 'limit'
    ? fail(reply, 431, 'CONTROL_HEADER_LIMIT', 'This Control API request exceeds its header limits.')
    : fail(reply, 400, 'CONTROL_HEADERS', 'Studio could not read this request header.');
}

export function fail(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: readonly ControlDiagnostic[],
): FastifyReply {
  return reply.code(status).send({ error: controlError(code, message, details === undefined ? {} : { details }) });
}

export function controlError(code: string, message: string, extra: Omit<ControlError['error'], 'code' | 'message' | 'correlationId'> = {}): ControlError['error'] {
  return { code, message, correlationId: randomUUID(), ...extra };
}

export function field(request: FastifyRequest, name: string): string | undefined {
  return requestHeaders.get(request)?.get(name)?.[0];
}

export function useBodyParser(app: FastifyInstance): void {
  app.removeAllContentTypeParsers();
  for (const mediaType of [draftType, runType]) {
    app.addContentTypeParser(mediaType, { parseAs: 'buffer' }, (_request, body, done) => {
      try {
        if (typeof body === 'string') throw new TypeError('Expected request bytes.');
        done(null, utf8.decode(body));
      }
      catch {
        done(Object.assign(new Error('Invalid UTF-8 request.'), { code: 'INVALID_UTF8', statusCode: 400 }));
      }
    });
  }
}

function token(): string {
  return randomBytes(32).toString('base64url');
}

function matches(values: readonly string[] | undefined, expected: string): boolean {
  const actual = values?.length === 1 && values[0] !== undefined ? Buffer.from(values[0]) : undefined;
  const wanted = Buffer.from(expected);
  return actual !== undefined && actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

export function createSecurity() {
  let bootstrap: string | undefined = token();
  const launchToken = bootstrap;
  const session: ControlSession = { sessionToken: token(), csrfToken: token() };
  let upload: FastifyRequest | undefined;
  const ingress = new WeakMap<FastifyRequest, ReturnType<typeof setTimeout>>();
  const admittedHandlers = new WeakSet<FastifyRequest>();

  function clearIngress(request: FastifyRequest): void {
    const timer = ingress.get(request);
    if (timer !== undefined) clearTimeout(timer);
    ingress.delete(request);
  }

  function releaseBody(request: FastifyRequest): void {
    clearIngress(request);
    if (upload === request) upload = undefined;
  }

  function attachBodyHooks(app: FastifyInstance): void {
    app.addHook('preHandler', (request, _reply, done) => {
      clearIngress(request);
      if (request.routeOptions.config.bodyPolicy !== undefined) admittedHandlers.add(request);
      done();
    });
    app.addHook('onResponse', (request, _reply, done) => { releaseBody(request); done(); });
    app.addHook('onError', (request, _reply, _error, done) => { releaseBody(request); done(); });
  }

  function authorize(request: FastifyRequest, reply: FastifyReply): FastifyReply | undefined {
    reply.headers({
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      'cross-origin-resource-policy': 'same-origin',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    });

    const { rawHeaders, socket, url } = request.raw;
    const headers = normalizeHeaders(rawHeaders);
    if (typeof headers === 'string') return rejectHeaders(reply, headers);
    const authority = `${host}:${String(socket.localPort)}`;
    const hosts = headers.get('host');
    if (socket.remoteAddress !== host || hosts?.length !== 1 || hosts[0] !== authority) {
      return fail(reply, 403, 'CONTROL_HOST', 'Use the exact local address printed by Studio.');
    }
    if (url === undefined || url.length > 512 || !/^\/(?!\/)[a-zA-Z0-9/._-]*$/u.test(url)) {
      return fail(reply, 400, 'CONTROL_TARGET', 'Use a supported Control API or Studio path.');
    }
    const browserSite = headers.get('sec-fetch-site');
    const origin = headers.get('origin');
    const mutates = request.method !== 'GET' && request.method !== 'HEAD';
    if ((browserSite !== undefined && (browserSite.length !== 1 || !['same-origin', 'none'].includes(browserSite[0] ?? '')))
      || ((origin !== undefined || mutates) && (origin?.length !== 1 || origin[0] !== `http://${authority}`))) {
      return fail(reply, 403, 'CONTROL_ORIGIN', 'Open Studio from its local launch address.');
    }

    const route = request.routeOptions.url;
    const protectedRoute = route?.startsWith('/api/v1/') === true && route !== sessionPath;
    const authorization = headers.get('authorization');
    if ((authorization?.length ?? 0) > 1 || (protectedRoute && (bootstrap !== undefined
      || !matches(authorization, `Bearer ${session.sessionToken}`)))) {
      return fail(reply, 401, 'CONTROL_SESSION', 'Open Studio using the launch link from the terminal.');
    }
    const csrf = headers.get('x-studio-csrf');
    if ((csrf?.length ?? 0) > 1 || (protectedRoute && mutates && !matches(csrf, session.csrfToken))) {
      return fail(reply, 403, 'CONTROL_CSRF', 'The Studio session could not authorize this action.');
    }
    if ((headers.get('x-studio-bootstrap')?.length ?? 0) > 1) {
      return fail(reply, 401, 'CONTROL_BOOTSTRAP', 'The Studio launch link is invalid or has already been used.');
    }
    const lengths = headers.get('content-length');
    const policy = request.routeOptions.config.bodyPolicy;
    if (singleHeaders.some((name) => (headers.get(name)?.length ?? 0) > 1)) {
      return fail(reply, 400, 'DUPLICATE_HEADER', 'Supply this request header only once.');
    }
    requestHeaders.set(request, headers);
    if (policy !== undefined) {
      const types = headers.get('content-type');
      if ((lengths?.length ?? 0) > 1 || (types?.length ?? 0) > 1) {
        return fail(reply, 400, 'DUPLICATE_HEADER', 'Supply this request header only once.');
      }
      if (lengths?.length !== 1 || !/^[0-9]+$/u.test(lengths[0] ?? '') || headers.has('transfer-encoding')) {
        return fail(reply, 400, 'INVALID_REQUEST', 'Supply one valid content length.');
      }
      if (Number(lengths[0]) > (policy === 'draft' ? editLimit : runLimit)) {
        return fail(reply, 413, 'CONTROL_BODY_LIMIT', 'This Control API request exceeds its size limit.');
      }
      if (headers.has('content-encoding') || !(policy === 'draft' ? draftType : runType).test(types?.[0] ?? '')) {
        return fail(reply, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Use the required UTF-8 media type without an encoding.');
      }
      if (policy === 'draft') {
        if (upload !== undefined) return fail(reply, 429, 'EDIT_UPLOAD_BUSY', 'Another editing upload is in progress.');
        upload = request;
      }
      reply.raw.once('close', () => {
        clearIngress(request);
        if (!admittedHandlers.has(request)) releaseBody(request);
      });
      ingress.set(request, setTimeout(() => {
        if (reply.sent) return;
        reply.header('connection', 'close');
        fail(reply, 408, 'INVALID_REQUEST', 'The request body did not arrive within five seconds.');
      }, 5_000));
      return undefined;
    }
    const bodyLength = Number(lengths?.[0] ?? '0');
    if (bodyLength > maxBodyBytes) return fail(reply, 413, 'CONTROL_BODY_LIMIT', 'This Control API request exceeds its size limit.');
    if (bodyLength !== 0 || (lengths?.length ?? 0) > 1 || headers.has('transfer-encoding')) {
      return fail(reply, 400, 'CONTROL_BODY', 'This Control API route accepts an empty request body.');
    }
    return undefined;
  }

  function exchange(request: FastifyRequest, reply: FastifyReply): FastifyReply {
    const headers = normalizeHeaders(request.raw.rawHeaders);
    if (typeof headers === 'string') return rejectHeaders(reply, headers);
    if (bootstrap === undefined || !matches(headers.get('x-studio-bootstrap'), bootstrap)) {
      return fail(reply, 401, 'CONTROL_BOOTSTRAP', 'The Studio launch link is invalid or has already been used.');
    }
    bootstrap = undefined;
    return reply.send(session);
  }

  return { authorize, exchange, launchToken, sessionPath, maxBodyBytes, attachBodyHooks, releaseBody };
}

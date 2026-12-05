import { Buffer } from 'node:buffer';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ControlDiagnostic, ControlError, ControlSession } from './api.js';

export const host = '127.0.0.1';
const sessionPath = '/api/v1/session';
const maxBodyBytes = 1_024;

export function fail(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: readonly ControlDiagnostic[],
): FastifyReply {
  const error: ControlError = {
    error: { code, message, correlationId: randomUUID(), ...(details === undefined ? {} : { details }) },
  };
  return reply.code(status).send(error);
}

function token(): string {
  return randomBytes(32).toString('base64url');
}

function matches(values: string[] | undefined, expected: string): boolean {
  const actual = values?.length === 1 && values[0] !== undefined ? Buffer.from(values[0]) : undefined;
  const wanted = Buffer.from(expected);
  return actual !== undefined && actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

export function createSecurity() {
  let bootstrap: string | undefined = token();
  const launchToken = bootstrap;
  const session: ControlSession = { sessionToken: token(), csrfToken: token() };

  function authorize(request: FastifyRequest, reply: FastifyReply): FastifyReply | undefined {
    reply.headers({
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      'cross-origin-resource-policy': 'same-origin',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    });

    const { headersDistinct: headers, socket, url } = request.raw;
    const authority = `${host}:${String(socket.localPort)}`;
    if (socket.remoteAddress !== host || headers.host?.length !== 1 || headers.host[0] !== authority) {
      return fail(reply, 403, 'CONTROL_HOST', 'Use the exact local address printed by Studio.');
    }
    if (url === undefined || url.length > 512 || !/^\/(?!\/)[a-zA-Z0-9/._-]*$/u.test(url)) {
      return fail(reply, 400, 'CONTROL_TARGET', 'Use a supported Control API or Studio path.');
    }
    const browserSite = headers['sec-fetch-site'];
    const origin = headers.origin;
    const mutates = request.method !== 'GET' && request.method !== 'HEAD';
    if ((browserSite !== undefined && (browserSite.length !== 1 || !['same-origin', 'none'].includes(browserSite[0] ?? '')))
      || ((origin !== undefined || mutates) && (origin?.length !== 1 || origin[0] !== `http://${authority}`))) {
      return fail(reply, 403, 'CONTROL_ORIGIN', 'Open Studio from its local launch address.');
    }

    const route = request.routeOptions.url;
    if (route?.startsWith('/api/v1/') && route !== sessionPath) {
      if (bootstrap !== undefined || !matches(headers.authorization, `Bearer ${session.sessionToken}`)) {
        return fail(reply, 401, 'CONTROL_SESSION', 'Open Studio using the launch link from the terminal.');
      }
      if (mutates && !matches(headers['x-studio-csrf'], session.csrfToken)) {
        return fail(reply, 403, 'CONTROL_CSRF', 'The Studio session could not authorize this action.');
      }
    }
    const bodyLength = Number(headers['content-length']?.[0] ?? '0');
    if (bodyLength > maxBodyBytes) return fail(reply, 413, 'CONTROL_BODY_LIMIT', 'This Control API request exceeds its size limit.');
    if (bodyLength !== 0 || headers['transfer-encoding'] !== undefined) {
      return fail(reply, 400, 'CONTROL_BODY', 'This Control API route accepts an empty request body.');
    }
    return undefined;
  }

  function exchange(request: FastifyRequest, reply: FastifyReply): FastifyReply {
    if (bootstrap === undefined || !matches(request.raw.headersDistinct['x-studio-bootstrap'], bootstrap)) {
      return fail(reply, 401, 'CONTROL_BOOTSTRAP', 'The Studio launch link is invalid or has already been used.');
    }
    bootstrap = undefined;
    return reply.send(session);
  }

  return { authorize, exchange, launchToken, sessionPath, maxBodyBytes };
}

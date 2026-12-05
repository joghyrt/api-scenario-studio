import { Buffer, isUtf8 } from 'node:buffer';
import { METHODS, request } from 'node:http';
import type { NamedPredicate, ScenarioStep, StatusAssertion } from '@api-scenario-studio/model';
import { parseJsonText } from '@api-scenario-studio/storage';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import type { AssertionOutcome, ScenarioDecision, ScenarioResult } from './contracts.js';
import { contentMode, MAX_BODY_BYTES, MAX_HEADER_BYTES, requestHeaders, staticBody, staticHeaders } from './http-message.js';
import { matchesJson, matchesNamed, preparePredicate } from './json-predicate.js';
import type { PreparedPredicate } from './json-predicate.js';
import { WorkBudget } from './limits.js';
import { LOOPBACK } from './listener.js';
import type { OwnedListener } from './listener.js';
import { parseRequestTarget } from './request-target.js';

type PreparedAssertion = StatusAssertion | { kind: 'header'; predicate: NamedPredicate }
  | { kind: 'json'; predicate: PreparedPredicate };

export class InvalidScenario extends Error {
  constructor(readonly code: Extract<ScenarioResult, { status: 'invalid' }>['code']) {
    super(code);
  }
}

export interface PreparedStep {
  readonly id: string;
  readonly serviceId: string;
  readonly method: string;
  readonly path: string;
  readonly timeoutMs: number;
  readonly headers: readonly string[];
  readonly text: string | undefined;
  readonly assertions: readonly PreparedAssertion[];
}

export function prepareStep(step: DeepReadonly<ScenarioStep>): PreparedStep {
  const { request: definition } = step;
  if (step.captures !== undefined || definition.targetTemplate !== undefined || definition.bodyTemplate !== undefined ||
      definition.headerTemplates !== undefined) throw new InvalidScenario('UNSUPPORTED_CAPABILITY');
  const { path, timeoutMs, serviceId } = definition;
  const method = definition.method.toUpperCase();
  const invalid = () => new InvalidScenario('INVALID_REQUEST');
  if (!METHODS.includes(method) || method === 'CONNECT' || path === undefined || parseRequestTarget(path) === undefined ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw invalid();
  const headers = staticHeaders(definition.headers, 'request', invalid);
  const { text, length } = staticBody(definition.body, headers, invalid);
  headers.set('content-length', [String(length)]);
  headers.set('connection', ['close']);
  const raw: string[] = [];
  for (const [name, values] of headers) for (const value of values) raw.push(name, value);
  const withHost = ['host', `${LOOPBACK}:65535`, ...raw];
  // Node's native parser also counts the request target against its header parser limit.
  const parserBytes = withHost.reduce((bytes, field) => bytes + field.length, path.length);
  if (parserBytes > MAX_HEADER_BYTES || !(requestHeaders(withHost) instanceof Map)) throw invalid();

  const assertions = step.assertions.map((assertion): PreparedAssertion => {
    if (assertion.kind === 'status') return assertion;
    if (assertion.kind === 'header') {
      return { kind: 'header', predicate: { ...assertion, name: assertion.name.toLowerCase() } };
    }
    return { kind: 'json', predicate: preparePredicate(assertion) };
  });
  return { id: step.id, serviceId, method, path, timeoutMs, headers: raw, text, assertions };
}

interface ReceivedResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, readonly string[]>;
  readonly body: Buffer;
}

interface Observation {
  observedStatus?: number;
  decision?: ScenarioDecision;
}

export async function exchange(
  listener: OwnedListener, step: PreparedStep, signal: AbortSignal, observation: Observation,
): Promise<ReceivedResponse> {
  signal.throwIfAborted();
  let releaseDecision: (() => void) | undefined;
  try {
    return await new Promise<ReceivedResponse>((resolve, reject) => {
      const client = request({
        host: LOOPBACK, localAddress: LOOPBACK, port: listener.port, agent: false, signal,
        method: step.method, path: step.path, headers: ['host', `${LOOPBACK}:${String(listener.port)}`, ...step.headers],
        maxHeaderSize: MAX_HEADER_BYTES,
      }, (response) => {
        response.once('error', reject);
        const status = response.statusCode;
        if (status !== undefined) observation.observedStatus = status;
        const headers = requestHeaders(response.rawHeaders);
        if (status === undefined || !(headers instanceof Map)) {
          response.destroy(new Error('Invalid response head'));
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) response.destroy(new Error('Response body limit exceeded'));
          else chunks.push(chunk);
        });
        response.once('end', () => resolve({ status, headers, body: Buffer.concat(chunks, size) }));
      });
      client.once('error', reject);
      client.once('upgrade', (_response, socket) => {
        socket.destroy();
        reject(new Error('Unexpected HTTP upgrade'));
      });
      client.once('socket', (socket) => {
        // A fresh IPv4 connection owns this local port for this listener until it closes.
        // Register before the listener can dispatch its first request, without adding a wire header.
        const register = () => {
          if (socket.localPort !== undefined && !signal.aborted) {
            releaseDecision = listener.expectDecision(socket.localPort, (decision) => { observation.decision = decision; });
          }
        };
        if (socket.connecting) socket.once('connect', register);
        else register();
      });
      client.end(step.text);
    });
  } finally {
    releaseDecision?.();
  }
}

type JsonBody = { readonly value: ReadonlyJsonValue }
  | { readonly code: 'JSON_BODY_MISSING' | 'JSON_BODY_UNSUPPORTED' | 'JSON_BODY_INVALID' };

function readJson(response: ReceivedResponse, budget: WorkBudget): JsonBody {
  if (response.body.length === 0) return { code: 'JSON_BODY_MISSING' };
  const type = response.headers.get('content-type');
  const encoding = response.headers.get('content-encoding');
  if (type?.length !== 1 || contentMode(type[0] ?? '') !== 'json' ||
      (encoding !== undefined && (encoding.length !== 1 || encoding[0]?.toLowerCase() !== 'identity'))) {
    return { code: 'JSON_BODY_UNSUPPORTED' };
  }
  budget.bulk(response.body.length * 3);
  if (!isUtf8(response.body)) return { code: 'JSON_BODY_INVALID' };
  const result = parseJsonText(response.body.toString('utf8'));
  return result.ok ? { value: result.value } : { code: 'JSON_BODY_INVALID' };
}

export function evaluateAssertions(
  assertions: readonly PreparedAssertion[], response: ReceivedResponse,
): readonly AssertionOutcome[] {
  const budget = new WorkBudget();
  let json: JsonBody | undefined;
  const outcomes: AssertionOutcome[] = [];
  for (const [index, assertion] of assertions.entries()) {
    budget.spend();
    let matched: boolean;
    if (assertion.kind === 'status') matched = response.status === assertion.equals;
    else if (assertion.kind === 'header') matched = matchesNamed([assertion.predicate], response.headers, budget);
    else {
      json ??= readJson(response, budget);
      if ('code' in json) {
        outcomes.push({ status: 'failed', index, code: json.code });
        break;
      }
      matched = matchesJson([assertion.predicate], json.value, budget);
    }
    if (!matched) {
      outcomes.push({ status: 'failed', index, code: 'PREDICATE_MISMATCH' });
      break;
    }
    outcomes.push({ status: 'passed', index });
  }
  return outcomes;
}

import { Buffer, isUtf8 } from 'node:buffer';
import { METHODS, request } from 'node:http';
import type { NamedPredicate, ScenarioStep, StatusAssertion } from '@api-scenario-studio/model';
import { parseJsonText } from '@api-scenario-studio/storage';
import type { DeepReadonly, ReadonlyJsonValue } from '@api-scenario-studio/storage';
import type { PreparedCapture } from './captures.js';
import type { AssertionOutcome, ScenarioDecision, ScenarioTerminal } from './contracts.js';
import { contentMode, MAX_BODY_BYTES, MAX_HEADER_BYTES, requestHeaders, staticBody, staticHeaders } from './http-message.js';
import type { HttpBody } from './http-message.js';
import { matchesJson, matchesNamed, pointerTokens, preparePredicate } from './json-predicate.js';
import type { PreparedPredicate } from './json-predicate.js';
import { RuntimeFailure, WorkBudget } from './limits.js';
import { LOOPBACK } from './listener.js';
import type { OwnedListener } from './listener.js';
import { parseRequestTarget } from './request-target.js';
import type { DecisionEvidence } from './listener.js';
import { prepareTemplates, TemplateEvaluator, TemplateFailure } from './templates.js';
import type { Namespaces, PreparedTemplates } from './templates.js';

type PreparedAssertion = StatusAssertion | { kind: 'header'; predicate: NamedPredicate }
  | { kind: 'json'; predicate: PreparedPredicate };

export class InvalidScenario extends Error {
  constructor(readonly code: Extract<ScenarioTerminal, { status: 'invalid' }>['code']) {
    super(code);
  }
}

export interface OutgoingRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: readonly string[];
  readonly text: string | undefined;
}

export type PreparedStep = {
  readonly id: string;
  readonly serviceId: string;
  readonly method: string;
  readonly timeoutMs: number;
  readonly assertions: readonly PreparedAssertion[];
  readonly captures: readonly PreparedCapture[];
} & (OutgoingRequest | { readonly templates: PreparedTemplates; readonly literalPath: string | undefined });

function outgoing(
  method: string, path: string, headers: Map<string, string[]>, body: HttpBody,
  invalid: () => Error, work?: WorkBudget,
): OutgoingRequest {
  const { text, length } = body;
  headers.set('content-length', [String(length)]);
  headers.set('connection', ['close']);
  const raw: string[] = [];
  for (const [name, values] of headers) for (const value of values) raw.push(name, value);
  const withHost = ['host', `${LOOPBACK}:65535`, ...raw];
  // Node's native parser counts the target and field bytes and rejects at its ceiling.
  const parserBytes = withHost.reduce((bytes, field) => bytes + field.length, path.length);
  if (parserBytes >= MAX_HEADER_BYTES || !(requestHeaders(withHost) instanceof Map)) throw invalid();
  work?.bulk(length + parserBytes);
  return { method, path, headers: raw, text };
}

export function prepareStep(step: DeepReadonly<ScenarioStep>, work = new WorkBudget()): PreparedStep {
  const { request: definition } = step;
  const { path, timeoutMs, serviceId } = definition;
  const method = definition.method.toUpperCase();
  const invalid = () => new InvalidScenario('INVALID_REQUEST');
  if (!METHODS.includes(method) || method === 'CONNECT' ||
      (path === undefined ? definition.targetTemplate === undefined : parseRequestTarget(path) === undefined) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw invalid();
  const assertions = step.assertions.map((assertion): PreparedAssertion => {
    if (assertion.kind === 'status') return assertion;
    if (assertion.kind === 'header') {
      return { kind: 'header', predicate: { ...assertion, name: assertion.name.toLowerCase() } };
    }
    return { kind: 'json', predicate: preparePredicate(assertion) };
  });
  const captures = (step.captures ?? []).map(({ name, pointer }) => {
    work.spend();
    work.bulk(pointer.length + name.length);
    const tokens = pointerTokens(pointer);
    work.spend(tokens.length);
    return { name, tokens };
  });
  const base = { id: step.id, serviceId, method, timeoutMs, assertions, captures };
  if (path !== undefined && definition.headerTemplates === undefined && definition.bodyTemplate === undefined) {
    const headers = staticHeaders(definition.headers, 'request', invalid);
    return { ...base, ...outgoing(method, path, headers, staticBody(definition.body, headers, invalid), invalid) };
  }
  const templates = prepareTemplates(definition, definition.targetTemplate, work);
  const evaluator = new TemplateEvaluator(templates, {}, work);
  try {
    const minimumPath = path ?? evaluator.target(true);
    const headers = evaluator.headers('request', true, invalid);
    outgoing(method, minimumPath, headers, evaluator.httpBody(headers, true), invalid, work);
  } catch (error) {
    if (error instanceof TemplateFailure || (error instanceof RuntimeFailure && error.code === 'RESOURCE_LIMIT')) throw invalid();
    throw error;
  }
  // Keep the execution-time work charges and normalization budget for fully static templates.
  return { ...base, literalPath: path, templates };
}

export function renderStep(step: PreparedStep, sources: Namespaces, work: WorkBudget): OutgoingRequest {
  if (!('templates' in step)) {
    work.bulk(step.path.length + (step.text?.length ?? 0) + step.headers.reduce((bytes, value) => bytes + value.length, 0));
    return step;
  }
  const evaluator = new TemplateEvaluator(step.templates, sources, work);
  const path = step.literalPath ?? evaluator.target();
  const headers = evaluator.headers('request');
  return outgoing(step.method, path, headers, evaluator.httpBody(headers), () => evaluator.admissionFailure(), work);
}

export interface ReceivedResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, readonly string[]>;
  readonly body: Buffer;
}

interface Observation {
  observedStatus?: number;
  decision?: ScenarioDecision;
}

export async function exchange(
  listener: OwnedListener, step: OutgoingRequest, signal: AbortSignal, observation: Observation,
  record: (evidence: DecisionEvidence) => void,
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
            releaseDecision = listener.expectDecision(socket.localPort, (decision, evidence) => {
              observation.decision = decision;
              if (evidence !== undefined) record(evidence);
            });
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

export type JsonBody = { readonly value: ReadonlyJsonValue }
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
  budget = new WorkBudget(), json = responseJson(response, budget),
): readonly AssertionOutcome[] {
  const outcomes: AssertionOutcome[] = [];
  for (const [index, assertion] of assertions.entries()) {
    budget.spend();
    let matched: boolean;
    if (assertion.kind === 'status') matched = response.status === assertion.equals;
    else if (assertion.kind === 'header') matched = matchesNamed([assertion.predicate], response.headers, budget);
    else {
      const parsed = json();
      if ('code' in parsed) {
        outcomes.push({ status: 'failed', index, code: parsed.code });
        break;
      }
      matched = matchesJson([assertion.predicate], parsed.value, budget);
    }
    if (!matched) {
      outcomes.push({ status: 'failed', index, code: 'PREDICATE_MISMATCH' });
      break;
    }
    outcomes.push({ status: 'passed', index });
  }
  return outcomes;
}

export function responseJson(response: ReceivedResponse, budget: WorkBudget): () => JsonBody {
  let json: JsonBody | undefined;
  return () => json ??= readJson(response, budget);
}

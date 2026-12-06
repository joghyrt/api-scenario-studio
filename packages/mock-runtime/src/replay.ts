import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import type { ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { SCENARIO_REPLAY_VERSION } from './contracts.js';
import type { ReplayIdentity, ScenarioDecision, ScenarioReplay, ScenarioStepResult, ScenarioTerminal } from './contracts.js';
import { requestHeaders } from './http-message.js';
import { RuntimeFailure, WorkBudget } from './limits.js';
import type { DecisionEvidence } from './listener.js';
import { canonicalReplayJson, digestReplayJson, normalizationLimit } from './replay-canonical.js';
import { responseJson } from './scenario-http.js';
import type { JsonBody, OutgoingRequest, ReceivedResponse } from './scenario-http.js';

const excludedFields = new Set([
  'connection', 'content-length', 'host', 'keep-alive', 'te', 'trailer', 'transfer-encoding', 'x-correlation-id',
]);

function normalizedHeaders(headers: ReadonlyMap<string, readonly string[]>, retainDate: boolean, work: WorkBudget) {
  const output: Record<string, readonly string[]> = {};
  for (const [name, values] of headers) {
    work.spend();
    if (excludedFields.has(name) || (!retainDate && name === 'date')) continue;
    output[name] = values.map((value) => {
      work.spend();
      work.bulk(value.length);
      return value.replace(/^[ \t]+|[ \t]+$/g, '');
    });
  }
  return output;
}

function bodyDigest(bytes: Buffer, json: () => JsonBody, work: WorkBudget): ReadonlyJsonValue {
  if (bytes.length === 0) return { kind: 'empty' };
  const parsed = json();
  if ('value' in parsed) return { kind: 'json', digest: digestReplayJson(parsed.value, work) };
  if (parsed.code === 'JSON_BODY_INVALID') throw normalizationLimit;
  work.bulk(bytes.length);
  return { kind: 'bytes', digest: createHash('sha256').update(bytes).digest('hex') };
}

interface HttpEvidence {
  readonly request: OutgoingRequest;
  readonly response: ReceivedResponse;
  readonly responseJson: () => JsonBody;
  readonly commit: DecisionEvidence | undefined;
  readonly captures?: ReadonlyJsonValue;
}

function requestDigest(request: OutgoingRequest, work: WorkBudget): string {
  const headers = requestHeaders(request.headers);
  if (!(headers instanceof Map)) throw normalizationLimit;
  work.bulk(request.path.length);
  const body = Buffer.from(request.text ?? '', 'utf8');
  return digestReplayJson({
    method: request.method, target: request.path,
    headers: normalizedHeaders(headers, true, work),
    body: bodyDigest(body, responseJson({ status: 0, headers, body }, work), work),
  }, work);
}

function decisionProjection(decision: ScenarioDecision): ReadonlyJsonValue {
  const { kind } = decision;
  switch (kind) {
    case 'matched':
      return { kind, matchedRuleId: decision.matchedRuleId,
        ...(decision.sequencePosition === undefined ? {} : { sequencePosition: decision.sequencePosition }) };
    case 'no_match': return { kind, reason: decision.reason };
    case 'engine_error':
      return { kind, code: decision.code,
        ...(decision.matchedRuleId === undefined ? {} : { matchedRuleId: decision.matchedRuleId }) };
    case 'request_error': return { kind };
  }
}

export class ReplayTranscript {
  readonly #hash = createHash('sha256').update('api-scenario-studio/replay/1\n');
  #reason: 'VOLATILE_CORRELATION' | 'NORMALIZATION_LIMIT' | undefined;

  constructor(readonly identity: ReplayIdentity) {
    this.frame('identity', { ...identity }, new WorkBudget());
  }

  private frame(kind: string, value: ReadonlyJsonValue, work: WorkBudget): void {
    const { byteLength, text } = canonicalReplayJson(value, work);
    this.#hash.update(kind).update(' ').update(String(byteLength)).update('\n').update(text);
  }

  observe(result: ScenarioStepResult, work: WorkBudget, http?: HttpEvidence, correlationAssertion = false): void {
    if (this.#reason !== undefined) return;
    if (http !== undefined && (correlationAssertion ||
        ('decision' in result && result.decision?.kind === 'no_match' && http.response.body.length > 0))) {
      this.#reason = 'VOLATILE_CORRELATION';
      return;
    }
    const normalized: Record<string, ReadonlyJsonValue> = { stepId: result.stepId, status: result.status };
    if ('code' in result) normalized.code = result.code;
    if ('observedStatus' in result && result.observedStatus !== undefined) normalized.observedStatus = result.observedStatus;
    if ('assertions' in result) normalized.assertions = result.assertions;
    if ('captures' in result && result.captures !== undefined) normalized.captures = result.captures;
    if ('decision' in result && result.decision !== undefined) {
      normalized.decision = decisionProjection(result.decision);
    }
    try {
      if (http !== undefined) {
        const { response, commit } = http;
        normalized.requestDigest = requestDigest(http.request, work);
        normalized.responseDigest = digestReplayJson({
          status: response.status,
          headers: normalizedHeaders(response.headers, commit?.explicitDate ?? false, work),
          body: bodyDigest(response.body, http.responseJson, work),
        }, work);
        if (commit !== undefined) {
          if (commit.stateDigest === undefined) throw normalizationLimit;
          normalized.commit = { ordinal: commit.ordinal, stateDigest: commit.stateDigest };
        }
        if (http.captures !== undefined) normalized.captureDigest = digestReplayJson(http.captures, work);
      }
      this.frame('step', normalized, work);
    } catch (error) {
      if (error !== normalizationLimit && !(error instanceof RuntimeFailure)) throw error;
      this.#reason = 'NORMALIZATION_LIMIT';
    }
  }

  finish(terminal: ScenarioTerminal): ScenarioReplay {
    const base = { profileVersion: SCENARIO_REPLAY_VERSION, identity: this.identity } as const;
    if (terminal.status === 'cancelled' || terminal.status === 'timed_out' || terminal.status === 'infrastructure_error') {
      return { ...base, eligible: false, reason: 'OBSERVATIONAL_OUTCOME' };
    }
    if (terminal.status === 'invalid') return { ...base, eligible: false, reason: 'INVALID_RUN' };
    if (this.#reason !== undefined) return { ...base, eligible: false, reason: this.#reason };
    this.frame('terminal', { ...terminal }, new WorkBudget());
    return { ...base, eligible: true, fingerprint: this.#hash.digest('hex') };
  }
}

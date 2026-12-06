import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkBudget } from '../dist/limits.js';
import { digestReplayJson } from '../dist/replay-canonical.js';
import { ReplayTranscript } from '../dist/replay.js';
import { responseJson } from '../dist/scenario-http.js';

const identity = {
  revision: '0'.repeat(64), scenarioId: 'sample', seed: 0,
  logicalStart: '1970-01-01T00:00:00.000Z', executionVersion: 1,
};
const code = 'x-correlation-id';
const request = { method: 'GET', path: '/sample?a=1&a=2', headers: ['connection', 'close'], text: undefined };
const decision = { kind: 'matched', matchedRuleId: 'sample', correlationId: 'correlation-one', sequencePosition: 1 };
const result = { stepId: 'first', status: 'passed', observedStatus: 200, decision, assertions: [], captures: [] };

function replay({
  json = '{"a":1,"b":2}', headers = [['x-sample', ['first', 'second']]],
  captures = { result: true }, state = { count: 1 }, ordinal = 1, step = result,
  status = 200, sent = request, explicitDate = false, extraIdentity = {},
} = {}) {
  const work = new WorkBudget();
  const response = {
    status,
    headers: new Map([['content-type', ['application/json']], ...headers]),
    body: Buffer.from(json),
  };
  const transcript = new ReplayTranscript({ ...identity, ...extraIdentity });
  transcript.observe(step, work, {
    request: sent, response, responseJson: responseJson(response, work),
    captures, commit: { ordinal, stateDigest: digestReplayJson(state, work), explicitDate },
  });
  const resultReplay = transcript.finish({ status: 'passed' });
  assert.equal(resultReplay.eligible, true, JSON.stringify(resultReplay));
  return resultReplay.fingerprint;
}

test('replay normalizes JSON key spelling order and excludes live correlation and managed fields', () => {
  const expected = replay();
  assert.equal(replay({
    json: '{ "b": 2, "a": 1 }',
    headers: [['x-sample', ['first', 'second']], ['date', ['volatile date']], [code, ['correlation-two']]],
    step: { ...result, decision: { ...decision, correlationId: 'correlation-two' } },
  }), expected);

  assert.equal(digestReplayJson({ '2': 'two', '10': { b: true, a: null } }, new WorkBudget()),
    digestReplayJson({ '10': { a: null, b: true }, '2': 'two' }, new WorkBudget()));
  assert.notEqual(digestReplayJson(-0, new WorkBudget()), digestReplayJson(0, new WorkBudget()));
});

test('one identity distinguishes request and response outcomes, occurrence order, captures and committed state', () => {
  const expected = replay();
  for (const change of [
    { json: '{"a":1,"b":3}' },
    { captures: { result: false } },
    { state: { count: 2 } },
    { ordinal: 2 },
    { headers: [['x-sample', ['second', 'first']]] },
    { status: 201, step: { ...result, observedStatus: 201 } },
    { step: { ...result, decision: { ...decision, sequencePosition: 2 } } },
    { sent: { ...request, path: '/sample?a=2&a=1' } },
    { extraIdentity: { seed: 1 } },
  ]) assert.notEqual(replay(change), expected);
  const dated = [['x-sample', ['first', 'second']], ['date', ['Thu, 01 Jan 1970 00:00:00 GMT']]];
  assert.notEqual(replay({ headers: dated, explicitDate: true }), expected);
  assert.notEqual(replay({ json: '' }), replay({ json: 'null' }));
  assert.equal(replay({ sent: { ...request, text: '' } }), expected);
});

test('profile 1 projects the primary request failure code independently of template diagnostics', () => {
  const fingerprint = (code, templateDiagnostic) => {
    const transcript = new ReplayTranscript(identity);
    const terminal = { status: 'request_render_failed', code };
    transcript.observe({ stepId: 'first', ...terminal, templateDiagnostic }, new WorkBudget());
    const replay = transcript.finish(terminal);
    assert.equal(replay.eligible, true);
    return replay.fingerprint;
  };
  const code = 'LOOKUP_MISSING';
  const expected = fingerprint(code);
  assert.equal(fingerprint(code, { category: code, location: { field: 'targetTemplate', component: 'query', index: 0 } }),
    expected);
  assert.equal(fingerprint(code, { category: code, location: { field: 'headerTemplates', component: 'occurrence', index: 2 } }),
    expected);
  assert.notEqual(fingerprint('INTERPOLATION_TYPE'), expected);
});

test('normalization over budget yields an observational result without a partial fingerprint', () => {
  const transcript = new ReplayTranscript(identity);
  transcript.observe({ stepId: 'sample', status: 'skipped' }, new WorkBudget(0));
  assert.deepEqual(transcript.finish({ status: 'passed' }), {
    eligible: false, profileVersion: 1, identity, reason: 'NORMALIZATION_LIMIT',
  });
});

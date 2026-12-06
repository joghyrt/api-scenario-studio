import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, Server as HttpServer } from 'node:http';
import { createConnection, Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runScenario, startMockListener } from '@api-scenario-studio/mock-runtime';
import { authorizeWorkspaceRoot, loadWorkspace } from '@api-scenario-studio/storage';
import { WorkBudget } from '../../packages/mock-runtime/dist/limits.js';
import { prepareRules } from '../../packages/mock-runtime/dist/rules.js';
import { prepareStep } from '../../packages/mock-runtime/dist/scenario-http.js';
import { runScenarioWithPreflight } from '../../packages/mock-runtime/dist/scenario.js';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
const replayWorkspace = fileURLToPath(new URL('../../examples/typed-replay/', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
const cli = fileURLToPath(new URL('../../apps/cli/bin/studio.mjs', import.meta.url));
const id = 'checkout-recovery';
const options = { timeout: 20_000 };

async function load(path) {
  const authorized = await authorizeWorkspaceRoot(path, () => true);
  assert.equal(authorized.status, 'authorized');
  const result = await loadWorkspace(authorized.root);
  assert.equal(result.status, 'loaded', JSON.stringify(result.diagnostics));
  return result.snapshot;
}

async function fixture(t, changes = {}) {
  const path = await mkdtemp(join(tmpdir(), 'studio-scenario-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  await cp(checkout, path, { recursive: true });
  for (const [file, edit] of Object.entries(changes)) {
    const target = join(path, file);
    const definition = JSON.parse(await readFile(target, 'utf8'));
    edit(definition);
    await writeFile(target, JSON.stringify(definition));
  }
  return path;
}

async function files(path) {
  const entries = await readdir(path, { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.isFile()).map(async (entry) => {
    const file = join(entry.parentPath, entry.name);
    return [file, await readFile(file)];
  }));
}

function launch(t, args, preload) {
  const extra = preload === undefined ? [] : ['--import', `data:text/javascript,${encodeURIComponent(preload)}`];
  const child = spawn(process.execPath, [...extra, cli, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close', { signal: AbortSignal.timeout(12_000) });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
  return closed.then(([code, signal]) => ({ code, signal, stdout, stderr }));
}

const runArgs = (path, scenario = id) => ['run', path, '--scenario', scenario];
const scenarioFile = 'scenarios/checkout-recovery.json';
const catalogFile = 'services/catalog.json';
const paymentsFile = 'services/payments.json';
const matchIds = ['product-found', 'temporary-failure', 'payment-recovery'];

test('real HTTP renders an encoded target, repeated headers and typed JSON from earlier captures and fixtures',
  options, async (t) => {
    const ref = (source, pointer, fallback) => ({
      kind: 'lookup', source, pointer, ...(fallback === undefined ? {} : { default: fallback }),
    });
    const snapshot = await load(await fixture(t, {
      [catalogFile](service) {
        service.rules[0].response.body = { path: 'café !', composite: [42, { available: true }], nil: null };
        service.rules.push({
          id: 'template-result', priority: 90, match: {
            method: 'POST', path: '/submit/{name}/',
            query: [{ name: 'q&', op: 'eq', value: 'café !' }, { name: 'q&', op: 'eq', value: '' },
              { name: 'bare', op: 'exists' }],
            headers: [{ name: 'x-sample', op: 'eq', value: 'Synthetic notebook' },
              { name: 'x-sample', op: 'eq', value: 'first' }],
            body: [{ pointer: '', op: 'eq', value: { saved: [42, { available: true }], nil: null } }],
          }, response: { status: 204 },
        });
      },
      [scenarioFile](scenario) {
        scenario.steps.length = 1;
        const [step] = scenario.steps;
        step.assertions = [{ kind: 'json', pointer: '/nil', op: 'eq', value: null }];
        step.captures = ['path', 'composite', 'nil'].map((name) => ({ name, pointer: '/' + name }));
        scenario.steps.push({ id: 'template-result', request: {
          serviceId: 'catalog', method: 'POST', timeoutMs: 2000, targetTemplate: {
            segments: [['submit'], [ref('run', '/path')]], trailingSlash: true, query: [
              { name: 'q&', value: [ref('run', '/path')] }, { name: 'q&', value: [''] }, { name: 'bare' },
            ],
          },
          headerTemplates: { 'X-Sample': { kind: 'repeat', values: [
            ['first'], [ref('fixture', '/fixtures~1products.json/products/0/name')],
          ] } },
          bodyTemplate: { kind: 'object', fields: {
            saved: ref('run', '/composite'), nil: ref('run', '/nil', 'fallback'),
          } },
        }, assertions: [{ kind: 'status', equals: 204 }] });
      },
    }));
    const result = await runScenario(snapshot, id);
    assert.equal(result.status, 'passed', JSON.stringify(result));
    assert.deepEqual(result.steps.map((step) => step.observedStatus), [200, 204]);
    assert.deepEqual(result.steps[0].captures, [0, 1, 2].map((index) => ({ index, status: 'passed' })));
    assert.doesNotMatch(JSON.stringify(result), /café|Synthetic notebook|composite|fallback/);
  });

test('capture and request-render failures produce separate safe CLI exit-1 outcomes', options, async (t) => {
  const missing = await fixture(t, { [scenarioFile](scenario) {
    scenario.steps[0].captures = [{ name: 'result', pointer: '/privateRawPointer' }];
  } });
  const capture = await launch(t, runArgs(missing));
  assert.equal(capture.code, 1, capture.stderr);
  const captured = JSON.parse(capture.stdout);
  assert.equal(captured.status, 'capture_failed');
  assert.equal(captured.code, 'CAPTURE_POINTER_MISSING');
  assert.equal(captured.steps[1].status, 'skipped');
  assert.doesNotMatch(capture.stdout, /privateRawPointer|Synthetic notebook/);

  const wrongType = await fixture(t, { [scenarioFile](scenario) {
    scenario.steps[0].captures = [{ name: 'typed', pointer: '/id' }];
    const { request } = scenario.steps[1];
    delete request.path;
    request.targetTemplate = { segments: [[{ kind: 'lookup', source: 'run', pointer: '/typed', default: 'string' }]] };
  } });
  const rendering = await launch(t, runArgs(wrongType));
  assert.equal(rendering.code, 1, rendering.stderr);
  assert.equal(JSON.parse(rendering.stdout).status, 'request_render_failed');
  assert.equal(JSON.parse(rendering.stdout).code, 'INTERPOLATION_TYPE');
  assert.deepEqual(JSON.parse(rendering.stdout).steps[1].templateDiagnostic, {
    category: 'INTERPOLATION_TYPE', location: { field: 'targetTemplate', component: 'segment', index: 0 },
  });
});

function assertCheckout(report) {
  assert.equal(report.status, 'passed', JSON.stringify(report));
  assert.equal(report.scenarioId, id);
  assert.deepEqual(report.steps.map((step) => step.observedStatus), [200, 503, 200]);
  assert.deepEqual(report.steps.map((step) => step.decision.matchedRuleId), matchIds);
  assert.deepEqual(report.steps.flatMap((step) => step.assertions.map((assertion) => assertion.status)), Array(4).fill('passed'));
  const correlations = report.steps.map((step) => step.decision.correlationId);
  for (const correlation of correlations) assert.match(correlation, /^[\da-f-]{36}$/u);
  assert.equal(new Set(correlations).size, 3);
}

test('spawned compiled CLI runs the unchanged maintained checkout and preserves revision and bytes', options, async (t) => {
  const before = await files(checkout);
  const { revision } = await load(checkout);
  const result = await launch(t, runArgs('./examples/checkout'), `
    import assert from 'node:assert/strict';
    import { Server } from 'node:net';
    const listen = Server.prototype.listen;
    let opened = 0;
    let closed = 0;
    Server.prototype.listen = function (...args) {
      this.once('listening', () => { opened += 1; });
      this.once('close', () => { closed += 1; });
      return listen.apply(this, args);
    };
    process.once('exit', () => { assert.equal(opened, 2); assert.equal(closed, opened); });
  `);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.signal, null);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assertCheckout(report);
  assert.equal(report.revision, revision);
  assert.equal((await load(checkout)).revision, revision);
  assert.deepEqual(await files(checkout), before);
  assert.doesNotMatch(result.stdout, /demo-001|synthetic-payment-1|Synthetic notebook|127\.0\.0\.1|recovering|complete/);
});

test('two runs use independent ephemeral listeners even with the configured interactive port occupied', options, async (t) => {
  const shipping = await load(checkout);
  const interactive = await startMockListener(shipping.getService('payments'));
  t.after(() => interactive.close());
  const interactiveUrl = new URL(interactive.url);
  const path = await fixture(t, {
    [paymentsFile](service) { service.listen.port = Number(interactiveUrl.port); },
  });
  const snapshot = await load(path);
  const pay = (step) => fetch(new URL('/payments', interactiveUrl), {
    method: 'POST', signal: AbortSignal.timeout(5_000),
  }).then(async (reply) => { await reply.arrayBuffer(); assert.equal(reply.status, step); });
  const [one, two] = await Promise.all([runScenario(snapshot, id), runScenario(snapshot, id), pay(503)]);
  assertCheckout(one);
  assertCheckout(two);
  assert.equal(one.revision, snapshot.revision);
  assert.equal(two.revision, snapshot.revision);
  assert.equal(new Set([one, two].flatMap((run) => run.steps.map((step) => step.decision.correlationId))).size, 6);
  await pay(200);
  await pay(404);
});

test('a follow-up HTTP guard observes the final complete state on the same owned Payments listener', options, async (t) => {
  const snapshot = await load(await fixture(t, {
    [paymentsFile](service) {
      service.rules.push({
        id: 'phase-complete', priority: 100,
        match: { method: 'GET', path: '/verify-phase', state: [{ pointer: '/phase', op: 'eq', value: 'complete' }] },
        response: { status: 204 },
      });
    },
    [scenarioFile](scenario) {
      scenario.steps.push({ id: 'verify-phase', request: {
        serviceId: 'payments', method: 'GET', path: '/verify-phase', timeoutMs: 2_000,
      }, assertions: [{ kind: 'status', equals: 204 }] });
    },
  }));
  const result = await runScenario(snapshot, id);
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.deepEqual(result.steps.map((step) => step.decision.matchedRuleId), [...matchIds, 'phase-complete']);
});

test('runner exchanges an admitted request at the native parser boundary and preflights the first rejected byte',
  options, async (t) => {
    const path = '/products/1?sample=' + 'a'.repeat(8_192 - '/products/1?sample='.length);
    const parserLimit = 16_384 - Buffer.byteLength(path + 'host127.0.0.1:65535content-length0connectionclosex-fill');
    const workspace = await fixture(t, {
      [scenarioFile](scenario) {
        scenario.steps[0].request.path = path;
        scenario.steps[0].request.headers = { 'x-fill': 'x'.repeat(parserLimit - 1) };
      },
    });
    assertCheckout(await runScenario(await load(workspace), id));

    const file = join(workspace, scenarioFile);
    const scenario = JSON.parse(await readFile(file, 'utf8'));
    scenario.steps[0].request.headers['x-fill'] += 'x';
    await writeFile(file, JSON.stringify(scenario));
    const spy = t.mock.method(Server.prototype, 'listen');
    const result = await runScenario(await load(workspace), id);
    assert.equal(result.status, 'invalid');
    assert.equal(result.code, 'INVALID_REQUEST');
    assert.equal(spy.mock.callCount(), 0);
  });

const singleHeader = (...parts) => ({ kind: 'single', parts });
const missingFixture = (fallback) => ({ kind: 'lookup', source: 'fixture',
  pointer: '/fixtures~1products.json/synthetic-private-pointer',
  ...(fallback === undefined ? {} : { default: fallback }) });

test('static request templates admit exact header, target and native parser boundaries before dispatch', options, async (t) => {
  const maxOccurrences = 128 - 3;
  const target = '/products/1?q=' + 'a'.repeat(8_192 - '/products/1?q='.length);
  const maxParserFill = 16_384 - Buffer.byteLength(target + 'host127.0.0.1:65535content-length0connectionclosex-fill') - 1;
  const maxHeaderFill = 16_384 - Buffer.byteLength(
    'host: 127.0.0.1:65535\r\ncontent-length: 0\r\nconnection: close\r\nx-fill: \r\n\r\n',
  );
  const path = await fixture(t, { [scenarioFile](scenario) {
    const request = scenario.steps[0].request;
    const requests = [
      { ...request, headerTemplates: { 'x-fill': singleHeader('x'.repeat(maxHeaderFill)) } },
      { ...request, headers: { 'x-literal': 'one' }, headerTemplates: { 'x-repeat': {
        kind: 'repeat', values: Array.from({ length: maxOccurrences - 1 }, () => ['x']),
      } } },
      { serviceId: 'catalog', method: 'GET', timeoutMs: 2000, targetTemplate: {
        segments: [['products'], ['1']], query: [{ name: 'q', value: [target.split('=')[1]] }],
      }, headerTemplates: { 'x-fill': singleHeader('x'.repeat(maxParserFill)) } },
    ];
    scenario.steps = requests.map((request, index) => ({
      id: 'boundary-' + index, request, assertions: [{ kind: 'status', equals: 200 }],
    }));
  } });
  const { attempts, ports } = trackBinds(t);
  assert.equal((await runScenario(await load(path), id)).status, 'passed');
  assert.equal(attempts.length, 1);
  await expectClosed(ports);

  const file = join(path, scenarioFile);
  const valid = JSON.parse(await readFile(file, 'utf8'));
  for (const [step, exceed] of [
    [0, (request) => { request.headerTemplates['x-fill'].parts.push('x'); }],
    [1, (request) => { request.headerTemplates['x-repeat'].values.push([missingFixture('')]); }],
    [1, (request) => { request.bodyTemplate = { kind: 'literal', value: null }; }],
    [2, (request) => { request.headerTemplates['x-fill'].parts.push('x', missingFixture('')); }],
  ]) {
    const scenario = structuredClone(valid);
    exceed(scenario.steps[step].request);
    await writeFile(file, JSON.stringify(scenario));
    const rejected = await runScenario(await load(path), id);
    assert.equal(rejected.status, 'invalid');
    assert.equal(rejected.code, 'INVALID_REQUEST');
    assert.ok(rejected.steps.every(({ status }) => status === 'skipped'));
    assert.equal(attempts.length, 1);
  }

  valid.steps[2].request.targetTemplate.query[0].value.push(missingFixture('x'));
  await writeFile(file, JSON.stringify(valid));
  const runtime = await runScenario(await load(path), id);
  assert.equal(runtime.status, 'request_render_failed');
  assert.equal(runtime.code, 'RESOURCE_LIMIT');
  assert.deepEqual(runtime.steps.map(({ status }) => status), ['passed', 'passed', 'request_render_failed']);
  assert.deepEqual(runtime.steps[2].templateDiagnostic, {
    category: 'RESOURCE_LIMIT', location: { field: 'targetTemplate', component: 'query', index: 0 },
  });
  assert.equal(attempts.length, 2);
  await expectClosed(ports);
});

test('minimum request admission includes path component bytes and mixed JSON body framing', options, async (t) => {
  const { attempts } = trackBinds(t);
  for (const request of [
    {
      targetTemplate: { segments: [[missingFixture('a')], ['x'.repeat(8_190)]] },
    },
    {
      path: '/products/1',
      bodyTemplate: { kind: 'array', items: [{ kind: 'string', parts: ['x'.repeat(1_048_573)] }, missingFixture(0)] },
    },
    {
      path: '/products/1', headers: { 'content-type': 'text/plain' },
      bodyTemplate: { kind: 'string', parts: ['x'.repeat(10), missingFixture('')] },
      headerTemplates: { 'x-fill': singleHeader('x'.repeat(16_384 - Buffer.byteLength(
        'host: 127.0.0.1:65535\r\ncontent-length: 0\r\nconnection: close\r\ncontent-type: text/plain\r\nx-fill: \r\n\r\n',
      ))) },
    },
  ]) {
    const path = await fixture(t, { [scenarioFile](scenario) {
      scenario.steps[0].request = { serviceId: 'catalog', method: 'POST', timeoutMs: 2000, ...request };
    } });
    const rejected = await runScenario(await load(path), id);
    assert.equal(rejected.status, 'invalid');
    assert.equal(rejected.code, 'INVALID_REQUEST');
    assert.equal(attempts.length, 0);
  }
});

test('a static UTF-8 body template can reach exactly 1 MiB and receive its response over HTTP', options, async (t) => {
  const path = await fixture(t, {
    [catalogFile](service) { service.rules[0].match.method = 'POST'; },
    [scenarioFile](scenario) {
      scenario.steps.length = 1;
      Object.assign(scenario.steps[0].request, {
        method: 'POST', timeoutMs: 8_000, headers: { 'content-type': 'text/plain' },
        bodyTemplate: { kind: 'string', parts: ['é'.repeat(1_048_576 / 2)] },
      });
    },
  });
  const { ports } = trackBinds(t);
  const result = await runScenario(await load(path), id);
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.steps[0].observedStatus, 200);
  assert.equal(ports.length, 1);
  await expectClosed(ports);
});

test('mixed responses preflight static body framing for fixed and sequence plans and retain dynamic diagnostics',
  options, async (t) => {
    const { attempts, ports } = trackBinds(t);
    const value = { kind: 'lookup', source: 'request.query', pointer: '/syntheticPrivateKey/0' };
    const fill = 16_384 - Buffer.byteLength(
      'connection: keep-alive\r\nkeep-alive: timeout=5\r\nx-correlation-id: ' + '0'.repeat(36) +
      '\r\ndate: Thu, 01 Jan 1970 00:00:00 GMT\r\ncontent-type: text/plain\r\ncontent-length: 10\r\nx-fill: \r\n\r\n',
    );
    const response = {
      status: 200, headers: { 'content-type': 'text/plain' }, bodyTemplate: { kind: 'literal', value: 'samplebody' },
      headerTemplates: { 'x-fill': singleHeader('x'.repeat(fill), value) },
    };
    for (const sequence of [false, true]) {
      const path = await fixture(t, {
        [catalogFile](service) {
          const rule = service.rules[0];
          const invalid = structuredClone(response);
          invalid.headerTemplates['x-fill'].parts.push('x');
          if (sequence) {
            delete rule.response;
            rule.sequence = { policy: 'exhaust', responses: [response, invalid] };
          } else rule.response = invalid;
        },
      });
      const result = await runScenario(await load(path), id);
      assert.equal(result.status, 'invalid');
      assert.equal(result.code, 'UNSUPPORTED_CAPABILITY');
      assert.equal(attempts.length, 0);
    }
    const path = await fixture(t, {
      [catalogFile](service) { service.rules[0].response = response; },
      [scenarioFile](scenario) {
        scenario.steps.length = 1;
        scenario.steps[0].assertions = [{ kind: 'status', equals: 200 }];
        scenario.steps[0].request.path += '?syntheticPrivateKey=';
      },
    });
    assert.equal((await runScenario(await load(path), id)).status, 'passed');
    const file = join(path, scenarioFile);
    const scenario = JSON.parse(await readFile(file, 'utf8'));
    for (const [suffix, expected] of [['', 'LOOKUP_MISSING'], ['?syntheticPrivateKey=secret', 'HTTP_ADMISSION']]) {
      scenario.steps[0].request.path = '/products/1' + suffix;
      await writeFile(file, JSON.stringify(scenario));
      const result = await runScenario(await load(path), id);
      assert.equal(result.status, 'infrastructure_error');
      assert.equal(result.code, 'RESPONSE_RENDER_FAILED');
      assert.equal(result.steps[0].observedStatus, 500);
      assert.deepEqual(result.steps[0].decision.templateDiagnostic, {
        category: expected, location: expected === 'LOOKUP_MISSING'
          ? { field: 'headerTemplates', component: 'occurrence', index: 0 } : { field: 'headerTemplates' },
      });
      assert.equal(result.replay.eligible, false);
      assert.doesNotMatch(JSON.stringify(result), /syntheticPrivateKey|samplebody|secret|x-fill/);
    }
    assert.equal(attempts.length, 3);
    await expectClosed(ports);
  });

test('request render diagnostics locate header occurrences and the body without exposing template data', options, async (t) => {
  for (const [requestFields, location] of [
    [{ headerTemplates: { 'x-private-name': { kind: 'repeat', values: [['safe'], [missingFixture()]] } } },
      { field: 'headerTemplates', component: 'occurrence', index: 1 }],
    [{ bodyTemplate: { kind: 'object', fields: { 'private-object-key': missingFixture() } } }, { field: 'bodyTemplate' }],
  ]) {
    const path = await fixture(t, { [scenarioFile](scenario) { Object.assign(scenario.steps[0].request, requestFields); } });
    const result = await launch(t, runArgs(path));
    assert.equal(result.code, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.status, 'request_render_failed');
    assert.equal(report.code, 'LOOKUP_MISSING');
    assert.deepEqual(report.steps[0].templateDiagnostic, { category: 'LOOKUP_MISSING', location });
    assert.equal(report.steps[1].status, 'skipped');
    assert.equal(report.replay.eligible, true);
    assert.doesNotMatch(result.stdout, /private-object-key|synthetic-private-pointer|x-private-name/);
  }
});

test('preflight rejects invalid and deferred features and ignores unreferenced services', options, async (t) => {
  const path = await fixture(t, {
    [paymentsFile](service) {
      service.rules[0].match.method = 'CONNECT';
    },
  });
  const snapshot = await load(path);
  const spy = t.mock.method(Server.prototype, 'listen');
  const invalid = await runScenario(snapshot, 'missing');
  assert.equal(invalid.code, 'SCENARIO_NOT_FOUND');
  const unsupported = await runScenario(snapshot, id);
  assert.equal(unsupported.status, 'invalid');
  assert.equal(unsupported.code, 'UNSUPPORTED_CAPABILITY');
  assert.ok(unsupported.steps.every((step) => step.status === 'skipped'));
  assert.equal(spy.mock.callCount(), 0);

  const file = join(path, scenarioFile);
  const scenario = JSON.parse(await readFile(file, 'utf8'));
  scenario.steps.length = 1;
  await writeFile(file, JSON.stringify(scenario));
  assert.equal((await runScenario(await load(path), id)).status, 'passed');
  assert.equal(spy.mock.callCount(), 1);
  scenario.continueOnFailure = true;
  await writeFile(file, JSON.stringify(scenario));
  assert.equal((await runScenario(await load(path), id)).code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(spy.mock.callCount(), 1);
});

test('maintained template scenario resolves all namespaces and sequence bodies against pre-effect state', options, async () => {
  const snapshot = await load(replayWorkspace);
  const [first, second] = await Promise.all([runScenario(snapshot, 'typed-replay'), runScenario(snapshot, 'typed-replay')]);
  for (const result of [first, second]) {
    assert.equal(result.status, 'passed', JSON.stringify(result));
    assert.deepEqual(result.steps.map((step) => step.observedStatus), [200, 200, 202, 200]);
    assert.deepEqual(result.steps.map((step) => step.decision.sequencePosition), [undefined, 1, 2, undefined]);
  }
  const defaults = await runScenario(snapshot, 'defaults-and-literals');
  assert.equal(defaults.status, 'passed', JSON.stringify(defaults));
  assert.deepEqual(defaults.steps.map((step) => step.observedStatus), [200, 200]);
  assert.equal(defaults.replay.fingerprint, '03427d0c0aed283d95ad7de68fcb338313cb011e38896eb34fdcb157380ee876');
});

test('separate CLI processes reproduce the reference fingerprint and simultaneous runs use different ports and IDs',
  options, async (t) => {
    const snapshot = await load(replayWorkspace);
    const expected = '486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3';
    const { ports } = trackBinds(t);
    const reports = await Promise.all([
      runScenario(snapshot, 'typed-replay'), runScenario(snapshot, 'typed-replay'),
      launch(t, runArgs(replayWorkspace, 'typed-replay')).then((run) => {
        assert.equal(run.code, 0, run.stderr);
        return JSON.parse(run.stdout);
      }),
      launch(t, [...runArgs(replayWorkspace, 'typed-replay'), '--seed', '31', '--logical-start', '2026-01-03T04:05:06.000Z',
        '--expected-revision', snapshot.revision, '--expected-execution-version', '1']).then((run) => {
        assert.equal(run.code, 0, run.stderr);
        return JSON.parse(run.stdout);
      }),
    ]);
    assert.equal(new Set(ports).size, 2);
    for (const result of reports) {
      assert.equal(result.status, 'passed');
      assert.equal(result.formatVersion, 1);
      assert.equal(result.executionVersion, 1);
      assert.equal(result.replay.eligible, true, JSON.stringify(result.replay));
      assert.equal(result.replay.fingerprint, expected);
      assert.equal(result.replay.identity.seed, 31);
      assert.equal(result.replay.identity.logicalStart, '2026-01-03T04:05:06.000Z');
      assert.doesNotMatch(JSON.stringify(result), /stateDigest|requestDigest|responseDigest|captureDigest|127\.0\.0\.1/);
    }
    assert.equal(new Set(reports.flatMap((result) => result.steps.map(({ decision }) => decision.correlationId))).size, 16);
    await expectClosed(ports);
    const changed = await runScenario(snapshot, 'typed-replay', { seed: 0 });
    assert.equal(changed.replay.eligible, true);
    assert.notEqual(changed.replay.fingerprint, expected);
  });

test('logical time precedence generates HTTP Date and preserves an explicitly configured Date',
  options, async (t) => {
    const explicit = 'Fri, 02 Jan 1970 00:00:00 GMT';
    const start = '2000-02-29T04:05:06.789Z';
    const workspace = await fixture(t, {
      'studio.json'(manifest) { delete manifest.defaults; },
      [paymentsFile](service) { service.rules[0].response.headers = { date: explicit }; },
      [scenarioFile](scenario) {
        scenario.steps[0].assertions.push({ kind: 'header', name: 'date', op: 'eq', value: 'Thu, 01 Jan 1970 00:00:00 GMT' });
        scenario.steps[1].assertions.push({ kind: 'header', name: 'Date', op: 'eq', value: explicit });
      },
    });
    const snapshot = await load(workspace);
    const defaults = await runScenario(snapshot, id);
    assert.equal(defaults.status, 'passed', JSON.stringify(defaults));
    assert.equal(defaults.replay.identity.seed, 0);
    assert.equal(defaults.replay.identity.logicalStart, '1970-01-01T00:00:00.000Z');
    const override = await runScenario(snapshot, id, { seed: 4_294_967_295, logicalStart: start });
    assert.equal(override.status, 'assertion_failed');
    assert.equal(override.replay.eligible, true);
    assert.equal(override.replay.identity.logicalStart, start);
    assert.notEqual(override.replay.fingerprint, defaults.replay.fingerprint);
    const file = join(workspace, scenarioFile);
    const definition = JSON.parse(await readFile(file, 'utf8'));
    definition.steps[0].assertions[1].value = 'Tue, 29 Feb 2000 04:05:06 GMT';
    await writeFile(file, JSON.stringify(definition));
    assert.equal((await runScenario(await load(workspace), id, { logicalStart: start })).status, 'passed');
  });

test('invalid overrides and replay mismatches are rejected before binding and CLI flags are checked',
  { timeout: 25_000 }, async (t) => {
    const snapshot = await load(replayWorkspace);
    const spy = t.mock.method(Server.prototype, 'listen');
    for (const [overrides, code] of [
      [{ seed: 4_294_967_296 }, 'INVALID_RUN_OPTIONS'],
      [{ seed: null }, 'INVALID_RUN_OPTIONS'],
      [{ logicalStart: '2026-02-29T00:00:00.000Z' }, 'INVALID_RUN_OPTIONS'],
      [{ logicalStart: '2026-01-01T00:00:00+00:00' }, 'INVALID_RUN_OPTIONS'],
      [{ expectedRevision: '0'.repeat(64) }, 'REPLAY_REVISION_MISMATCH'],
      [{ expectedExecutionVersion: 999 }, 'REPLAY_EXECUTION_VERSION_MISMATCH'],
    ]) {
      const report = await runScenario(snapshot, 'typed-replay', overrides);
      assert.equal(report.status, 'invalid');
      assert.equal(report.code, code);
      assert.equal(report.replay.eligible, false);
      assert.ok(report.steps.every((step) => step.status === 'skipped'));
    }
    assert.equal(spy.mock.callCount(), 0);
    const base = runArgs(replayWorkspace, 'typed-replay');
    for (const args of [
      [...base, '--seed'], [...base, '--seed', '1', '--seed', '2'], [...base, '--seed', '1e2'],
      [...base, '--expected-execution-version', '2.1'], ['ui', replayWorkspace, '--seed', '0'],
    ]) {
      const result = await launch(t, args);
      assert.equal(result.code, 2);
      assert.equal(result.stdout, '');
    }
    const mismatch = await launch(t, [...base, '--expected-execution-version', '2']);
    assert.equal(mismatch.code, 2);
    assert.equal(JSON.parse(mismatch.stdout).code, 'REPLAY_EXECUTION_VERSION_MISMATCH');
  });

test('volatile correlation assertions and runtime error bodies are ineligible for exact replay', options, async (t) => {
  const path = await fixture(t, { [scenarioFile](scenario) {
    scenario.steps.length = 1;
    scenario.steps[0].assertions = [{ kind: 'header', name: 'x-correlation-id', op: 'exists' }];
  } });
  const header = await runScenario(await load(path), id);
  assert.equal(header.status, 'passed');
  assert.equal(header.replay.reason, 'VOLATILE_CORRELATION');
  assert.equal(Object.hasOwn(header.replay, 'fingerprint'), false);

  const file = join(path, scenarioFile);
  const definition = JSON.parse(await readFile(file, 'utf8'));
  definition.steps[0].request.path = '/unmatched';
  definition.steps[0].assertions = [{ kind: 'status', equals: 404 }];
  await writeFile(file, JSON.stringify(definition));
  const body = await runScenario(await load(path), id);
  assert.equal(body.status, 'passed');
  assert.equal(body.replay.reason, 'VOLATILE_CORRELATION');

  definition.steps[0].request.method = 'HEAD';
  await writeFile(file, JSON.stringify(definition));
  const head = await runScenario(await load(path), id);
  assert.equal(head.status, 'passed');
  assert.equal(head.replay.eligible, true);
});

test('assertion failure and real engine failure have distinct CLI outcomes and skip later steps', options, async (t) => {
  const assertion = await fixture(t, {
    [scenarioFile](scenario) {
      scenario.steps[0].assertions[0].equals = 201;
      scenario.steps[0].assertions.push({ kind: 'status', equals: 200 });
      scenario.steps[0].captures = [{ name: 'result', pointer: '' }];
    },
  });
  const failure = await launch(t, runArgs(assertion));
  assert.equal(failure.code, 1, failure.stderr);
  const assertionReport = JSON.parse(failure.stdout);
  assert.equal(assertionReport.status, 'assertion_failed');
  assert.equal(assertionReport.steps[0].observedStatus, 200);
  assert.deepEqual(assertionReport.steps[0].assertions, [{ index: 0, status: 'failed', code: 'PREDICATE_MISMATCH' }]);
  assert.equal(Object.hasOwn(assertionReport.steps[0], 'captures'), false);
  assert.deepEqual(assertionReport.steps.map((step) => step.status), ['assertion_failed', 'skipped', 'skipped']);
  const engine = await fixture(t, {
    [catalogFile](service) {
      service.rules[0].response.status = 500;
      service.rules[0].effects = [{ op: 'increment', pointer: '/missing', value: 1 }];
    },
    [scenarioFile](scenario) { scenario.steps[0].assertions[0].equals = 500; },
  });
  const error = await launch(t, runArgs(engine));
  assert.equal(error.code, 3, error.stderr);
  const engineReport = JSON.parse(error.stdout);
  assert.equal(engineReport.code, 'STATE_EFFECT_FAILED');
  assert.equal(engineReport.steps[0].observedStatus, 500);
  const { decision } = engineReport.steps[0];
  assert.equal(decision.kind, 'engine_error');
  assert.equal(decision.matchedRuleId, 'product-found');
  assert.match(decision.correlationId, /^[\da-f-]{36}$/u);
  assert.equal(engineReport.steps[1].status, 'skipped');
  const badArgs = await launch(t, ['run', engine, '--scenario', id, '--service', 'catalog']);
  assert.equal(badArgs.code, 2);
  assert.equal(badArgs.stdout, '');
  const badScenario = await launch(t, runArgs(engine, 'missing'));
  assert.equal(badScenario.code, 2);
  assert.equal(JSON.parse(badScenario.stdout).code, 'SCENARIO_NOT_FOUND');
});

test('3xx is asserted directly with repeated header predicates and no redirect target is contacted', options, async (t) => {
  let redirected = 0;
  const trap = createServer((_request, reply) => { redirected += 1; reply.end(); });
  trap.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => trap.close((error) => error ? reject(error) : resolve())));
  await once(trap, 'listening', { signal: AbortSignal.timeout(5_000) });
  const to = `http://127.0.0.1:${trap.address().port}/private-redirect`;
  const snapshot = await load(await fixture(t, {
    [catalogFile](service) {
      service.rules[0].response = {
        status: 302, headers: { location: to, 'x-flavor': ['private-first', 'second'] }, body: { value: null },
      };
      service.rules[0].match.headers = [
        { name: 'cookie', op: 'eq', value: 'theme=sample' },
        { name: 'cookie', op: 'eq', value: 'locale=sample' },
      ];
    },
    [scenarioFile](scenario) {
      scenario.steps[0].request.headers = { cookie: ['theme=sample', 'locale=sample'] };
      scenario.steps[0].assertions = [
        { kind: 'status', equals: 302 }, { kind: 'header', name: 'X-Flavor', op: 'eq', value: 'second' },
        { kind: 'header', name: 'x-flavor', op: 'contains', value: 'first' },
        { kind: 'header', name: 'x-flavor', op: 'oneOf', value: ['missing', 'second'] },
        { kind: 'header', name: 'x-flavor', op: 'exists' },
        { kind: 'json', pointer: '/value', op: 'exists' }, { kind: 'json', pointer: '/value', op: 'eq', value: null },
      ];
    },
  }));
  const result = await runScenario(snapshot, id);
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.steps[0].assertions.length, 7);
  assert.equal(redirected, 0);
  assert.doesNotMatch(JSON.stringify(result), /private-|x-flavor/);
});

function trackBinds(t, { failAt } = {}) {
  const attempts = [];
  const ports = [];
  const original = Server.prototype.listen;
  let firstRequest;
  const requested = new Promise((resolve) => { firstRequest = resolve; });
  t.mock.method(Server.prototype, 'listen', function (settings) {
    attempts.push(settings);
    if (attempts.length === failAt) {
      process.nextTick(() => this.emit('error', Object.assign(new Error('Synthetic bind failure'), { code: 'EADDRINUSE' })));
      return this;
    }
    this.once('listening', () => ports.push(this.address().port));
    this.once('request', () => firstRequest());
    return original.call(this, settings);
  });
  return { attempts, ports, requested };
}

async function expectClosed(ports) {
  for (const port of new Set(ports)) {
    const socket = createConnection({ port, host: '127.0.0.1' });
    try {
      await assert.rejects(once(socket, 'connect', { signal: AbortSignal.timeout(3_000) }), { code: 'ECONNREFUSED' });
    } finally {
      socket.destroy();
    }
  }
}

test('timeout, cancellation and repeated opening release each owned port and preserve decision references', options, async (t) => {
  const path = await fixture(t, {
    [catalogFile](service) { service.rules[0].response.delayMs = 8_000; },
    [scenarioFile](scenario) { scenario.steps[0].request.timeoutMs = 1_000; },
  });
  const snapshot = await load(path);
  const normal = await load(checkout);
  const { ports, requested } = trackBinds(t);
  const abort = new AbortController();
  const cancelled = runScenario(snapshot, id, { signal: abort.signal });
  await requested;
  abort.abort();
  assert.equal((await cancelled).status, 'cancelled');
  await expectClosed(ports.splice(0));
  const timeout = await runScenario(snapshot, id);
  assert.equal(timeout.status, 'timed_out');
  assert.equal(timeout.code, 'STEP_TIMEOUT');
  assert.equal(timeout.steps[0].code, 'STEP_TIMEOUT');
  assert.equal(timeout.steps[0].decision.matchedRuleId, 'product-found');
  assert.equal(timeout.steps[1].status, 'skipped');
  assert.equal(timeout.replay.reason, 'OBSERVATIONAL_OUTCOME');
  await expectClosed(ports.splice(0));
  assertCheckout(await runScenario(normal, id));
  assert.equal(ports.length, 2);
  await expectClosed(ports);
});

test('the compiled CLI returns 5 for step and run deadlines and keeps cancellation precedence', options, async (t) => {
  const workspace = await fixture(t, {
    [catalogFile](service) { service.rules[0].response.delayMs = 8_000; },
    [scenarioFile](scenario) { scenario.steps[0].request.timeoutMs = 500; },
  });
  const step = await launch(t, runArgs(workspace));
  assert.equal(step.code, 5, step.stderr);
  const stepReport = JSON.parse(step.stdout);
  assert.equal(stepReport.code, 'STEP_TIMEOUT');
  assert.equal(stepReport.steps[0].status, 'timed_out');
  assert.equal(stepReport.replay.eligible, false);

  const preload = (cancel) => `
    import { Server } from 'node:http';
    const timer = globalThis.setTimeout;
    let expire;
    globalThis.setTimeout = (callback, ms, ...args) => {
      if (ms === 600000) expire = () => callback(...args);
      return timer(callback, ms, ...args);
    };
    const emit = Server.prototype.emit;
    Server.prototype.emit = function (event, ...args) {
      if (event === 'request') setImmediate(() => {
        expire();
        if (${cancel}) process.emit('SIGTERM');
      });
      return emit.call(this, event, ...args);
    };
  `;
  for (const [cancel, exit, expectedStatus, code] of [
    [false, 5, 'timed_out', 'RUN_TIMEOUT'], [true, 4, 'cancelled', 'CANCELLED'],
  ]) {
    const observed = await launch(t, runArgs(workspace), preload(cancel));
    assert.equal(observed.code, exit, observed.stderr);
    const report = JSON.parse(observed.stdout);
    assert.equal(report.status, expectedStatus);
    assert.equal(report.code, code);
    assert.equal(report.replay.eligible, false);
  }
});

test('a cleanup error preserves the original terminal outcome and exposes only safe metadata', options, async (t) => {
  const { ports } = trackBinds(t);
  const snapshot = await load(checkout);
  const close = HttpServer.prototype.close;
  const fault = t.mock.method(HttpServer.prototype, 'close', function (callback) {
    return close.call(this, (error) => callback(error ?? new Error('private cleanup details')));
  });
  const report = await runScenario(snapshot, id);
  assert.equal(report.status, 'infrastructure_error');
  assert.equal(report.code, 'CLEANUP_FAILED');
  assert.deepEqual(report.originalOutcome, { status: 'passed' });
  assert.equal(report.replay.reason, 'OBSERVATIONAL_OUTCOME');
  assert.doesNotMatch(JSON.stringify(report), /private cleanup details/);
  assert.equal(fault.mock.callCount(), 2);
  fault.mock.restore();
  await expectClosed(ports.splice(0));
  assertCheckout(await runScenario(snapshot, id));
  await expectClosed(ports);

  const preload = `
    import { Server } from 'node:http';
    const close = Server.prototype.close;
    Server.prototype.close = function (callback) {
      return close.call(this, (error) => callback(error ?? new Error('private cleanup details')));
    };
  `;
  const spawned = await launch(t, runArgs(checkout), preload);
  assert.equal(spawned.code, 3, spawned.stderr);
  assert.equal(JSON.parse(spawned.stdout).code, 'CLEANUP_FAILED');
  assert.doesNotMatch(spawned.stdout + spawned.stderr, /private cleanup details/);
});

test('the compiled CLI cancels an active HTTP step via its SIGINT handler and exits with 4', options, async (t) => {
  const path = await fixture(t, {
    [catalogFile](service) { service.rules[0].response.delayMs = 8_000; },
  });
  // Inject the same JS signal event on all platforms after the child has reached the listener.
  const preload = `
    import { Server } from 'node:http';
    const emit = Server.prototype.emit;
    Server.prototype.emit = function (event, ...args) {
      if (event === 'request') setImmediate(() => process.emit('SIGINT'));
      return emit.call(this, event, ...args);
    };
  `;
  const result = await launch(t, runArgs(path), preload);
  assert.equal(result.code, 4, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.steps.map(({ status }) => status), ['cancelled', 'skipped', 'skipped']);
});

test('a failed second bind frees the first listener and the entire run reservation', options, async (t) => {
  const snapshot = await load(checkout);
  const { attempts, ports } = trackBinds(t, { failAt: 2 });
  const failed = await runScenario(snapshot, id);
  assert.equal(failed.code, 'LISTENER_START_FAILED');
  assert.deepEqual(attempts.map(({ host, port }) => [host, port]), [['127.0.0.1', 0], ['127.0.0.1', 0]]);
  assert.equal(ports.length, 1);
  await expectClosed(ports.splice(0));
  const recovered = await Promise.all(Array.from({ length: 4 }, () => runScenario(snapshot, id)));
  for (const report of recovered) assertCheckout(report);
  await expectClosed(ports);
});

test('four concurrent runs reserve capacity before binding and reject the fifth', options, async () => {
  const snapshot = await load(checkout);
  const active = Array.from({ length: 4 }, () => runScenario(snapshot, id));
  const exhausted = await runScenario(snapshot, id);
  assert.equal(exhausted.status, 'infrastructure_error');
  assert.equal(exhausted.code, 'RESOURCE_LIMIT');
  for (const report of await Promise.all(active)) assertCheckout(report);
  assertCheckout(await runScenario(snapshot, id));
});

test('the ten-minute run timer aborts an active request and releases owned listeners', options, async (t) => {
  const path = await fixture(t, {
    [catalogFile](service) { service.rules[0].response.delayMs = 8_000; },
    [scenarioFile](scenario) { scenario.steps[0].request.timeoutMs = 30_000; },
  });
  const snapshot = await load(path);
  const { ports, requested } = trackBinds(t);
  const schedule = globalThis.setTimeout;
  const active = [];
  const timers = t.mock.method(globalThis, 'setTimeout', function (callback, ms, ...args) {
    if (ms === 600_000) active.push(() => callback(...args));
    return schedule(callback, ms, ...args);
  });
  const outcome = runScenario(snapshot, id);
  await requested;
  assert.equal(active.length, 1);
  active[0]();
  const report = await outcome;
  assert.equal(report.code, 'RUN_TIMEOUT');
  assert.equal(report.status, 'timed_out');
  assert.equal(report.steps[0].code, 'RUN_TIMEOUT');
  assert.equal(report.steps[1].status, 'skipped');
  assert.ok(timers.mock.calls.some(({ arguments: args }) => args[1] === 30_000));
  await expectClosed(ports);
});

test('one preflight budget spans steps and services and failed admission releases the run reservation', options, async (t) => {
  const snapshot = await load(await fixture(t, {
    [catalogFile](service) {
      service.rules[0].response.headerTemplates = { 'x-static': singleHeader('sample') };
    },
    [paymentsFile](service) {
      service.rules[0].response.headerTemplates = { 'x-dynamic': singleHeader(missingFixture('sample')) };
    },
    [scenarioFile](scenario) {
      for (const step of scenario.steps) step.request.headerTemplates = { 'x-dynamic': singleHeader(missingFixture('sample')) };
    },
  }));
  class MeasuredBudget extends WorkBudget {
    spent = 0;

    spend(units = 1) {
      super.spend(units);
      this.spent += units;
    }
  }
  const measure = (prepare) => {
    const budget = new MeasuredBudget();
    prepare(budget);
    assert.ok(budget.spent > 1);
    return budget.spent;
  };
  const steps = snapshot.getScenario(id).steps.map((step) => measure((budget) => prepareStep(step, budget)));
  const services = snapshot.services.map((service) => measure((budget) => prepareRules(service, budget, true)));
  const stepUnits = steps.reduce((sum, units) => sum + units, 0);
  const total = services.reduce((sum, units) => sum + units, stepUnits);
  const { attempts, ports } = trackBinds(t);
  for (const limit of [stepUnits - 1, total - 1, total - 1, total - 1, total - 1, total - 1]) {
    const report = await runScenarioWithPreflight(snapshot, id, new WorkBudget(limit));
    assert.equal(report.status, 'infrastructure_error');
    assert.equal(report.code, 'WORK_LIMIT');
    assert.ok(report.steps.every(({ status }) => status === 'skipped'));
    assert.equal(attempts.length, 0);
  }
  assertCheckout(await runScenarioWithPreflight(snapshot, id, new WorkBudget(total)));
  assert.equal(attempts.length, 2);
  await expectClosed(ports);
  assertCheckout(await runScenario(snapshot, id));
  assert.equal(attempts.length, 4);
  await expectClosed(ports);
});

test('preflight qualifies 10,000 dynamic rules and 200 templated steps from an admitted workspace',
  { timeout: 45_000 }, async (t) => {
    const path = await fixture(t, {
      'studio.json'(manifest) { manifest.services = [catalogFile]; },
      [catalogFile](service) {
        service.rules = Array.from({ length: 10_000 }, (_, index) => ({
          id: 'template-' + index, priority: 0, match: { method: 'GET', path: '/products/1' }, response: {
            status: 200, bodyTemplate: { kind: 'lookup', source: 'fixture', pointer: '/fixtures~1products.json/products/0' },
            ...(index % 2 === 0 ? { headerTemplates: { 'x-sample': { kind: 'single',
              parts: [{ kind: 'lookup', source: 'fixture', pointer: '/fixtures~1products.json/products/0/name' }] } } } : {}),
          },
        }));
      },
      [scenarioFile](scenario) {
        scenario.steps = Array.from({ length: 200 }, (_, index) => ({
          id: 'template-' + index,
          request: { serviceId: 'catalog', method: 'GET', timeoutMs: 2000, targetTemplate: {
            segments: [['products'], ['1']], query: [{ name: 'q', value: [
              { kind: 'lookup', source: 'fixture', pointer: '/fixtures~1products.json/products/0/name' },
            ] }],
          } },
          assertions: [{ kind: 'status', equals: 200 }],
        }));
      },
    });
    const start = process.memoryUsage();
    const result = await runScenario(await load(path), id);
    const end = process.memoryUsage();
    assert.equal(result.status, 'passed', JSON.stringify(result.steps[0]));
    assert.equal(result.replay.eligible, true);
    assert.equal(result.steps.length, 200);
    assert.ok(result.steps.every((step) => step.decision.matchedRuleId === 'template-0'));
    t.diagnostic(`10,000 rules and 200 steps heap used before/after ${start.heapUsed}/${end.heapUsed} bytes, peak RSS ${process.resourceUsage().maxRSS} KiB`);
  });

test('four runs can each capture exactly 1 MiB of retained compact JSON', { timeout: 30_000 }, async (t) => {
  const size = 1_048_576 - Buffer.byteLength(JSON.stringify({ retained: '' }));
  const snapshot = await load(await fixture(t, {
    [catalogFile](service) { service.rules[0].response.body = 'x'.repeat(size); },
    [scenarioFile](scenario) {
      scenario.steps.length = 1;
      scenario.steps[0].request.timeoutMs = 10_000;
      scenario.steps[0].captures = [{ name: 'retained', pointer: '' }];
    },
  }));
  const start = process.memoryUsage();
  const results = await Promise.all(Array.from({ length: 4 }, () => runScenario(snapshot, id)));
  const end = process.memoryUsage();
  for (const result of results) {
    assert.equal(result.status, 'passed', JSON.stringify(result));
    assert.deepEqual(result.steps[0].captures, [{ index: 0, status: 'passed' }]);
    assert.equal(result.replay.eligible, true);
  }
  assert.equal(new Set(results.map((result) => result.replay.fingerprint)).size, 1);
  t.diagnostic(`4 MiB logical captures heap used before/after ${start.heapUsed}/${end.heapUsed} bytes, peak RSS ${process.resourceUsage().maxRSS} KiB`);
});

test('two hundred real steps run sequentially and a 201st step is rejected before binding', options, async (t) => {
  const path = await fixture(t, {
    [scenarioFile](scenario) {
      const first = scenario.steps[0];
      scenario.steps = Array.from({ length: 200 }, (_, index) => ({ ...first, id: `check-${index}` }));
    },
  });
  const result = await runScenario(await load(path), id);
  assert.equal(result.status, 'passed');
  assert.equal(result.steps.length, 200);
  assert.deepEqual(result.steps.map(({ stepId }) => stepId), Array.from({ length: 200 }, (_, index) => `check-${index}`));
  const file = join(path, scenarioFile);
  const scenario = JSON.parse(await readFile(file, 'utf8'));
  scenario.steps.push({ ...scenario.steps[0], id: 'check-200' });
  await writeFile(file, JSON.stringify(scenario));
  const invalid = await launch(t, runArgs(path));
  assert.equal(invalid.code, 2, invalid.stderr);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /scenario\[0\]/);
});

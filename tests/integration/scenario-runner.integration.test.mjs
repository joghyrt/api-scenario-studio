import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createConnection, Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runScenario, startMockListener } from '@api-scenario-studio/mock-runtime';
import { authorizeWorkspaceRoot, loadWorkspace } from '@api-scenario-studio/storage';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));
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
  const result = await launch(t, runArgs('./examples/checkout'));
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
  const workspace = fileURLToPath(new URL('../../examples/typed-replay/', import.meta.url));
  const snapshot = await load(workspace);
  const [first, second] = await Promise.all([runScenario(snapshot, 'typed-replay'), runScenario(snapshot, 'typed-replay')]);
  for (const result of [first, second]) {
    assert.equal(result.status, 'passed', JSON.stringify(result));
    assert.deepEqual(result.steps.map((step) => step.observedStatus), [200, 200, 202, 200]);
    assert.deepEqual(result.steps.map((step) => step.decision.sequencePosition), [undefined, 1, 2, undefined]);
  }
});

test('assertion failure and real engine failure have distinct CLI outcomes and skip later steps', options, async (t) => {
  const assertion = await fixture(t, {
    [scenarioFile](scenario) {
      scenario.steps[0].assertions[0].equals = 201;
      scenario.steps[0].assertions.push({ kind: 'status', equals: 200 });
    },
  });
  const failure = await launch(t, runArgs(assertion));
  assert.equal(failure.code, 1, failure.stderr);
  const assertionReport = JSON.parse(failure.stdout);
  assert.equal(assertionReport.status, 'assertion_failed');
  assert.equal(assertionReport.steps[0].observedStatus, 200);
  assert.deepEqual(assertionReport.steps[0].assertions, [{ index: 0, status: 'failed', code: 'PREDICATE_MISMATCH' }]);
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
  assert.equal(timeout.code, 'STEP_TIMEOUT');
  assert.equal(timeout.steps[0].code, 'STEP_TIMEOUT');
  assert.equal(timeout.steps[0].decision.matchedRuleId, 'product-found');
  assert.equal(timeout.steps[1].status, 'skipped');
  await expectClosed(ports.splice(0));
  assertCheckout(await runScenario(normal, id));
  assert.equal(ports.length, 2);
  await expectClosed(ports);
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
  assert.equal(report.steps[0].code, 'RUN_TIMEOUT');
  assert.equal(report.steps[1].status, 'skipped');
  assert.ok(timers.mock.calls.some(({ arguments: args }) => args[1] === 30_000));
  await expectClosed(ports);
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

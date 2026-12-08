import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { cp, readFile, statfs, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, release, totalmem } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { collectFiles, sha256 } from '../../../scripts/release/files.mjs';
import { openBrowser } from '../../e2e/local-chromium.mjs';
import { trackBrowser } from './browser-processes.mjs';

const senderMs = 3_000;
const idleMs = 30_000;
const sampleMs = 500;
const catalog = '/services/catalog';
const payments = '/services/payments';

function send(url, options) {
  return fetch(url, { signal: AbortSignal.timeout(senderMs), ...options });
}

function statistics(values) {
  assert.ok(values.length > 0);
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  return { min: sorted[0], median, p95: sorted[Math.ceil(sorted.length * 0.95) - 1], max: sorted.at(-1) };
}

function memory(samples) {
  if (!samples.length) return { status: 'unavailable', samples: 0 };
  const intervals = samples.slice(1).map(({ elapsedMs }, index) => elapsedMs - samples[index].elapsedMs);
  assert.ok(intervals.every((interval) => interval > 0));
  return {
    status: 'sampled', samples: samples.length,
    sampleSpanMs: samples.at(-1).elapsedMs - samples[0].elapsedMs,
    intervalsMs: intervals.length ? statistics(intervals) : null,
    gapsOver750Ms: intervals.filter((interval) => interval > 750).length,
    rssBytes: statistics(samples.map(({ rss }) => rss)),
    heapUsedBytes: statistics(samples.map(({ heapUsed }) => heapUsed)),
  };
}

async function connect(t, studio) {
  let browserProcesses;
  const opened = await openBrowser(t, studio.launch.origin, (browser) => {
    browserProcesses = trackBrowser(browser);
    t.after(() => browserProcesses.close());
  });
  const navigationStarted = performance.now();
  const exchange = opened.page.waitForResponse(studio.launch.origin + '/api/v1/session');
  try { await opened.page.goto(studio.launch.href); }
  catch { assert.fail('Unable to navigate to measured Studio'); }
  const response = await exchange;
  assert.equal(response.status(), 200);
  const { sessionToken, csrfToken } = await response.json();
  await opened.page.getByRole('navigation').getByRole('button', { name: 'Catalog', exact: true }).waitFor();
  const ready = performance.now();
  const control = (path, method = 'GET', body, extra) => send(studio.launch.origin + '/api/v1' + path, {
    method, body, headers: {
      authorization: 'Bearer ' + sessionToken,
      ...(method === 'POST' && { origin: studio.launch.origin, 'x-studio-csrf': csrfToken }), ...extra,
    },
  });
  return { ...opened, browserProcesses, browserVersion: opened.browser.version(), readyMs: ready - studio.started,
    navigationMs: ready - navigationStarted, control };
}

async function verifyClosed(endpoint) {
  await assert.rejects(send(endpoint), (error) => error.cause?.code === 'ECONNREFUSED');
}

async function closeMeasured(studio, opened) {
  const browser = await opened.browserProcesses.close();
  const launcher = await studio.close();
  assert.deepEqual(opened.unexpected, []);
  assert.deepEqual(opened.errors, []);
  return { ...launcher, ...browser };
}

async function idleRuns(t, workspace, launch, report) {
  const records = [];
  for (let index = 0; index < 10; index++) {
    await t.test('fresh launcher ' + (index + 1), { timeout: 52_000 }, async (sample) => {
      const studio = await launch(workspace, 'idle-' + index);
      const opened = await connect(sample, studio);
      const initial = studio.snapshot();
      assert.ok(initial.length > 0);
      const browserInitial = await opened.browserProcesses.observe();
      const idleStarted = performance.now();
      await delay(idleMs);
      const deadline = idleStarted + idleMs + 4_000;
      let idle;
      do {
        idle = studio.snapshot().filter(({ receivedAt }) => receivedAt >= idleStarted);
        if (idle.length >= 2 && idle.at(-1).elapsedMs - idle[0].elapsedMs >= idleMs) break;
        await delay(50);
      } while (performance.now() < deadline);
      const observedIdleMs = performance.now() - idleStarted;
      assert.ok(idle.length >= 50, 'Expected approximately 60 idle memory samples');
      const idleMemory = memory(idle);
      assert.ok(observedIdleMs >= idleMs && idleMemory.sampleSpanMs >= idleMs, 'Expected 30 seconds of idle sample coverage');
      const browserIdle = await opened.browserProcesses.observe();
      const shutdown = await closeMeasured(studio, opened);
      const record = { launch: index + 1, launchMs: studio.launchMs, readyMs: opened.readyMs, navigationMs: opened.navigationMs,
        initial: memory(initial.slice(0, 1)), observedIdleMs, idle: idleMemory,
        browserInitial, browserIdle, shutdown, browser: opened.browserVersion };
      records.push(record);
      report('idle pair', record);
    });
  }
  assert.equal(records.length, 10, 'All launcher measurements must succeed');
  report('startup and idle summary', { idleMs, sampleMs, launches: statistics(records.map(({ launchMs }) => launchMs)),
    authenticatedReady: statistics(records.map(({ readyMs }) => readyMs)), navigationReady: statistics(records.map(({ navigationMs }) => navigationMs)),
    launcherShutdown: statistics(records.map(({ shutdown }) => shutdown.launcherShutdownMs)),
    browserShutdown: statistics(records.map(({ shutdown }) => shutdown.browserShutdownMs)) });
}

async function listenerLoad(t, workspace, launch, report) {
  const studio = await launch(workspace, 'interactive');
  const opened = await connect(t, studio);
  const start = async (service) => {
    const response = await opened.control(service + '/start', 'POST');
    assert.equal(response.status, 200);
    const { url } = await response.json();
    const parsed = new URL(url);
    assert.equal(parsed.hostname, '127.0.0.1');
    assert.equal(parsed.protocol, 'http:');
    return parsed.origin;
  };
  const elapsed = [];
  const cycles = [];
  const before = memory(studio.snapshot().slice(-1));
  let workload;
  let memoryLoad;
  const sendProduct = async (products) => {
    const response = await send(products + '/products/1', { headers: { connection: 'close' } });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  };
  for (let index = 0; index < 10; index++) {
    const started = performance.now();
    const [products, charges] = await Promise.all([start(catalog), start(payments)]);
    const controlReadyMs = performance.now() - started;
    assert.equal(new Set([products, charges, studio.launch.origin]).size, 3);
    const state = await (await opened.control('/workspace')).json();
    assert.equal(state.ownedListeners.length, 2);
    if (index === 0) {
      const loadStarted = performance.now();
      for (let request = 0; request < 100; request++) {
        const requestStarted = performance.now();
        await sendProduct(products);
        elapsed.push(performance.now() - requestStarted);
      }
      const loadFinished = performance.now();
      const history = (await (await opened.control(catalog + '/requests')).json()).requests;
      assert.ok(history.length > 0);
      workload = { requests: 100, errors: 0, requestsPerSecond: 100_000 / (loadFinished - loadStarted),
        transport: statistics(elapsed), retainedApplicationDurations: statistics(history.map(({ durationMs }) => durationMs)),
        retainedJournalCount: history.length, clientConnectionPolicy: 'close after each request',
        nodeDuringLatencyBurst: memory(studio.snapshot().filter(({ receivedAt }) => receivedAt >= loadStarted && receivedAt <= loadFinished)) };

      // Separate memory observation: bounded batches keep real requests flowing across sample ticks.
      const memoryStarted = performance.now();
      const batches = [];
      for (let index = 0; index < 1_000 && performance.now() - memoryStarted < 3_000; index++) {
        const batchStarted = performance.now();
        await Promise.all(Array.from({ length: 4 }, () => sendProduct(products)));
        batches.push([batchStarted, performance.now()]);
      }
      const memoryFinished = performance.now();
      const received = studio.snapshot();
      const during = received.filter(({ receivedAt }) => receivedAt >= memoryStarted && receivedAt <= memoryFinished);
      const inFlight = during.filter(({ receivedAt }) => batches.some(([start, end]) => receivedAt >= start && receivedAt <= end));
      memoryLoad = { durationMs: memoryFinished - memoryStarted, completedRequests: batches.length * 4,
        nodeDuringTrafficWindow: memory(during), nodeWhileBatchInFlight: memory(inFlight) };
      assert.ok(during.length >= 3, 'Expected sampling across the separate memory workload');
    }
    const stopping = performance.now();
    for (const id of [catalog, payments]) assert.equal((await opened.control(id + '/stop', 'POST')).status, 200);
    const stopResponsesMs = performance.now() - stopping;
    await Promise.all([verifyClosed(products), verifyClosed(charges)]);
    const stopToPortClosureMs = performance.now() - stopping;
    const stopped = await (await opened.control('/workspace')).json();
    assert.equal(stopped.ownedListeners.length, 0);
    const network = await studio.inspect();
    const ports = new Set([Number(new URL(products).port), Number(new URL(charges).port)]);
    const mocks = network.listeners.filter(({ port }) => ports.has(port)).slice(-2);
    assert.equal(mocks.length, 2);
    assert.ok(mocks.every(({ stopped, accepted, closed }) => stopped && accepted === closed));
    if (index === 0) assert.equal(mocks.reduce((sum, { accepted }) => sum + accepted, 0), 100 + memoryLoad.completedRequests);
    cycles.push({ cycle: index + 1, listeners: mocks.length, controlReadyMs, stopResponsesMs, stopToPortClosureMs,
      serverConnectionsAccepted: mocks.reduce((sum, { accepted }) => sum + accepted, 0),
      serverConnectionsClosed: mocks.reduce((sum, { closed }) => sum + closed, 0) });
  }
  await delay(1_000);
  const after = memory(studio.snapshot().slice(-1));
  const shutdown = await closeMeasured(studio, opened);
  report('interactive listeners and HTTP', { latency: workload, memoryLoad, nodeBefore: before, nodeAfter: after, cycles, shutdown });
}

async function variant(source, directory, stepCount) {
  await cp(source, directory, { recursive: true, errorOnExist: true });
  const manifest = join(directory, 'studio.json');
  const serviceFile = join(directory, 'services/payments.json');
  const scenarioFile = join(directory, 'scenarios/checkout-recovery.json');
  const service = JSON.parse(await readFile(serviceFile, 'utf8'));
  // Two real delayed responses give both variants a bounded 20-second observation window.
  for (const rule of service.rules) rule.response.delayMs = 10_000;
  const scenario = JSON.parse(await readFile(scenarioFile, 'utf8'));
  for (const step of scenario.steps.slice(1)) step.request.timeoutMs = 20_000;
  for (let index = scenario.steps.length; index < stepCount; index++) {
    scenario.steps.push({ ...scenario.steps[0], id: 'product-' + index });
  }
  await writeFile(serviceFile, JSON.stringify(service));
  await writeFile(scenarioFile, JSON.stringify(scenario));
  if (stepCount === 200) {
    const definition = JSON.parse(await readFile(manifest, 'utf8'));
    const fixtures = Array.from({ length: 4 }, (_, index) => `fixtures/large-${index}.json`);
    const content = JSON.stringify(['a'.repeat(1024 * 1024), 'b'.repeat(1024 * 1024)]);
    await Promise.all(fixtures.map((path) => writeFile(join(directory, path), content)));
    definition.fixtures.push(...fixtures);
    await writeFile(manifest, JSON.stringify(definition));
  }
  return { manifest, scenarioFile };
}

async function settled(control, id, deadline) {
  while (performance.now() < deadline) {
    const response = await control('/runs/' + id);
    assert.equal(response.status, 200);
    const serialized = await response.text();
    const detail = JSON.parse(serialized);
    if (detail.phase === 'settled') {
      return { detail, bytes: Buffer.byteLength(serialized), observedAt: performance.now() };
    }
    await delay(30);
  }
  assert.fail('The installed scenario did not settle');
}

async function verifyRunListeners(studio, offset, expected, connected = expected) {
  const { listeners, clients } = await studio.inspect();
  const owned = listeners.slice(offset);
  assert.equal(owned.length, expected);
  assert.ok(owned.every(({ stopped, accepted, closed }) => stopped && accepted === closed));
  assert.equal(owned.filter(({ accepted }) => accepted > 0).length, connected);
  assert.equal(clients.attempts, clients.closed);
  await Promise.all(owned.map(({ port }) => verifyClosed('http://127.0.0.1:' + port)));
  return { listenersClosed: owned.length, portsRefused: owned.length, clientConnections: clients,
    serverConnectionsAccepted: owned.reduce((sum, { accepted }) => sum + accepted, 0),
    serverConnectionsClosed: owned.reduce((sum, { closed }) => sum + closed, 0) };
}

async function concurrentRuns(t, workspace, launch, variantFiles, stepCount, report) {
  const studio = await launch(workspace, 'parallel-' + stepCount);
  const opened = await connect(t, studio);
  const current = await (await opened.control('/workspace')).json();
  const { manifest, scenarioFile } = variantFiles;
  const manifestInput = JSON.parse(await readFile(manifest, 'utf8'));
  const scenario = JSON.parse(await readFile(scenarioFile, 'utf8'));
  const rename = (name) => writeFile(manifest, JSON.stringify({ ...manifestInput, name }));
  const workload = collectFiles(workspace).map(({ path, sha256, size }) => ({ path, sha256, size }));
  const fixtureBytes = workload.filter(({ path }) => path.startsWith('fixtures/')).reduce((n, file) => n + file.size, 0);
  if (stepCount === 200) {
    assert.deepEqual(workload.filter(({ path }) => path.startsWith('fixtures/large-')).map(({ size }) => size),
      Array(4).fill(2 * 1024 * 1024 + 7));
  }
  const admit = (revision = current.revision) => opened.control('/runs', 'POST', JSON.stringify({ scenarioId: 'checkout-recovery', revision }), {
    'content-type': 'application/json', 'x-studio-run-request': randomBytes(16).toString('hex'),
  });
  const admissionStarted = performance.now();
  const admitted = await Promise.all(Array.from({ length: 4 }, async () => {
    const response = await admit();
    assert.equal(response.status, 202);
    return (await response.json()).id;
  }));
  const admittedAt = performance.now();
  assert.equal(new Set(admitted).size, 4);
  const assertActiveOriginals = async () => {
    const response = await opened.control('/runs');
    assert.equal(response.status, 200);
    const { runs } = await response.json();
    const active = runs.filter(({ id, phase }) => admitted.includes(id) && phase === 'running');
    assert.equal(active.length, 4);
    assert.ok(active.every(({ revision }) => revision === current.revision));
  };
  await assertActiveOriginals();
  const fifth = await admit();
  assert.equal(fifth.status, 429);
  const capacityError = (await fifth.json()).error;
  assert.equal(capacityError.code, 'RUN_CAPACITY');
  await rename('Current resource snapshot');
  const refreshed = await opened.control('/workspace/refresh', 'POST');
  assert.equal(refreshed.status, 200);
  const next = (await refreshed.json()).revision;
  assert.notEqual(next, current.revision);
  await rename('Next resource snapshot');
  await assertActiveOriginals();
  const refused = await opened.control('/workspace/refresh', 'POST');
  assert.equal(refused.status, 409);
  const snapshotError = (await refused.json()).error;
  assert.equal(snapshotError.code, 'SNAPSHOT_BUSY');
  const workspaceAfterRefusal = await opened.control('/workspace');
  assert.equal(workspaceAfterRefusal.status, 200);
  assert.equal((await workspaceAfterRefusal.json()).revision, next);
  const browserDuring = await opened.browserProcesses.observe();
  const retained = await Promise.all(admitted.map((id) => settled(opened.control, id, admittedAt + 35_000)));
  const lastSettledObservedAt = Math.max(...retained.map(({ observedAt }) => observedAt));
  const refreshStarted = performance.now();
  const published = await opened.control('/workspace/refresh', 'POST');
  assert.equal(published.status, 200);
  const latest = (await published.json()).revision;
  assert.ok(latest !== next && latest !== current.revision);
  const postSettlementRefreshMs = performance.now() - refreshStarted;
  const correlations = new Set([capacityError.correlationId, snapshotError.correlationId]);
  assert.equal(correlations.size, 2);
  for (const id of correlations) assert.match(id, /^[\da-f-]{36}$/u);
  for (const { detail, bytes } of retained) {
    assert.equal(detail.revision, current.revision);
    assert.equal(detail.outcome.status, 'passed');
    assert.deepEqual([detail.formatVersion, detail.executionVersion, detail.replay.profileVersion], [1, 1, 1]);
    assert.equal(detail.steps.length, stepCount);
    for (const [index, { stepId, status, observedStatus, decision, assertions }] of detail.steps.entries()) {
      const expected = index === 2 ? 2 : 1;
      assert.equal(stepId, scenario.steps[index].id);
      assert.equal(status, 'passed');
      assert.equal(observedStatus, index === 1 ? 503 : 200);
      assert.equal(decision.matchedRuleId, ['product-found', 'temporary-failure', 'payment-recovery'][index] ?? 'product-found');
      assert.equal(assertions.evaluated, expected);
      assert.equal(assertions.passed, expected);
      assert.equal(assertions.omitted, 0);
      assert.deepEqual(assertions.items.map(({ status }) => status), Array(expected).fill('passed'));
      assert.match(decision.correlationId, /^[\da-f-]{36}$/u);
      assert.ok(!correlations.has(decision.correlationId));
      correlations.add(decision.correlationId);
    }
    assert.ok(bytes <= 256 * 1024);
  }
  assert.equal((await (await opened.control('/workspace')).json()).ownedListeners.length, 0);
  const runCleanup = await verifyRunListeners(studio, 1, 8);
  const observed = memory(studio.snapshot().filter(({ receivedAt }) => receivedAt >= admissionStarted && receivedAt <= lastSettledObservedAt));
  let timedOut;
  if (stepCount === 3) {
    scenario.steps[1].request.timeoutMs = 250;
    await writeFile(scenarioFile, JSON.stringify(scenario));
    const updated = await opened.control('/workspace/refresh', 'POST');
    assert.equal(updated.status, 200);
    const timeoutAdmission = await admit((await updated.json()).revision);
    assert.equal(timeoutAdmission.status, 202);
    const { id } = await timeoutAdmission.json();
    const { detail, bytes } = await settled(opened.control, id, performance.now() + 10_000);
    assert.equal(detail.outcome.status, 'timed_out');
    assert.deepEqual(detail.steps.map(({ status }) => status), ['passed', 'timed_out', 'skipped']);
    timedOut = { status: detail.outcome.status, steps: detail.steps.map(({ status }) => status),
      resultBytes: bytes, ...await verifyRunListeners(studio, 9, 2) };
  }
  const shutdown = await closeMeasured(studio, opened);
  report('concurrent scenarios', { stepCount, concurrentRuns: admitted.length, fifthStatus: fifth.status, capacityCode: capacityError.code,
    snapshotStatus: refused.status, snapshotCode: snapshotError.code, postSettlementStatus: published.status, rejectionCorrelations: 2,
    originalRevision: current.revision, refreshedRevision: next, publishedRevision: latest,
    workload: sha256(JSON.stringify(workload)), fixtureBytes, resultBytes: retained.map(({ bytes }) => bytes),
    passingAssertionsPerRun: stepCount + 1, stepCorrelations: correlations.size - 2, admissionMs: admittedAt - admissionStarted,
    admissionToLastSettlementObservationMs: lastSettledObservedAt - admittedAt, settlementPollingIntervalMs: 30,
    postSettlementRefreshMs, browserDuring, nodeDuring: observed, runCleanup, timedOut, shutdown });
}

async function failedBrowserJourney(t, checkout, launch, report) {
  const studio = await launch(checkout, 'failed-browser');
  const opened = await connect(t, studio);
  const start = await opened.control(catalog + '/start', 'POST');
  assert.equal(start.status, 200);
  const { url } = await start.json();
  assert.equal((await send(new URL('/products/1', url), { headers: { connection: 'close' } })).status, 200);
  let browser;
  let launcher;
  await assert.rejects(async () => {
    try {
      await opened.page.getByRole('heading', { name: 'Absent qualification heading', exact: true }).waitFor({ timeout: 250 });
    } finally {
      try { browser = await opened.browserProcesses.close(); }
      finally { launcher = await studio.cleanup(); }
    }
  }, { name: 'TimeoutError' });
  assert.equal(launcher.portsVerifiedClosed, 2);
  await verifyClosed(url);
  report('browser failure cleanup', { timedOut: true, ...browser, ...launcher });
}

export async function measureInstalledResources(t, checkout, cwd, manifest, launch, report) {
  const filesystem = await statfs(checkout);
  report('resource profile', { source: manifest.source, toolchain: manifest.toolchain, archiveSha256: manifest.artifact.sha256,
    os: process.platform, arch: process.arch, release: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length,
    availableParallelism: availableParallelism(), totalMemory: totalmem(), filesystemType: filesystem.type,
    fileCache: 'normal OS cache', browserMemory: 'sum of sampled CDP process working sets; shared pages may be counted multiple times',
    listenerWorkload: sha256(JSON.stringify(collectFiles(checkout))), senderMs });
  await idleRuns(t, checkout, launch, report);
  await listenerLoad(t, checkout, launch, report);
  for (const stepCount of [3, 200]) {
    const directory = join(cwd, 'resource-' + stepCount);
    const files = await variant(checkout, directory, stepCount);
    await concurrentRuns(t, directory, launch, files, stepCount, report);
  }
  await failedBrowserJourney(t, checkout, launch, report);
}

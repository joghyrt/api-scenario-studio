import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { cp, readFile, statfs, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, release, totalmem } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { collectFiles, sha256 } from '../../../scripts/release/files.mjs';
import { run } from '../../../scripts/release/process.mjs';
import { openBrowser } from '../../e2e/local-chromium.mjs';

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
  return { samples: samples.length, rss: statistics(samples.map(({ rss }) => rss)), heapUsed: statistics(samples.map(({ heapUsed }) => heapUsed)) };
}

async function browserRss(browser) {
  const client = await browser.newBrowserCDPSession();
  try {
    const { processInfo } = await client.send('SystemInfo.getProcessInfo');
    const ids = [...new Set(processInfo.map(({ id }) => id))];
    assert.ok(ids.length > 0 && ids.every((id) => Number.isSafeInteger(id) && id > 0));
    const list = ids.join(',');
    const output = process.platform === 'win32'
      ? run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Get-Process -Id ' + list + ' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty WorkingSet64'], { timeout: 5_000 })
      : run('ps', ['-o', 'rss=', '-p', list], { timeout: 5_000 });
    const values = output.split(/\s+/u).map(Number);
    assert.ok(output.length > 0 && values.every((value) => Number.isFinite(value) && value > 0));
    return { processes: values.length, bytes: values.reduce((total, value) => total + value, 0) * (process.platform === 'win32' ? 1 : 1024) };
  } catch {
    return null;
  } finally {
    await client.detach();
  }
}

async function connect(t, studio) {
  const opened = await openBrowser(t, studio.launch.origin);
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
  return { ...opened, browserVersion: opened.browser.version(), readyMs: ready - studio.started,
    navigationMs: ready - navigationStarted, control };
}

async function verifyClosed(endpoint) {
  await assert.rejects(send(endpoint), (error) => error.cause?.code === 'ECONNREFUSED');
}

async function closeMeasured(studio, opened) {
  const shutdownMs = await studio.close();
  await opened.browser.close();
  assert.deepEqual(opened.unexpected, []);
  return shutdownMs;
}

async function idleRuns(t, workspace, launch) {
  const records = [];
  for (let index = 0; index < 10; index++) {
    await t.test('fresh launcher ' + (index + 1), { timeout: 45_000 }, async (sample) => {
      const studio = await launch(workspace, 'idle-' + index);
      const opened = await connect(sample, studio);
      const initial = studio.snapshot();
      assert.ok(initial.length > 0);
      const browserInitial = await browserRss(opened.browser);
      await delay(idleMs);
      const idle = studio.snapshot().slice(initial.length);
      assert.ok(idle.length >= 50, 'Expected approximately 60 idle memory samples');
      const browserIdle = await browserRss(opened.browser);
      const shutdownMs = await closeMeasured(studio, opened);
      const record = { launchMs: studio.launchMs, readyMs: opened.readyMs, navigationMs: opened.navigationMs,
        initial: initial[0], idle: memory(idle), browserInitial, browserIdle, shutdownMs, browser: opened.browserVersion };
      records.push(record);
      sample.diagnostic(JSON.stringify(record));
    });
  }
  assert.equal(records.length, 10, 'All launcher measurements must succeed');
  t.diagnostic(JSON.stringify({ idleMs, sampleMs, launches: statistics(records.map(({ launchMs }) => launchMs)),
    authenticatedReady: statistics(records.map(({ readyMs }) => readyMs)), navigationReady: statistics(records.map(({ navigationMs }) => navigationMs)),
    shutdown: statistics(records.map(({ shutdownMs }) => shutdownMs)) }));
}

async function listenerLoad(t, workspace, launch) {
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
  const before = studio.snapshot().at(-1);
  let workload;
  for (let index = 0; index < 10; index++) {
    const started = performance.now();
    const [products, charges] = await Promise.all([start(catalog), start(payments)]);
    const controlReadyMs = performance.now() - started;
    assert.equal(new Set([products, charges, studio.launch.origin]).size, 3);
    const state = await (await opened.control('/workspace')).json();
    assert.equal(state.ownedListeners.length, 2);
    const samplesBefore = studio.snapshot().length;
    if (index === 0) {
      const loadStarted = performance.now();
      for (let request = 0; request < 100; request++) {
        const requestStarted = performance.now();
        const response = await send(products + '/products/1', { headers: { connection: 'close' } });
        assert.equal(response.status, 200);
        await response.arrayBuffer();
        elapsed.push(performance.now() - requestStarted);
      }
      const loadFinished = performance.now();
      const history = (await (await opened.control(catalog + '/requests')).json()).requests;
      assert.ok(history.length > 0);
      workload = { requests: 100, errors: 0, requestsPerSecond: 100_000 / (loadFinished - loadStarted),
        transport: statistics(elapsed), retainedApplicationDurations: statistics(history.map(({ durationMs }) => durationMs)),
        retainedJournalCount: history.length, clientConnectionPolicy: 'close after each request',
        sampledDuringRss: studio.snapshot().slice(samplesBefore).map(({ rss }) => rss) };
    }
    const stopping = performance.now();
    for (const id of [catalog, payments]) assert.equal((await opened.control(id + '/stop', 'POST')).status, 200);
    await Promise.all([verifyClosed(products), verifyClosed(charges)]);
    const stopped = await (await opened.control('/workspace')).json();
    assert.equal(stopped.ownedListeners.length, 0);
    cycles.push({ listeners: state.ownedListeners.length, controlReadyMs, stopToPortClosureMs: performance.now() - stopping });
  }
  await delay(1_000);
  const after = studio.snapshot().at(-1);
  const shutdownMs = await closeMeasured(studio, opened);
  t.diagnostic(JSON.stringify({ interactive: workload, rssBefore: before.rss, rssAfter: after.rss, cycles, shutdownMs }));
}

async function variant(source, directory, stepCount) {
  await cp(source, directory, { recursive: true, errorOnExist: true });
  const manifest = join(directory, 'studio.json');
  const serviceFile = join(directory, 'services/payments.json');
  const scenarioFile = join(directory, 'scenarios/checkout-recovery.json');
  const service = JSON.parse(await readFile(serviceFile, 'utf8'));
  service.rules[0].response.delayMs = stepCount === 200 ? 10_000 : 1_500;
  const scenario = JSON.parse(await readFile(scenarioFile, 'utf8'));
  scenario.steps[1].request.timeoutMs = stepCount === 200 ? 20_000 : 4_000;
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
  return manifest;
}

async function concurrentRuns(t, workspace, launch, manifest, stepCount) {
  const studio = await launch(workspace, 'parallel-' + stepCount);
  const opened = await connect(t, studio);
  const current = await (await opened.control('/workspace')).json();
  const workload = collectFiles(workspace).map(({ path, sha256, size }) => ({ path, sha256, size }));
  const admit = () => opened.control('/runs', 'POST', JSON.stringify({ scenarioId: 'checkout-recovery', revision: current.revision }), {
    'content-type': 'application/json', 'x-studio-run-request': randomBytes(16).toString('hex'),
  });
  const admitted = await Promise.all(Array.from({ length: 4 }, async () => {
    const response = await admit();
    assert.equal(response.status, 202);
    return (await response.json()).id;
  }));
  const active = Date.now();
  const states = (await (await opened.control('/runs')).json()).runs;
  assert.equal(states.filter(({ id, phase }) => admitted.includes(id) && phase === 'running').length, 4);
  const fifth = await admit();
  assert.equal(fifth.status, 429);
  assert.equal((await fifth.json()).code, 'RUN_CAPACITY');
  const manifestInput = JSON.parse(await readFile(manifest, 'utf8'));
  const rename = (name) => writeFile(manifest, JSON.stringify({ ...manifestInput, name }));
  await rename('Current resource snapshot');
  const refreshed = await opened.control('/workspace/refresh', 'POST');
  assert.equal(refreshed.status, 200);
  assert.notEqual((await refreshed.json()).revision, current.revision);
  await rename('Next resource snapshot');
  const refused = await opened.control('/workspace/refresh', 'POST');
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, 'SNAPSHOT_BUSY');
  const browserDuring = await browserRss(opened.browser);
  const end = performance.now() + 25_000;
  const retained = await Promise.all(admitted.map(async (id) => {
    while (performance.now() < end) {
      const response = await opened.control('/runs/' + id);
      assert.equal(response.status, 200);
      const serialized = await response.text();
      const detail = JSON.parse(serialized);
      if (detail.phase === 'settled') return { detail, bytes: Buffer.byteLength(serialized) };
      await delay(30);
    }
    assert.fail('The installed scenario did not settle');
  }));
  const correlations = new Set();
  for (const { detail, bytes } of retained) {
    assert.equal(detail.revision, current.revision);
    assert.equal(detail.outcome.status, 'passed');
    assert.equal(detail.steps.length, stepCount);
    assert.deepEqual(detail.steps.slice(0, 3).map(({ observedStatus }) => observedStatus), [200, 503, 200]);
    for (const { decision } of detail.steps) {
      assert.ok(decision.correlationId && !correlations.has(decision.correlationId));
      correlations.add(decision.correlationId);
    }
    assert.ok(bytes <= 256 * 1024);
  }
  assert.equal((await opened.control('/workspace/refresh', 'POST')).status, 200);
  assert.equal((await (await opened.control('/workspace')).json()).ownedListeners.length, 0);
  const observed = memory(studio.snapshot());
  const shutdownMs = await closeMeasured(studio, opened);
  t.diagnostic(JSON.stringify({ stepCount, concurrentRuns: 4, fifthStatus: 429, snapshotStatus: 409,
    workload: sha256(JSON.stringify(workload)), fixtureBytes: workload.filter(({ path }) => path.startsWith('fixtures/')).reduce((n, file) => n + file.size, 0),
    resultBytes: retained.map(({ bytes }) => bytes), correlations: correlations.size, settlementElapsedMs: Date.now() - active,
    senderMs, browserDuring, node: observed, shutdownMs }));
}

export async function measureInstalledResources(t, checkout, cwd, manifest, launch) {
  const filesystem = await statfs(checkout);
  t.diagnostic(JSON.stringify({ source: manifest.source, toolchain: manifest.toolchain, artifact: manifest.artifact.sha256,
    os: process.platform, arch: process.arch, release: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length,
    availableParallelism: availableParallelism(), totalMemory: totalmem(), filesystemType: filesystem.type,
    fileCache: 'normal OS cache, neither flushed nor prewarmed', browserRss: 'Chromium process IDs from CDP, RSS from host process table',
    listenerWorkload: sha256(JSON.stringify(collectFiles(checkout))), senderMs }));
  await idleRuns(t, checkout, launch);
  await listenerLoad(t, checkout, launch);
  for (const stepCount of [3, 200]) {
    const directory = join(cwd, 'resource-' + stepCount);
    const manifestFile = await variant(checkout, directory, stepCount);
    await concurrentRuns(t, directory, launch, manifestFile, stepCount);
  }
}

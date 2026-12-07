import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startControlServer } from '@api-scenario-studio/control-server';
import { makeProbeWorkspace, previewSecrets } from '../fixtures/studio-probe.mjs';
import { launchLocalChromium } from './local-chromium.mjs';

const root = new URL('../../', import.meta.url);
const checkout = fileURLToPath(new URL('examples/checkout/', root));
const cli = fileURLToPath(new URL('apps/cli/bin/studio.mjs', root));
const runProgram = promisify(execFile);
const themeSizes = [
  ['desktop', 1440, 900],
  ['tablet', 1024, 768],
  ['mobile', 390, 844],
];

async function openBrowser(t, origin) {
  const browser = await launchLocalChromium();
  t.after(() => browser.close());
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
  });
  const errors = [];
  const unexpected = [];
  const seen = [];
  await context.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin === origin) await route.continue();
    else {
      unexpected.push('Unexpected browser HTTP origin');
      await route.abort();
    }
  });
  await context.routeWebSocket('**/*', async (socket) => {
    unexpected.push('Unexpected browser WebSocket');
    await socket.close();
  });
  const page = await context.newPage();
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.type()); });
  page.on('pageerror', () => { errors.push('pageerror'); });
  page.on('request', (request) => { seen.push(request); });
  page.setDefaultTimeout(7_500);
  return { page, context, seen, errors, unexpected };
}

async function launchStudio(t, directory) {
  const processHandle = spawn(process.execPath, [cli, 'ui', directory], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const finished = once(processHandle, 'close');
  processHandle.stderr.resume();
  t.after(async () => {
    processHandle.kill();
    await Promise.race([finished, new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('Studio CLI did not exit.')), 5_000);
      timer.unref();
    })]);
  });
  const lines = createInterface({ input: processHandle.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(8_000) }),
      finished.then(() => { throw new Error('Studio CLI exited before listening.'); }),
    ]);
    assert.ok(/^http:\/\/127\.0\.0\.1:[0-9]+\/#bootstrap=[\w-]{43}$/u.test(line), 'Expected a loopback launch link.');
    return new URL(line);
  } finally {
    lines.close();
  }
}

async function tabTo(page, expected) {
  for (let steps = 0; steps < 20; steps += 1) {
    if (await expected.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  assert.fail('The requested control was not reached by sequential keyboard navigation.');
}

async function noOverflow(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Content must remain inside the viewport.');
}

async function executeScenario(directory, args) {
  const { stdout } = await runProgram(process.execPath, [cli, 'run', directory, ...args], { timeout: 10_000 });
  return JSON.parse(stdout);
}

async function captureM42(page, frame) {
  const directory = new URL('.cache/studio-screenshots/', root);
  await mkdir(directory, { recursive: true });
  for (const [label, width, height] of themeSizes) {
    await page.setViewportSize({ width, height });
    for (const theme of ['dark', 'light']) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await noOverflow(page);
      await page.screenshot({ path: fileURLToPath(new URL(`${frame}-${label}-${theme}.png`, directory)) });
      await page.getByRole('button', { name: theme === 'dark' ? 'Light theme' : 'Dark theme' }).click();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('html').evaluate((element) => { element.style.zoom = '2'; });
  await noOverflow(page);
  await page.locator('html').evaluate((element) => { element.style.zoom = ''; });
}

async function confirmDiscard(page) {
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard draft' }).click();
}

test('local headless launch rejects Selenium configuration before opening a socket', { timeout: 20_000 }, async (t) => {
  let connections = 0;
  const sentinel = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  sentinel.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    sentinel.close((error) => { if (error) reject(error); else resolve(); });
  }));
  await once(sentinel, 'listening', { signal: AbortSignal.timeout(3_000) });
  const previous = process.env.SELENIUM_REMOTE_URL;
  try {
    process.env.SELENIUM_REMOTE_URL = `http://127.0.0.1:${sentinel.address().port}`;
    await assert.rejects(launchLocalChromium, { message: 'Local Chromium requires SELENIUM_REMOTE_URL to be unset.' });
    process.env.SELENIUM_REMOTE_URL = '';
    await assert.rejects(launchLocalChromium, { message: 'Local Chromium requires SELENIUM_REMOTE_URL to be unset.' });
    assert.equal(connections, 0);
  } finally {
    if (previous === undefined) delete process.env.SELENIUM_REMOTE_URL;
    else process.env.SELENIUM_REMOTE_URL = previous;
  }
});

test('real Studio connects, drives Catalog, keeps the session private and closes the mock port', { timeout: 65_000 }, async (t) => {
  const launch = await launchStudio(t, checkout);
  const { page, context, seen, errors, unexpected } = await openBrowser(t, launch.origin);
  const capture = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/v1/session');
  const { promise: workspaceGate, resolve: proceed } = Promise.withResolvers();
  await page.route(launch.origin + '/api/v1/workspace', async (route) => {
    await workspaceGate;
    await route.fallback();
  });
  await page.goto(launch.href, { waitUntil: 'domcontentloaded' });
  try {
    await page.getByText('Opening workspace…', { exact: true }).waitFor();
    await page.locator('.local').filter({ hasText: /^Connecting…$/u }).waitFor();
  } finally {
    proceed();
  }
  await page.getByRole('heading', { name: 'Checkout recovery' }).waitFor();
  await page.locator('.local').filter({ hasText: /^Local session$/u }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to workspace' });
  assert.equal(await skip.evaluate((element) => element === document.activeElement && getComputedStyle(element).outlineWidth === '2px'), true);
  await tabTo(page, page.getByRole('navigation').getByRole('button', { name: 'Catalog' }));
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Catalog' }).waitFor();
  await page.getByRole('button', { name: /GET \/products\/1 product-found/u }).waitFor();

  const start = page.getByRole('button', { name: 'Start listener' });
  await tabTo(page, start);
  await page.keyboard.press('Enter');
  const liveUrl = page.locator('.listener code');
  await page.getByRole('button', { name: 'Stop listener' }).waitFor();
  const url = await liveUrl.innerText();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/u);
  assert.notEqual(new URL(url).origin, launch.origin);

  const send = page.getByRole('button', { name: 'Send request' });
  await tabTo(page, send);
  const ready = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/v1/services/catalog/requests/product-found');
  await page.keyboard.press('Enter');
  const response = await (await ready).json();
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).name, 'Synthetic notebook');
  const inspector = page.getByRole('complementary', { name: 'Request inspector' });
  await inspector.getByText('HTTP 200', { exact: true }).waitFor();
  await inspector.getByText(response.correlationId, { exact: true }).waitFor();
  assert.equal(await inspector.getByText('product-found', { exact: true }).count(), 1);
  assert.match(await inspector.getByLabel('Response preview').innerText(), /Synthetic notebook/u);
  const licensePagePromise = context.waitForEvent('page', { timeout: 5_000 });
  const noticeRequest = context.waitForEvent('request', {
    predicate: (request) => request.url() === launch.origin + '/third-party-licenses.txt',
    timeout: 5_000,
  });
  await page.getByRole('link', { name: 'Third-party licenses' }).click();
  const licensePage = await licensePagePromise;
  await licensePage.waitForLoadState('domcontentloaded');
  assert.equal(licensePage.url(), launch.origin + '/third-party-licenses.txt');
  assert.equal(await licensePage.evaluate(() => window.opener), null);
  const noticeHeaders = await (await noticeRequest).allHeaders();
  for (const header of ['authorization', 'x-studio-bootstrap', 'x-studio-csrf', 'referer']) {
    assert.equal(noticeHeaders[header], undefined);
  }
  assert.match(await licensePage.locator('body').innerText(), /MIT License/u);
  await licensePage.close();
  assert.equal(await inspector.getByText(response.correlationId, { exact: true }).count(), 1);

  const bootstrap = new URLSearchParams(launch.hash.slice(1)).get('bootstrap');
  const { sessionToken, csrfToken } = await (await capture).json();
  const credentials = [bootstrap, sessionToken, csrfToken];
  const screenshotDirectory = new URL('.cache/studio-screenshots/', root);
  await mkdir(screenshotDirectory, { recursive: true });
  async function captureScreenshot(filename) {
    const markup = await page.content();
    const visible = await page.locator('body').innerText();
    assert.ok(credentials.every((value) => !markup.includes(value)), 'Studio credentials must stay out of screenshots.');
    const text = visible.replaceAll(/http:\/\/127\.0\.0\.1:\d+|\/products\/1\b/gu, '');
    assert.ok(!/(?:\b[a-z]:[\\/]|(?:^|[\s"'(=])(?:\/\S|\\\\\S))/imu.test(text), 'Absolute filesystem paths must stay out of screenshots.');
    const bytes = await page.screenshot({ path: fileURLToPath(new URL(filename, screenshotDirectory)) });
    for (let offset = 8; offset < bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      const chunk = bytes.toString('ascii', offset + 4, offset + 8);
      assert.ok(['IHDR', 'IDAT', 'IEND', 'sRGB'].includes(chunk), 'Screenshots must contain only image data.');
      offset += length + 12;
    }
  }
  for (const [label, width, height] of themeSizes) {
    await page.setViewportSize({ width, height });
    await noOverflow(page);
    await captureScreenshot(`${label}-dark.png`);
    await page.getByRole('button', { name: 'Light theme' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await noOverflow(page);
    await captureScreenshot(`${label}-light.png`);
    await page.getByRole('button', { name: 'Dark theme' }).click();
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('html').evaluate((element) => getComputedStyle(element).getPropertyValue('--motion-fast').trim()), '0ms');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('html').evaluate((element) => { element.style.zoom = '2'; });
  await noOverflow(page);
  await page.getByRole('button', { name: 'Stop listener' }).click();
  await page.getByText('Stopped', { exact: true }).waitFor();
  await assert.rejects(() => fetch(url + '/products/1', { signal: AbortSignal.timeout(3_000) }));

  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.deepEqual(await context.cookies(), []);
  const markup = await page.content();
  assert.ok(credentials.every((value) => !markup.includes(value)), 'Studio credentials must stay out of rendered markup.');
  for (const networkRequest of seen) {
    const target = new URL(networkRequest.url());
    const fields = await networkRequest.allHeaders();
    assert.equal(target.origin, launch.origin);
    assert.ok(credentials.every((value) => !target.href.includes(value)), 'Studio credentials must stay out of request URLs.');
    assert.ok(credentials.every((value) => !fields.referer?.includes(value)), 'Studio credentials must stay out of Referer.');
    assert.equal(fields['x-studio-bootstrap'] !== undefined, target.pathname === '/api/v1/session');
    assert.equal(fields.authorization !== undefined, target.pathname.startsWith('/api/v1/') && target.pathname !== '/api/v1/session');
    assert.equal(fields['x-studio-csrf'] !== undefined, fields.authorization !== undefined && networkRequest.method() === 'POST');
  }
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
});

async function openFixture(t, directory) {
  const output = new URL('apps/cli/dist/studio/', root);
  const read = (file) => readFile(new URL(file, output), 'utf8');
  const server = await startControlServer(directory, {
    html: await read('index.html'),
    javascript: await read('assets/studio.js'),
    stylesheet: await read('assets/studio.css'),
    licenses: await read('third-party-licenses.txt'),
  });
  t.after(() => server.close());
  return { server, ...await openBrowser(t, server.origin) };
}

test('real browser distinguishes disconnected, invalid and empty workspaces and wraps long names', { timeout: 45_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const empty = join(directory, 'empty');
  const invalid = join(directory, 'invalid');
  const long = join(directory, 'long');
  await Promise.all([mkdir(empty), mkdir(invalid), cp(checkout, long, { recursive: true })]);
  await writeFile(join(empty, 'studio.json'), JSON.stringify({ schemaVersion: 1, id: 'empty', name: 'Empty demo', services: [], scenarios: [] }));
  await writeFile(join(invalid, 'studio.json'), '{');
  const manifest = JSON.parse(await readFile(join(long, 'studio.json'), 'utf8'));
  manifest.name = 'long'.repeat(100);
  await writeFile(join(long, 'studio.json'), JSON.stringify(manifest));

  const emptyView = await openFixture(t, empty);
  await emptyView.page.goto(emptyView.server.origin);
  await emptyView.page.getByRole('heading', { name: 'Disconnected from the local Control Server.' }).waitFor();
  await emptyView.page.locator('.local').filter({ hasText: /^Disconnected$/u }).waitFor();
  await emptyView.page.goto(emptyView.server.launchUrl);
  await emptyView.page.reload();
  await emptyView.page.getByText('This workspace has no services.').waitFor();

  const invalidView = await openFixture(t, invalid);
  await invalidView.page.goto(invalidView.server.launchUrl);
  await invalidView.page.getByRole('heading', { name: 'Workspace unavailable' }).waitFor();
  await invalidView.page.locator('.local').filter({ hasText: /^Workspace error$/u }).waitFor();
  await invalidView.page.getByRole('alert').getByText(/manifest/u).waitFor();

  const longView = await openFixture(t, long);
  await longView.page.setViewportSize({ width: 390, height: 844 });
  await longView.page.goto(longView.server.launchUrl);
  await longView.page.getByRole('heading', { name: manifest.name }).waitFor();
  await noOverflow(longView.page);
  for (const checked of [emptyView, invalidView, longView]) assert.deepEqual(checked.unexpected, []);
});

test('browser inspector receives only redacted previews and keeps their real journal links', { timeout: 40_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-preview-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await makeProbeWorkspace(directory);
  const { page, server, unexpected } = await openFixture(t, directory);
  await page.goto(server.launchUrl);
  await page.getByRole('navigation').getByRole('button', { name: 'Catalog' }).click();
  await page.getByRole('button', { name: 'Start listener' }).click();
  const inspector = page.getByRole('complementary', { name: 'Request inspector' });
  for (const [rule, status, expected] of [
    ['product-found', 200, /\[REDACTED\]/u],
    ['plain-text', 201, /Preview withheld/u],
    ['large-body', 202, /32 KiB limit/u],
  ]) {
    await page.locator('.rule-row').getByText(rule, { exact: true }).click();
    const observed = page.waitForResponse(`${server.origin}/api/v1/services/catalog/requests/${rule}`);
    await page.getByRole('button', { name: 'Send request' }).click();
    const serialized = await (await observed).text();
    assert.ok(previewSecrets.every((secret) => !serialized.includes(secret)), 'Probe HTTP response must omit raw secrets.');
    const result = JSON.parse(serialized);
    await inspector.getByText(`HTTP ${status}`, { exact: true }).waitFor();
    await inspector.locator('.trace-details').getByText(result.correlationId, { exact: true }).waitFor();
    assert.match(await inspector.getByLabel('Response preview').innerText(), expected);
    const markup = await page.content();
    assert.ok(previewSecrets.every((secret) => !markup.includes(secret)), 'Rendered Studio DOM must omit raw secrets.');
  }
  assert.deepEqual(unexpected, []);
});

test('listener transitions, delayed responses and polling recovery stay consistent across navigation', { timeout: 55_000 }, async (t) => {
  const { page, server, unexpected } = await openFixture(t, checkout);
  const service = server.origin + '/api/v1/services/catalog';
  const catalog = page.getByRole('navigation').getByRole('button', { name: 'Catalog' });
  const overview = page.getByRole('navigation').getByRole('button', { name: 'Overview' });
  const listener = page.locator('.listener');
  const refresh = page.getByRole('button', { name: 'Refresh requests' });
  const send = page.getByRole('button', { name: 'Send request' });
  const historyUrl = service + '/requests';
  let nextHistory;
  let transition;
  await page.route(historyUrl, async (route) => {
    if (nextHistory !== undefined) {
      const handle = nextHistory;
      nextHistory = undefined;
      await handle(route);
    } else if (transition !== undefined) {
      await route.fulfill({ json: { listener: { state: transition }, requests: [] } });
    } else {
      await route.fallback();
    }
  });
  // Let an intercepted old history response arrive even after the UI attempts
  // cancellation, to exercise the pre-update guard independently of fetch.
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.fetch = (input, init) => typeof input === 'string' && input.endsWith('/catalog/requests')
      ? fetch(input, { ...init, signal: undefined })
      : fetch(input, init);
  });
  await page.goto(server.launchUrl);
  await catalog.click();
  await listener.getByText('Stopped', { exact: true }).waitFor();

  async function navigateWhilePending(action, button, pending, terminal) {
    const received = Promise.withResolvers();
    const release = Promise.withResolvers();
    t.after(() => release.resolve());
    await page.route(service + '/' + action, async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      transition = pending.toLowerCase();
      received.resolve();
      await release.promise;
      transition = undefined;
      await route.fulfill({ response });
    }, { times: 1 });
    await page.getByRole('button', { name: button }).click();
    await received.promise;
    await overview.click();
    await catalog.click();
    await listener.getByText(pending, { exact: true }).waitFor();
    assert.ok(await refresh.isDisabled());
    assert.ok(await send.isDisabled());
    assert.ok(await page.getByRole('button', { name: 'Start listener' }).isDisabled());
    release.resolve();
    await listener.getByText(terminal, { exact: true }).waitFor();
  }
  await navigateWhilePending('start', 'Start listener', 'Starting', 'Running');

  const stale = Promise.withResolvers();
  const releaseStale = Promise.withResolvers();
  t.after(() => releaseStale.resolve());
  nextHistory = async (route) => {
    stale.resolve();
    await releaseStale.promise;
    await route.fulfill({
      headers: { 'x-synthetic-stale': '1' },
      json: { listener: { state: 'stopped' }, requests: [] },
    });
  };
  await stale.promise;
  const probe = Promise.withResolvers();
  const releaseProbe = Promise.withResolvers();
  t.after(() => releaseProbe.resolve());
  await page.route(historyUrl + '/product-found', async (route) => {
    const response = await route.fetch();
    probe.resolve();
    await releaseProbe.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await send.click();
  await probe.promise;
  assert.ok(await refresh.isDisabled());
  assert.ok(await send.isDisabled());
  assert.ok(await page.getByRole('button', { name: 'Stop listener' }).isDisabled());
  releaseProbe.resolve();
  const preview = page.getByLabel('Response preview');
  await preview.waitFor();
  const late = page.waitForResponse((response) =>
    response.url() === historyUrl && response.headers()['x-synthetic-stale'] === '1');
  releaseStale.resolve();
  await (await late).finished();
  await page.evaluate(() => new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
  assert.equal(await listener.getByText('Running', { exact: true }).count(), 1);
  assert.match(await preview.innerText(), /Synthetic notebook/u);
  assert.equal(await page.getByText('product-found', { exact: true }).count(), 2);

  nextHistory = (route) => route.abort('failed');
  await page.getByRole('alert').getByText('Disconnected from the local Control Server.').waitFor();
  await page.locator('.local').filter({ hasText: /^Disconnected$/u }).waitFor();
  await page.locator('.local').filter({ hasText: /^Local session$/u }).waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);

  const retry = Promise.withResolvers();
  t.after(() => retry.resolve());
  nextHistory = async (route) => {
    nextHistory = async (next) => {
      await retry.promise;
      await next.fallback();
    };
    await route.abort('failed');
  };
  await page.getByRole('button', { name: 'Try again' }).click();
  assert.ok(await send.isDisabled());
  retry.resolve();
  await send.waitFor();
  await page.locator('.local').filter({ hasText: /^Local session$/u }).waitFor();
  const abandoned = Promise.withResolvers();
  const releaseAbandoned = Promise.withResolvers();
  t.after(() => releaseAbandoned.resolve());
  await page.route(historyUrl + '/product-found', async (route) => {
    const response = await route.fetch();
    abandoned.resolve();
    await releaseAbandoned.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await send.click();
  await abandoned.promise;
  await overview.click();
  await catalog.click();
  await page.getByText('Request in progress…', { exact: true }).waitFor();
  assert.ok(await send.isDisabled());
  assert.ok(await refresh.isDisabled());
  releaseAbandoned.resolve();
  await page.getByText('Request in progress…', { exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await preview.count(), 0);

  await navigateWhilePending('stop', 'Stop listener', 'Stopping', 'Stopped');
  assert.equal(await preview.count(), 0);
  await page.getByText('Completed requests appear here while the listener is running.').waitFor();
  assert.deepEqual(unexpected, []);
});
test('Studio activates editing, keeps exact admitted values and reconciles a lost save response', { timeout: 50_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-editor-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(checkout, directory, { recursive: true });
  const catalog = join(directory, 'services/catalog.json');
  const scenario = join(directory, 'scenarios/checkout-recovery.json');
  const fixture = join(directory, 'fixtures/products.json');
  const [scenarioBefore, fixtureBefore] = await Promise.all([readFile(scenario), readFile(fixture)]);
  const initial = JSON.parse(await readFile(catalog, 'utf8'));
  initial.extensions = { exact: [0, null, '\ud800'], keep: { truth: true } };
  initial.rules[0].match.query = [{ name: 'tag', op: 'exists' }, { name: 'tag', op: 'contains', value: 'o' }];
  initial.rules[0].response.headers = { 'x-example': ['one', 'two'] };
  initial.rules.push({
    id: 'template-example',
    priority: 1,
    match: { method: 'GET', path: '/template' },
    response: { status: 200, bodyTemplate: { kind: 'object', fields: { value: { kind: 'literal', value: null } } } },
  });
  const opening = JSON.stringify(initial, null, 2).replace('"exact": [\n      0', '"exact": [\n      -0') + '\n';
  const expected = JSON.parse(opening);
  assert.ok(Object.is(expected.extensions.exact[0], -0));
  await writeFile(catalog, opening);
  const { page, server, seen, unexpected } = await openFixture(t, directory);
  await page.goto(server.launchUrl);
  await page.getByRole('navigation').getByRole('button', { name: 'Catalog' }).click();
  await page.getByRole('button', { name: 'Start listener' }).click();
  await page.getByText('Running', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Activate editing' }).click();
  const activation = page.getByRole('dialog');
  await activation.getByText(/exact selected file bytes/u).waitFor();
  assert.ok(seen.every((request) => !request.url().endsWith('/editors')));
  const confirm = activation.getByRole('button', { name: 'Activate editing' });
  await tabTo(page, confirm);
  await page.keyboard.press('Enter');
  const name = page.getByLabel('Display name');
  await name.fill('Reviewed Catalog');
  await page.getByRole('navigation').getByRole('button', { name: 'Overview' }).click();
  await page.getByRole('button', { name: 'Keep draft' }).click();
  await page.getByRole('button', { name: 'Return to draft' }).click();
  assert.equal(await name.inputValue(), 'Reviewed Catalog');
  await page.getByText('Exact draft JSON', { exact: true }).click();
  const raw = page.getByRole('textbox', { name: 'Exact draft JSON' });
  const good = await raw.inputValue();
  await raw.fill(good.replace('"name": "Reviewed Catalog"', '"name": "Reviewed Catalog", "name": "Duplicate"'));
  await page.getByRole('button', { name: 'Validate draft' }).click();
  await page.getByText('A property name occurs more than once in an object.').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Draft diagnostics');
  await raw.fill(good);
  await page.getByText('Exact draft JSON', { exact: true }).click();
  await page.getByRole('button', { name: 'Validate draft' }).click();
  await page.getByText('Draft is valid.', { exact: true }).waitFor();
  await captureM42(page, 'editor');

  const savePath = server.origin + '/api/v1/services/catalog/definition';
  await page.route(savePath, async (route) => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort();
  }, { times: 1 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Save outcome unknown/u).waitFor();
  await page.getByRole('button', { name: 'Check save receipt' }).click();
  await page.getByText('Save verified.', { exact: true }).waitFor();
  expected.name = 'Reviewed Catalog';
  assert.deepEqual(JSON.parse(await readFile(catalog, 'utf8')), expected);
  assert.deepEqual(await readFile(scenario), scenarioBefore);
  assert.deepEqual(await readFile(fixture), fixtureBefore);
  await page.getByText(/Active listener revision/u).waitFor();

  await page.getByRole('navigation').getByRole('button', { name: 'Catalog' }).click();
  await page.getByRole('button', { name: 'Stop listener' }).click();
  await page.getByText('Stopped', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Open editor' }).click();
  await name.waitFor();
  const external = ' ' + await readFile(catalog, 'utf8');
  await writeFile(catalog, external);
  await name.fill('Stale local edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/selected file bytes changed/u).waitFor();
  await page.getByRole('button', { name: 'Refresh and review' }).click();
  await page.getByRole('heading', { name: 'Current', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Draft', exact: true }).waitFor();
  const reformatted = '\n\n' + external;
  await writeFile(catalog, reformatted);
  await page.getByRole('button', { name: 'Reopen with draft' }).click();
  await page.getByText(/Exact opening revision/u).waitFor();
  assert.equal(await page.locator('.review-grid section').first().locator('pre').textContent(), reformatted);
  assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
  await captureM42(page, 'editor-conflict');
  await page.getByRole('button', { name: 'Keep full draft' }).click();
  await page.getByText(/Draft retained against/u).waitFor();
  assert.equal(await name.inputValue(), 'Stale local edit');
  await confirmDiscard(page);
  assert.equal(await readFile(catalog, 'utf8'), reformatted);
  assert.equal(await page.getByRole('button', { name: 'Refresh workspace' }).isEnabled(), true);

  await page.getByRole('navigation').getByRole('button', { name: 'Scenarios' }).click();
  await page.getByRole('button', { name: /Checkout recovery/u }).click();
  await page.getByRole('button', { name: 'Edit definition' }).click();
  const openedScenario = page.waitForResponse(`${server.origin}/api/v1/scenarios/checkout-recovery/editors`);
  await page.getByRole('button', { name: 'Open editor' }).click();
  const opened = await openedScenario;
  assert.equal(opened.status(), 201, opened.status() === 201 ? undefined : await opened.text());
  const steps = page.getByLabel('Step', { exact: true });
  await steps.waitFor();
  const originalStep = await steps.inputValue();
  await steps.focus();
  await tabTo(page, page.getByRole('button', { name: 'Move down' }));
  await page.keyboard.press('Enter');
  await page.getByText('Moved to position 2.').waitFor();
  assert.equal(await steps.inputValue(), originalStep);
  assert.equal(await steps.evaluate((element) => element === document.activeElement), true);
  await confirmDiscard(page);
  assert.deepEqual(await readFile(scenario), scenarioBefore);
  assert.deepEqual(unexpected, []);
});

test('Studio keeps incomplete form input, confirms data loss, and links diagnostics to fields or exact JSON', { timeout: 55_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-editor-input-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(checkout, directory, { recursive: true });
  const catalog = join(directory, 'services/catalog.json');
  const initial = JSON.parse(await readFile(catalog, 'utf8'));
  initial.rules.push({
    id: 'template-example',
    priority: 1,
    match: { method: 'GET', path: '/template' },
    response: { status: 201, bodyTemplate: { kind: 'object', fields: { value: { kind: 'literal', value: '🧪' } } } },
  });
  await writeFile(catalog, JSON.stringify(initial, null, 2).replaceAll('\n', '\r\n') + '\r\n');
  const { page, server, seen, unexpected } = await openFixture(t, directory);
  await page.goto(server.launchUrl);
  const nav = page.getByRole('navigation');
  const edit = page.getByRole('button', { name: 'Edit definition' });
  const dialog = page.getByRole('dialog');
  const validate = page.getByRole('button', { name: 'Validate draft' });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await nav.getByRole('button', { name: 'Catalog' }).click();
  await edit.click();
  await page.getByRole('button', { name: 'Activate editing' }).click();
  await dialog.getByRole('button', { name: 'Activate editing' }).click();
  const status = page.getByLabel('HTTP status', { exact: true });
  const body = page.getByRole('textbox', { name: 'Body JSON', exact: true });
  const rule = page.getByLabel('Rule', { exact: true });
  const bodyMode = page.getByLabel('Body mode', { exact: true });
  const responseMode = page.getByLabel('Response mode', { exact: true });
  const summary = page.getByLabel('Draft diagnostics', { exact: true });
  await status.fill('');
  assert.equal(await status.inputValue(), '');
  assert.equal(await status.evaluate((field) => document.activeElement === field), true);
  await page.keyboard.type('204');
  assert.deepEqual(await status.evaluate((field) => [field.value, field.selectionStart]), ['204', 3]);
  await page.keyboard.press('Tab');
  assert.equal(await page.getByLabel('Delay in milliseconds').evaluate((field) => document.activeElement === field), true);
  await status.fill('200');
  await body.fill('{"sample":"🧪","broken":');
  assert.equal(await body.evaluate((field) => document.activeElement === field), true);
  await rule.selectOption('template-example');
  await rule.selectOption('product-found');
  assert.equal(await body.inputValue(), '{"sample":"🧪","broken":');
  await nav.getByRole('button', { name: 'Overview' }).click();
  await dialog.getByRole('button', { name: 'Keep draft' }).click();
  await nav.getByRole('button', { name: 'Return to draft' }).click();
  assert.equal(await body.inputValue(), '{"sample":"🧪","broken":');
  await validate.click();
  await summary.getByText('Expected one complete JSON value.').waitFor();
  const validation = seen.findLast((request) => request.url().endsWith('/validate'));
  assert.match(validation.postData(), /"broken":\r\n/u);
  const { diagnostics } = await (await validation.response()).json();
  await tabTo(page, summary.getByRole('button').first());
  await page.keyboard.press('Enter');
  const exact = page.getByRole('textbox', { name: 'Exact draft JSON' });
  const cursor = await exact.evaluate((field) => {
    const before = field.value.slice(0, field.selectionStart).split('\n');
    return { line: before.length, column: before.at(-1).length + 1 };
  });
  const { kind, ...position } = diagnostics[0].location;
  assert.equal(kind, 'text');
  assert.deepEqual(cursor, position);
  await page.getByText('Exact draft JSON', { exact: true }).click();

  await bodyMode.focus();
  await bodyMode.selectOption('');
  await dialog.getByText(/Remove the body and its contents/u).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await bodyMode.evaluate((field) => document.activeElement === field), true);
  assert.equal(await body.inputValue(), '{"sample":"🧪","broken":');
  await body.fill('{"priceMinor":1399,"exact":[-0,null,"🧪"]}');
  await responseMode.selectOption('sequence');
  await responseMode.selectOption('response');
  await dialog.getByText(/only the first response/u).waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await responseMode.inputValue(), 'sequence');
  assert.match(await page.getByLabel('Response sequence JSON').inputValue(), /\[-0,null,"🧪"\]/u);
  await responseMode.selectOption('response');
  await dialog.getByRole('button', { name: 'Confirm change' }).click();
  await rule.selectOption('template-example');
  await bodyMode.selectOption('body');
  await dialog.getByText(/remove the body template/iu).waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.match(await page.getByLabel('Body template JSON').inputValue(), /🧪/u);
  await rule.selectOption('product-found');

  await status.fill('999');
  await rule.selectOption('template-example');
  await validate.click();
  const statusIssue = summary.getByRole('button', { name: '/rules/0/response/status', exact: true });
  await tabTo(page, statusIssue);
  await page.keyboard.press('Enter');
  assert.equal(await rule.inputValue(), 'product-found');
  assert.equal(await status.evaluate((field) => document.activeElement === field), true);
  const statusDescription = await status.getAttribute('aria-describedby');
  assert.ok(statusDescription);
  assert.match(await page.evaluate((id) => document.getElementById(id).textContent, statusDescription), /schema requirements/u);
  await captureM42(page, 'editor-validation');
  await status.fill('200');
  await body.fill('{"priceMinor":1499,"exact":[-0,null,"🧪"]}');
  // Dispatch the same action without blurring the textarea.
  await save.evaluate((button) => button.click());
  await page.getByText('Save verified.', { exact: true }).waitFor();
  const persisted = JSON.parse(await readFile(catalog, 'utf8'));
  assert.ok(Object.is(persisted.rules[0].response.body.exact[0], -0));
  assert.deepEqual(persisted.rules[0].response.body.exact.slice(1), [null, '🧪']);
  assert.equal(persisted.rules[0].response.body.priceMinor, 1499);
  assert.equal(Object.hasOwn(persisted.rules[0].response, 'delayMs'), false);

  await page.getByLabel('Display name').fill('Dirty name');
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByLabel('Display name').inputValue(), 'Dirty name');
  await page.getByText('Unsaved changes', { exact: true }).waitFor();
  await confirmDiscard(page);
  await nav.getByRole('button', { name: 'Scenarios' }).click();
  await page.getByRole('button', { name: /Checkout recovery/u }).click();
  await edit.click();
  await page.getByRole('button', { name: 'Open editor' }).click();
  const step = page.getByLabel('Step', { exact: true });
  await step.selectOption('first-payment');
  const target = page.getByLabel('Target mode', { exact: true });
  await target.selectOption('targetTemplate');
  await dialog.getByText(/Remove the literal path and query/u).waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.getByLabel('Path', { exact: true }).inputValue(), '/payments');
  await target.selectOption('targetTemplate');
  await dialog.getByRole('button', { name: 'Confirm change' }).click();
  await target.selectOption('path');
  await dialog.getByText(/Remove the target template/u).waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.getByLabel('Target template JSON').inputValue(), '{"segments":[]}');
  const timeout = page.getByLabel('Timeout in milliseconds');
  await timeout.fill('0');
  await step.selectOption('load-product');
  await validate.click();
  await tabTo(page, summary.getByRole('button', { name: '/steps/1/request/timeoutMs', exact: true }));
  await page.keyboard.press('Enter');
  assert.equal(await step.inputValue(), 'first-payment');
  assert.equal(await timeout.evaluate((field) => document.activeElement === field), true);
  assert.equal(await timeout.getAttribute('aria-invalid'), 'true');

  await page.getByText('Exact draft JSON', { exact: true }).click();
  const oversizedDiagnostics = JSON.parse(await exact.inputValue());
  oversizedDiagnostics.steps = Array.from({ length: 40 }, (_, index) => ({
    id: 'step-' + index,
    request: { serviceId: 'catalog', method: 'invalid method', path: '/', timeoutMs: 1_000 },
    assertions: [],
  }));
  await exact.fill(JSON.stringify(oversizedDiagnostics));
  await validate.click();
  await summary.getByText('Additional diagnostics were omitted.', { exact: true }).waitFor();
  await tabTo(page, summary.getByRole('button').first());
  await page.keyboard.press('Enter');
  assert.equal(await summary.getByText('Additional diagnostics were omitted.', { exact: true }).isVisible(), true);
  assert.deepEqual(unexpected, []);
  assert.ok(seen.some((request) => request.url() === server.origin + '/api/v1/services/catalog/definition'
      && request.method() === 'PUT' && request.postData().includes('"priceMinor":1499')));
});

test('Studio preserves a draft after a lost receipt and requires review of newly opened logical changes', { timeout: 35_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-editor-conflict-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(checkout, directory, { recursive: true });
  const catalog = join(directory, 'services/catalog.json');
  const { page, server, unexpected } = await openFixture(t, directory);
  await page.goto(server.launchUrl);
  await page.getByRole('navigation').getByRole('button', { name: 'Catalog' }).click();
  await page.getByRole('button', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Activate editing' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Activate editing' }).click();
  const display = page.getByLabel('Display name');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const review = page.getByRole('button', { name: 'Refresh and review' });
  const reopen = page.getByRole('button', { name: 'Reopen with draft' });
  const currentText = page.locator('.review-grid').locator('section').first().locator('pre');
  const original = await readFile(catalog, 'utf8');
  await display.fill('Local display name');
  const api = server.origin + '/api/v1';
  await page.route(api + '/services/catalog/definition', async (route) => {
    const request = route.request();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    const headers = await request.allHeaders();
    const closed = await fetch(api + '/editors/' + headers['x-studio-editor'], {
      method: 'DELETE',
      signal: AbortSignal.timeout(3_000),
      headers: { authorization: headers.authorization, origin: server.origin, 'x-studio-csrf': headers['x-studio-csrf'] },
    });
    assert.equal(closed.status, 204);
    await route.abort();
  }, { times: 1 });
  await save.click();
  await page.getByText(/Save outcome unknown/u).waitFor();
  await page.getByRole('button', { name: 'Check save receipt' }).click();
  await page.getByText(/receipt is unavailable/u).waitFor();
  const firstExternal = original.replace('1299', '1399');
  await writeFile(catalog, firstExternal);
  await review.click();
  await currentText.getByText(/1399/u).waitFor();

  // Interrupt one real reopen request before it reaches Control.
  await page.route(api + '/services/catalog/editors', (route) => route.abort(), { times: 1 });
  await reopen.click();
  await page.getByText('Disconnected from the local Control Server.', { exact: true }).waitFor();
  assert.equal(await display.inputValue(), 'Local display name');
  assert.equal(await save.isDisabled(), true);
  await review.click();
  await currentText.getByText(/1399/u).waitFor();
  const actualExternal = firstExternal.replace('1399', '1599').replace('"Catalog"', '"External name"');
  await writeFile(catalog, actualExternal);
  await reopen.click();
  await page.getByText(/Exact opening revision/u).waitFor();
  assert.equal(await currentText.textContent(), actualExternal);
  assert.equal(await display.inputValue(), 'Local display name');
  assert.equal(await save.isDisabled(), true);
  await page.getByRole('button', { name: 'Edit from Current' }).click();
  assert.equal(await display.inputValue(), 'External name');
  await page.getByText('Previous draft', { exact: true }).click();
  assert.match(await page.locator('details[open] pre').textContent(), /Local display name/u);
  await display.fill('Local display name');
  await save.click();
  await page.getByText('Save verified.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(catalog, 'utf8')), { ...JSON.parse(actualExternal), name: 'Local display name' });
  assert.deepEqual(unexpected, []);
});

test('Studio saves checkout, reconciles one Start, compares CLI parity and cancels across navigation', { timeout: 55_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-runs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(checkout, directory, { recursive: true });
  const catalog = join(directory, 'services/catalog.json');
  const payments = join(directory, 'services/payments.json');
  const paymentDefinition = JSON.parse(await readFile(payments, 'utf8'));
  paymentDefinition.rules[0].response.delayMs = 900;
  await writeFile(payments, JSON.stringify(paymentDefinition));
  const unchanged = ['studio.json', 'services/payments.json', 'scenarios/checkout-recovery.json', 'fixtures/products.json'];
  const originals = await Promise.all(unchanged.map((file) => readFile(join(directory, file))));
  const { page, server, seen, unexpected } = await openFixture(t, directory);
  await page.goto(server.launchUrl);
  const nav = page.getByRole('navigation');
  const running = async (label) => {
    await nav.getByRole('button', { name: label }).click();
    await page.getByRole('button', { name: 'Start listener' }).click();
    await page.getByText('Running', { exact: true }).waitFor();
    return page.locator('.listener > code').innerText();
  };
  const catalogUrl = await running('Catalog');
  const paymentUrl = await running('Payments');
  const charged = await fetch(paymentUrl + '/payments', { method: 'POST', signal: AbortSignal.timeout(3_000) });
  assert.equal(charged.status, 503);
  assert.ok(charged.headers.has('x-correlation-id'));
  await page.getByRole('complementary', { name: 'Request inspector' }).getByText(/503/u).first().waitFor();
  await nav.getByRole('button', { name: 'Catalog' }).click();
  await page.getByRole('button', { name: 'Send request' }).click();
  await page.getByRole('complementary', { name: 'Request inspector' }).getByText('HTTP 200', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Activate editing' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Activate editing' }).click();
  const body = page.getByRole('textbox', { name: 'Body JSON', exact: true });
  const updated = { ...JSON.parse(await body.inputValue()), priceMinor: 1399 };
  await body.fill(JSON.stringify(updated));
  await page.getByRole('button', { name: 'Validate draft' }).click();
  await page.getByText('Draft is valid.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Save verified.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(catalog, 'utf8'));
  assert.equal(saved.rules[0].response.body.priceMinor, 1399);
  const after = await Promise.all(unchanged.map((file) => readFile(join(directory, file))));
  assert.deepEqual(after, originals);
  const fetchProduct = async (url) => (await fetch(url + '/products/1', { signal: AbortSignal.timeout(3_000) })).json();
  assert.equal((await fetchProduct(catalogUrl)).priceMinor, 1299);
  await nav.getByRole('button', { name: 'Catalog' }).click();
  await page.getByRole('button', { name: 'Stop listener' }).click();
  await page.getByText('Stopped', { exact: true }).waitFor();
  await assert.rejects(() => fetchProduct(catalogUrl));
  assert.equal((await fetchProduct(await running('Catalog'))).priceMinor, 1399);

  const runsPath = server.origin + '/api/v1/runs';
  const selectScenario = async () => {
    await nav.getByRole('button', { name: 'Scenarios' }).click();
    await page.getByRole('button', { name: /Checkout recovery/u }).click();
  };
  await selectScenario();
  await page.getByRole('textbox', { name: 'Seed override' }).fill('13');
  const sent = page.waitForRequest((request) => request.url() === runsPath && request.method() === 'POST');
  await page.route(runsPath, async (route) => {
    if (route.request().method() !== 'POST') { await route.fallback(); return; }
    const response = await route.fetch();
    assert.equal(response.status(), 202);
    await route.abort();
  });
  await page.getByRole('button', { name: 'Run scenario' }).click();
  const admitted = await sent;
  await page.getByRole('heading', { name: 'Run result · Passed' }).waitFor();
  await page.unroute(runsPath);
  assert.equal(seen.filter((request) => request.url() === runsPath && request.method() === 'POST').length, 1);
  const timeline = page.getByRole('group', { name: 'Step results' });
  const rows = timeline.getByRole('button');
  assert.equal(await rows.count(), 3);
  assert.deepEqual(await rows.locator('span:nth-child(2)').allTextContents(), ['200', '503', '200']);
  assert.deepEqual(await rows.locator('span:nth-child(3)').allTextContents(), ['1 / 1', '1 / 1', '2 / 2']);
  await rows.nth(1).click();
  await page.getByRole('region', { name: 'Decision' }).getByText('temporary-failure', { exact: true }).waitFor();
  await page.getByText('Configured operations', { exact: true }).waitFor();
  const revision = admitted.postDataJSON().revision;
  const cliRun = await executeScenario(directory, ['--scenario', 'checkout-recovery', '--seed', '13', '--expected-revision', revision]);
  assert.equal(cliRun.status, 'passed');
  assert.deepEqual(cliRun.steps.map(({ observedStatus }) => observedStatus), [200, 503, 200]);
  assert.equal(cliRun.steps.reduce((total, { assertions }) => total + assertions.filter(({ status }) => status === 'passed').length, 0), 4);
  await page.getByText(cliRun.replay.fingerprint, { exact: true }).waitFor();
  t.diagnostic(`Saved checkout revision ${revision}. Studio and CLI fingerprint ${cliRun.replay.fingerprint}.`);
  await captureM42(page, 'runs');
  await page.getByRole('button', { name: 'Repeat exact run' }).click();
  const choices = page.getByRole('combobox', { name: 'Compare with' });
  await choices.getByRole('option', { name: /checkout-recovery/u }).waitFor({ state: 'attached' });
  await choices.selectOption({ index: 1 });
  await page.getByText('Equal under Replay Profile 1.', { exact: true }).waitFor();

  await selectScenario();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await page.getByRole('button', { name: 'Cancel run' }).waitFor();
  await nav.getByRole('button', { name: 'Services', exact: true }).click();
  await nav.getByRole('button', { name: 'Runs' }).click();
  await page.getByRole('button', { name: 'Cancel run' }).click();
  await page.getByRole('heading', { name: 'Run result · Cancelled' }).waitFor();
  assert.deepEqual(unexpected, []);
  await server.close();
  await assert.rejects(() => fetchProduct(paymentUrl));
});

test('Studio supersedes delayed run lists across Start and Cancel and reconciles an already settled admission', { timeout: 45_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-run-poll-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(checkout, directory, { recursive: true });
  const paymentsPath = join(directory, 'services/payments.json');
  const payments = JSON.parse(await readFile(paymentsPath, 'utf8'));
  payments.rules[0].response.delayMs = 2_500;
  await writeFile(paymentsPath, JSON.stringify(payments));
  const scenarioPath = join(directory, 'scenarios/checkout-recovery.json');
  const scenario = JSON.parse(await readFile(scenarioPath, 'utf8'));
  scenario.steps.forEach(({ request }) => { request.timeoutMs = 5_000; });
  await writeFile(scenarioPath, JSON.stringify(scenario));
  const { page, server, seen, unexpected } = await openFixture(t, directory);
  const url = server.origin + '/api/v1/runs';
  const empty = Promise.withResolvers();
  const releaseEmpty = Promise.withResolvers();
  const admission = Promise.withResolvers();
  const releaseAdmission = Promise.withResolvers();
  const preCancel = Promise.withResolvers();
  const releasePreCancel = Promise.withResolvers();
  const postCancel = Promise.withResolvers();
  const releasePostCancel = Promise.withResolvers();
  t.after(() => [releaseEmpty, releaseAdmission, releasePreCancel, releasePostCancel].forEach(({ resolve }) => resolve()));
  let reads = 0;
  let starts = 0;
  await page.route(url, async (route) => {
    if (route.request().method() === 'GET') {
      const index = ++reads;
      if (index === 2) { await route.abort(); return; }
      const response = await route.fetch();
      const { runs } = await response.json();
      if (index === 1) {
        assert.deepEqual(runs, []);
        empty.resolve();
        await releaseEmpty.promise;
      }
      if (index === 3) {
        assert.equal(runs[0].phase, 'running');
        preCancel.resolve(runs[0].id);
        await releasePreCancel.promise;
      }
      if (index === 4) {
        postCancel.resolve();
        await releasePostCancel.promise;
      }
      await route.fulfill({ response });
      return;
    }
    const response = await route.fetch();
    assert.equal(response.status(), 202);
    const record = await response.json();
    if (++starts === 1) {
      admission.resolve(record.id);
      await releaseAdmission.promise;
    }
    else {
      const { authorization } = await route.request().allHeaders();
      const limit = performance.now() + 5_000;
      for (;;) {
        const current = await fetch(`${url}/${record.id}`, { headers: { authorization }, signal: AbortSignal.timeout(3_000) });
        if ((await current.json()).phase === 'settled') break;
        assert.ok(performance.now() < limit, 'The second admission must settle before its receipt is delivered.');
        await delay(25);
      }
    }
    await route.fulfill({ response });
  });
  await page.goto(server.launchUrl);
  await empty.promise;
  const nav = page.getByRole('navigation');
  async function selectScenario() {
    await nav.getByRole('button', { name: 'Scenarios' }).click();
    await page.getByRole('button', { name: /Checkout recovery/u }).click();
  }
  await selectScenario();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  const id = await admission.promise;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  assert.equal(reads, 1, 'Focus must share the outstanding pre-Start list read.');
  releaseAdmission.resolve();
  const cancel = page.getByRole('button', { name: 'Cancel run' });
  await cancel.waitFor();
  await page.getByText(/last received run data/u).waitFor();
  assert.equal(await preCancel.promise, id);
  releaseEmpty.resolve();
  await nav.getByRole('button', { name: 'Services', exact: true }).click();
  await nav.getByRole('button', { name: 'Runs' }).click();
  await cancel.click();
  await postCancel.promise;
  await page.getByRole('heading', { name: 'Run result · Cancelling' }).waitFor();
  releasePreCancel.resolve();
  releasePostCancel.resolve();
  await page.getByRole('heading', { name: 'Run result · Cancelled' }).waitFor();
  await page.getByRole('group', { name: 'Step results' }).waitFor();
  await selectScenario();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await page.getByRole('heading', { name: 'Run result · Passed' }).waitFor();
  assert.deepEqual(await page.getByRole('group', { name: 'Step results' }).getByRole('button')
    .locator('span:nth-child(2)').allTextContents(), ['200', '503', '200']);
  assert.equal(seen.filter((item) => item.url() === url && item.method() === 'POST').length, 2);
  assert.equal(seen.filter((item) => item.url() === `${url}/${id}/cancel` && item.method() === 'POST').length, 1);
  assert.deepEqual(unexpected, []);
});

test('Studio describes combined HTTP admission with a participating field and redacts its declarations', { timeout: 25_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-admission-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(checkout, directory, { recursive: true });
  const catalog = join(directory, 'services/catalog.json');
  const service = JSON.parse(await readFile(catalog, 'utf8'));
  const fill = 16_384 - Buffer.byteLength(
    'connection: keep-alive\r\nkeep-alive: timeout=5\r\nx-correlation-id: ' + '0'.repeat(36) +
      '\r\ndate: Thu, 01 Jan 1970 00:00:00 GMT\r\ncontent-type: text/plain\r\ncontent-length: 10\r\nx-fill: \r\n\r\n',
  );
  service.rules[0].response = {
    status: 200,
    headers: { 'content-type': 'text/plain' },
    bodyTemplate: { kind: 'literal', value: 'samplebody' },
    headerTemplates: { 'x-fill': { kind: 'single', parts: [
      'x'.repeat(fill),
      { kind: 'lookup', source: 'request.query', pointer: '/syntheticPrivateKey/0' },
    ] } },
  };
  await writeFile(catalog, JSON.stringify(service));
  const scenarioPath = join(directory, 'scenarios/checkout-recovery.json');
  const scenario = JSON.parse(await readFile(scenarioPath, 'utf8'));
  scenario.steps[0].request.path += '?syntheticPrivateKey=secret';
  await writeFile(scenarioPath, JSON.stringify(scenario));
  const { page, server, unexpected } = await openFixture(t, directory);
  await page.goto(server.launchUrl);
  await page.getByRole('navigation').getByRole('button', { name: 'Scenarios' }).click();
  await page.getByRole('button', { name: /Checkout recovery/u }).click();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  const decision = page.getByRole('region', { name: 'Decision' });
  await decision.getByText('Participating field in combined HTTP admission', { exact: true }).waitFor();
  assert.match(await decision.innerText(), /HTTP_ADMISSION · headerTemplates/u);
  assert.doesNotMatch(await decision.innerText(), /syntheticPrivateKey|samplebody|secret|x-fill|occurrence/u);
  assert.deepEqual(unexpected, []);
});

test('Studio shows the typed replay reference and handles revision mismatch and actual history eviction', { timeout: 45_000 }, async (t) => {
  const typed = await mkdtemp(join(tmpdir(), 'studio-replay-'));
  t.after(() => rm(typed, { recursive: true, force: true }));
  await cp(fileURLToPath(new URL('examples/typed-replay/', root)), typed, { recursive: true });
  const { page, server, unexpected } = await openFixture(t, typed);
  const exchange = page.waitForResponse(server.origin + '/api/v1/session');
  await page.goto(server.launchUrl);
  const { sessionToken, csrfToken } = await (await exchange).json();
  await page.getByRole('navigation').getByRole('button', { name: 'Scenarios' }).click();
  await page.getByRole('button', { name: /Typed captures and templates/u }).click();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  const reference = '486ecb1a43b41e0ddfaa566131fbd23ea9fdc5e9d289d63117febbb5b02468f3';
  await page.getByText(reference, { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Repeat exact run' }).click();
  await page.getByRole('combobox', { name: 'Compare with' }).getByRole('option', { name: /typed-replay/u }).waitFor({ state: 'attached' });
  await page.getByText(reference, { exact: true }).waitFor();
  assert.equal((await executeScenario(typed, ['--scenario', 'typed-replay'])).replay.fingerprint, reference);
  t.diagnostic(`Typed replay fingerprint ${reference} matched Studio Start, exact repeat and compiled CLI.`);
  const manifestFile = join(typed, 'studio.json');
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  await writeFile(manifestFile, JSON.stringify({ ...manifest, name: 'Alternate typed revision' }));
  const refreshed = page.waitForResponse(server.origin + '/api/v1/workspace/refresh');
  await page.getByRole('button', { name: 'Refresh workspace' }).click();
  const { revision } = await (await refreshed).json();
  await page.getByText(/Exact repeat requires the source revision/u).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Repeat exact run' }).isDisabled(), true);

  const control = (path, method, headers = {}, body) => fetch(server.origin + '/api/v1' + path, {
    method,
    body,
    signal: AbortSignal.timeout(3_000),
    headers: {
      authorization: `Bearer ${sessionToken}`,
      ...(method === 'POST' && { origin: server.origin, 'x-studio-csrf': csrfToken }),
      ...headers,
    },
  });
  for (let index = 0; index < 16; index += 1) {
    const admission = await control('/runs', 'POST', {
      'content-type': 'application/json',
      'x-studio-run-request': randomBytes(16).toString('hex'),
    }, JSON.stringify({ revision, scenarioId: 'typed-replay' }));
    assert.equal(admission.status, 202);
    const { id } = await admission.json();
    const limit = performance.now() + 2_500;
    for (;;) {
      const current = await (await control(`/runs/${id}`, 'GET')).json();
      if (current.phase === 'settled') break;
      assert.ok(performance.now() < limit, 'Expected admitted replay to settle');
      await delay(15);
    }
  }
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('This run has expired from the retained history.', { exact: true }).waitFor();
  assert.deepEqual(unexpected, []);
});

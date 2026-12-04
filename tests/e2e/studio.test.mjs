import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startControlServer } from '@api-scenario-studio/control-server';
import { chromium } from 'playwright-core';

const root = new URL('../../', import.meta.url);
const checkout = fileURLToPath(new URL('examples/checkout/', root));
const cli = fileURLToPath(new URL('apps/cli/bin/studio.mjs', root));
const themeSizes = [
  ['desktop', 1440, 900],
  ['tablet', 1024, 768],
  ['mobile', 390, 844],
];

async function openBrowser(t, origin) {
  const browser = await chromium.launch({ headless: true, timeout: 15_000, args: ['--no-proxy-server'] });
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
  } finally {
    proceed();
  }
  await page.getByRole('heading', { name: 'Checkout recovery' }).waitFor();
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

  const screenshotDirectory = new URL('.cache/studio-screenshots/', root);
  await mkdir(screenshotDirectory, { recursive: true });
  for (const [label, width, height] of themeSizes) {
    await page.setViewportSize({ width, height });
    await noOverflow(page);
    await page.screenshot({ path: fileURLToPath(new URL(`${label}-dark.png`, screenshotDirectory)) });
    await page.getByRole('button', { name: 'Light theme' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await noOverflow(page);
    await page.screenshot({ path: fileURLToPath(new URL(`${label}-light.png`, screenshotDirectory)) });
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
  const bootstrap = new URLSearchParams(launch.hash.slice(1)).get('bootstrap');
  const { sessionToken, csrfToken } = await (await capture).json();
  const credentials = [bootstrap, sessionToken, csrfToken];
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
  await emptyView.page.goto(emptyView.server.launchUrl);
  await emptyView.page.reload();
  await emptyView.page.getByText('This workspace has no services.').waitFor();

  const invalidView = await openFixture(t, invalid);
  await invalidView.page.goto(invalidView.server.launchUrl);
  await invalidView.page.getByRole('heading', { name: 'Workspace unavailable' }).waitFor();
  await invalidView.page.getByRole('alert').getByText(/manifest/u).waitFor();

  const longView = await openFixture(t, long);
  await longView.page.setViewportSize({ width: 390, height: 844 });
  await longView.page.goto(longView.server.launchUrl);
  await longView.page.getByRole('heading', { name: manifest.name }).waitFor();
  await noOverflow(longView.page);
  for (const checked of [emptyView, invalidView, longView]) assert.deepEqual(checked.unexpected, []);
});

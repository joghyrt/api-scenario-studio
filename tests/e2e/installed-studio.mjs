import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectFiles } from '../../scripts/release/files.mjs';
import { trackBrowser } from '../integration/packaging/browser-processes.mjs';
import { openBrowser } from './local-chromium.mjs';

const revision = '8e565ff855243aaccd806972664dfd9f6ad52c599de6aeb661fc3d649d75c228';
const fingerprint = '298d7599ecf295e18ae62ca0882809aa6d72965acbd3105b29d7fa18357ca5c6';
const logicalStart = '2026-01-01T00:00:00.000Z';
const catalogFile = 'services/catalog.json';

async function keyboardActivate(button) {
  await button.waitFor();
  const keyboard = button.page().keyboard;
  for (let tab = 0; tab < 100; tab++) {
    await keyboard.press('Tab');
    const focused = await button.evaluate((element) => element === document.activeElement);
    if (!focused) continue;
    assert.ok(await button.evaluate((element) => {
      const style = getComputedStyle(element);
      return element.matches(':focus-visible') && style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 2;
    }), 'Keyboard focus must have a visible outline');
    await keyboard.press('Enter');
    return;
  }
  assert.fail('The installed Studio control was unreachable by Tab');
}

async function captureInstalledResult(page, credentials) {
  const directory = new URL('../../.cache/studio-screenshots/', import.meta.url);
  await mkdir(directory, { recursive: true });
  for (const [label, width, height] of [['desktop', 1440, 900], ['tablet', 1024, 768], ['mobile', 390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['dark', 'light']) {
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      const markup = await page.content();
      assert.ok(credentials.every((value) => !markup.includes(value)), 'Studio credentials must be absent from screenshot content');
      const path = fileURLToPath(new URL(`installed-runs-${label}-${theme}.png`, directory));
      const bytes = await page.screenshot({ path, animations: 'disabled', timeout: 5_000 });
      assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height]);
      for (let offset = 8; offset < bytes.length;) {
        const length = bytes.readUInt32BE(offset);
        const chunk = bytes.toString('ascii', offset + 4, offset + 8);
        assert.ok(['IHDR', 'IDAT', 'IEND', 'sRGB'].includes(chunk), 'Screenshots must contain only image data');
        offset += length + 12;
      }
      await page.getByRole('button', { name: theme === 'dark' ? 'Light theme' : 'Dark theme' }).click();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('html').evaluate((element) => { element.style.zoom = '2'; });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.getByRole('combobox', { name: 'Compare with' }).waitFor();
  await page.locator('html').evaluate((element) => { element.style.zoom = ''; });
}

function send(url, options) {
  return fetch(url, { signal: AbortSignal.timeout(3_000), ...options });
}

function isClosed(endpoint) {
  return assert.rejects(send(endpoint), (error) => error.cause?.code === 'ECONNREFUSED');
}

async function saveCatalog(page, price) {
  await page.getByRole('button', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Activate editing' }).click();
  await keyboardActivate(page.getByRole('dialog').getByRole('button', { name: 'Activate editing' }));
  const body = page.getByRole('textbox', { name: 'Body JSON', exact: true });
  const edited = JSON.stringify({ ...JSON.parse(await body.inputValue()), priceMinor: price });
  await body.fill('{"broken":');
  await keyboardActivate(page.getByRole('button', { name: 'Validate draft' }));
  const diagnostics = page.getByLabel('Draft diagnostics', { exact: true });
  await diagnostics.getByText('Expected one complete JSON value.').waitFor();
  await keyboardActivate(diagnostics.getByRole('button'));
  const exact = page.getByRole('textbox', { name: 'Exact draft JSON' });
  assert.ok(await exact.evaluate((element) => element === document.activeElement));
  await body.fill(edited);
  await keyboardActivate(page.getByRole('button', { name: 'Validate draft' }));
  await page.getByText('Draft is valid.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Save verified.', { exact: true }).waitFor();
}

function verifyResults(detail, cli) {
  assert.equal(detail.outcome.status, 'passed');
  assert.equal(cli.status, 'passed');
  assert.deepEqual([cli.formatVersion, cli.executionVersion, cli.replay.profileVersion], [1, 1, 1]);
  assert.equal(detail.revision, revision);
  assert.equal(cli.replay.fingerprint, fingerprint);
  assert.deepEqual(detail.replay, cli.replay);
  assert.deepEqual(detail.steps.map((step) => [step.stepId, step.observedStatus, step.decision.matchedRuleId, step.assertions.passed]),
    cli.steps.map((step) => [step.stepId, step.observedStatus, step.decision.matchedRuleId,
      step.assertions.filter((check) => check.status === 'passed').length]));
  assert.deepEqual(detail.steps.map(({ observedStatus }) => observedStatus), [200, 503, 200]);
  assert.equal(detail.steps.reduce((total, step) => total + step.assertions.passed, 0), 4);
}

export async function exerciseInstalledBrowser(t, launch, workspace, runScenario) {
  const originals = collectFiles(workspace);
  let browserProcesses;
  const { page, context, seen, errors, unexpected } = await openBrowser(t, launch.origin, (browser) => {
    browserProcesses = trackBrowser(browser);
    t.after(() => browserProcesses.close());
  });
  const initialNavigate = performance.now();
  const session = page.waitForResponse(launch.origin + '/api/v1/session');
  try { await page.goto(launch.href); }
  catch { assert.fail('Unable to open the installed Studio launch page'); }
  const exchange = await session;
  assert.equal(exchange.status(), 200);
  const { sessionToken, csrfToken } = await exchange.json();
  const credentials = [new URLSearchParams(launch.hash.slice(1)).get('bootstrap'), sessionToken, csrfToken];
  assert.ok(credentials.every((value) => typeof value === 'string' && value.length > 0));
  const nav = page.getByRole('navigation');
  const select = (name) => nav.getByRole('button', { name, exact: true }).click();
  const start = async (label) => {
    await select(label);
    await page.getByRole('button', { name: 'Start listener' }).click();
    await page.getByText('Running', { exact: true }).waitFor();
    const url = new URL(await page.locator('.listener > code').innerText());
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.protocol, 'http:');
    return url.origin;
  };
  const stop = async (label, endpoint) => {
    await select(label);
    const started = performance.now();
    await page.getByRole('button', { name: 'Stop listener' }).click();
    await page.getByText('Stopped', { exact: true }).waitFor();
    await isClosed(endpoint);
    return Math.round(performance.now() - started);
  };
  await nav.getByRole('button', { name: 'Catalog', exact: true }).waitFor();
  const authenticatedReadyMs = Math.round(performance.now() - initialNavigate);
  assert.equal((await send(launch.origin + '/api/v1/health')).status, 401);
  const noticesPage = context.waitForEvent('page', { timeout: 5_000 });
  await page.getByRole('link', { name: 'Third-party licenses' }).click();
  const licenses = await noticesPage;
  await licenses.waitForLoadState('domcontentloaded');
  assert.equal(licenses.url(), launch.origin + '/third-party-licenses.txt');
  assert.match(await licenses.locator('body').innerText(), /MIT License/u);
  await licenses.close();
  const catalog = await start('Catalog');
  const payments = await start('Payments');
  assert.equal(new Set([launch.origin, catalog, payments]).size, 3);
  const inspect = async (label, path, method, status, rule) => {
    await select(label);
    const response = await send(path, { method });
    assert.equal(response.status, status);
    const correlation = response.headers.get('x-correlation-id');
    assert.match(correlation, /^[\da-f-]{36}$/u);
    const inspector = page.getByRole('complementary', { name: 'Request inspector' });
    await inspector.getByText('HTTP ' + status, { exact: true }).waitFor();
    await inspector.locator('.trace-details').getByText(correlation, { exact: true }).waitFor();
    await inspector.locator('.trace-details').getByText(rule, { exact: true }).waitFor();
    return response;
  };
  await inspect('Payments', payments + '/payments', 'POST', 503, 'temporary-failure');
  const product = (endpoint) => send(endpoint + '/products/1').then(async (response) => {
    assert.equal(response.status, 200);
    return (await response.json()).priceMinor;
  });
  assert.equal((await (await inspect('Catalog', catalog + '/products/1', 'GET', 200, 'product-found')).json()).priceMinor, 1299);
  await saveCatalog(page, 1399);
  const changed = collectFiles(workspace);
  assert.deepEqual(changed.filter((file) => file.path !== catalogFile), originals.filter((file) => file.path !== catalogFile));
  const saved = JSON.parse(await readFile(join(workspace, catalogFile), 'utf8'));
  assert.equal(saved.rules[0].response.body.priceMinor, 1399);
  assert.equal(await product(catalog), 1299);
  const catalogStopMs = await stop('Catalog', catalog);
  const restartedAt = performance.now();
  const replacement = await start('Catalog');
  const catalogRestartMs = Math.round(performance.now() - restartedAt);
  assert.equal(await product(replacement), 1399);

  await select('Scenarios');
  await page.getByRole('button', { name: /Checkout recovery/u }).click();
  await page.getByRole('textbox', { name: 'Seed override' }).fill('13');
  const admission = page.waitForResponse((response) => response.url() === launch.origin + '/api/v1/runs' && response.status() === 202);
  const settled = page.waitForResponse(async (response) => {
    const url = new URL(response.url());
    return url.origin === launch.origin && /^\/api\/v1\/runs\/[a-f0-9]{32}$/u.test(url.pathname)
      && response.ok() && (await response.json()).phase === 'settled';
  });
  await keyboardActivate(page.getByRole('button', { name: 'Run scenario' }));
  const { id } = await (await admission).json();
  const detail = await settled;
  assert.equal(new URL(detail.url()).pathname, '/api/v1/runs/' + id);
  await page.getByRole('heading', { name: 'Run result · Passed' }).waitFor();
  const cli = runScenario(['--scenario', 'checkout-recovery', '--seed', '13', '--logical-start', logicalStart,
    '--expected-revision', revision, '--expected-execution-version', '1']);
  verifyResults(await detail.json(), cli);
  await keyboardActivate(page.getByRole('button', { name: 'Repeat exact run' }));
  const choices = page.getByRole('combobox', { name: 'Compare with' });
  await choices.getByRole('option', { name: /checkout-recovery/u }).waitFor({ state: 'attached' });
  await choices.selectOption({ index: 1 });
  await page.getByText('Equal under Replay Profile 1.', { exact: true }).waitFor();
  await captureInstalledResult(page, credentials);
  const paymentStopMs = await stop('Payments', payments);
  await stop('Catalog', replacement);
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  assert.ok(seen.some((request) => new URL(request.url()).pathname === '/assets/studio.js'));
  assert.ok(seen.some((request) => new URL(request.url()).pathname === '/assets/studio.css'));
  const cleanup = await browserProcesses.close();
  const observations = { installedBrowser: true, revision, fingerprint, checkout: [200, 503, 200], assertions: 4,
    previousPrice: 1299, savedPrice: saved.rules[0].response.body.priceMinor, pinnedPrice: 1299, restartedPrice: 1399,
    authenticatedReadyMs, catalogStopMs, catalogRestartMs, paymentStopMs, ...cleanup };
  t.diagnostic(JSON.stringify(observations));
  return { ports: [catalog, replacement, payments], observations };
}

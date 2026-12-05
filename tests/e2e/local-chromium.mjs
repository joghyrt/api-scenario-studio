import process from 'node:process';

const externalOptions = [
  'SELENIUM_REMOTE_URL',
  'SELENIUM_REMOTE_CAPABILITIES',
  'SELENIUM_REMOTE_HEADERS',
  'PW_TEST_CONNECT_WS_ENDPOINT',
  ...['PLAYWRIGHT_BROWSERS_PATH', 'PLAYWRIGHT_DOWNLOAD_HOST', 'PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST'].flatMap((name) =>
    [name, `npm_config_${name.toLowerCase()}`, `npm_package_config_${name.toLowerCase()}`]),
];

export async function launchLocalChromium() {
  const override = externalOptions.find((name) => Object.hasOwn(process.env, name) || process.env[name] !== undefined);
  if (override !== undefined) throw new Error(`Local Chromium requires ${override} to be unset.`);

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ headless: true, timeout: 15_000, args: ['--no-proxy-server'] });
  if (browser.version() !== '159.0.8154.6') {
    await browser.close();
    throw new Error('Expected the Playwright 1.65.2 Chrome Headless Shell version 159.0.8154.6.');
  }
  return browser;
}

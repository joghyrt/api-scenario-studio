import { appendFileSync, realpathSync, writeSync } from 'node:fs';
import { registerHooks } from 'node:module';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const packagePath = /(?:^|\/)node_modules\/lightningcss(?:-[a-z0-9-]+)?(?:\/|$)/iu;
const packageRequest = /^lightningcss(?:-[a-z0-9-]+)?(?:\/|$)/iu;
const addonPath = /(?:^|\/)lightningcss(?:[.-][^/]+)?\.node$/iu;

function assertAllowed(location, stage) {
  const path = location.startsWith('file:') ? fileURLToPath(location) : location;
  const normalized = path.replaceAll('\\', '/');
  if (!packageRequest.test(normalized) && !packagePath.test(normalized) && !addonPath.test(normalized)) return;
  const message = `[studio-lightning-css] blocked ${stage}: ${normalized}\n`;
  try {
    if (process.env.STUDIO_LIGHTNING_CSS_REPORT) appendFileSync(process.env.STUDIO_LIGHTNING_CSS_REPORT, message);
  } finally {
    writeSync(2, message);
    process.exit(91);
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    assertAllowed(specifier, 'resolve');
    const result = nextResolve(specifier, context);
    assertAllowed(result.url, 'resolved entry');
    return result;
  },
  load(url, context, nextLoad) {
    assertAllowed(url, 'load');
    return nextLoad(url, context);
  },
});
Object.defineProperty(process, Symbol.for('api-scenario-studio:lightning-css-guard'), { value: true });

const originalDlopen = process.dlopen;
Object.defineProperty(process, 'dlopen', {
  value(module, filename, ...flags) {
    assertAllowed(filename, 'dlopen');
    assertAllowed(realpathSync.native(filename), 'resolved dlopen');
    return originalDlopen.call(process, module, filename, ...flags);
  },
  configurable: false,
  writable: false,
});

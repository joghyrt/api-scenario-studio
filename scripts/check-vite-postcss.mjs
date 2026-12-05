import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const preload = new URL('./deny-lightning-css.mjs', import.meta.url).href;
const workflow = fileURLToPath(new URL('./vite-postcss-workflow.mjs', import.meta.url));
const marker = '[studio-lightning-css] blocked';
const candidate = process.argv[2];
if (!candidate || process.argv.length !== 3) throw new Error('Provide the reviewed isolated npm installation directory.');
const installation = resolve(candidate);
const fixture = await mkdtemp(join(tmpdir(), 'studio-vite-postcss-'));
const report = join(fixture, 'loader-attempts.log');

function run(args, deniedReport) {
  const result = spawnSync(process.execPath, args, {
    cwd: installation,
    env: { ...process.env, NODE_OPTIONS: `--import=${preload}`, STUDIO_LIGHTNING_CSS_REPORT: deniedReport },
    encoding: 'utf8',
    timeout: 45_000,
  });
  assert.ifError(result.error);
  return result;
}

try {
  // Resolve the installed entry as a path first, so this control also covers
  // callers that bypass the bare package name.
  const positiveReport = join(fixture, 'positive-control.log');
  const entry = createRequire(join(installation, 'package.json')).resolve('lightningcss');
  const positive = run(['--input-type=module', '--eval', `
    await import(process.argv[1]);
  `, pathToFileURL(entry).href], positiveReport);
  assert.equal(positive.status, 91, positive.stderr);
  assert.ok(positive.stderr.includes(marker) && existsSync(positiveReport), positive.stderr);

  const modules = join(installation, 'node_modules');
  const platforms = (await readdir(modules)).filter((name) => name.startsWith('lightningcss-'));
  const addons = (await Promise.all(platforms.map(async (name) => {
    const folder = join(modules, name);
    return (await readdir(folder)).filter((file) => file.endsWith('.node')).map((file) => join(folder, file));
  }))).flat();
  assert.ok(addons.length > 0, 'Install the optional Lightning CSS binding for the candidate platform.');
  const addonReport = join(fixture, 'addon-control.log');
  const native = run(['--input-type=module', '--eval',
    'process.dlopen({ exports: {} }, process.argv[1]);', addons[0]], addonReport);
  assert.equal(native.status, 91, native.stderr);
  assert.ok(native.stderr.includes(`${marker} dlopen:`) && existsSync(addonReport), native.stderr);

  await Promise.all([
    writeFile(join(fixture, 'vite.config.mjs'), `export default {
      css: { transformer: 'postcss' },
      build: { cssMinify: false },
      server: { host: '127.0.0.1', port: 0 },
    };\n`),
    writeFile(join(fixture, 'index.html'), '<!doctype html><meta charset="utf-8"><script type="module" src="/main.js"></script>'),
    writeFile(join(fixture, 'main.js'), "import './theme.css';\n"),
    writeFile(join(fixture, 'theme.css'), "@import './tokens.css';\n.probe { color: var(--probe); }\n"),
    writeFile(join(fixture, 'tokens.css'), ':root { --probe: rgb(12 34 56); }\n'),
  ]);
  const result = run([workflow, fixture], report);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(report) && !result.stderr.includes(marker), result.stderr);
  console.log('Loader guard blocked the installed JS entry and the native addon before loading.');
  process.stdout.write(result.stdout);
} finally {
  await rm(fixture, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

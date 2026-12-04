import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const require = createRequire(join(process.cwd(), 'package.json'));
const { build, createServer, version } = await import(pathToFileURL(require.resolve('vite')).href);
assert.equal(version, '8.4.1');
const fixture = process.argv[2];
const options = { root: fixture, configFile: join(fixture, 'vite.config.mjs'), logLevel: 'error' };
const server = await createServer(options);
try {
  assert.equal(server.config.css.transformer, 'postcss');
  assert.equal(server.config.build.cssMinify, false);
  assert.equal(server.config.configFile, options.configFile.replaceAll('\\', '/'));
  await server.listen();
  const { address, port } = server.httpServer.address();
  assert.equal(address, '127.0.0.1');
  const origin = `http://${address}:${String(port)}`;
  async function get(path) {
    const response = await fetch(origin + path, { signal: AbortSignal.timeout(5_000) });
    assert.equal(response.status, 200, path);
    return response.text();
  }

  assert.match(await get('/'), /\/@vite\/client/u);
  assert.match(await get('/main.js'), /theme\.css/u);
  const css = await get('/theme.css?import');
  assert.match(css, /--probe: rgb\(12 34 56\)/u);
  assert.match(css, /\.probe \{ color: var\(--probe\); \}/u);

  const hmr = new WebSocket(`ws://${address}:${String(port)}/?token=${server.config.webSocketToken}`, 'vite-hmr');
  try {
    await once(hmr, 'open', { signal: AbortSignal.timeout(5_000) });
    const next = new Promise((resolve, reject) => {
      const deadline = AbortSignal.timeout(8_000);
      deadline.addEventListener('abort', () => reject(new Error('Vite did not publish the CSS HMR update.')), { once: true });
      hmr.addEventListener('message', ({ data }) => {
        const event = JSON.parse(data);
        if (event.type === 'update' && event.updates.some(({ path }) => path === '/theme.css')) resolve(event);
      }, { signal: deadline });
    });
    await writeFile(join(fixture, 'tokens.css'), ':root { --probe: rgb(65 43 21); }\n');
    await next;
    assert.match(await get('/theme.css?import'), /--probe: rgb\(65 43 21\)/u);
  } finally {
    hmr.close();
  }
} finally {
  await server.close();
}

await build(options);
const assetDir = join(fixture, 'dist', 'assets');
const cssOutput = (await readdir(assetDir)).filter((path) => path.endsWith('.css'));
assert.equal(cssOutput.length, 1);
const output = await readFile(join(assetDir, cssOutput[0]), 'utf8');
assert.match(output, /--probe: rgb\(65 43 21\)/u);
assert.match(output, /\.probe \{ color: var\(--probe\); \}/u);
console.log('Vite 8.4.1 loaded config, served PostCSS imports, published CSS HMR and built unminified CSS.');

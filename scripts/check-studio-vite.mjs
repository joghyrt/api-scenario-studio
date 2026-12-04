import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = new URL('../', import.meta.url);
const cache = new URL('.cache/', root);
await mkdir(cache, { recursive: true });
const copy = await mkdtemp(fileURLToPath(new URL('studio-hmr-', cache)));
const studio = join(copy, 'apps', 'studio');
try {
  await Promise.all([mkdir(studio, { recursive: true }), mkdir(join(copy, 'design'))]);
  await Promise.all([
    ...['index.html', 'package.json', 'tsconfig.json', 'vite.config.mjs', 'src'].map((path) =>
      cp(new URL(`apps/studio/${path}`, root), join(studio, path), { recursive: true })),
    cp(new URL('design/tokens.css', root), join(copy, 'design', 'tokens.css')),
    cp(new URL('tsconfig.base.json', root), join(copy, 'tsconfig.base.json')),
  ]);
  for (const workspace of ['control-server', 'mock-runtime', 'model', 'storage', 'validation']) {
    const config = `packages/${workspace}/tsconfig.json`;
    const destination = join(copy, config);
    await mkdir(dirname(destination), { recursive: true });
    await cp(new URL(config, root), destination);
  }
  const server = await createServer({ root: studio, server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  try {
    assert.equal(server.config.css.transformer, 'postcss');
    assert.equal(server.config.build.cssMinify, false);
    await server.listen();
    const { port, address } = server.httpServer.address();
    assert.equal(address, '127.0.0.1');
    const origin = `http://${address}:${String(port)}`;
    const get = async (path) => {
      const response = await fetch(origin + path, { signal: AbortSignal.timeout(6_000) });
      assert.equal(response.status, 200, path);
      return response.text();
    };
    assert.match(await get('/'), /\/@vite\/client/u);
    assert.match(await get('/src/main.tsx'), /\/src\/studio\.css/u);
    assert.match(await get('/src/studio.css?import'), /--sidebar-width: 224px/u);
    const socket = new WebSocket(`ws://${address}:${String(port)}/?token=${server.config.webSocketToken}`, 'vite-hmr');
    try {
      await once(socket, 'open', { signal: AbortSignal.timeout(6_000) });
      const update = new Promise((resolve, reject) => {
        const signal = AbortSignal.timeout(8_000);
        signal.addEventListener('abort', () => reject(new Error('Studio CSS did not produce an HMR update.')), { once: true });
        socket.addEventListener('message', ({ data }) => {
          const event = JSON.parse(data);
          if (event.type === 'update' && event.updates.some(({ path }) => path === '/src/studio.css')) resolve();
        }, { signal });
      });
      await writeFile(join(copy, 'design', 'tokens.css'), ':root { --sidebar-width: 229px; }\n');
      await update;
      assert.match(await get('/src/studio.css?import'), /--sidebar-width: 229px/u);
    } finally {
      socket.close();
    }
  } finally {
    await server.close();
  }
} finally {
  await rm(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
}
console.log('Studio Vite configuration, TSX, imported CSS and HMR passed under the loader guard.');

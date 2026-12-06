import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../apps/cli/bin/studio.mjs', import.meta.url));
const checkout = new URL('../../examples/checkout/', import.meta.url);
const deadlineMs = 8_000;

async function copyCheckout(t) {
  const temp = await mkdtemp(join(tmpdir(), 'studio-cli-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const workspace = join(temp, 'checkout copy');
  await cp(checkout, workspace, { recursive: true });
  return workspace;
}

async function editCatalog(workspace, edit) {
  const path = join(workspace, 'services', 'catalog.json');
  const definition = JSON.parse(await readFile(path, 'utf8'));
  edit(definition);
  await writeFile(path, JSON.stringify(definition));
}

function bounded(promise, message) {
  return Promise.race([
    promise,
    delay(deadlineMs, undefined, { ref: false }).then(() => { throw new Error(message); }),
  ]);
}

function launch(t, args, { windowsSignal = false } = {}) {
  const bridge = windowsSignal && process.platform === 'win32';
  // Node's Windows child.kill() terminates the child. Deliver the signal event in-process
  // on Windows so that the compiled CLI's actual graceful shutdown handler runs.
  const preload = 'process.once("message", () => { process.disconnect(); process.emit("SIGINT"); });';
  const nodeArgs = bridge ? ['--import', `data:text/javascript,${encodeURIComponent(preload)}`] : [];
  const child = spawn(process.execPath, [...nodeArgs, cli, ...args], {
    stdio: bridge ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (data) => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr += data; });
  const closed = once(child, 'close').then(([code, signal]) => ({ code, signal, stdout, stderr }));
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await bounded(closed, 'CLI process did not exit during cleanup');
  });

  return {
    closed: () => bounded(closed, 'CLI process did not exit'),
    async url() {
      const lines = createInterface({ input: child.stdout });
      try {
        const line = await bounded(Promise.race([
          once(lines, 'line').then(([value]) => value),
          closed.then((result) => { assert.fail(`CLI exited before startup: ${JSON.stringify(result)}`); }),
        ]), 'CLI did not print a listening URL');
        assert.match(line, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
        return new URL(line);
      } finally {
        lines.close();
      }
    },
    stop() {
      if (bridge) child.send('stop');
      else assert.ok(child.kill('SIGTERM'), 'Could not signal the CLI');
    },
  };
}

function makeRequest(url, path, { method = 'GET', headers, body } = {}) {
  return new Promise((resolve, reject) => {
    const client = request(url, {
      path, method, headers, agent: false, signal: AbortSignal.timeout(deadlineMs),
    }, (response) => {
      let text = '';
      response.setEncoding('utf8').on('data', (chunk) => { text += chunk; });
      response.once('error', reject);
      response.once('end', () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    client.once('error', reject);
    client.end(body);
  });
}

function serve(t, workspace, id = 'catalog', options) {
  return launch(t, ['serve', workspace, '--service', id], options);
}

function assertNoMatch(response) {
  assert.equal(response.status, 404);
  const { code, correlationId } = JSON.parse(response.text);
  assert.equal(code, 'NO_MATCH');
  assert.match(correlationId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  assert.equal(response.headers['x-correlation-id'], correlationId);
  return correlationId;
}

test('Catalog starts from a copied workspace and matches the exact method and raw path', { timeout: 20_000 }, async (t) => {
  const workspace = await copyCheckout(t);
  const cliProcess = serve(t, workspace);
  const url = await cliProcess.url();
  const configured = JSON.parse(await readFile(join(workspace, 'services', 'catalog.json'), 'utf8')).rules[0].response;
  const response = await makeRequest(url, '/products/1');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(JSON.parse(response.text), configured.body);
  assert.deepEqual(JSON.parse((await makeRequest(url, '/products/1?view=a&view=b')).text), configured.body);

  const ids = await Promise.all(['/products/2', '/Products/1', '/products/1/', '/products/%31'].map(async (path) =>
    assertNoMatch(await makeRequest(url, path))));
  ids.push(assertNoMatch(await makeRequest(url, '/products/1', { method: 'POST' })));
  assert.equal(new Set(ids).size, ids.length);
  const head = await makeRequest(url, '/products/1', { method: 'HEAD' });
  assert.equal(head.status, 404);
  assert.equal(head.text, '');
  assert.ok(head.headers['x-correlation-id']);
});

test('a change to the Catalog response definition changes the actual HTTP response', { timeout: 20_000 }, async (t) => {
  const workspace = await copyCheckout(t);
  const replacement = { id: 1, name: 'Updated synthetic item', priceMinor: 1735 };
  await editCatalog(workspace, (service) => { service.rules[0].response = { status: 201, body: replacement }; });
  const response = await makeRequest(await serve(t, workspace).url(), '/products/1');
  assert.equal(response.status, 201);
  assert.deepEqual(JSON.parse(response.text), replacement);
});

test('the mock rejects malformed targets and enforces HTTP input bounds', { timeout: 20_000 }, async (t) => {
  const url = await serve(t, await copyCheckout(t)).url();
  const invalid = ['/products//1', '/products/./1', '/products/%2e/1', '/products%2f1', '/products/%',
    '/products/1#fragment', '/products/1?bad=%', String(new URL('/products/1', url))];
  for (const target of invalid) {
    const response = await makeRequest(url, target);
    assert.equal(response.status, 400, target);
    assert.equal(JSON.parse(response.text).code, 'INVALID_REQUEST_TARGET', target);
  }
  const checks = [
    { path: '/' + 'x'.repeat(8192), status: 414 },
    { headers: { Host: 'example.test' }, status: 400 },
    { headers: { 'x-large': 'x'.repeat(16_384) }, status: 431 },
    { headers: Object.fromEntries(Array.from({ length: 129 }, (_, index) => [`x-test-${index}`, 'x'])), status: 431 },
    { method: 'POST', headers: { 'content-length': 1_048_577 }, status: 413 },
    { method: 'POST', headers: { 'transfer-encoding': 'chunked' }, body: Buffer.alloc(1_048_577), status: 413 },
    { headers: { Expect: 'unsupported' }, status: 417 },
  ];
  for (const { path = '/products/1', status, ...options } of checks) {
    assert.equal((await makeRequest(url, path, options)).status, status, JSON.stringify(options.headers));
  }
  assert.equal((await makeRequest(url, '/products/1')).status, 200);
});

test('a partial set of headers reaches the server deadline', { timeout: 15_000 }, async (t) => {
  const url = await serve(t, await copyCheckout(t)).url();
  const socket = createConnection({ host: url.hostname, port: Number(url.port) });
  t.after(() => { socket.destroy(); });
  let text = '';
  socket.setEncoding('ascii').on('data', (chunk) => { text += chunk; });
  const closed = once(socket, 'close');
  await bounded(once(socket, 'connect'), 'Partial HTTP connection did not open');
  socket.write(`GET /products/1 HTTP/1.1\r\nHost: ${url.host}\r\n`);
  await bounded(closed, 'CLI did not close the timed-out request');
  assert.match(text, /^HTTP\/1\.1 408 Request Timeout/);
  assert.equal((await makeRequest(url, '/products/1')).status, 200);
});

test('help, invalid arguments and invalid workspaces have distinct outcomes',
  { timeout: 20_000 }, async (t) => {
    const workspace = await copyCheckout(t);
    const help = await launch(t, ['--help']).closed();
    assert.equal(help.code, 0);
    assert.match(help.stdout, /studio serve <workspace> --service <id>/);
    assert.equal(help.stderr, '');
    const cases = [
      [launch(t, ['serve', workspace]), /Expected studio serve/],
      [serve(t, workspace, 'unknown'), /Unknown service "unknown"/],
      [serve(t, join(workspace, 'services')), /WORKSPACE_MANIFEST_MISSING/],
    ];
    for (const [child, diagnostic] of cases) {
      const result = await child.closed();
      assert.equal(result.code, 2, result.stderr);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, diagnostic);
    }
    await writeFile(join(workspace, 'services', 'catalog.json'), '{');
    const invalid = await serve(t, workspace).closed();
    assert.equal(invalid.code, 2, invalid.stderr);
    assert.equal(invalid.stdout, '');
    assert.match(invalid.stderr, /service\[0\]: INVALID_JSON_SYNTAX/);
  });

test('the compiled serve command runs the maintained Payments transitions', { timeout: 20_000 }, async (t) => {
  const url = await serve(t, await copyCheckout(t), 'payments').url();
  for (const status of [503, 200, 404]) {
    assert.equal((await makeRequest(url, '/payments', { method: 'POST' })).status, status);
  }
});

test('the compiled serve command renders pinned fixtures with an empty interactive capture namespace',
  { timeout: 20_000 }, async (t) => {
    const workspace = fileURLToPath(new URL('../../examples/typed-replay/', import.meta.url));
    const url = await serve(t, workspace, 'sample').url();
    const fixture = await makeRequest(url, '/source');
    assert.equal(fixture.status, 200);
    assert.equal(JSON.parse(fixture.text).code, 'café 31');
    const interactive = await makeRequest(url, '/interactive');
    assert.equal(interactive.status, 200);
    assert.deepEqual(JSON.parse(interactive.text), {
      capture: 'interactive', literal: { kind: 'lookup', source: 'run', pointer: '/item' },
    });
  });

test('valid definitions requiring deferred features fail before the listener starts', { timeout: 30_000 }, async (t) => {
  const workspace = await copyCheckout(t);
  const catalog = await readFile(join(workspace, 'services', 'catalog.json'), 'utf8');
  const cases = [
    [(rule) => { rule.match.method = 'CONNECT'; }, /unsupported HTTP method/],
    [(rule) => {
      rule.sequence = { policy: 'cycle', responses: [rule.response, {
        status: 201, headerTemplates: { 'x-correlation-id': { kind: 'single', parts: ['sample'] } },
      }] };
      delete rule.response;
    }, /header reserved by the runtime/],
    [(rule) => { rule.response.headers = { 'Transfer-Encoding': 'chunked' }; }, /header reserved by the runtime/],
  ];
  for (const [edit, diagnostic] of cases) {
    const service = JSON.parse(catalog);
    edit(service.rules[0], service);
    await writeFile(join(workspace, 'services', 'catalog.json'), JSON.stringify(service));
    const result = await serve(t, workspace).closed();
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, diagnostic);
  }
});

test('shutdown closes owned sockets and a new process can bind the configured port', { timeout: 25_000 }, async (t) => {
  const workspace = await copyCheckout(t);
  const running = serve(t, workspace, 'catalog', { windowsSignal: true });
  const url = await running.url();
  const port = Number(url.port);
  await editCatalog(workspace, (service) => { service.listen.port = port; });

  const occupied = await serve(t, workspace).closed();
  assert.equal(occupied.code, 3, occupied.stderr);
  assert.equal(occupied.stdout, '');
  assert.match(occupied.stderr, /EADDRINUSE/);

  const socket = createConnection({ host: url.hostname, port });
  t.after(() => { socket.destroy(); });
  const socketClosed = once(socket, 'close');
  await bounded(once(socket, 'connect'), 'Partial HTTP connection did not open');
  socket.write(`POST /products/1 HTTP/1.1\r\nHost: ${url.host}\r\nContent-Length: 1\r\nExpect: 100-continue\r\n\r\n`);
  const [continueReply] = await bounded(once(socket, 'data'), 'CLI did not acknowledge the in-flight request');
  assert.match(continueReply.toString('ascii'), /^HTTP\/1\.1 100 Continue/);
  running.stop();
  const stopped = await running.closed();
  assert.deepEqual(stopped, { code: 0, signal: null, stdout: `${url.origin}\n`, stderr: '' });
  await bounded(socketClosed, 'CLI did not close the partial HTTP connection');

  const restarted = serve(t, workspace);
  assert.equal((await restarted.url()).origin, url.origin);
  assert.equal((await makeRequest(url, '/products/1')).status, 200);
});

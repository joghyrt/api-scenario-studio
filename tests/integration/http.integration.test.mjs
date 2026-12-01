import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, get } from 'node:http';
import test from 'node:test';

const host = '127.0.0.1';
const requestTimeout = 3_000;

async function startListener(t, respond) {
  const server = createServer({ headersTimeout: requestTimeout, requestTimeout }, respond);
  t.after(async () => {
    const closed = new Promise((resolve, reject) => {
      server.close((error) => {
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') {
          reject(error);
          return;
        }
        resolve();
      });
    });
    server.closeAllConnections();
    await closed;
    assert.equal(server.listening, false);
    assert.equal(server.address(), null);
  });

  const listening = once(server, 'listening', { signal: AbortSignal.timeout(requestTimeout) });
  server.listen({ host, port: 0 });
  await listening;
  const address = server.address();
  assert.equal(address?.address, host);
  assert.equal(address.family, 'IPv4');
  assert.ok(Number.isInteger(address.port) && address.port > 0 && address.port <= 65_535);
  return address.port;
}

function request(port, timeout = requestTimeout) {
  return new Promise((resolve, reject) => {
    const client = get({ host, port, agent: false, signal: AbortSignal.timeout(timeout) }, resolve);
    client.once('error', reject);
  });
}

test('an ephemeral IPv4 loopback listener returns a real JSON response and closes', { timeout: 10_000 }, async (t) => {
  const fixture = { id: 'synthetic-order', status: 'ready' };
  const body = JSON.stringify(fixture);
  const port = await startListener(t, (_request, response) => {
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
    });
    response.end(body);
  });

  const response = await request(port);
  const chunks = [];
  for await (const chunk of response) {
    chunks.push(chunk);
  }
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(response.headers['content-length'], String(Buffer.byteLength(body)));
  assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), fixture);
});

test('a request to a listener that withholds its response reaches the client deadline', { timeout: 10_000 }, async (t) => {
  const port = await startListener(t, () => {
    // Keep this test response pending until the client aborts.
  });
  await assert.rejects(request(port, 1_000), (error) => {
    assert.equal(error.code, 'ABORT_ERR');
    assert.equal(error.cause?.name, 'TimeoutError');
    return true;
  });
});

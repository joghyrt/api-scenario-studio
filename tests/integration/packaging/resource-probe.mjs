import { subscribe } from 'node:diagnostics_channel';
import { writeFileSync } from 'node:fs';
import { Server } from 'node:net';
import process from 'node:process';

// This preload runs only in the measured test process. It leaves HTTP traffic untouched.
const listeners = [];
const byPort = new Map();
const listen = Server.prototype.listen;
Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    const { port } = this.address();
    const record = { port, accepted: 0, closed: 0, stopped: false };
    listeners.push(record);
    byPort.set(port, record);
    this.once('close', () => { record.stopped = true; });
  });
  return listen.apply(this, args);
};

const clients = { attempts: 0, connected: 0, closed: 0 };
subscribe('net.client.socket', ({ socket }) => {
  clients.attempts++;
  socket.once('connect', () => { clients.connected++; });
  socket.once('close', () => { clients.closed++; });
});
subscribe('net.server.socket', ({ socket }) => {
  const record = byPort.get(socket.localPort);
  if (!record) return;
  record.accepted++;
  socket.once('close', () => { record.closed++; });
});

const network = () => ({ listeners, clients });
process.on('message', (message) => {
  if (Number.isSafeInteger(message?.inspection) && process.connected) {
    process.send({ inspection: message.inspection, network: network() }, () => {});
  }
});
process.channel.unref();
process.on('exit', () => writeFileSync(process.env.STUDIO_RESOURCE_PROBE_FINAL, JSON.stringify(network()), { flag: 'wx' }));

const sample = () => {
  const { rss, heapUsed } = process.memoryUsage();
  if (process.connected) process.send({ sample: { elapsedMs: performance.now(), rss, heapUsed } });
};
setInterval(sample, 500).unref();
sample();

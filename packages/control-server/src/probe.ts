import { Buffer } from 'node:buffer';
import { get } from 'node:http';
import type { ServiceDetails, ProbeResult } from './api.js';

const previewLimit = 32_768;

export function probePath(rule: ServiceDetails['definition']['rules'][number]): string | undefined {
  const { method, path } = rule.match;
  if (rule.enabled === false || method !== 'GET' || !/^\/(?!\/)[^{}?#\\\s]*$/u.test(path)) return;
  return new URL(path, 'http://127.0.0.1').pathname === path ? path : undefined;
}

export function probeListener(address: string, path: string, signal: AbortSignal): Promise<ProbeResult> {
  const origin = new URL(address);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') {
    throw new Error('Expected an owned IPv4 loopback listener.');
  }
  return new Promise((resolve, reject) => {
    const request = get({
      hostname: '127.0.0.1',
      port: origin.port || '80',
      path,
      agent: false,
      signal,
      headers: { host: `127.0.0.1:${origin.port || '80'}` },
    }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        const remaining = previewLimit - size;
        if (remaining > 0) chunks.push(chunk.subarray(0, remaining));
        size += chunk.length;
      });
      response.on('error', reject);
      response.on('end', () => {
        const { statusCode, headers } = response;
        const correlationId = headers['x-correlation-id'];
        if (statusCode === undefined || typeof correlationId !== 'string') {
          reject(new Error('The listener did not return an intact mock response.'));
          return;
        }
        resolve({ status: statusCode, correlationId, body: Buffer.concat(chunks).toString('utf8'), truncated: size > previewLimit });
      });
    });
    request.on('error', reject);
  });
}

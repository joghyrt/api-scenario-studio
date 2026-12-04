import { Buffer } from 'node:buffer';
import { parseJsonText } from '@api-scenario-studio/storage';
import type { ProbeResult } from './api.js';

export const previewLimit = 32_768;
const sensitiveKeys = new Set([
  'password',
  'passwd',
  'passphrase',
  'secret',
  'clientsecret',
  'sharedsecret',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'sessiontoken',
  'csrftoken',
  'xstudiocsrf',
  'xstudiobootstrap',
  'apikey',
  'privatekey',
  'authorization',
  'proxyauthorization',
  'cookie',
  'setcookie',
]);
const withheld = '[Preview withheld: expected a complete UTF-8 JSON object or array.]';
const oversized = { body: '[Preview withheld: exceeds the 32 KiB limit.]', truncated: true } as const;

export function responsePreview(
  bytes: Buffer,
  contentType: string | undefined,
  contentEncoding: string | undefined,
  overLimit: boolean,
): Pick<ProbeResult, 'body' | 'truncated'> {
  if (overLimit || bytes.length > previewLimit) return oversized;
  if (bytes.length === 0) return { body: '', truncated: false };
  const mediaType = contentType?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== undefined && /^application\/(?:json|[\w.+-]+\+json)$/u.test(mediaType)
    && (contentEncoding === undefined || contentEncoding.trim().toLowerCase() === 'identity')) {
    try {
      const parsed = parseJsonText(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
      if (parsed.ok && typeof parsed.value === 'object' && parsed.value !== null) {
        const body = JSON.stringify(parsed.value, (key, value: unknown) =>
          sensitiveKeys.has(key.toLowerCase().replace(/[-_]/gu, '')) ? '[REDACTED]' : value);
        return Buffer.byteLength(body) > previewLimit ? oversized : { body, truncated: false };
      }
    } catch {
      // Parsing or serialization failure must never fall back to source bytes.
    }
  }
  return { body: withheld, truncated: false };
}

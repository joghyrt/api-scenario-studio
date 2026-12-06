import { createHash } from 'node:crypto';
import { serializeCanonicalJson } from '@api-scenario-studio/storage';
import type { ReadonlyJsonValue } from '@api-scenario-studio/storage';
import { JsonOutput } from './json-output.js';
import { RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';

export const normalizationLimit = new Error('Replay normalization budget exceeded.');
const maxCanonicalBytes = 5_242_880;

export function canonicalReplayJson(value: ReadonlyJsonValue, work: WorkBudget) {
  const size = new JsonOutput(maxCanonicalBytes, work, true);
  size.scan(value, 0, false);
  work.bulk(size.bytes * 2);
  const output = serializeCanonicalJson(value);
  if (!output.ok) throw normalizationLimit;
  work.bulk(output.byteLength * 2);
  return output;
}

export function digestReplayJson(value: ReadonlyJsonValue, work: WorkBudget): string {
  return createHash('sha256').update(canonicalReplayJson(value, work).text).digest('hex');
}

export function committedStateDigest(value: ReadonlyJsonValue, work: WorkBudget): string | undefined {
  try {
    return digestReplayJson(value, work);
  } catch (error) {
    if (error === normalizationLimit || error instanceof RuntimeFailure) return undefined;
    throw error;
  }
}

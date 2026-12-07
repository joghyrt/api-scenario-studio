import type { ReadonlyJsonValue } from '../json/readonly-value.js';

type WriteChunk = (chunk: string) => void;

function isArray(value: ReadonlyJsonValue): value is readonly ReadonlyJsonValue[] {
  return Array.isArray(value);
}

function emitValue(value: ReadonlyJsonValue, write: WriteChunk, depth: number, compact: boolean): void {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string') write(JSON.stringify(value));
    else write(Object.is(value, -0) ? '-0' : String(value));
    return;
  }

  const entryIndent = compact ? '' : '\n' + '  '.repeat(depth + 1);
  const closingIndent = compact ? '' : '\n' + '  '.repeat(depth);
  if (isArray(value)) {
    write('[');
    let separator = entryIndent;
    for (const element of value) {
      write(separator);
      emitValue(element, write, depth + 1, compact);
      separator = ',' + entryIndent;
    }
    if (value.length > 0) write(closingIndent);
    write(']');
    return;
  }

  // Default string sort compares decoded UTF-16 code units, including array-index names.
  const keys = Object.keys(value).sort();
  write('{');
  let separator = entryIndent;
  for (const key of keys) {
    const member = value[key];
    if (member === undefined) throw new Error('Missing owned JSON member.');
    write(separator);
    write(JSON.stringify(key));
    write(compact ? ':' : ': ');
    emitValue(member, write, depth + 1, compact);
    separator = ',' + entryIndent;
  }
  if (keys.length > 0) write(closingIndent);
  write('}');
}

/** Storage-only emission of owned data within the admitted JSON depth and size limits. */
export function emitCanonicalJson(value: ReadonlyJsonValue, write: WriteChunk, compact = false): void {
  emitValue(value, write, 0, compact);
  if (!compact) write('\n');
}

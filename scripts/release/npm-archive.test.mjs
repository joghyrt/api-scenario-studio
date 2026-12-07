import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { limits, sha256 } from './files.mjs';
import { verifyNpmArchive } from './npm-archive.mjs';

const block = 512;
const body = Buffer.from('synthetic\n');
const expected = [{ path: 'example.txt', mode: 0o644, size: body.length, sha256: sha256(body) }];

function member({ name = 'package/example.txt', mode = 0o644, size = body.length, type = '0', amend } = {}) {
  const header = Buffer.alloc(block);
  const octal = (value, start, width) => header.write(value.toString(8).padStart(width - 1, '0'), start);
  header.write(name);
  octal(mode, 100, 8);
  octal(size, 124, 12);
  octal(499162500, 136, 12);
  header.fill(32, 148, 156);
  header.write(type, 156);
  header.write('ustar\x0000', 257);
  amend?.(header);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  octal(checksum, 148, 7);
  header[154] = 0;
  const payload = Buffer.alloc(block);
  body.copy(payload);
  return Buffer.concat([header, payload]);
}

function tar(...members) {
  return Buffer.concat([...members, Buffer.alloc(block * 2)]);
}

function archive(t) {
  const root = mkdtempSync(join(tmpdir(), 'studio-archive-check-'));
  t.after(() => rmSync(root, { recursive: true }));
  const file = join(root, 'fixture.tgz');
  return {
    file,
    verify(bytes, files = expected) {
      writeFileSync(file, bytes);
      return verifyNpmArchive(file, files);
    },
  };
}

test('npm archive verification checks the expected ordinary ustar member and archive identity', (t) => {
  const { verify } = archive(t);
  const uncompressed = tar(member());
  const compressed = gzipSync(uncompressed);
  assert.deepEqual(verify(compressed), {
    bytes: compressed.length, inflatedBytes: uncompressed.length, sha256: sha256(compressed),
  });
});

test('npm archive verification rejects invalid gzip and tar integrity and truncation', (t) => {
  const { verify } = archive(t);
  const plain = tar(member());
  const compressed = gzipSync(plain);
  const badCrc = Buffer.from(compressed);
  badCrc[badCrc.length - 8] ^= 1;
  assert.throws(() => verify(Buffer.from('invalid gzip input')), /gzip-compressed/u);
  assert.throws(() => verify(badCrc), /Gzip checksum mismatch/u);
  assert.throws(() => verify(compressed.subarray(0, -8)));
  plain[0] ^= 1;
  assert.throws(() => verify(gzipSync(plain)), /Invalid tar header checksum/u);
  assert.throws(() => verify(gzipSync(tar(member()).subarray(0, -block))), /Truncated tar member/u);
});

test('npm archive verification rejects inventory drift and case-folded duplicate paths', (t) => {
  const { verify } = archive(t);
  const check = (...members) => verify(gzipSync(tar(...members)));
  const extra = member({ name: 'package/other.txt' });
  assert.throws(() => check(), /Unexpected archive member count/u);
  assert.throws(() => check(member(), extra), /Unexpected archive member count/u);
  assert.throws(() => check(extra), /Archive differs at example\.txt/u);
  assert.throws(() => check(member(), member({ name: 'package/Example.txt' })), /Duplicate tar member/u);
});

test('npm archive verification rejects other member types and unsupported metadata', (t) => {
  const { verify } = archive(t);
  const check = (options) => verify(gzipSync(tar(member(options))));
  assert.throws(() => check({ type: '2' }), /Only ordinary files/u);
  assert.throws(() => check({ type: 'x' }), /Only ordinary files/u);
  assert.throws(() => check({ amend: (header) => { header.write('owner', 265); } }), /Unexpected tar owner names/u);
  assert.throws(() => check({ amend: (header) => { header[500] = 1; } }), /Unexpected reserved tar header bytes/u);
});

test('npm archive verification independently compares mode, size and digest', (t) => {
  const { verify } = archive(t);
  const check = (options) => verify(gzipSync(tar(member(options))));
  assert.throws(() => check({ mode: 0o600 }), /Unsupported tar mode/u);
  assert.throws(() => check({ mode: 0o755 }), /Archive differs at example\.txt/u);
  assert.throws(() => check({ size: body.length + 1 }), /Archive differs at example\.txt/u);
  const plain = tar(member());
  plain[block] ^= 1;
  assert.throws(() => verify(gzipSync(plain)), /Archive differs at example\.txt/u);
});

test('npm archive verification enforces the existing compressed, inflated, count, path and member budgets', (t) => {
  const { file, verify } = archive(t);
  const check = (...members) => verify(gzipSync(tar(...members)));
  assert.throws(() => check(member({ size: limits.fileBytes + 1 })), /Tar member exceeds file budget/u);
  const longName = 'a'.repeat(70) + '/' + 'b'.repeat(74) + '/' + 'c'.repeat(95);
  const split = longName.lastIndexOf('/');
  assert.throws(() => check(member({
    name: longName.slice(split + 1),
    amend: (header) => { header.write('package/' + longName.slice(0, split), 345, 155); },
  })), /Nonportable package path/u);
  const members = Array.from({ length: limits.files + 1 }, (_, index) => member({ name: 'package/item-' + index }));
  assert.throws(() => check(...members), /Too many tar members/u);
  assert.throws(() => verify(gzipSync(Buffer.alloc(limits.inflatedBytes + 1))), { code: 'ERR_BUFFER_TOO_LARGE' });
  truncateSync(file, limits.archiveBytes + 1);
  assert.throws(() => verifyNpmArchive(file, expected), /Expected a bounded ordinary file/u);
});

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const limits = Object.freeze({
  archiveBytes: 8 * 1024 ** 2,
  inflatedBytes: 32 * 1024 ** 2,
  fileBytes: 4 * 1024 ** 2,
  files: 4_096,
  pathBytes: 240,
});

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function comparePath(a, b) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

export function checkPath(path) {
  const segments = path.split('/');
  const portable = segments.every((part) => /^[A-Za-z0-9_@.+ -]+$/.test(part)
    && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
  assert.ok(path.length <= limits.pathBytes && segments.length <= 18 && portable, 'Nonportable package path: ' + path);
}

export function collectFiles(root, { skip = () => false, mode } = {}) {
  const files = [];
  const paths = new Set();
  let total = 0;
  let entries = 0;
  function walk(dir, base) {
    for (const entry of readdirSync(dir)) {
      const path = base + entry;
      if (skip(path)) continue;
      checkPath(path);
      assert.ok(++entries <= limits.files * 2, 'Too many package entries');
      const lower = path.toLowerCase();
      assert.ok(!paths.has(lower), 'Duplicate portable path: ' + path);
      paths.add(lower);
      const full = join(root, path);
      const stat = lstatSync(full);
      if (stat.isDirectory()) {
        walk(full, path + '/');
      } else {
        assert.ok(stat.isFile() && stat.nlink === 1, 'Expected an ordinary file: ' + path);
        assert.ok(stat.size <= limits.fileBytes && (total += stat.size) <= limits.inflatedBytes, 'Package file budget exceeded');
        const bytes = readFileSync(full);
        assert.equal(bytes.length, stat.size, path);
        files.push({ path, mode: mode?.(path) ?? (stat.mode & 0o7777), size: bytes.length, sha256: sha256(bytes) });
      }
    }
  }
  assert.ok(lstatSync(root).isDirectory(), 'Expected an ordinary package root');
  walk(root, '');
  assert.ok(files.length <= limits.files, 'Too many package files');
  return files.sort(comparePath);
}

export function verifyPackList(report, expected, identity) {
  assert.equal(report.length, 1, 'Expected one npm pack report');
  const [pack] = report;
  assert.equal(pack.name, identity.name);
  assert.equal(pack.version, identity.version);
  assert.equal(pack.entryCount, expected.length);
  assert.equal(pack.unpackedSize, expected.reduce((sum, file) => sum + file.size, 0));
  const rows = pack.files.map(({ path, size, mode }) => ({ path, size, mode })).sort(comparePath);
  assert.equal(rows.length, expected.length, 'Unexpected npm packlist row count');
  for (const [index, { path, size, mode }] of expected.entries()) {
    assert.deepEqual(rows[index], { path, size, mode }, 'npm packlist differs at ' + path);
  }
  return pack;
}

export function verifyPackArtifact(path, report) {
  const bytes = readBoundedFile(path, limits.archiveBytes);
  assert.equal(report.size, bytes.length, 'npm pack report size differs from the archive');
  assert.equal(report.shasum, createHash('sha1').update(bytes).digest('hex'), 'npm pack report SHA-1 differs from the archive');
  assert.equal(report.integrity, 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    'npm pack report integrity differs from the archive');
}

export function readBoundedFile(path, maxBytes) {
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= maxBytes, 'Expected a bounded ordinary file');
  const bytes = readFileSync(path);
  assert.equal(bytes.length, stat.size, 'File size changed during verification');
  return bytes;
}

export function verifyDigest(path, expected) {
  assert.equal(sha256(readBoundedFile(path, limits.archiveBytes)), expected, 'SHA-256 mismatch: ' + path);
}

export function jsonBytes(value) {
  return Buffer.from(JSON.stringify(value, null, 2) + '\n');
}

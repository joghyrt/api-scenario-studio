import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectFiles, sha256, verifyDigest, verifyPackArtifact, verifyPackList } from './files.mjs';

const identity = { name: 'synthetic', version: '1.0.0' };
const contents = Buffer.from('example\n');

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-inventory-check-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
}

test('package inventory sorts actual ordinary file metadata and detects changed bytes', (t) => {
  const dir = temporary(t);
  mkdirSync(join(dir, 'nested'));
  writeFileSync(join(dir, 'nested/b.txt'), contents);
  const file = join(dir, 'a.txt');
  writeFileSync(file, contents);
  const files = collectFiles(dir);
  assert.deepEqual(files.map(({ mode, ...row }) => {
    assert.ok((mode & 0o400) !== 0, 'Expected observed file permissions');
    return row;
  }), ['a.txt', 'nested/b.txt'].map((path) => ({ path, size: contents.length, sha256: sha256(contents) })));
  verifyDigest(file, files[0].sha256);
  writeFileSync(file, 'changed\n');
  assert.throws(() => verifyDigest(file, files[0].sha256), /SHA-256 mismatch/u);
});

test('npm packlist verification checks exact identity, totals and rows', () => {
  const row = { path: 'example.txt', size: contents.length, mode: 0o644 };
  const inventory = [{ ...row, sha256: sha256(contents) }];
  const report = { ...identity, entryCount: 1, unpackedSize: contents.length, files: [row] };
  assert.strictEqual(verifyPackList([report], inventory, identity), report);
  for (const change of [{ entryCount: 2 }, { unpackedSize: 0 }, { name: 'other' }, { version: '2.0.0' }]) {
    assert.throws(() => verifyPackList([{ ...report, ...change }], inventory, identity));
  }
  for (const files of [[], [row, row]]) {
    assert.throws(() => verifyPackList([{ ...report, files }], inventory, identity), /packlist row count/u);
  }
  for (const change of [{ path: 'different.txt' }, { mode: 0o755 }, { size: 0 }]) {
    assert.throws(() => verifyPackList([{ ...report, files: [{ ...row, ...change }] }], inventory, identity),
      /npm packlist differs at example\.txt/u);
  }
});

test('npm pack integrity report matches the exact archive bytes', (t) => {
  const file = join(temporary(t), 'fixture.tgz');
  writeFileSync(file, contents);
  const report = {
    size: contents.length,
    shasum: createHash('sha1').update(contents).digest('hex'),
    integrity: 'sha512-' + createHash('sha512').update(contents).digest('base64'),
  };
  verifyPackArtifact(file, report);
  assert.throws(() => verifyPackArtifact(file, { ...report, size: 0 }), /report size/u);
  assert.throws(() => verifyPackArtifact(file, { ...report, shasum: '' }), /report SHA-1/u);
  assert.throws(() => verifyPackArtifact(file, { ...report, integrity: '' }), /report integrity/u);
});

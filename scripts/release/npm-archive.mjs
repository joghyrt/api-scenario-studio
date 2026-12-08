import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { crc32, inflateRawSync } from 'node:zlib';
import { checkPath, comparePath, limits, readBoundedFile, sha256 } from './files.mjs';

const blockSize = 512;
const zeroBlock = Buffer.alloc(blockSize);
const npmMtime = 499162500;

function octal(bytes) {
  const end = bytes.findLastIndex((byte) => byte !== 0 && byte !== 32) + 1;
  const value = bytes.subarray(0, end).toString('latin1').trimStart();
  assert.match(value, /^[0-7]+$/u, 'Unsupported tar numeric field');
  return Number.parseInt(value, 8);
}

function field(bytes) {
  const terminator = bytes.indexOf(0);
  if (terminator === -1) return bytes.toString('latin1');
  assert.ok(bytes.subarray(terminator).every((byte) => byte === 0), 'Unexpected bytes after a tar string');
  return bytes.subarray(0, terminator).toString('latin1');
}

// The reviewed npm pack output has a portable ustar header per file, followed
// by two zero blocks. This verifier never extracts or follows archive entries.
export function verifyNpmArchive(path, expected, observeHeaders) {
  const compressed = readBoundedFile(path, limits.archiveBytes);
  assert.ok(compressed.length > 18 && compressed[0] === 31 && compressed[1] === 139 && compressed[2] === 8 && compressed[3] === 0,
    'Expected a gzip-compressed npm tarball');
  const deflate = compressed.subarray(10, -8);
  const { buffer: tar, engine } = inflateRawSync(deflate, { info: true, maxOutputLength: limits.inflatedBytes });
  assert.equal(engine.bytesWritten, deflate.length, 'Unexpected bytes after the gzip stream');
  assert.equal(crc32(tar), compressed.readUInt32LE(compressed.length - 8), 'Gzip checksum mismatch');
  assert.equal(tar.length, compressed.readUInt32LE(compressed.length - 4), 'Gzip inflated size mismatch');
  const result = [];
  const headers = [];
  const names = new Set();
  let offset = 0;
  while (offset + blockSize * 2 <= tar.length) {
    const header = tar.subarray(offset, offset + blockSize);
    if (header.equals(zeroBlock)) break;
    assert.ok(result.length < limits.files, 'Too many tar members');
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    assert.equal(octal(header.subarray(148, 156)), checksum, 'Invalid tar header checksum');
    assert.equal(header.subarray(257, 265).toString('latin1'), 'ustar\x0000', 'Unsupported tar header');
    assert.ok(header.subarray(500).equals(zeroBlock.subarray(500)), 'Unexpected reserved tar header bytes');
    assert.equal(header[156], 48, 'Only ordinary files are expected in npm pack output');
    assert.equal(field(header.subarray(157, 257)), '', 'Unexpected tar link target');
    assert.ok(header.subarray(265, 329).every((byte) => byte === 0), 'Unexpected tar owner names');
    for (const [start, end] of [[108, 116], [116, 124], [329, 337], [337, 345]]) {
      assert.ok(header.subarray(start, end).every((byte) => byte === 0 || byte === 32 || byte === 48),
        'Unexpected tar ownership or device number');
    }
    assert.equal(octal(header.subarray(136, 148)), npmMtime, 'Unexpected npm tar member timestamp');
    const name = field(header.subarray(0, 100));
    const prefix = field(header.subarray(345, 500));
    const qualified = prefix ? prefix + '/' + name : name;
    assert.ok(qualified.startsWith('package/'), 'Unexpected tar member prefix');
    const relative = qualified.slice('package/'.length);
    checkPath(relative);
    const folded = relative.toLowerCase();
    assert.ok(!names.has(folded), 'Duplicate tar member: ' + relative);
    names.add(folded);
    const mode = octal(header.subarray(100, 108));
    assert.ok(mode === 0o644 || mode === 0o755, 'Unsupported tar mode');
    const size = octal(header.subarray(124, 136));
    assert.ok(size <= limits.fileBytes, 'Tar member exceeds file budget');
    const start = offset + blockSize;
    const end = start + size;
    offset = start + Math.ceil(size / blockSize) * blockSize;
    assert.ok(offset <= tar.length - blockSize * 2, 'Truncated tar member');
    assert.ok(tar.subarray(end, offset).every((byte) => byte === 0), 'Nonzero tar member padding');
    result.push({ path: relative, mode, size, sha256: sha256(tar.subarray(start, end)) });
    if (observeHeaders) headers.push({ path: relative, sha256: sha256(header) });
  }
  assert.equal(tar.length - offset, blockSize * 2, 'Unexpected tar ending or unsupported extension');
  assert.ok(tar.subarray(offset).every((byte) => byte === 0), 'Missing tar end markers');
  result.sort(comparePath);
  assert.equal(result.length, expected.length, 'Unexpected archive member count');
  for (const [index, file] of expected.entries()) {
    assert.deepEqual(result[index], file, 'Archive differs at ' + file.path);
  }
  observeHeaders?.({ gzipHeader: compressed.subarray(0, 10).toString('hex'), tarSha256: sha256(tar), headers });
  return { bytes: compressed.length, inflatedBytes: tar.length, sha256: sha256(compressed) };
}

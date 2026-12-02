import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { hashAcceptedWorkspace, hashRevisionRecords, writeFrameLength } from '../dist/revision.js';

const empty = { schemaVersion: 1, id: 'empty', name: 'Empty', services: [], scenarios: [] };
const manifest = { kind: 'manifest', path: 'studio.json', value: empty };
const emptyContent = '{\n  "id": "empty",\n  "name": "Empty",\n  "scenarios": [],\n  "schemaVersion": 1,\n  "services": []\n}\n';
const fixture = (path, text) => ({ kind: 'fixture', path, bytes: Buffer.from(text, 'utf8') });
const digest = (records) => hashRevisionRecords(records, undefined);

function referenceFrame(records) {
  const domain = Buffer.from('415049205363656e6172696f2053747564696f20776f726b7370616365207265766973696f6e00', 'hex');
  const header = Buffer.concat([domain, Buffer.from([0, 1, 0, records.length])]);
  function length(bytes) {
    const field = new DataView(new ArrayBuffer(4));
    field.setUint32(0, bytes.length);
    return new Uint8Array(field.buffer);
  }
  const encoded = records.map(([kind, path, text]) => {
    const name = Buffer.from(path, 'utf8');
    const bytes = Buffer.from(text, 'utf8');
    return Buffer.concat([Uint8Array.of(kind), length(name), name, length(bytes), bytes]);
  });
  return Buffer.concat([header, ...encoded]);
}

test('empty revision matches the independent fixed 161-byte frame', () => {
  const frame = referenceFrame([[1, 'studio.json', emptyContent]]);
  assert.equal(frame.length, 161);
  assert.equal(frame.subarray(39, 63).toString('hex'), '00010001010000000b73747564696f2e6a736f6e00000062');
  const expected = '96f815a0de537d75245372d58d4b9e81d03286dab77994c2128cbf639627ba7b';
  assert.equal(createHash('sha256').update(frame).digest('hex'), expected);
  assert.equal(digest([manifest]), expected);
});

test('mixed records use global byte order and exact framed content, including signed zero and Unicode', () => {
  const value = { ...empty, services: ['z/2.json', 'A/10.json'], scenarios: ['a/2.json'], fixtures: ['10.json', '2.json', 'Z/10.data'] };
  const records = [
    { ...manifest, value },
    { kind: 'service', path: 'z/2.json', value: { n: 0 } },
    { kind: 'service', path: 'A/10.json', value: { n: -0 } },
    { kind: 'scenario', path: 'a/2.json', value: { text: 'é🌍' } },
    fixture('Z/10.data', '"é🌍"\r\n'), fixture('2.json', '1'), fixture('10.json', '1\n'),
  ];
  const manifestContent = '{\n  "fixtures": [\n    "10.json",\n    "2.json",\n    "Z/10.data"\n  ],\n'
    + '  "id": "empty",\n  "name": "Empty",\n  "scenarios": [\n    "a/2.json"\n  ],\n  "schemaVersion": 1,\n'
    + '  "services": [\n    "z/2.json",\n    "A/10.json"\n  ]\n}\n';
  const reference = [
    [4, '10.json', '1\n'], [4, '2.json', '1'], [2, 'A/10.json', '{\n  "n": -0\n}\n'],
    [4, 'Z/10.data', '"é🌍"\r\n'], [3, 'a/2.json', '{\n  "text": "é🌍"\n}\n'],
    [1, 'studio.json', manifestContent], [2, 'z/2.json', '{\n  "n": 0\n}\n'],
  ];
  assert.deepEqual(reference.map(([, path, content]) => [Buffer.byteLength(path), Buffer.byteLength(content)]),
    [[7, 2], [6, 1], [9, 14], [9, 10], [8, 23], [11, 217], [8, 13]]);
  const frame = referenceFrame(reference);
  assert.equal(frame.length, 444);
  assert.equal(frame.subarray(39, 61).toString('hex'), '00010007040000000731302e6a736f6e00000002310a');
  const expected = 'd199307861973154b0d5de2cafe81bbcbcab51f9ffc36f123c55a7d52faafb16';
  assert.equal(createHash('sha256').update(frame).digest('hex'), expected);
  assert.equal(digest(records), expected);
  assert.equal(digest([...records].reverse()), expected);
  assert.equal(digest(records.map((record) => record.path === 'A/10.json' ? { ...record, value: { n: 0 } } : record)),
    '212404f24fdc9b9a22ef744634bf316c1cbb8698443d8aabf646747dcab70455');
});

test('length fields distinguish equal raw path and content concatenations', () => {
  for (const [path, content, expected] of [
    ['a', '12', '4587fd3219d0d2ba437ebc11467c907d6d0831fb93b506c20e2a9deebd5de9ac'],
    ['a1', '2', 'c0eb90aa8237205754930fccb79649af1a91a505711e90c7396902d6015104b8'],
  ]) {
    assert.equal(path + content, 'a12');
    const frame = referenceFrame([[4, path, content], [1, 'studio.json', emptyContent]]);
    assert.equal(frame.length, 173);
    assert.equal(createHash('sha256').update(frame).digest('hex'), expected);
    assert.equal(digest([manifest, fixture(path, content)]), expected);
  }
});

test('canonical content length counts paired and isolated surrogates as their exact UTF-8 bytes', () => {
  const content = '{\n  "u": "\\ud800é🌍\\udc00"\n}\n';
  const frame = referenceFrame([[1, 'studio.json', content]]);
  assert.equal(Buffer.byteLength(content), 32);
  assert.equal(frame.length, 95);
  const expected = 'f763349aa86312d66fec3ae2931144cf5848163dd9383993ffb8bcd4d6ad3237';
  assert.equal(createHash('sha256').update(frame).digest('hex'), expected);
  assert.equal(digest([{ ...manifest, value: { u: '\ud800é🌍\udc00' } }]), expected);
});

test('binary integer writers reject overflow, fractions and unsafe sizes without wrapping', () => {
  const fields = Buffer.alloc(6);
  writeFrameLength(fields, 0, 65_535, 2);
  writeFrameLength(fields, 2, 4_294_967_295, 4);
  assert.equal(fields.toString('hex'), 'ffffffffffff');
  assert.throws(() => writeFrameLength(fields, 0, 65_536, 2), /size invariant/);
  for (const size of [-1, 0.5, 4_294_967_296, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
    assert.throws(() => writeFrameLength(fields, 2, size, 4), /size invariant/);
  }
  writeFrameLength(fields, 0, 0, 2);
  writeFrameLength(fields, 2, 0, 4);
  assert.equal(fields.toString('hex'), '000000000000');
});

test('internal framing rejects a missing manifest, malformed records and case collisions', () => {
  assert.throws(() => digest([]), /missing its manifest/);
  assert.throws(() => digest(Array(514).fill(manifest)), /size invariant/);
  for (const record of [
    manifest, fixture('STUDIO.JSON', '0'), fixture('/escaped.json', '0'), fixture('a/../escaped.json', '0'),
    fixture('é.json', '0'), { kind: 'contract', path: 'contract.json' },
    { ...manifest, path: 'another.json' },
  ]) {
    assert.throws(() => digest([manifest, record]), /record invariant/);
  }
  assert.throws(() => digest([manifest, fixture('A.json', '0'), fixture('a.json', '0')]), /record invariant/);
});

test('private workspace records require the admitted reference association and owned fixture bytes', () => {
  const documents = {
    manifest: { ...empty, fixtures: ['fixture.json'] }, services: [], scenarios: [],
    fixtures: [{ path: 'fixture.json', value: 0 }],
  };
  assert.throws(() => hashAcceptedWorkspace(documents, new Map()), /fixture bytes are missing/);
  assert.throws(() => hashAcceptedWorkspace({ ...documents, fixtures: [] }, new Map()), /reference count changed/);
  const sources = new Map([['fixture.json', Uint8Array.of(48)], ['extra.json', Uint8Array.of(48)]]);
  assert.throws(() => hashAcceptedWorkspace(documents, sources), /Unexpected workspace revision fixture bytes/);
  assert.throws(() => hashAcceptedWorkspace({ ...documents, fixtures: [{ path: 'wrong.json', value: 0 }] }, sources),
    /reference path changed/);
});

test('canonical hashing observes bounds and checks the length of the second emission', () => {
  const over = { ...manifest, value: { text: Array(55).fill('x'.repeat(1_048_576)) } };
  assert.throws(() => digest([over]), /size invariant/);
  let visits = 0;
  // Deliberately violate internal ownership to drive the consistency guard.
  const changes = { get text() { return visits++ === 0 ? 'first pass' : 'short'; } };
  assert.throws(() => digest([{ ...manifest, value: changes }]), /emission length changed/);
  assert.equal(visits, 2);
});

test('canonical emission observes cancellation at a chunk boundary', () => {
  const controller = new AbortController();
  const value = { get text() { controller.abort(); return 'previously admitted'; } };
  assert.throws(() => hashRevisionRecords([{ ...manifest, value }], controller.signal), { status: 'aborted' });
});

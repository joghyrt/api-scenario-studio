import assert from 'node:assert/strict';
import { cp, link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { authorizeWorkspaceRoot, loadWorkspaceCandidate } from '@api-scenario-studio/storage';

const checkout = fileURLToPath(new URL('../../examples/checkout/', import.meta.url));

async function area(t) {
  const parent = await mkdtemp(join(tmpdir(), 'studio-storage-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'café root');
  await mkdir(root);
  return root;
}

function manifest(extra = {}) {
  return JSON.stringify({ schemaVersion: 1, id: 'example', name: 'Example', services: [], scenarios: [], ...extra });
}

async function fixtureRoot(t, paths) {
  const root = await area(t);
  await writeFile(join(root, 'studio.json'), manifest({ fixtures: paths }));
  return root;
}

async function candidate(root, options) {
  const authorized = await authorizeWorkspaceRoot(root, () => true);
  assert.equal(authorized.status, 'authorized', JSON.stringify(authorized));
  return loadWorkspaceCandidate(authorized.root, options);
}

function expectIssue(result, status, code, source) {
  assert.equal(result.status, status);
  const issue = result.diagnostics.at(-1);
  assert.equal(issue.diagnostic?.code ?? issue.code, code);
  if (source !== undefined) assert.deepEqual(issue.source, source);
  assert.equal('candidate' in result, false);
  return issue;
}

test('production Storage loads the five maintained checkout documents in order, including a renamed root',
  { timeout: 10000 }, async (t) => {
    const renamed = join(await area(t), 'renamed checkout');
    await cp(checkout, renamed, { recursive: true });
    // These are not sources. A reference scanner would encounter malformed or unsupported data.
    await writeFile(join(renamed, 'unreferenced.json'), '{');
    await mkdir(join(renamed, '.studio-local'));
    await writeFile(join(renamed, '.studio-local', 'state.json'), '{');
    for (const root of [checkout, renamed]) {
      const loaded = await candidate(root);
      assert.equal(loaded.status, 'candidate', JSON.stringify(loaded));
      const { manifest: parsed, services, scenarios, fixtures } = loaded.candidate;
      assert.deepEqual(services.map(({ path }) => path), parsed.services);
      assert.deepEqual(scenarios.map(({ path }) => path), parsed.scenarios);
      assert.deepEqual(fixtures.map(({ path }) => path), parsed.fixtures);
      assert.equal(parsed.id, 'checkout-demo');
      assert.deepEqual(services.map(({ value }) => value.id), ['catalog', 'payments']);
      assert.equal(scenarios[0].value.id, 'checkout-recovery');
      assert.equal(fixtures[0].value.products[0].id, 1);
      assert.equal(Object.keys(loaded.candidate).length, 4);
    }
  });

test('root authorization shows the canonical target and rejects invalid or unapproved choices', { timeout: 5000 }, async (t) => {
  const root = await area(t);
  let presented;
  const denied = await authorizeWorkspaceRoot(root, (path) => { presented = path; return false; });
  assert.equal(presented, await realpath(root));
  expectIssue(denied, 'filesystem-error', 'WORKSPACE_ROOT_NOT_AUTHORIZED', { kind: 'root' });
  const file = join(root, 'file');
  await writeFile(file, '');
  const invalidPaths = ['', file, join(root, 'missing'), '\\\\?\\C:\\device', '\\\\server\\share', 'C:relative'];
  if (process.platform === 'win32') invalidPaths.push(join(root, 'NUL.txt'));
  for (const invalid of invalidPaths) {
    const result = await authorizeWorkspaceRoot(invalid, () => assert.fail('Invalid target presented for approval'));
    expectIssue(result, 'filesystem-error', 'WORKSPACE_ROOT_INVALID', { kind: 'root' });
  }
  expectIssue(await loadWorkspaceCandidate({}), 'filesystem-error', 'WORKSPACE_ROOT_NOT_AUTHORIZED');
  const failed = await authorizeWorkspaceRoot(root, () => { throw new Error('private caller failure'); });
  expectIssue(failed, 'internal-error', 'STORAGE_INTERNAL_ERROR');
  assert.ok(!JSON.stringify(failed).includes('private caller failure'));
});

test('replacing the selected directory invalidates old authorization', { timeout: 5000 }, async (t) => {
  const root = await fixtureRoot(t, []);
  const authorized = await authorizeWorkspaceRoot(root, () => true);
  assert.equal(authorized.status, 'authorized');
  await rename(root, root + '-old');
  await mkdir(root);
  await writeFile(join(root, 'studio.json'), manifest());
  expectIssue(await loadWorkspaceCandidate(authorized.root), 'filesystem-error', 'WORKSPACE_CHANGED_DURING_LOAD');
});

test('manifest and reference errors carry slots without paths or source text', { timeout: 5000 }, async (t) => {
  const root = await area(t);
  expectIssue(await candidate(root), 'filesystem-error', 'WORKSPACE_MANIFEST_MISSING', { kind: 'manifest' });
  await writeFile(join(root, 'studio.json'), manifest({ services: ['private-missing.json'] }));
  const absent = await candidate(root);
  expectIssue(absent, 'filesystem-error', 'REFERENCE_NOT_FOUND', { kind: 'service', index: 0 });
  assert.ok(!JSON.stringify(absent).includes('private-missing'));
  for (const ref of ['../outside.json', 'C:relative', '/outside.json', 'x\\file.json', 'a/CON.json', '.studio-local/x.json']) {
    await writeFile(join(root, 'studio.json'), manifest({ fixtures: [ref] }));
    const issue = expectIssue(await candidate(root), 'invalid', 'INVALID_RELATIVE_PATH', { kind: 'manifest' });
    assert.equal(issue.diagnostic.path, '/fixtures/0');
    assert.equal(issue.diagnostic.pathExact, true);
  }
  await writeFile(join(root, 'studio.json'), manifest({ fixtures: ['STUDIO.JSON'] }));
  expectIssue(await candidate(root), 'invalid', 'PATH_OUTSIDE_WORKSPACE', { kind: 'fixture', index: 0 });
  for (const unsafe of ['__proto__', 'constructor', 'prototype']) {
    await writeFile(join(root, 'studio.json'), manifest({ fixtures: [unsafe] }));
    expectIssue(await candidate(root), 'invalid', 'UNSAFE_PROPERTY', { kind: 'fixture', index: 0 });
  }
});

test('strict encoding rejects malformed encodings and a leading BOM while preserving legal Unicode',
  { timeout: 8000 }, async (t) => {
    const root = await fixtureRoot(t, ['fixture.data']);
    const file = join(root, 'fixture.data');
    for (const bytes of [
      [0xe2, 0x82], [0xe2, 0x22, 0xac], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xff],
      [0xff, 0xfe, 0x22, 0, 0x22, 0], [0, 0, 0xfe, 0xff, 0, 0, 0, 0x22],
    ]) {
      await writeFile(file, Uint8Array.from(bytes));
      expectIssue(await candidate(root), 'invalid', 'INVALID_UTF8', { kind: 'fixture', index: 0 });
    }
    await writeFile(file, Uint8Array.of(0xef, 0xbb, 0xbf, 0x31));
    expectIssue(await candidate(root), 'invalid', 'UTF8_BOM_NOT_ALLOWED');
    await writeFile(file, Uint8Array.of(0x22, 0, 0x22, 0));
    expectIssue(await candidate(root), 'invalid', 'INVALID_JSON_SYNTAX');
    await writeFile(file, '{"schemaVersion":900,"text":"é 🦊 \uFEFF","codeUnit":"\\ud800","sign":-0}');
    const result = await candidate(root);
    assert.equal(result.status, 'candidate');
    const { value } = result.candidate.fixtures[0];
    assert.equal(value.schemaVersion, 900);
    assert.equal(value.text, 'é 🦊 \uFEFF');
    assert.equal(value.codeUnit, '\ud800');
    assert.ok(Object.is(value.sign, -0));
  });

test('actual file byte boundary admits 5 MiB and rejects one additional byte', { timeout: 10000 }, async (t) => {
  const root = await fixtureRoot(t, ['limit.json']);
  const path = join(root, 'limit.json');
  const exact = ' '.repeat(5_242_879) + '0';
  await writeFile(path, exact);
  const result = await candidate(root);
  assert.equal(result.status, 'candidate', JSON.stringify(result));
  assert.equal(result.candidate.fixtures[0].value, 0);
  await writeFile(path, exact + ' ');
  expectIssue(await candidate(root), 'invalid', 'FILE_SIZE_LIMIT_EXCEEDED');
});

test('reference plans are bounded before any listed source needs to exist', { timeout: 6000 }, async (t) => {
  const root = await area(t);
  for (const [field, size] of [['services', 129], ['scenarios', 129], ['fixtures', 257]]) {
    await writeFile(join(root, 'studio.json'), manifest({
      [field]: Array.from({ length: size }, (_, i) => field + '/' + i + '.json'),
    }));
    assert.equal(expectIssue(await candidate(root), 'invalid', 'RESOURCE_LIMIT_EXCEEDED').resource, field);
  }
});

test('confirmed newer inputs preserve exact original bytes through copy-on-access', { timeout: 8000 }, async (t) => {
  const root = await area(t);
  const input = '{\r\n "schemaVersion": 2, "services": ["../never-open.json"], "unknown": 44\r\n}\r\n';
  const studio = join(root, 'studio.json');
  await writeFile(studio, input);
  let result = await candidate(root);
  expectIssue(result, 'compatibility', 'SCHEMA_VERSION_UNSUPPORTED_NEWER', { kind: 'manifest' });
  const bytes = result.sources[0].copyOriginalBytes();
  assert.equal(Buffer.from(bytes).toString('utf8'), input);
  bytes.fill(0);
  assert.equal(Buffer.from(result.sources[0].copyOriginalBytes()).toString('utf8'), input);
  assert.equal(await readFile(studio, 'utf8'), input);

  await writeFile(studio, '{"schemaVersion":2,"\\u005f_proto__":1}');
  expectIssue(await candidate(root), 'invalid', 'UNSAFE_PROPERTY');
  await writeFile(studio, ' '.repeat(5_242_880) + '{"schemaVersion":2}');
  expectIssue(await candidate(root), 'invalid', 'FILE_SIZE_LIMIT_EXCEEDED');
  await writeFile(studio, '{"schemaVersion":2,}');
  expectIssue(await candidate(root), 'invalid', 'INVALID_JSON_SYNTAX');

  await writeFile(studio, manifest({ services: ['service.data'], scenarios: ['scenario.data'], fixtures: ['fixture.data'] }));
  await writeFile(join(root, 'service.data'), '{ "schemaVersion": 2 }');
  await writeFile(join(root, 'scenario.data'), '{ "schemaVersion": 3 }');
  await writeFile(join(root, 'fixture.data'), 'null');
  result = await candidate(root);
  assert.equal(result.status, 'compatibility');
  assert.deepEqual(result.sources.map(({ source }) => source), [{ kind: 'service', index: 0 }, { kind: 'scenario', index: 0 }]);
  assert.equal(Buffer.from(result.sources[1].copyOriginalBytes()).toString('utf8'), '{ "schemaVersion": 3 }');
  await writeFile(join(root, 'fixture.data'), '["ok",{"secret":"invalid",}]');
  const issue = expectIssue(await candidate(root), 'invalid', 'INVALID_JSON_SYNTAX', { kind: 'fixture', index: 0 });
  assert.equal(issue.diagnostic.line, 1);
  assert.ok(!JSON.stringify(issue).includes('secret'));
});

test('full validators determine document kind and retain safe nested diagnostics', { timeout: 5000 }, async (t) => {
  const root = await area(t);
  await writeFile(join(root, 'studio.json'), manifest({ scenarios: ['scenario.data'] }));
  await writeFile(join(root, 'scenario.data'), JSON.stringify({
    schemaVersion: 1,
    id: 'scenario',
    name: 'Scenario',
    steps: [{
      id: 'step', assertions: [], request: { serviceId: 'made-up', method: 'BAD METHOD', path: '/', timeoutMs: 1000 },
    }],
  }));
  const result = await candidate(root);
  const issue = expectIssue(result, 'invalid', 'INVALID_HTTP_METHOD', { kind: 'scenario', index: 0 });
  assert.equal(issue.diagnostic.path, '/steps/0/request/method');
  assert.equal(issue.diagnostic.pathExact, true);
  assert.equal(issue.documentTruncated, false);

  await writeFile(join(root, 'scenario.data'), JSON.stringify({
    schemaVersion: 1, id: 'scenario', name: 'Scenario',
    steps: Array.from({ length: 40 }, (_, index) => ({
      id: 'step-' + index, assertions: [],
      request: { serviceId: 'made-up', method: 'BAD METHOD', path: '/', timeoutMs: 1000 },
    })),
  }));
  const truncated = await candidate(root);
  const marker = expectIssue(truncated, 'invalid', 'DIAGNOSTICS_TRUNCATED');
  assert.equal(marker.documentTruncated, true);
  assert.equal(truncated.truncated, false);
  assert.equal(truncated.diagnostics.length, 32);
});

test('aggregate raw budget includes the manifest and stops before a later source', { timeout: 15000 }, async (t) => {
  const names = ['a.json', 'b.json', 'c.json', 'd.json', 'e.json', 'f.json', 'g.json', 'missing.json'];
  const root = await area(t);
  const text = manifest({ fixtures: names });
  await writeFile(join(root, 'studio.json'), text);
  const full = ' '.repeat(5_242_879) + '0';
  for (const name of names.slice(0, 6)) await writeFile(join(root, name), full);
  const remaining = 33_554_432 - Buffer.byteLength(text) - 6 * 5_242_880;
  await writeFile(join(root, 'g.json'), ' '.repeat(remaining) + '0');
  const issue = expectIssue(await candidate(root), 'invalid', 'RESOURCE_LIMIT_EXCEEDED', { kind: 'fixture', index: 6 });
  assert.equal(issue.resource, 'raw-bytes');
});

test('aggregate diagnostics keep 128 slots and stop on the 129th observed failure', { timeout: 20000 }, async (t) => {
  const paths = Array.from({ length: 130 }, (_, index) => index + '.json');
  const root = await fixtureRoot(t, paths);
  // Deliberately leave the final source missing. Traversal must stop before it is opened.
  for (const path of paths.slice(0, -1)) await writeFile(join(root, path), '{');
  const result = await candidate(root);
  expectIssue(result, 'invalid', 'DIAGNOSTICS_TRUNCATED');
  assert.equal(result.truncated, true);
  assert.equal(result.diagnostics.length, 128);
  assert.deepEqual(result.diagnostics[126].source, { kind: 'fixture', index: 126 });
});

test('cancellation before authorization and before loading returns a fixed outcome', { timeout: 5000 }, async (t) => {
  const root = await fixtureRoot(t, []);
  const signal = AbortSignal.abort('private cancellation reason');
  expectIssue(await authorizeWorkspaceRoot(root, () => assert.fail('No authorization expected'), { signal }),
    'aborted', 'WORKSPACE_LOAD_ABORTED');
  expectIssue(await candidate(root, { signal }), 'aborted', 'WORKSPACE_LOAD_ABORTED');
});

async function platformLink(t, operation) {
  try {
    await operation();
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(error.code)) throw error;
    t.skip('Link operation unavailable on this filesystem: ' + error.code);
    return false;
  }
}

test('actual file and intermediate symlinks are refused before content is read', { timeout: 10000 }, async (t) => {
  const root = await fixtureRoot(t, ['local-link.json']);
  const inside = join(root, 'ordinary.json');
  const sibling = root + '-sibling';
  await mkdir(sibling);
  const outside = join(sibling, 'outside.json');
  await writeFile(inside, '1');
  await writeFile(outside, '2');
  if (!(await platformLink(t, () => symlink(inside, join(root, 'local-link.json'), 'file')))) return;
  expectIssue(await candidate(root), 'filesystem-error', 'SYMLINK_NOT_ALLOWED');
  if (!(await platformLink(t, () => symlink(outside, join(root, 'outside-link.json'), 'file')))) return;
  await writeFile(join(root, 'studio.json'), manifest({ fixtures: ['outside-link.json'] }));
  expectIssue(await candidate(root), 'filesystem-error', 'SYMLINK_NOT_ALLOWED');
  if (!(await platformLink(t, () => symlink(sibling, join(root, 'intermediate'), 'dir')))) return;
  await writeFile(join(root, 'studio.json'), manifest({ fixtures: ['intermediate/outside.json'] }));
  expectIssue(await candidate(root), 'filesystem-error', 'SYMLINK_NOT_ALLOWED');
});

test('actual Windows junction is refused inside the root and canonical selections are authorized',
  { timeout: 5000, skip: process.platform === 'win32' ? false : 'Junctions are Windows-specific' }, async (t) => {
    const root = await fixtureRoot(t, []);
    const sibling = join(dirname(root), 'another');
    await mkdir(sibling);
    await writeFile(join(sibling, 'studio.json'), manifest());
    let displayed;
    const alias = join(root, 'junction');
    if (!(await platformLink(t, () => symlink(sibling, alias, 'junction')))) return;
    const selected = await authorizeWorkspaceRoot(alias, (path) => { displayed = path; return true; });
    assert.equal(displayed, await realpath(sibling));
    assert.equal(selected.status, 'authorized');
    assert.equal((await loadWorkspaceCandidate(selected.root)).status, 'candidate');
    await writeFile(join(root, 'studio.json'), manifest({ fixtures: ['junction/studio.json'] }));
    expectIssue(await candidate(root), 'filesystem-error', 'SYMLINK_NOT_ALLOWED');
  });

test('hard-linked files and directories used as documents are rejected', { timeout: 5000 }, async (t) => {
  const root = await fixtureRoot(t, ['subdirectory']);
  await mkdir(join(root, 'subdirectory'));
  expectIssue(await candidate(root), 'filesystem-error', 'UNSUPPORTED_FILESYSTEM_OBJECT');
  const path = join(root, 'ordinary.json');
  await writeFile(path, '{}');
  if (!(await platformLink(t, () => link(path, join(root, 'alias.json'))))) return;
  await writeFile(join(root, 'studio.json'), manifest({ fixtures: ['alias.json'] }));
  expectIssue(await candidate(root), 'filesystem-error', 'HARD_LINK_NOT_ALLOWED');
});

import assert from 'node:assert/strict';
import { lstat, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

async function allocateFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'api-scenario-studio-fs-'));
  const file = join(directory, 'fixture.json');
  t.after(async () => {
    await rm(file, { force: true });
    await rmdir(directory);
    await assert.rejects(lstat(directory), { code: 'ENOENT' });
  });
  return { directory, file };
}

test('UTF-8 JSON round-trips byte for byte in isolated directories', { timeout: 10_000 }, async (t) => {
  const first = await allocateFixture(t);
  const second = await allocateFixture(t);
  assert.notEqual(first.directory, second.directory);

  const fixture = { id: 'synthetic-order', label: 'Prüfung — 東京', accepted: true };
  const bytes = Buffer.from(`${JSON.stringify(fixture)}\n`, 'utf8');
  await writeFile(first.file, bytes, { flag: 'wx' });
  assert.deepEqual(await readdir(second.directory), []);

  await writeFile(second.file, '{"id":"other-order"}\n', { encoding: 'utf8', flag: 'wx' });
  const restored = await readFile(first.file);
  assert.deepEqual(restored, bytes);
  assert.deepEqual(JSON.parse(restored.toString('utf8')), fixture);
  assert.deepEqual(JSON.parse(await readFile(second.file, 'utf8')), { id: 'other-order' });
});

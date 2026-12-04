import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const command = fileURLToPath(new URL('./format.mjs', import.meta.url));

test('Studio format checks source without writing, fixes it once and preserves exclusions', { timeout: 30_000 }, async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'studio-format-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const jsx = 'export const title= <h1 id=\'title\'>Checkout</h1>\r\n';
  const typescript = 'export const count:number= 2\r\n';
  const javascript = 'export const mock= "Catalog"\r\n';
  const included = new Map([
    ['apps/studio/src/title.tsx', jsx],
    ['packages/control-server/src/count.ts', typescript],
    ['tests/integration/control-server-fixture.mjs', javascript],
    ['tests/e2e/studio.fixture.mjs', javascript],
  ]);
  const excluded = new Map([
    ['design/preview.js', javascript],
    ['apps/studio/dist/output.js', javascript],
    ['packages/control-server/src/generated/result.ts', typescript],
    ['apps/studio/src/result.generated.ts', typescript],
    ['apps/studio/src/result.d.ts', typescript],
    ['apps/studio/src/theme.css', 'a{color:red}\r\n'],
    ['apps/studio/package.json', '{"name":"example"}\r\n'],
    ['package-lock.json', '{"lockfileVersion":3}\r\n'],
    ['apps/studio/README.md', '# Studio  \r\n'],
    ['packages/model/src/value.ts', typescript],
  ]);
  for (const [file, contents] of [...included, ...excluded]) {
    const target = join(cwd, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  }

  const run = (...args) => {
    const result = spawnSync(process.execPath, [command, ...args], { cwd, encoding: 'utf8', timeout: 6_000 });
    assert.ifError(result.error);
    return result;
  };
  const before = run('--check');
  assert.equal(before.status, 1, before.stderr);
  assert.match(before.stderr, /@stylistic\/jsx-quotes/u);
  assert.match(before.stderr, /@stylistic\/linebreak-style/u);
  for (const [file, contents] of [...included, ...excluded]) {
    assert.equal(await readFile(join(cwd, file), 'utf8'), contents, file);
  }

  const fixed = run('--fix');
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.equal(await readFile(join(cwd, 'apps/studio/src/title.tsx'), 'utf8'), 'export const title = <h1 id="title">Checkout</h1>;\n');
  const expected = new Map();
  for (const [file, original] of included) {
    const formatted = await readFile(join(cwd, file), 'utf8');
    assert.notEqual(formatted, original, file);
    expected.set(file, formatted);
  }
  const idempotent = run('--fix');
  assert.equal(idempotent.status, 0, idempotent.stderr);
  const clean = run('--check');
  assert.equal(clean.status, 0, clean.stderr);
  for (const [file, contents] of [...expected, ...excluded]) {
    assert.equal(await readFile(join(cwd, file), 'utf8'), contents, file);
  }

  const lint = new ESLint({ cwd: join(import.meta.dirname, '..') });
  const [result] = await lint.lintText(expected.get('tests/integration/control-server-fixture.mjs'), {
    filePath: 'tests/integration/control-server-fixture.mjs',
  });
  assert.deepEqual(result.messages, []);
});

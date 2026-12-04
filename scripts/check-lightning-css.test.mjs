import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import test from 'node:test';

const preload = new URL('./deny-lightning-css.mjs', import.meta.url).href;

function run(source) {
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', source], {
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: `--import=${preload}` },
    timeout: 5_000,
  });
  assert.ifError(result.error);
  return result;
}

test('ordinary ESM and CommonJS dependencies remain usable under the loader guard', () => {
  const result = run(`
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    assert.ok(createRequire(process.cwd() + '/package.json')('fastify'));
    console.log('allowed');
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^allowed\s*$/u);
});

for (const [name, code, stage] of [
  ['ESM', "await import('lightningcss');", 'resolve'],
  ['CommonJS', "import { createRequire } from 'node:module'; createRequire(process.cwd() + '/package.json')('lightningcss');", 'resolve'],
  ['native addon', "process.dlopen({ exports: {} }, 'lightningcss.synthetic.node');", 'dlopen'],
  ['worker thread', `import { Worker } from 'node:worker_threads';
    const worker = new Worker("import('lightningcss')", { eval: true });
    worker.on('exit', code => { process.exitCode = code; });`, 'resolve'],
]) {
  test(`the loader guard aborts a Lightning CSS attempt through ${name}`, () => {
    const result = run(code);
    assert.equal(result.status, 91, result.stderr);
    assert.ok(result.stderr.includes(`[studio-lightning-css] blocked ${stage}:`), result.stderr);
  });
}

test('a Node subprocess inherits the guard from NODE_OPTIONS', () => {
  const result = run(`
    import { spawnSync } from 'node:child_process';
    const child = spawnSync(process.execPath, ['--input-type=module', '--eval', "await import('lightningcss')"], {
      stdio: 'inherit',
    });
    process.exitCode = child.status;
  `);
  assert.equal(result.status, 91, result.stderr);
  assert.match(result.stderr, /\[studio-lightning-css\] blocked resolve:/u);
});

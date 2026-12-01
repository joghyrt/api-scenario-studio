import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);
const workspace = new URL('packages/model/', root);
const packageName = '@api-scenario-studio/model';

function runConsumer(input) {
  const result = spawnSync(process.execPath, ['--input-type=module'], {
    cwd: root,
    input,
    encoding: 'utf8',
    timeout: 5_000,
    killSignal: 'SIGKILL',
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

test('an independent ESM consumer resolves the local workspace build and uses its public API', { timeout: 10_000 }, async () => {
  const expectedWorkspace = await realpath(workspace);
  const installedWorkspace = await realpath(new URL(`node_modules/${packageName}`, root));
  assert.equal(installedWorkspace, expectedWorkspace);

  const result = runConsumer(`
    import { isSupportedWorkspaceSchemaVersion, WORKSPACE_SCHEMA_VERSION } from '${packageName}';
    console.log(JSON.stringify({
      entry: import.meta.resolve('${packageName}'),
      version: WORKSPACE_SCHEMA_VERSION,
      acceptsVersion: isSupportedWorkspaceSchemaVersion(WORKSPACE_SCHEMA_VERSION),
      rejectsString: !isSupportedWorkspaceSchemaVersion(String(WORKSPACE_SCHEMA_VERSION)),
    }));
  `);
  assert.equal(result.status, 0, `Build the model first with npm run build.\n${result.stderr}`);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), {
    entry: pathToFileURL(join(expectedWorkspace, 'dist', 'index.js')).href,
    version: 1,
    acceptsVersion: true,
    rejectsString: true,
  });

  const manifest = JSON.parse(await readFile(new URL('package.json', workspace), 'utf8'));
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.deepEqual(manifest[field] ?? {}, {}, `Unexpected model runtime ${field}`);
  }
});

test('a consumer cannot import a built model module outside the public exports', { timeout: 10_000 }, async () => {
  const privateModule = 'dist/schema-version.js';
  await realpath(new URL(privateModule, workspace));
  const result = runConsumer(`import '${packageName}/${privateModule}';`);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /ERR_PACKAGE_PATH_NOT_EXPORTED/);
  assert.ok(result.stderr.includes(`./${privateModule}`), result.stderr);
});

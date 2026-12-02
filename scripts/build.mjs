import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const compiler = fileURLToPath(new URL('node_modules/typescript/bin/tsc', root));
execFileSync(process.execPath, [compiler, '-b', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });

const built = new URL('packages/validation/dist/schemas/v1/', root);
mkdirSync(built, { recursive: true });
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
for (const name of ['common', 'workspace', 'service', 'scenario']) {
  const relative = `${name}.schema.json`;
  const source = new URL(`schemas/v1/${relative}`, root);
  const target = new URL(relative, built);
  copyFileSync(source, target);
  if (sha256(source) !== sha256(target)) throw new Error(`Schema artifact hash mismatch for ${relative}.`);
}

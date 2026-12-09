import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { cp, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { startControlServer } from '@api-scenario-studio/control-server';
import type { ControlServer } from '@api-scenario-studio/control-server';
import { validateWorkspaceManifest } from '@api-scenario-studio/validation';

let control: ControlServer | undefined;
let disconnected = !process.connected;
process.once('disconnect', () => {
  disconnected = true;
  control?.close().catch(() => { process.exitCode = 1; });
});

async function prepare(kind: string, destination: string): Promise<string> {
  if (kind === 'open') return destination;
  const parent = dirname(destination);
  if (parent !== await realpath(parent)) throw new Error('Workspace parent moved.');
  const manifest = { schemaVersion: 1, id: 'workspace-' + randomUUID(), name: basename(destination).slice(0, 100),
    services: [], scenarios: [] };
  if (kind === 'create' && !validateWorkspaceManifest(manifest).ok) {
    throw new Error('Invalid workspace name.');
  }
  await mkdir(destination, { mode: 0o700 });
  if (destination !== await realpath(destination)) throw new Error('Workspace destination moved.');
  if (kind === 'create') {
    await writeFile(join(destination, 'studio.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  } else {
    const example = kind === 'checkout' ? 'checkout' : 'typed-replay';
    const source = fileURLToPath(new URL('../examples/' + example + '/', import.meta.url));
    for (const entry of await readdir(source)) {
      await cp(join(source, entry), join(destination, entry), {
        recursive: true, errorOnExist: true, force: false, mode: constants.COPYFILE_EXCL,
      });
    }
  }
  return destination;
}

async function launch() {
  const [, , kind, path] = process.argv;
  if (kind === undefined || !['open', 'create', 'checkout', 'replay'].includes(kind) || path === undefined || !isAbsolute(path)) {
    throw new Error('Invalid desktop launch.');
  }
  try {
    await prepare(kind, path);
  } catch {
    process.send?.({ type: 'prepare-failed' });
    if (process.connected) process.disconnect?.();
    return;
  }
  if (disconnected) return;
  const asset = (file: string) => readFile(new URL('./studio/' + file, import.meta.url), 'utf8');
  const [html, javascript, stylesheet, licenses] = await Promise.all([
    asset('index.html'), asset('assets/studio.js'), asset('assets/studio.css'), asset('third-party-licenses.txt'),
  ]);
  if (disconnected) return;
  control = await startControlServer(path, { html, javascript, stylesheet, licenses }, { requireCanonicalRoot: true });
  if (disconnected) {
    await control.close();
    return;
  }
  process.send?.({ type: 'ready', launchUrl: control.launchUrl, name: control.initialWorkspaceName }, (error) => {
    if (error !== null) control?.close().catch(() => { process.exitCode = 1; });
  });
}

await launch().catch(() => {
  process.exitCode = 1;
  if (process.connected) process.disconnect?.();
});

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout, clearTimeout } from 'node:timers';
import { isRecord } from './state.js';
import { text } from './text.js';

export type WorkspaceAction = 'open' | 'create' | 'checkout' | 'replay';
export interface BackendReady { launchUrl: string; origin: string; name?: string }

export function startBackend(runtime: string, backend: string, action: WorkspaceAction, path: string) {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => /^(?:SystemRoot|WINDIR|TEMP|TMP|TMPDIR)$/iu.test(name)));
  // Spawn the separate Node executable directly. Electron disables fork with its RunAsNode fuse off.
  const child = spawn(runtime, [join(backend, 'backend.mjs'), action, path], {
    cwd: backend, env,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', resolve);
    child.on('error', () => { if (child.pid === undefined) resolve(null); });
  });

  let stopping: Promise<void> | undefined;
  function stop(): Promise<void> {
    stopping ??= (async () => {
      const deadline = setTimeout(() => { child.kill('SIGKILL'); }, 5_000);
      try {
        if (child.connected) child.disconnect();
        await exited;
      } finally {
        clearTimeout(deadline);
      }
    })();
    return stopping;
  }

  const ready = new Promise<BackendReady>((resolve, reject) => {
    const timeout = setTimeout(() => fail(text.backendError), 15_000);
    function clean() {
      clearTimeout(timeout);
      child.removeListener('message', onMessage);
    }
    function fail(message: string) {
      clean();
      reject(new Error(message));
    }
    function onMessage(message: unknown) {
      if (!isRecord(message)) return;
      if (message.type === 'prepare-failed') {
        fail(text.prepareError);
      } else if (message.type === 'ready') {
        const { launchUrl, name } = message;
        if (typeof launchUrl !== 'string' || launchUrl.length > 256 ||
            !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#bootstrap=[A-Za-z0-9_-]+$/u.test(launchUrl)) {
          fail(text.backendError);
          return;
        }
        try {
          clean();
          resolve({ launchUrl, origin: new URL(launchUrl).origin,
            ...(typeof name === 'string' && name.length <= 256 ? { name } : {}) });
        } catch { fail(text.backendError); }
      }
    }
    child.on('message', onMessage);
    exited.then(() => fail(text.backendError)).catch(() => {});
    child.once('disconnect', () => fail(text.backendError));
  }).catch(async (error: unknown) => {
    await stop();
    throw error;
  });
  return { pid: child.pid, ready, exited, stop };
}

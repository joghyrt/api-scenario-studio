import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout, clearTimeout } from 'node:timers';
import { isRecord } from './state.js';
import { text } from './text.js';

export type WorkspaceAction = 'open' | 'create' | 'checkout' | 'replay';
export interface BackendReady { launchUrl: string; origin: string; name?: string }
type Exit = { code: number | null; signal: NodeJS.Signals | null } | undefined;
export type Shutdown = 'graceful' | 'forced' | 'failed' | 'not-started' | 'unresolved';

export function superviseBackend(child: ChildProcess, gracefulMs = 5_000, forcedMs = 2_000) {
  let confirmed = false;
  const exited = new Promise<Exit>((resolve) => {
    child.once('exit', (code, signal) => {
      confirmed = true;
      resolve({ code, signal });
    });
    // A spawn error without a PID confirms there is no process to reap.
    child.on('error', () => {
      if (child.pid === undefined) {
        confirmed = true;
        resolve(undefined);
      }
    });
  });

  async function wait(ms: number) {
    let timer: NodeJS.Timeout | number | undefined;
    try {
      return await Promise.race([
        exited.then((exit) => ({ exit })),
        new Promise<undefined>((resolve) => { timer = setTimeout(resolve, ms); }),
      ]);
    } finally { clearTimeout(timer); }
  }

  let stopping: Promise<Shutdown> | undefined;
  function stop(): Promise<Shutdown> {
    stopping ??= (async () => {
      try { if (child.connected) child.disconnect(); }
      catch { /* The exit event remains authoritative. */ }
      const graceful = await wait(gracefulMs);
      if (graceful !== undefined) {
        if (graceful.exit === undefined) return 'not-started';
        return graceful.exit.code === 0 && graceful.exit.signal === null ? 'graceful' : 'failed';
      }
      let signalled = false;
      try { if (!confirmed) signalled = child.kill('SIGKILL'); }
      catch { /* Still wait for authoritative exit evidence. */ }
      const forced = await wait(forcedMs);
      if (forced === undefined) return 'unresolved';
      if (forced.exit === undefined) return 'not-started';
      if (signalled && forced.exit.signal === 'SIGKILL') return 'forced';
      return forced.exit.code === 0 && forced.exit.signal === null ? 'graceful' : 'failed';
    })();
    return stopping;
  }

  return { exited, stop, get confirmed() { return confirmed; } };
}

export function startBackend(runtime: string, backend: string, action: WorkspaceAction, path: string) {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => /^(?:SystemRoot|WINDIR|TEMP|TMP|TMPDIR)$/iu.test(name)));
  // Spawn the separate Node executable directly. Electron disables fork with its RunAsNode fuse off.
  const child = spawn(runtime, [join(backend, 'backend.mjs'), action, path], {
    cwd: backend, env,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  });
  const lifecycle = superviseBackend(child);

  const ready = new Promise<BackendReady>((resolve, reject) => {
    const timeout = setTimeout(() => fail(text.backendError), 15_000);
    function clean() {
      clearTimeout(timeout);
      child.removeListener('message', onMessage);
      child.removeListener('disconnect', onDisconnect);
    }
    function fail(message: string) {
      clean();
      reject(new Error(message));
    }
    function onDisconnect() { fail(text.backendError); }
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
    lifecycle.exited.then(onDisconnect).catch(() => {});
    child.once('disconnect', onDisconnect);
  });
  return { pid: child.pid, ready, exited: lifecycle.exited, stop: lifecycle.stop,
    hasExited: () => lifecycle.confirmed };
}

type Backend = ReturnType<typeof startBackend>;

export function ownBackends(start: typeof startBackend) {
  const owned = new Set<Backend>();
  let closing = false;
  return {
    start(...args: Parameters<typeof startBackend>) {
      if (closing) throw new Error(text.backendError);
      const child = start(...args);
      owned.add(child);
      child.exited.then(() => { owned.delete(child); }).catch(() => {});
      return child;
    },
    async stopAll() {
      closing = true;
      return Promise.all([...owned].map((child) => child.stop()));
    },
  };
}

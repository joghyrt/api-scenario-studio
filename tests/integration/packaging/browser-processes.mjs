import assert from 'node:assert/strict';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { run } from '../../../scripts/release/process.mjs';

function hostProcesses(ids) {
  const windows = process.platform === 'win32';
  const list = [...ids].join(',');
  if (!list) return new Map();
  let output;
  try {
    output = windows
      ? run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Get-Process -Id ' + list + ' -ErrorAction SilentlyContinue | ForEach-Object { "{0} {1}" -f $_.Id, $_.WorkingSet64 }; exit 0'],
      { timeout: 5_000 })
      : run('ps', ['-o', 'pid=', '-o', 'rss=', '-o', 'stat=', '-p', list], { timeout: 5_000 });
  } catch (error) {
    // ps reports exit 1 without output when every requested PID has exited.
    if (!windows && error.status === 1 && !error.stdout.trim() && !error.stderr.trim()) return new Map();
    throw error;
  }
  const processes = new Map();
  for (const line of output.split(/\r?\n/u).filter(Boolean)) {
    const [pid, size, state] = line.trim().split(/\s+/u);
    const id = Number(pid);
    const bytes = Number(size) * (windows ? 1 : 1024);
    assert.ok(ids.has(id) && !processes.has(id) && Number.isSafeInteger(bytes) && bytes >= 0);
    processes.set(id, { bytes, exited: state?.startsWith('Z') ?? false });
  }
  return processes;
}

export async function assertProcessesExited(ids) {
  const windows = process.platform === 'win32';
  const end = performance.now() + 5_000;
  do {
    const exited = windows ? [...ids].every((id) => {
      try {
        process.kill(id, 0);
        return false;
      } catch (error) {
        if (error.code === 'ESRCH') return true;
        throw error;
      }
    }) : [...hostProcesses(ids).values()].every(({ exited }) => exited);
    if (exited) return;
    await delay(50);
  } while (performance.now() < end);
  assert.fail('Expected every observed owned process to exit');
}

export function trackBrowser(browser) {
  const seen = new Set();
  let closing;
  async function observe() {
    const client = await browser.newBrowserCDPSession();
    try {
      async function identities() {
        const { processInfo } = await client.send('SystemInfo.getProcessInfo');
        const ids = new Set(processInfo.map(({ id }) => id));
        assert.ok(processInfo.some(({ type }) => type === 'browser'));
        for (const id of ids) {
          assert.ok(Number.isSafeInteger(id) && id > 0);
          seen.add(id);
        }
        return ids;
      }

      const expected = await identities();
      const host = hostProcesses(expected);
      const after = await identities();
      const matched = [...expected].filter((id) => (host.get(id)?.bytes ?? 0) > 0 && !host.get(id).exited);
      const missing = [...expected].filter((id) => !matched.includes(id));
      const departed = missing.filter((id) => !after.has(id)).length;
      const newAfterQuery = [...after].filter((id) => !expected.has(id)).length;
      return {
        status: missing.length === 0 && newAfterQuery === 0 ? 'complete' : 'incomplete',
        expected: expected.size, matched: matched.length,
        departed, missingStillReported: missing.length - departed, newAfterQuery,
        sampledSumBytes: matched.length ? matched.reduce((sum, id) => sum + host.get(id).bytes, 0) : null,
      };
    } finally {
      await client.detach();
    }
  }

  return {
    async observe() {
      try { return await observe(); }
      catch { return { status: 'unavailable' }; }
    },
    close() {
      return closing ??= (async () => {
        await this.observe();
        const start = performance.now();
        await browser.close();
        const browserShutdownMs = performance.now() - start;
        assert.ok(!browser.isConnected());
        await assertProcessesExited(seen);
        return { browserDisconnected: true, browserShutdownMs, browserProcessesVerifiedExited: seen.size,
          browserProcessCleanup: seen.size ? 'observed identities exited' : 'identities unavailable' };
      })();
    },
  };
}

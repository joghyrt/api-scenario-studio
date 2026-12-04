import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

const directory = await mkdtemp(join(tmpdir(), 'studio-loader-'));
const report = join(directory, 'attempts.log');
const preload = new URL('./deny-lightning-css.mjs', import.meta.url).href;
try {
  const child = spawn(process.execPath, process.argv.slice(2), {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_OPTIONS: [`--import=${preload}`, process.env.NODE_OPTIONS].filter(Boolean).join(' '),
      STUDIO_LIGHTNING_CSS_REPORT: report,
    },
  });
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  const attempts = await readFile(report, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  if (attempts) throw new Error('The Lightning CSS loader guard recorded an attempt.');
  process.exitCode = status ?? 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}

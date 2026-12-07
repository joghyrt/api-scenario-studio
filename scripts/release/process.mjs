import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';

export const processLimits = Object.freeze({ installMs: 60_000, buildMs: 120_000, nodeHeapMiB: 384, outputBytes: 4 * 1024 ** 2 });

export function npmCliPath() {
  const cli = process.env.npm_execpath;
  assert.ok(cli && isAbsolute(cli), 'Run packaging through the root npm script with the pinned npm CLI');
  return cli;
}

export function isolatedEnvironment(directory, registry) {
  mkdirSync(directory);
  const npmrc = join(directory, 'npmrc');
  const global = join(directory, 'global-npmrc');
  const cache = join(directory, 'cache');
  const temp = join(directory, 'tmp');
  mkdirSync(cache);
  mkdirSync(temp);
  writeFileSync(npmrc, '', { flag: 'wx' });
  writeFileSync(global, '', { flag: 'wx' });
  const env = {
    PATH: [dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
    TEMP: temp, TMP: temp, TMPDIR: temp,
    npm_config_userconfig: npmrc, npm_config_globalconfig: global, npm_config_cache: cache,
    npm_config_registry: registry, npm_config_engine_strict: 'true', npm_config_update_notifier: 'false',
    npm_config_fetch_retries: '0',
  };
  if (process.platform === 'win32') {
    for (const key of ['SystemRoot', 'SystemDrive', 'WINDIR', 'ComSpec', 'PATHEXT']) {
      if (process.env[key] !== undefined) env[key] = process.env[key];
    }
  }
  return { env, cache };
}

export function run(command, args, { cwd, env, timeout = processLimits.installMs } = {}) {
  return execFileSync(command, args, {
    cwd, env, timeout, killSignal: 'SIGKILL', maxBuffer: processLimits.outputBytes, encoding: 'utf8', windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function npmArgs(args, nodeOptions) {
  return ['--max-old-space-size=' + processLimits.nodeHeapMiB, ...nodeOptions, '--', npmCliPath(), ...args];
}

export function runNpm(args, { nodeOptions = [], ...options } = {}) {
  return run(process.execPath, npmArgs(args, nodeOptions), options);
}

export function spawnNpm(args, { nodeOptions = [], ...options }) {
  return spawn(process.execPath, npmArgs(args, nodeOptions), { ...options, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

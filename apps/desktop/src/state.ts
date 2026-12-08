import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';

export type Theme = 'system' | 'light' | 'dark';
export interface Bounds { x: number; y: number; width: number; height: number }
export interface Recent { path: string; name: string }
export interface DesktopState {
  theme: Theme;
  recent: Recent[];
  bounds?: Bounds;
  maximized: boolean;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

export function isTheme(value: unknown): value is Theme {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= 32_768;
}

export function readState(file: string): DesktopState {
  const defaults: DesktopState = { recent: [], theme: 'system', maximized: false };
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isRecord(value) || value.version !== 1) return defaults;
    const { bounds, theme, recent } = value;
    if (isTheme(theme)) defaults.theme = theme;
    if (isRecord(bounds)) {
      const { x, y, width, height } = bounds;
      if (isInteger(x) && isInteger(y) && isInteger(width) && isInteger(height) && width >= 600 && height >= 420) {
        defaults.bounds = { x, y, width, height };
      }
    }
    if (Array.isArray(recent)) {
      defaults.recent = recent.filter((entry: unknown): entry is Recent =>
        isRecord(entry) && typeof entry.path === 'string' && isAbsolute(entry.path) && !entry.path.includes('\0') &&
        typeof entry.name === 'string' && entry.name.length > 0 && entry.name.length <= 256).slice(0, 8);
    }
    defaults.maximized = value.maximized === true;
  } catch {
    // Missing or damaged settings use the defaults.
  }
  return defaults;
}

export function saveState(file: string, state: DesktopState): void {
  const temporary = file + '.' + randomUUID() + '.tmp';
  writeFileSync(temporary, JSON.stringify({ version: 1, ...state }) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(temporary, file);
}

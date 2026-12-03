import assert from 'node:assert/strict';
import { lstat, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { platform } from 'node:process';
import { createWriterMarker } from '../../packages/storage/dist/fs/writer-marker.js';

export const localState = '.studio-local';
export const markerName = 'writer-v1.lock';

export async function controlledMarker(root, overrides = {}) {
  const parent = join(root, localState);
  const marker = join(parent, markerName);
  const admitted = await lstat(parent, { bigint: true });
  const calls = { opens: 0, unlinks: 0 };
  const acquire = createWriterMarker({
    qualify(path, identity) {
      if (path !== parent || !identity.isDirectory() || identity.dev !== admitted.dev || identity.ino !== admitted.ino
        || (platform !== 'win32' && (identity.mode & 0o777n) !== 0o700n)) return undefined;
      return {
        directorySync: overrides.directorySync ?? (platform === 'win32' ? 'unavailable' : 'supported'),
        verifyMarker(file) {
          return file.dev === admitted.dev && file.uid === admitted.uid && file.gid === admitted.gid
            && (platform === 'win32' || (file.mode & 0o777n) === 0o600n);
        },
      };
    },
    async openMarker(path, flags, mode) {
      assert.equal(path, marker);
      assert.equal(flags, 'wx+');
      assert.equal(mode, 0o600);
      calls.opens += 1;
      return (overrides.openMarker ?? open)(path, flags, mode);
    },
    openParent: overrides.openParent ?? open,
    async unlinkMarker(path) {
      assert.equal(path, marker);
      calls.unlinks += 1;
      await (overrides.unlinkMarker ?? unlink)(path);
    },
  });
  return { acquire, calls, parent, marker };
}

import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authorizeWorkspaceRoot } from '@api-scenario-studio/storage';
import { checkPlan, LoadBudget } from '../dist/budget.js';
import { manifestSource } from '../dist/diagnostics.js';
import { documentOpenFlags, readConfinedFile } from '../dist/fs/confined.js';
import { errorCode } from '../dist/fs/identity.js';
import { readSourceBytes } from '../dist/fs/reader.js';
import { requireAnchor, withinRoot } from '../dist/fs/root.js';
import { readCandidate } from '../dist/load.js';

function hasCode(code, resource) {
  return (error) => {
    assert.equal(error.diagnostic.code, code);
    assert.equal(error.diagnostic.resource, resource);
    return true;
  };
}

function memoryHandle(data, step = Infinity, onRead = () => {}) {
  const calls = [];
  return {
    calls,
    async read(buffer, offset, length, position) {
      calls.push({ position, length });
      onRead();
      const chunk = data.subarray(position, position + Math.min(step, length));
      buffer.set(chunk, offset);
      return { bytesRead: chunk.length, buffer };
    },
  };
}

test('I/O diagnostics accept own string codes through exactly 32 characters', { timeout: 5000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-io-code-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await assert.rejects(lstat(join(directory, 'missing')), (error) => {
    assert.equal(errorCode(error), 'ENOENT');
    return true;
  });
  const boundary = 'E' + 'A1'.repeat(15) + '0';
  for (const code of ['E0', 'EIO', boundary]) {
    const error = Object.defineProperty(new Error(), 'code', { value: code });
    assert.equal(errorCode(error), code);
  }
  for (const code of ['', 'E', 'Eio', 'E_IO', 'EIO\n', boundary + '0']) {
    assert.equal(errorCode(Object.assign(new Error(), { code })), undefined);
  }
});

test('I/O diagnostics ignore unsupported properties without invoking getters or conversion', () => {
  let observed = 0;
  const accessor = Object.defineProperty(new Error(), 'code', { get() { observed += 1; return 'EIO'; } });
  const inherited = Object.create(Object.assign(new Error(), { code: 'EIO' }));
  const unavailable = new Proxy(new Error(), { getOwnPropertyDescriptor() { throw new Error('unavailable'); } });
  const objectCode = { [Symbol.toPrimitive]() { observed += 1; return 'EIO'; } };
  for (const error of [null, 'EIO', { code: 'EIO' }, new Error(), accessor, inherited, unavailable]) {
    assert.equal(errorCode(error), undefined);
  }
  for (const code of [undefined, null, 123, Symbol('EIO'), objectCode]) {
    assert.equal(errorCode(Object.assign(new Error(), { code })), undefined);
  }
  assert.equal(observed, 0);
});

test('the text reader handles short positioned reads, empty files and EOF', async () => {
  const data = Uint8Array.of(1, 2, 3, 4, 5);
  const handle = memoryHandle(data, 2);
  const budget = new LoadBudget();
  assert.deepEqual(await readSourceBytes(handle, 5n, manifestSource, budget), data);
  assert.deepEqual(handle.calls, [
    { position: 0, length: 5 }, { position: 2, length: 3 },
    { position: 4, length: 1 }, { position: 5, length: 1 },
  ]);
  assert.equal(budget.rawRemaining, 33_554_427);
  assert.deepEqual(await readSourceBytes(memoryHandle(new Uint8Array()), 0n, manifestSource, budget), new Uint8Array());
});

test('one additional byte is the only file or aggregate overflow probe', { timeout: 5000 }, async () => {
  const limit = 5_242_880;
  const accepted = memoryHandle(new Uint8Array(limit));
  assert.equal((await readSourceBytes(accepted, BigInt(limit), manifestSource, new LoadBudget())).length, limit);
  assert.deepEqual(accepted.calls.at(-1), { position: limit, length: 1 });
  const overflowing = memoryHandle(new Uint8Array(limit + 2));
  await assert.rejects(readSourceBytes(overflowing, BigInt(limit), manifestSource, new LoadBudget()),
    hasCode('FILE_SIZE_LIMIT_EXCEEDED'));
  assert.deepEqual(overflowing.calls.at(-1), { position: limit, length: 1 });

  const budget = new LoadBudget();
  budget.readBytes(33_554_427, manifestSource);
  const data = Uint8Array.of(1, 2, 3, 4, 5);
  assert.deepEqual(await readSourceBytes(memoryHandle(data), 5n, manifestSource, budget), data);
  const extra = memoryHandle(Uint8Array.of(1));
  await assert.rejects(readSourceBytes(extra, 0n, manifestSource, budget), hasCode('RESOURCE_LIMIT_EXCEEDED', 'raw-bytes'));
  assert.deepEqual(extra.calls, [{ position: 0, length: 1 }]);
  const unopened = memoryHandle(data);
  await assert.rejects(readSourceBytes(unopened, 1n, manifestSource, newBudgetNearLimit()),
    hasCode('RESOURCE_LIMIT_EXCEEDED', 'raw-bytes'));
  assert.equal(unopened.calls.length, 0);
});

function newBudgetNearLimit() {
  const budget = new LoadBudget();
  budget.readBytes(33_554_432, manifestSource);
  return budget;
}

test('the reader detects changed length and observes cancellation between chunks', async () => {
  for (const [data, size] of [[Uint8Array.of(1), 2n], [Uint8Array.of(1, 2), 1n]]) {
    await assert.rejects(readSourceBytes(memoryHandle(data), size, manifestSource, new LoadBudget()),
      hasCode('FILE_CHANGED_DURING_READ'));
  }
  const controller = new AbortController();
  const handle = memoryHandle(new Uint8Array(70_000), Infinity, () => controller.abort('private reason'));
  await assert.rejects(readSourceBytes(handle, 70_000n, manifestSource, new LoadBudget(), controller.signal),
    hasCode('WORKSPACE_LOAD_ABORTED'));
  assert.equal(handle.calls.length, 1);
});

test('workspace budget admits inclusive reference, compact byte, value and path-work boundaries', () => {
  checkPlan({ services: Array(128), scenarios: Array(128), fixtures: Array(256) });
  for (const [plan, resource] of [
    [{ services: Array(129), scenarios: [] }, 'services'],
    [{ services: [], scenarios: Array(129) }, 'scenarios'],
    [{ services: [], scenarios: [], fixtures: Array(257) }, 'fixtures'],
    [{ services: Array(129), scenarios: Array(128), fixtures: Array(256) }, 'references'],
  ]) assert.throws(() => checkPlan(plan), hasCode('RESOURCE_LIMIT_EXCEEDED', resource));

  const valueBudget = new LoadBudget();
  const many = Array(199_999).fill(0);
  for (let index = 0; index < 5; index += 1) valueBudget.admitJson(many, 200_000, manifestSource);
  // One root per document makes the value ceiling tighter than the equal edge ceiling.
  assert.throws(() => valueBudget.admitJson(null, 1, manifestSource), hasCode('RESOURCE_LIMIT_EXCEEDED', 'values'));

  const compactBudget = new LoadBudget();
  const piece = 'a'.repeat(1_048_573);
  const near = Array(4).fill(piece); // 4 MiB plus one bracket byte.
  const final = [piece, piece, piece, 'a'.repeat(1_048_565)];
  for (let index = 0; index < 7; index += 1) compactBudget.admitJson(near, 5, manifestSource);
  compactBudget.admitJson(final, 5, manifestSource);
  assert.throws(() => compactBudget.admitJson(0, 1, manifestSource),
    hasCode('RESOURCE_LIMIT_EXCEEDED', 'compact-bytes'));

  const work = new LoadBudget();
  for (let index = 0; index < 8192; index += 1) work.inspectComponent(manifestSource);
  assert.throws(() => work.inspectComponent(manifestSource), hasCode('RESOURCE_LIMIT_EXCEEDED', 'path-components'));
});

test('host path containment rejects a prefix sibling and the root itself', () => {
  const root = join(tmpdir(), 'storage-root');
  assert.ok(withinRoot(root, join(root, 'file')));
  assert.equal(withinRoot(root, root + '-sibling'), false);
  assert.equal(withinRoot(root, root), false);
});

async function readerFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-reader-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'studio.json');
  await writeFile(file, '{}');
  const authorized = await authorizeWorkspaceRoot(dir, () => true);
  assert.equal(authorized.status, 'authorized');
  const root = requireAnchor(authorized.root);
  const before = await lstat(await realpath(file), { bigint: true });
  const context = { budget: new LoadBudget(), identities: new Set(), signal: undefined };
  return { root, before, context };
}

test('descriptor policy verifies supported flags, reliable identity and type before reading', { timeout: 5000 }, async (t) => {
  const { root, before, context } = await readerFixture(t);
  for (const [changed, code] of [
    [Object.assign(Object.create(before), { ino: before.ino + 1n }), 'FILE_IDENTITY_MISMATCH'],
    [Object.assign(Object.create(before), { ino: 0n }), 'UNSUPPORTED_FILESYSTEM_OBJECT'],
    [Object.assign(Object.create(before), { dev: before.dev + 1n }), 'UNSUPPORTED_FILESYSTEM_OBJECT'],
    [Object.assign(Object.create(before), { isFile: () => false }), 'UNSUPPORTED_FILESYSTEM_OBJECT'],
  ]) {
    let closed = 0;
    await assert.rejects(readConfinedFile(root, 'studio.json', manifestSource, context, async (_path, flags) => {
      assert.equal(flags, documentOpenFlags);
      assert.equal(flags, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0));
      return {
        stat: async () => changed,
        read: async () => assert.fail('Descriptor must be verified before reading'),
        close: async () => { closed += 1; },
      };
    }), hasCode(code));
    assert.equal(closed, 1);
  }
});

test('post-read metadata changes and I/O errors close the single handle', { timeout: 5000 }, async (t) => {
  const { root, context } = await readerFixture(t);
  for (const fails of [false, true]) {
    let opened = 0;
    let closed = 0;
    await assert.rejects(readConfinedFile(root, 'studio.json', manifestSource, context, async (path, flags) => {
      opened += 1;
      const handle = await open(path, flags);
      let samples = 0;
      return {
        async stat(options) {
          samples += 1;
          const metadata = await handle.stat(options);
          if (samples > 1) metadata.mtimeNs += 1n;
          return metadata;
        },
        async read(...args) {
          if (fails) throw Object.assign(new Error('private pathname'), { code: 'EIO' });
          return handle.read(...args);
        },
        async close() {
          closed += 1;
          await handle.close();
        },
      };
    }), hasCode(fails ? 'FILE_READ_FAILED' : 'FILE_CHANGED_DURING_READ'));
    assert.equal(opened, 1);
    assert.equal(closed, 1);
  }
});

test('cancellation after a handle is acquired still closes it before returning', { timeout: 5000 }, async (t) => {
  const { root, context } = await readerFixture(t);
  const controller = new AbortController();
  context.signal = controller.signal;
  let closed = false;
  await assert.rejects(readConfinedFile(root, 'studio.json', manifestSource, context, async (path, flags) => {
    const handle = await open(path, flags);
    controller.abort();
    return {
      stat: async () => assert.fail('Cancelled before descriptor inspection'),
      read: async () => assert.fail('Cancelled before read'),
      async close() {
        await handle.close();
        closed = true;
      },
    };
  }), hasCode('WORKSPACE_LOAD_ABORTED'));
  assert.equal(closed, true);
});

test('real file identities cannot be admitted twice by the same load', { timeout: 5000 }, async (t) => {
  const { root, context } = await readerFixture(t);
  await readConfinedFile(root, 'studio.json', manifestSource, context);
  await assert.rejects(readConfinedFile(root, 'studio.json', { kind: 'fixture', index: 0 }, context, async () =>
    assert.fail('Repeated identity should be rejected before open')),
  hasCode('DUPLICATE_FILE_IDENTITY'));
});

test('an observed containing directory replacement prevents a read', { timeout: 5000 }, async (t) => {
  const { root, context } = await readerFixture(t);
  const parent = join(root.canonical, 'section');
  await mkdir(parent);
  const path = join(parent, 'data.json');
  await writeFile(path, '1');
  const original = await lstat(path, { bigint: true });
  let closed = false;
  await assert.rejects(readConfinedFile(root, 'section/data.json', { kind: 'fixture', index: 0 }, context, async () => {
    // Model an observed ordinary directory replacement without reading the replacement.
    await rename(parent, parent + '-old');
    await mkdir(parent);
    await writeFile(path, '2');
    return {
      stat: async () => original,
      read: async () => assert.fail('Changed ancestors must prevent reading'),
      close: async () => { closed = true; },
    };
  }), hasCode('FILE_CHANGED_DURING_READ'));
  assert.equal(closed, true);
});

test('orchestration reads sequentially and stops before another document after cancellation', { timeout: 5000 }, async (t) => {
  const { root } = await readerFixture(t);
  const authorized = await authorizeWorkspaceRoot(root.canonical, () => true);
  await writeFile(join(root.canonical, 'studio.json'), JSON.stringify({
    schemaVersion: 1, id: 'example', name: 'Example', services: [], scenarios: [], fixtures: ['a.json', 'b.json'],
  }));
  await writeFile(join(root.canonical, 'a.json'), '1');
  await writeFile(join(root.canonical, 'b.json'), '2');
  for (const cancel of [false, true]) {
    const controller = new AbortController();
    const visited = [];
    let active = 0;
    const result = await readCandidate(authorized.root, { signal: controller.signal }, async (...args) => {
      assert.equal(active, 0);
      active += 1;
      const source = args[2];
      visited.push(source.kind === 'manifest' ? 'manifest' : source.index);
      const bytes = await readConfinedFile(...args);
      active -= 1;
      if (cancel && source.kind === 'fixture') controller.abort();
      return bytes;
    });
    assert.equal(result.status, cancel ? 'aborted' : 'candidate');
    assert.deepEqual(visited, cancel ? ['manifest', 0] : ['manifest', 0, 1]);
  }
});

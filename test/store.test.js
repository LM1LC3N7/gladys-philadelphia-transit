// The /data file: absent, unreadable (EACCES, EIO, a directory, truncated
// JSON, too large) never read as empty; saves in order through a rename.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_STATE_BYTES, createFileStore } from '../src/store.js';

async function dir(t) {
  const path = await mkdtemp(join(tmpdir(), 'pt-store-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

const real = {
  readFileSync: fs.readFileSync,
  statSync: fs.statSync,
  rename: fsp.rename,
  writeFile: fsp.writeFile,
};
const failing = (code, where) => ({
  ...real,
  [where]: () => {
    throw Object.assign(new Error(code), { code });
  },
});

test('absent, then saved and read back', async (t) => {
  const file = join(await dir(t), 'state.json');
  const store = createFileStore(file);
  assert.deepEqual(store.load(), { status: 'absent', data: {} });
  await Promise.all([store.save({ n: 1 }), store.save({ n: 2 })]);
  assert.deepEqual(store.load(), { status: 'ok', data: { n: 2 } });
  assert.equal(JSON.parse(await readFile(file, 'utf8')).n, 2);
});

test('EACCES and EIO, injected without chmod, are unreadable, not empty', async (t) => {
  const file = join(await dir(t), 'state.json');
  await writeFile(file, '{"n":1}');
  for (const code of ['EACCES', 'EIO']) {
    for (const where of ['statSync', 'readFileSync']) {
      assert.equal(
        createFileStore(file, failing(code, where)).load().status,
        'unreadable',
        `${code} ${where}`,
      );
    }
  }
});

test('a directory, truncated JSON, an array, more than 1 MB: unreadable', async (t) => {
  const base = await dir(t);
  const directory = join(base, 'dir.json');
  await mkdir(directory);
  assert.equal(createFileStore(directory).load().status, 'unreadable');
  for (const [name, content] of [
    ['truncated.json', '{"salt":"ab'],
    ['array.json', '[1]'],
    ['big.json', `{"x":"${'a'.repeat(MAX_STATE_BYTES)}"}`],
  ]) {
    const file = join(base, name);
    await writeFile(file, content);
    assert.equal(createFileStore(file).load().status, 'unreadable', name);
  }
});

test('a save that fails rejects (the app says so), the next one goes through', async (t) => {
  const file = join(await dir(t), 'state.json');
  let fail = true;
  const store = createFileStore(file, {
    ...real,
    writeFile: (...args) =>
      fail
        ? Promise.reject(Object.assign(new Error('x'), { code: 'ENOSPC' }))
        : fsp.writeFile(...args),
  });
  await assert.rejects(store.save({ n: 1 }), { code: 'ENOSPC' });
  fail = false;
  await store.save({ n: 2 });
  assert.deepEqual(store.load().data, { n: 2 });
});

test(
  'a file without read permission (skipped as root)',
  { skip: process.getuid?.() === 0 },
  async (t) => {
    const file = join(await dir(t), 'state.json');
    await writeFile(file, '{"n":1}');
    await chmod(file, 0o000);
    t.after(() => chmod(file, 0o600).catch(() => {}));
    assert.equal(createFileStore(file).load().status, 'unreadable');
  },
);

// -----------------------------------------------------------------------------
// The state kept in /data (the only writable place of the container): the
// time of the last read attempt (a restart never reads sooner than the
// interval), the pauses SEPTA asked for, and per watch the ids of the alerts already seen (the scene trigger fires for new ones only)
// with a salted fingerprint of the watch. A small JSON file (1 MB at most)
// written through a temporary file and a rename, one save after the other.
// Read synchronously at start: /data is a plain volume of the container.
//
// A file that exists but cannot be read is not an empty one: it is never
// overwritten (the app runs from memory and says so in its status).
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { STATE_FILE } from './constants.js';

export const MAX_STATE_BYTES = 1024 * 1024;

/** `fs`: the file functions (tests inject failures without chmod). */
export function createFileStore(
  file = STATE_FILE,
  fs = { readFileSync, statSync, rename, writeFile },
) {
  const { readFileSync: readSync, statSync: stat, rename: move, writeFile: writeTmp } = fs;
  let queue = Promise.resolve();
  const write = async (data) => {
    const tmp = `${file}.tmp`;
    await writeTmp(tmp, JSON.stringify(data), 'utf8');
    await move(tmp, file);
  };
  return {
    /** `{ status: 'ok' | 'absent' | 'unreadable', data }`. */
    load() {
      let size;
      try {
        const info = stat(file);
        // A directory or anything but a file is not a state file.
        if (!info.isFile()) return { status: 'unreadable', data: {} };
        size = info.size;
      } catch (err) {
        return err?.code === 'ENOENT'
          ? { status: 'absent', data: {} }
          : { status: 'unreadable', data: {} };
      }
      try {
        if (size > MAX_STATE_BYTES) return { status: 'unreadable', data: {} };
        const data = JSON.parse(readSync(file, 'utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          return { status: 'unreadable', data: {} };
        }
        return { status: 'ok', data };
      } catch {
        return { status: 'unreadable', data: {} };
      }
    },
    save(data) {
      const snapshot = JSON.parse(JSON.stringify(data));
      const job = queue.then(
        () => write(snapshot),
        () => write(snapshot),
      );
      queue = job.catch(() => {});
      return job;
    },
  };
}

/** The same in memory (tests): `status` forces what `load` says. */
export function createMemoryStore(initial, { status } = {}) {
  let data = initial === undefined ? undefined : structuredClone(initial);
  return {
    saves: 0,
    load() {
      if (status) return { status, data: {} };
      return data === undefined
        ? { status: 'absent', data: {} }
        : { status: 'ok', data: structuredClone(data) };
    },
    async save(next) {
      this.saves += 1;
      if (this.failSave) throw new Error('disk full');
      if (this.hold) await this.hold;
      data = structuredClone(next);
    },
    get data() {
      return data;
    },
  };
}

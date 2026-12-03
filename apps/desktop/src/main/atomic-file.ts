/**
 * The low-level file steps every settings file uses: reading JSON text (BOM-safe), atomic and
 * flushed writes (temp file, flush, rename with a retry while Windows reports the file busy,
 * folder sync; through a symlink to its target unless asked not to), a synchronous write for
 * the moment the session ends, and copies that never overwrite an earlier one. No knowledge of
 * what the files hold.
 */
import { randomBytes } from "node:crypto";
import { readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/**
 * The one seam for the app's file work: the settings stores, the migration and the project
 * writer all go through it, so a test can fail any step (`writeFile`, `rename`, ...) and the
 * slow-disk mode (`slowIo`) delays every one. Other reads go to `node:fs`.
 */
export interface FileIo {
  rename(from: string, to: string): Promise<void>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  /** Reads one of the files `readJsonFile` loads (a test can refuse it for a while). */
  readFile(path: string): Promise<Buffer>;
  /** Deletes a file (none there is fine): a pending file once its changes are saved. */
  rm(path: string): Promise<void>;
  /** The real path of a file, a symlink followed (rejects when there is none). */
  realpath(path: string): Promise<string>;
  /** The mode of a file (rejects when there is none). */
  stat(path: string): Promise<{ mode: number }>;
  /** Rejects unless the file allows `mode` (`fs.constants.W_OK`, ...). */
  access(path: string, mode: number): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
}

/** Writes `data` and flushes it to the disk, so a power cut after the rename can't leave an empty file. */
async function durableWrite(path: string, data: string | Uint8Array): Promise<void> {
  const fh = await fsp.open(path, "w");
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

export const REAL_IO: FileIo = {
  rename: (from, to) => fsp.rename(from, to),
  writeFile: durableWrite,
  readFile: (path) => fsp.readFile(path),
  rm: (path) => fsp.rm(path, { force: true }),
  realpath: (path) => fsp.realpath(path),
  stat: (path) => fsp.stat(path),
  access: (path, mode) => fsp.access(path, mode),
  chmod: (path, mode) => fsp.chmod(path, mode),
};

/** `io` with the real operation for each one a test left out. */
export function ioOf(io: Partial<FileIo> = {}): FileIo {
  return { ...REAL_IO, ...io };
}

/**
 * `io` with every step waiting `ms` first, as on a slow or busy disk (the test-only slow-disk
 * mode, `slowIoMs`). Results and failures pass through unchanged.
 */
export function slowIo(io: FileIo, ms: number): FileIo {
  const wait = () => new Promise<void>((r) => setTimeout(r, ms));
  const slow =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      await wait();
      return f(...a);
    };
  return {
    rename: slow(io.rename),
    writeFile: slow(io.writeFile),
    readFile: slow(io.readFile),
    rm: slow(io.rm),
    realpath: slow(io.realpath),
    stat: slow(io.stat),
    access: slow(io.access),
    chmod: slow(io.chmod),
  };
}

/** JSON text (or its UTF-8 bytes) to a value, a leading UTF-8 BOM (some Windows editors save one)
    ignored. Throws on text that isn't JSON. Every reader of the settings files uses it. */
export function parseJsonText(text: string | Uint8Array): unknown {
  const s = typeof text === "string" ? text : Buffer.from(text).toString("utf8");
  return JSON.parse(s.startsWith("\uFEFF") ? s.slice(1) : s);
}

/**
 * Writes `data` to the first free name `nameOf(1)`, `nameOf(2)`, …, never over an existing file
 * (a backup or a `.corrupt` copy is never lost), and flushes it to the disk before returning, so
 * the caller may remove the original. Returns the path written.
 */
export async function writeNewFile(
  nameOf: (n: number) => string,
  data: string | Uint8Array,
): Promise<string> {
  for (let n = 1; ; n++) {
    const path = nameOf(n);
    let fh: Awaited<ReturnType<typeof fsp.open>>;
    try {
      fh = await fsp.open(path, "wx");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || n >= 1000) throw e;
      continue;
    }
    try {
      await fh.writeFile(data);
      await fh.sync();
    } catch (e) {
      await fh.close().catch(() => {});
      await fsp.rm(path, { force: true });
      throw e;
    }
    await fh.close();
    await syncFolder(dirname(path));
    return path;
  }
}

/** Where a symlink at `path` points (relative links resolved), or undefined when it isn't one. */
function linkTarget(path: string): string | undefined {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return undefined;
  }
}

let tmpCount = 0;

/** Codes a rename gets on Windows while an antivirus scanner or indexer holds the file open. */
const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);
/** Waits between tries of a busy rename: about 2 s in all, as long as a Windows antivirus scan
    or the indexer can hold a freshly written file. Project writes use the same retry. */
export const RENAME_RETRY_MS = [50, 100, 200, 400, 600, 700];

export async function renameWithRetry(io: FileIo, from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await io.rename(from, to);
      return;
    } catch (e) {
      const wait = RENAME_RETRY_MS[attempt];
      if (wait === undefined || !BUSY.has((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** Flushes a folder's entries (the rename) to the disk. POSIX only; best effort. */
export async function syncFolder(dir: string): Promise<void> {
  if (process.platform === "win32") return;
  try {
    const fh = await fsp.open(dir, "r");
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch {
    // some filesystems can't sync a folder; the file itself is already flushed
  }
}

/**
 * Writes `data` as JSON to `<dir>/<name>` atomically: a temp file, flushed, then a rename over the
 * old one. A symlinked file is written through to its target, so the link stays (a dotfiles
 * setup), and the file keeps its mode.
 */
export async function writeJsonAtomic(
  dir: string,
  name: string,
  data: unknown,
  io: FileIo,
): Promise<void> {
  await writeTextAtomic(join(dir, name), `${JSON.stringify(data, null, 2)}\n`, io);
}

/**
 * Writes `text` to `path` atomically (temp file beside it, flushed, renamed over it, folder
 * synced). A symlinked file is written through to its target and an existing file keeps its mode.
 * On failure the temp file is removed and the old file stays whole.
 */
export async function writeTextAtomic(
  path: string,
  text: string | Uint8Array,
  io: FileIo,
  /** False: write onto `path` itself, replacing a symlink there instead of writing through it. */
  { follow = true }: { follow?: boolean } = {},
): Promise<void> {
  let file = path;
  if (follow) {
    try {
      file = await fsp.realpath(file);
    } catch {
      // no file yet: write the path itself; a link whose target was set aside: write its target
      file = linkTarget(path) ?? path;
    }
  }
  let mode: number | undefined;
  try {
    mode = (await fsp.stat(file)).mode & 0o777;
  } catch {
    // a new file: the default mode
  }
  // unique per write: two writes at once never share a temp file
  const tmp = `${file}.${process.pid}.${(++tmpCount).toString(36)}${randomBytes(4).toString("hex")}.tmp`;
  try {
    await io.writeFile(tmp, text);
    if (mode !== undefined) await fsp.chmod(tmp, mode).catch(() => {});
    await renameWithRetry(io, tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
  await syncFolder(dirname(file));
}

/** What `writeJsonSync` does that a test replaces: the rename, and the wait between its tries. */
export interface SyncIo {
  renameSync(from: string, to: string): void;
  sleepSync(ms: number): void;
}

const REAL_SYNC_IO: SyncIo = {
  renameSync,
  // blocks this thread only: nothing else may run while the session ends
  sleepSync: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
};

/** Shorter than `RENAME_RETRY_MS`: Windows gives a session-end listener only so long. */
const SYNC_RETRY_MS = [20, 50, 100];

/**
 * Writes `data` as JSON to `<dir>/<name>` now, synchronously (temp file, then rename; a symlinked
 * file is written through to its target). For the moment the process is about to be ended
 * (Windows logoff, `session-end.ts`), when queued async writes would never run. A rename refused
 * while another program holds the file (`BUSY`) is tried again a few times, at most 170 ms in all,
 * as `renameWithRetry` does. Never throws: false when the write failed (the old file stays whole).
 */
export function writeJsonSync(
  dir: string,
  name: string,
  data: unknown,
  io: SyncIo = REAL_SYNC_IO,
): boolean {
  let file = join(dir, name);
  try {
    file = realpathSync(file);
  } catch {
    // no file yet: write the path itself; a link whose target was set aside: write its target
    file = linkTarget(file) ?? file;
  }
  const tmp = `${file}.${process.pid}.sync.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
    for (let attempt = 0; ; attempt++) {
      try {
        io.renameSync(tmp, file);
        return true;
      } catch (e) {
        const wait = SYNC_RETRY_MS[attempt];
        if (wait === undefined || !BUSY.has((e as NodeJS.ErrnoException).code ?? "")) throw e;
        io.sleepSync(wait);
      }
    }
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // nothing more to do
    }
    return false;
  }
}

/**
 * Moves `from` to the first free name `nameOf(1)`, `nameOf(2)`, …, never over a file there: a
 * hard link then an unlink (a rename would replace one), or, where links aren't allowed, a rename
 * to a name that was free. Needs only the folder's permission, not the file's. Returns the name.
 */
export async function moveToFree(
  io: FileIo,
  from: string,
  nameOf: (n: number) => string,
  unlink: (path: string) => Promise<void> = (path) => fsp.unlink(path),
): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const to = nameOf(n);
    try {
      await fsp.link(from, to);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EEXIST") continue;
      // no hard links here (or not for this file): a rename, to a name nothing holds
      try {
        await fsp.lstat(to);
        continue;
      } catch {
        await renameWithRetry(io, from, to);
        return to;
      }
    }
    try {
      await unlink(from);
    } catch (e) {
      // the original stays where it was: no second name for it left behind
      await fsp.unlink(to).catch(() => {});
      throw e;
    }
    return to;
  }
  throw new Error(`no free name for ${from}`);
}

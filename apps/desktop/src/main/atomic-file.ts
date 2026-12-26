/**
 * The low-level file steps every settings file uses: reading JSON text (BOM-safe), atomic and
 * flushed writes (temp file, flush, rename with a retry while Windows reports the file busy,
 * folder sync; through a symlink to its target unless asked not to), a synchronous write for
 * the moment the session ends, and copies that never overwrite an earlier one. No knowledge of
 * what the files hold.
 */

import { randomBytes } from "node:crypto";
import {
  accessSync,
  type BigIntStats,
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync as readChunkSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import * as fsp from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { MAX_JSON_DEPTH, say, tooDeepAt, tooDeepProblem } from "@kinetic/engine";
import { fitFileName } from "../shared/file-name.js";
import { FileSizeChanged, PLAIN_READ_FLAGS, readPlainFile } from "./bounded-file.js";
import { jsonTextWithin } from "./store-json.js";

/**
 * The one seam for the app's file work: the settings stores, the migration and the project
 * writer all go through it, so a test can fail any step (`writeFile`, `rename`, ...) and the
 * slow-disk mode (`slowIo`) delays every one. Not through it, on purpose: `syncFolder` (best
 * effort) and `writeJsonSync` (the synchronous end-of-session write, which has its own `SyncIo`).
 */
export interface FileIo {
  rename(from: string, to: string): Promise<void>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  /** With a limit, only a plain file that fits, checked on its open handle. */
  readFile(path: string, maxBytes?: number): Promise<Buffer>;
  /** Deletes a file (none there is fine): a pending file once its changes are saved. */
  rm(path: string): Promise<void>;
  /** The real path of a file, a symlink followed (rejects when there is none). */
  realpath(path: string): Promise<string>;
  /** The mode, time and size of a file (rejects when there is none). */
  stat(path: string): Promise<{ mode: number; mtimeMs: number; size: number }>;
  /** Rejects unless the file allows `mode` (`fs.constants.W_OK`, ...). */
  access(path: string, mode: number): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
  /** Writes a file that must not exist yet, flushed (rejects `EEXIST` when it does). */
  writeNew(path: string, data: string | Uint8Array): Promise<void>;
  unlink(path: string): Promise<void>;
  /** A hard link `to` for `from` (rejects `EEXIST` when `to` is taken). */
  link(from: string, to: string): Promise<void>;
  /** What is at `path`, a symlink not followed (rejects when there is nothing). */
  lstat(path: string): Promise<{
    /** Identity of the directory entry, including when another file has identical bytes. */
    dev?: number;
    ino?: number;
    mtimeMs?: number;
    isSymbolicLink(): boolean;
    isDirectory(): boolean;
    isFile(): boolean;
    size: number;
  }>;
  /** Makes a folder (with its parents when `recursive`; one already there is fine then). */
  mkdir(path: string, recursive: boolean): Promise<void>;
  /** The names in a folder. */
  readdir(path: string): Promise<string[]>;
  /** The first name in a folder, or undefined when it is empty: stops reading there, so a
      folder of any size answers "is it empty?" at once. */
  firstEntry(path: string): Promise<string | undefined>;
  /** Where a symlink points, as stored (rejects when `path` isn't one). */
  readlink(path: string): Promise<string>;
  /** Removes an empty folder (rejects when it holds anything, or isn't there). */
  rmdir(path: string): Promise<void>;
  /** Opens a file to go through it in pieces: a plain one to read (a link isn't followed), or a
      new one to write (rejects `EEXIST` when there is one). */
  open(path: string, how: "read" | "new"): Promise<OpenFile>;
  /** Exactly which file is at `path`, a symlink not followed (rejects when there is nothing). */
  stamp(path: string): Promise<FileStamp>;
  /** The bytes this user can still write on the disk of `dir`; undefined when it doesn't say. */
  freeBytes(dir: string): Promise<number | undefined>;
}

/** Which file and which version of it: whole 64-bit ids (a plain number rounds those of Windows)
    and times to the nanosecond. */
export interface FileStamp {
  /** A plain file: no link, folder or device. */
  plain: boolean;
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
}

/** A file too large to hold in memory, open (`FileIo.open`). */
export interface OpenFile {
  stamp(): Promise<FileStamp>;
  /** Fills `into` from `position`; fewer bytes only at the end of the file. */
  read(into: Uint8Array, position: number): Promise<number>;
  /** Writes all of `bytes` after what was written before. */
  append(bytes: Uint8Array): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

const stampOf = (s: BigIntStats): FileStamp => ({
  plain: s.isFile(),
  dev: s.dev,
  ino: s.ino,
  size: s.size,
  mtimeNs: s.mtimeNs,
});

async function openFile(path: string, how: "read" | "new"): Promise<OpenFile> {
  const fh = await fsp.open(path, how === "new" ? "wx" : PLAIN_READ_FLAGS);
  return {
    stamp: async () => stampOf(await fh.stat({ bigint: true })),
    async read(into, position) {
      let n = 0;
      while (n < into.length) {
        const { bytesRead } = await fh.read(into, n, into.length - n, position + n);
        if (bytesRead === 0) break;
        n += bytesRead;
      }
      return n;
    },
    append: (bytes) => fh.writeFile(bytes),
    sync: () => fh.sync(),
    close: () => fh.close(),
  };
}

/** The largest settings, machine or state file read or written. The same read limit applies
    to the files beside them (backup, pending, lock). */
export const MAX_SETTINGS_FILE_BYTES = 64 * 1024 * 1024;

/**
 * Reads one of the settings stores' files: only a regular file of at most
 * `MAX_SETTINGS_FILE_BYTES`, checked on the open handle, so a FIFO, a device or a huge file in
 * its place can't hang the start or the agents' access check (#78); it is unreadable instead
 * (`EISDIR`, `ENOTFILE`, `EFBIG`). A symlink is followed: its target is read the same way.
 */
export async function readStoreFile(io: FileIo, file: string): Promise<Buffer> {
  try {
    return await io.readFile(file, MAX_SETTINGS_FILE_BYTES);
  } catch (e) {
    // the bounded read follows no link (ELOOP): a linked file (a dotfiles setup) is its target's
    if ((e as NodeJS.ErrnoException).code !== "ELOOP") throw e;
    return await io.readFile(await io.realpath(file), MAX_SETTINGS_FILE_BYTES);
  }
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

/** Like `durableWrite`, but fails with `EEXIST` rather than replace a file. */
async function durableWriteNew(path: string, data: string | Uint8Array): Promise<void> {
  const fh = await fsp.open(path, "wx");
  try {
    await fh.writeFile(data);
    await fh.sync();
  } catch (e) {
    // Keep the handle open so its identity cannot be reused. Another writer
    // may already have replaced this name, even with a file of the same size.
    try {
      const made = await fh.stat({ bigint: true });
      const now = await fsp.lstat(path, { bigint: true });
      if (
        made.ino > 0n &&
        made.dev !== undefined &&
        now.dev === made.dev &&
        now.ino === made.ino &&
        now.isFile()
      )
        await fsp.unlink(path);
    } catch {
      // Unknown identity or failed cleanup: keep the original write error.
    }
    await fh.close().catch(() => {});
    throw e;
  }
  await fh.close();
}

export const REAL_IO: FileIo = {
  rename: (from, to) => fsp.rename(from, to),
  writeFile: durableWrite,
  readFile: (path, maxBytes) =>
    maxBytes === undefined ? fsp.readFile(path) : readPlainFile(path, maxBytes),
  rm: (path) => fsp.rm(path, { force: true }),
  realpath: (path) => fsp.realpath(path),
  stat: (path) => fsp.stat(path),
  access: (path, mode) => fsp.access(path, mode),
  chmod: (path, mode) => fsp.chmod(path, mode),
  writeNew: durableWriteNew,
  unlink: (path) => fsp.unlink(path),
  link: (from, to) => fsp.link(from, to),
  lstat: (path) => fsp.lstat(path),
  mkdir: async (path, recursive) => {
    await fsp.mkdir(path, { recursive });
  },
  readdir: (path) => fsp.readdir(path),
  firstEntry: async (path) => {
    const dir = await fsp.opendir(path);
    try {
      return (await dir.read())?.name;
    } finally {
      await dir.close().catch(() => {});
    }
  },
  readlink: (path) => fsp.readlink(path),
  rmdir: (path) => fsp.rmdir(path),
  open: openFile,
  stamp: async (path) => stampOf(await fsp.lstat(path, { bigint: true })),
  freeBytes: async (dir) => {
    const disk = await fsp.statfs(dir);
    // some network drives answer with nothing
    return disk.blocks ? disk.bavail * disk.bsize : undefined;
  },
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
  // by name, so a class-based `io` keeps its `this`
  const slow =
    <K extends keyof FileIo>(name: K) =>
    async (...args: Parameters<FileIo[K]>): Promise<Awaited<ReturnType<FileIo[K]>>> => {
      await wait();
      const step = io[name] as (...a: unknown[]) => Promise<Awaited<ReturnType<FileIo[K]>>>;
      return step.apply(io, args);
    };
  return {
    rename: slow("rename"),
    writeFile: slow("writeFile"),
    writeNew: slow("writeNew"),
    readFile: slow("readFile"),
    rm: slow("rm"),
    realpath: slow("realpath"),
    stat: slow("stat"),
    access: slow("access"),
    chmod: slow("chmod"),
    unlink: slow("unlink"),
    link: slow("link"),
    lstat: slow("lstat"),
    mkdir: slow("mkdir"),
    readdir: slow("readdir"),
    firstEntry: slow("firstEntry"),
    readlink: slow("readlink"),
    rmdir: slow("rmdir"),
    // each piece waits too
    open: async (path, how) => {
      await wait();
      const file = await io.open(path, how);
      return {
        stamp: () => wait().then(() => file.stamp()),
        read: (into, position) => wait().then(() => file.read(into, position)),
        append: (bytes) => wait().then(() => file.append(bytes)),
        sync: () => wait().then(() => file.sync()),
        close: () => wait().then(() => file.close()),
      };
    },
    stamp: slow("stamp"),
    freeBytes: slow("freeBytes"),
  };
}

/** A file step under way (`traceIo`): which one, on which file (its name only, no folder), and
    how long it has run. */
export interface RunningStep {
  step: keyof FileIo;
  file: string;
  ms: number;
}

/**
 * `io` that keeps the steps under way, so an ending that gives up at its bound can say which
 * write held it and for how long (`running`). Results and failures pass through unchanged.
 */
export function traceIo(
  io: FileIo,
  now: () => number = Date.now,
): { io: FileIo; running: () => RunningStep[]; recent: () => FinishedStep[] } {
  const under = new Set<{ step: keyof FileIo; file: string; at: number }>();
  /** The slow steps that ended, with when (`at`, the clock's time); `recent` gives how long ago. */
  const finished: (RunningStep & { endedAt: number })[] = [];
  const traced =
    <K extends keyof FileIo>(name: K) =>
    async (...args: Parameters<FileIo[K]>): Promise<Awaited<ReturnType<FileIo[K]>>> => {
      const entry = { step: name, file: basename(String(args[0])), at: now() };
      under.add(entry);
      try {
        const step = io[name] as (...a: unknown[]) => Promise<Awaited<ReturnType<FileIo[K]>>>;
        return await step.apply(io, args);
      } finally {
        under.delete(entry);
        const ended = now();
        const ms = ended - entry.at;
        if (ms >= SLOW_STEP_MS) {
          finished.push({ step: entry.step, file: entry.file, ms, endedAt: ended });
          if (finished.length > RECENT_STEPS) finished.shift();
        }
      }
    };
  const names = Object.keys(REAL_IO) as (keyof FileIo)[];
  const wrapped = Object.fromEntries(names.map((n) => [n, traced(n)])) as unknown as FileIo;
  return {
    io: wrapped,
    running: () => [...under].map((e) => ({ step: e.step, file: e.file, ms: now() - e.at })),
    recent: () => {
      const t = now();
      return finished.map(({ endedAt, ...f }) => ({ ...f, agoMs: t - endedAt }));
    },
  };
}

/** A file step that took a while (`traceIo`'s `recent`): `agoMs` is how long ago it ended. */
export interface FinishedStep extends RunningStep {
  agoMs: number;
}

/** Steps faster than this are not kept in `recent`. */
const SLOW_STEP_MS = 50;
/** How many slow steps `recent` keeps (the last ones). */
const RECENT_STEPS = 16;

/** JSON text (or its UTF-8 bytes) to a value, a leading UTF-8 BOM (some Windows editors save one)
    ignored. Throws on text that isn't JSON. Every reader of the settings files uses it. */
export function parseJsonText(text: string | Uint8Array): unknown {
  const s = typeof text === "string" ? text : Buffer.from(text).toString("utf8");
  const json: unknown = JSON.parse(s.startsWith("\uFEFF") ? s.slice(1) : s);
  // a file nested too deep is unreadable like one that isn't JSON (#263): the walks after this
  // (checks, migrations, structured cloning to the page) would overflow on it
  const deep = tooDeepProblem(json, say`The file`, MAX_JSON_DEPTH);
  if (deep !== null) throw new SyntaxError(deep);
  return json;
}

/**
 * The names of numbered copies beside `path`, for `writeNewFile` and `moveToFree`: copy 1 is
 * `<path><suffix>`, copy 2 `<path><suffix>.<second>`, then counting up. Each kind keeps its
 * documented names through `second`: backups count from 1 (`.backup`, `.backup.1`, …), the
 * settings' set-aside copies from 2 (`.corrupt`, `.corrupt.2`, …).
 */
export function numberedName(path: string, suffix: string, second: number): (n: number) => string {
  return (n) => (n === 1 ? `${path}${suffix}` : `${path}${suffix}.${n - 2 + second}`);
}

/**
 * Writes `data` to the first free name `nameOf(1)`, `nameOf(2)`, …, never over an existing file
 * (a backup or a `.corrupt` copy is never lost), and flushes it to the disk before returning, so
 * the caller may remove the original. Returns the path written.
 */
export async function writeNewFile(
  nameOf: (n: number) => string,
  data: string | Uint8Array,
  io: FileIo = REAL_IO,
): Promise<string> {
  for (let n = 1; ; n++) {
    const path = nameOf(n);
    try {
      await io.writeNew(path, data);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || n >= 1000) throw e;
      continue;
    }
    await syncFolder(dirname(path));
    return path;
  }
}

/** Where a symlink at `path` points (relative links resolved), or undefined when it isn't one. */
async function linkTargetOf(path: string, io: FileIo): Promise<string | undefined> {
  try {
    return resolve(dirname(path), await io.readlink(path));
  } catch {
    return undefined;
  }
}

/** `linkTargetOf` for the synchronous end-of-session write. */
function linkTargetSync(path: string): string | undefined {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return undefined;
  }
}

let tmpCount = 0;

/**
 * A temp file's name beside `path`, unique per call (two writes at once never share one):
 * `<name>.<pid>.<n><hex>.tmp`, with a dot first when `hidden` (a file being made, not replaced).
 * `isTempName` knows them, so a listing leaves out writes in flight. The name is cut short
 * beside a long one (a settings export's, from the save dialog; #257), so nothing looks a temp
 * file up by its full name.
 */
export function tempBeside(path: string, hidden = false): string {
  const unique = `${process.pid}.${(++tmpCount).toString(36)}${randomBytes(4).toString("hex")}`;
  return join(
    dirname(path),
    fitFileName(`${hidden ? "." : ""}${basename(path)}`, `.${unique}.tmp`),
  );
}

/** Whether a file name is one `tempBeside` makes. */
export function isTempName(name: string): boolean {
  return /\.\d+\.[0-9a-z]+[0-9a-f]{8}\.tmp$/.test(name);
}

/** Codes a rename gets on Windows while an antivirus scanner or indexer holds the file open. */
const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);
/** Waits between tries of a busy rename: about 2 s in all, as long as a Windows antivirus scan
    or the indexer can hold a freshly written file. Project writes use the same retry. */
export const RENAME_RETRY_MS = [50, 100, 200, 400, 600, 700];

/** Unlinks `path`, trying again for about 2 s while it is busy (as `renameWithRetry`): EBUSY, and
    on Windows also EACCES and EPERM (a scanner's hold). Elsewhere those mean "not allowed" and
    fail at once. */
export async function unlinkWithRetry(
  io: FileIo,
  path: string,
  unlink: (path: string) => Promise<void> = (p) => io.unlink(p),
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await unlink(path);
      return;
    } catch (e) {
      const wait = RENAME_RETRY_MS[attempt];
      const code = (e as NodeJS.ErrnoException).code ?? "";
      const busy = process.platform === "win32" ? BUSY.has(code) : code === "EBUSY";
      if (wait === undefined || !busy) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

type FileEntry = Awaited<ReturnType<FileIo["lstat"]>>;
type CheckEntry = (path: string) => Promise<void>;

/** An unlink after a wait must still name the original file. Also check the
    new hard link before trusting it or taking it back. No read access needed. */
export function entryGuard(io: FileIo, original: FileEntry): CheckEntry {
  return async (path) => {
    const now = await io.lstat(path);
    if (
      now.dev !== original.dev ||
      now.ino !== original.ino ||
      now.size !== original.size ||
      now.mtimeMs !== original.mtimeMs ||
      now.isSymbolicLink() !== original.isSymbolicLink()
    )
      throw new TargetChanged();
  };
}

/** An in-place edit changes both names. We can still remove the new name
    if the old one keeps the edited file. Never infer identity from bytes. */
function stillLinked(original: FileEntry, source: FileEntry, destination: FileEntry): boolean {
  return (
    original.dev !== undefined &&
    !!original.ino &&
    [original, source, destination].every(
      (entry) =>
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        entry.dev === original.dev &&
        entry.ino === original.ino,
    )
  );
}

/** A rename without hard links needs a fresh source and a free destination
    on every attempt. Only ENOENT proves a destination is free. */
export async function renameToFree(
  io: FileIo,
  from: string,
  to: string,
  check: CheckEntry,
): Promise<"placed" | "taken"> {
  let taken = false;
  const free = async () => {
    await check(from);
    try {
      await io.lstat(to);
      taken = true;
      return "changed" as const;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return "same" as const;
    }
  };
  if ((await free()) === "changed") return "taken";
  try {
    await renameWithRetry(io, from, to, free);
    return "placed";
  } catch (e) {
    if (taken && e instanceof TargetChanged) return "taken";
    throw e;
  }
}

/**
 * Puts `from` at `to`, never over anything there (the one step every "move to a free name" uses):
 * a hard link, then the unlink of `from` (`keep`: leave `from`, a temp file the caller removes).
 * Where hard links aren't allowed (FAT, exFAT, SMB, Linux's protected hard links for a file the
 * user doesn't own) a rename, only once a look at `to` finds nothing there (`ENOENT`): any other
 * answer to that look throws, since the name may hold a file. "taken" when something is at `to`.
 * A failed unlink of `from` takes `to` away only while it is still our link. Both
 * unlinks are tried again while Windows reports the file busy. `link: false` goes straight to
 * the look and the rename (a symlink moved by its name: macOS's `link` would follow it).
 * Throws the step's error.
 */
export async function placeAtFree(
  io: FileIo,
  from: string,
  to: string,
  o: {
    keep?: boolean;
    link?: boolean;
    unlink?: (path: string) => Promise<void>;
    check?: CheckEntry;
    source?: FileEntry;
  } = {},
): Promise<"placed" | "taken"> {
  try {
    if (o.link === false) throw Object.assign(new Error("moved by its name"), { code: "ENOLINK" });
    await io.link(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return "taken";
    return renameToFree(io, from, to, o.check ?? entryGuard(io, await io.lstat(from)));
  }
  if (!o.keep) {
    const original = o.source ?? (await io.lstat(from));
    const check = o.check ?? entryGuard(io, original);
    try {
      await unlinkWithRetry(io, from, async (path) => {
        await check(to);
        await check(path);
        if (o.unlink) await o.unlink(path);
        else await io.unlink(path);
      });
    } catch (e) {
      await unlinkWithRetry(io, to, async (path) => {
        try {
          await check(path);
        } catch (error) {
          if (
            !(error instanceof TargetChanged) ||
            !stillLinked(original, await io.lstat(from), await io.lstat(path))
          )
            throw error;
        }
        await io.unlink(path);
      }).catch(() => {});
      throw e;
    }
  }
  return "placed";
}

/** Thrown by `renameWithRetry` when its `recheck` saw the target change: nothing was renamed. */
export class TargetChanged extends Error {
  constructor() {
    super("the file changed on disk while its replacement waited");
  }
}

/**
 * Renames `from` over `to`, trying again for about 2 s while the target is busy (a Windows
 * scanner, an editor that holds the file while it saves). `recheck`, given, runs before each try
 * after the first: "changed" stops with `TargetChanged` (another program saved the file meanwhile:
 * the caller must not write over it), "unknown" (it couldn't be read) skips that try.
 */
export async function renameWithRetry(
  io: FileIo,
  from: string,
  to: string,
  recheck?: () => Promise<"same" | "changed" | "unknown">,
): Promise<void> {
  let last: unknown;
  for (let attempt = 0; ; attempt++) {
    const seen = attempt > 0 && recheck ? await recheck() : "same";
    if (seen === "changed") throw new TargetChanged();
    if (seen === "same") {
      try {
        await io.rename(from, to);
        return;
      } catch (e) {
        if (!BUSY.has((e as NodeJS.ErrnoException).code ?? "")) throw e;
        last = e;
      }
    }
    const wait = RENAME_RETRY_MS[attempt];
    if (wait === undefined) throw last ?? new TargetChanged();
    await new Promise((r) => setTimeout(r, wait));
  }
}

/** The step of `replaceIfUnchanged` that failed: `check`, the file's mode or write permission;
    `checkFolder`, the folder's (the temp file goes there); `write`, the temp file; `read`, the
    last look at the file; `rename`, the temp file over it. */
export type ReplaceStep = "check" | "checkFolder" | "write" | "read" | "rename";

/**
 * Replaces `file` with `next` atomically (a temp file beside it, flushed, with the file's mode,
 * renamed over it, the folder synced), unless its bytes are no longer `before` (another program
 * saved it): then nothing is written and the answer is "changed". The file is read once more just
 * before the rename, and before each retry of a busy rename, so an editor that saved meanwhile
 * wins and is never written over. `first` runs once the file is known to be writable, before
 * anything is written (the project's upgrade backup); a refusal from it writes nothing. A failed
 * step answers `failed(step, error)`; the temp file is removed. `recheck` can refuse a change
 * before each last read, including retries. Project writes and code files
 * both go through it.
 */
export async function replaceIfUnchanged<R>(
  file: string,
  before: Buffer,
  next: Uint8Array,
  io: FileIo,
  failed: (step: ReplaceStep, e: unknown) => R,
  first?: () => Promise<R | null>,
  recheck?: () => Promise<R | null>,
): Promise<"written" | "changed" | R> {
  // Independent checks, reported in the same order even if the folder check finishes first.
  const [info, writable, parent] = await Promise.allSettled([
    io.stat(file),
    io.access(file, constants.W_OK),
    io.access(dirname(file), constants.W_OK),
  ]);
  if (info.status === "rejected") return failed("check", info.reason);
  if (writable.status === "rejected") return failed("check", writable.reason);
  if (parent.status === "rejected") return failed("checkFolder", parent.reason);
  const mode = info.value.mode & 0o777;
  const stop = await first?.();
  if (stop) return stop;
  // unique per write, so two writes never share a temp file
  const tmp = tempBeside(file);
  let step: ReplaceStep = "write";
  let refusal: R | null = null;
  const unchanged = async () => {
    if (recheck) refusal = await recheck();
    return refusal === null && (await io.readFile(file)).equals(before);
  };
  try {
    await io.writeFile(tmp, next);
    await io.chmod(tmp, mode).catch(() => {});
    // the last look: an editor that saved meanwhile wins
    step = "read";
    if (!(await unchanged())) {
      await io.rm(tmp);
      return refusal ?? "changed";
    }
    step = "rename";
    // a busy file is tried again; before each retry the file is read once more, so an editor
    // that held it while saving wins as above and is never written over
    await renameWithRetry(io, tmp, file, async () => {
      try {
        return (await unchanged()) ? "same" : "changed";
      } catch {
        return "unknown";
      }
    });
  } catch (e) {
    await io.rm(tmp).catch(() => {});
    if (e instanceof TargetChanged) return refusal ?? "changed";
    return failed(step, e);
  }
  await syncFolder(dirname(file));
  return "written";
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
 * Settings, state and pending changes must fit both the reader's depth and file size limits.
 * Refuse before replacing a file that the next launch could otherwise read (#263, #266).
 */
export function jsonFileText(data: unknown): string {
  if (tooDeepAt(data, MAX_JSON_DEPTH) !== null)
    throw new Error(`The file would be nested too deep (over ${MAX_JSON_DEPTH} levels)`);
  const text = jsonTextWithin(data, MAX_SETTINGS_FILE_BYTES);
  if (text === undefined)
    throw Object.assign(new Error("The file would be too large"), { code: "EFBIG" });
  return text;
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
  await writeTextAtomic(join(dir, name), jsonFileText(data), io);
}

interface PreparedRename {
  discardSync(): void;
  landedSync(): boolean;
}

/** One store's serial writes. A successful final save owns both the file and the
    in-memory result, even if the application keeps running afterwards. */
export class StoreWriter {
  private active: { rename?: PreparedRename } | undefined;

  /** Under the write lock at shutdown. The rename may finish before its promise
      settles, even during our read. In that case take the file after the rename
      and keep the delayed callback from putting its older values back in memory. */
  readForFlush(path: string): { bytes: Buffer | undefined; landed: boolean } | undefined {
    try {
      const rename = this.active?.rename;
      if (!rename?.landedSync()) {
        const bytes = readSync(path);
        if (!rename?.landedSync()) return { bytes, landed: false };
      }
      const bytes = readStoreSync(path);
      this.active = undefined;
      return { bytes, landed: true };
    } catch {
      return undefined;
    }
  }

  /** False if the final save took over. */
  async write(path: string, data: unknown, io: FileIo, follow = true): Promise<boolean> {
    const active: { rename?: PreparedRename } = {};
    this.active = active;
    try {
      await writeTextAtomic(path, jsonFileText(data), io, {
        follow,
        beforeRename: (rename) => {
          if (this.active !== active) return false;
          active.rename = rename;
          return true;
        },
      });
      return this.active === active;
    } catch (e) {
      if (this.active === active) throw e;
      return false;
    } finally {
      this.active = undefined;
    }
  }

  saveSync(dir: string, name: string, data: unknown): boolean {
    if (!writeJsonSync(dir, name, data, undefined, this.active?.rename?.discardSync)) return false;
    this.active = undefined;
    return true;
  }
}

/**
 * Writes `text` to `path` atomically (temp file beside it, flushed, renamed over it, folder
 * synced). A symlinked file is written through to its target and an existing file keeps its mode;
 * an existing file that isn't writable (read-only) is refused, writing nothing.
 * On failure the temp file is removed and the old file stays whole.
 */
export async function writeTextAtomic(
  path: string,
  text: string | Uint8Array,
  io: FileIo,
  {
    follow = true,
    beforeRename,
  }: {
    /** False: replace a symlink at `path` instead of writing through it. */
    follow?: boolean;
    /** A last synchronous save can revoke this write, even during a busy rename's retry. */
    beforeRename?: (rename: PreparedRename) => boolean;
  } = {},
): Promise<void> {
  let file = path;
  if (follow) {
    try {
      file = await io.realpath(file);
    } catch {
      // no file yet: write the path itself; a link whose target was set aside: write its target
      file = (await linkTargetOf(path, io)) ?? path;
    }
  }
  let mode: number | undefined;
  try {
    mode = (await io.stat(file)).mode & 0o777;
  } catch {
    // a new file: the default mode
  }
  // a read-only file is never written over, as project files are (`replaceIfUnchanged`): the
  // rename would replace it on macOS and Linux and be refused on Windows, so all three refuse
  // here, at once (EACCES, or EPERM on Windows)
  if (mode !== undefined) await io.access(file, constants.W_OK);
  // unique per write: two writes at once never share a temp file
  const tmp = tempBeside(file);
  let discarded = false;
  try {
    await io.writeFile(tmp, text);
    if (mode !== undefined) await io.chmod(tmp, mode).catch(() => {});
    if (
      beforeRename &&
      !beforeRename({
        discardSync: () => {
          discarded ||= REAL_SYNC_IO.discardSync(tmp);
        },
        // A successful rename consumes its source. Our own cleanup does too.
        landedSync: () => !discarded && !REAL_SYNC_IO.stampSync(tmp),
      })
    )
      throw new TargetChanged();
    await renameWithRetry(io, tmp, file);
  } catch (e) {
    discarded = true;
    await io.rm(tmp).catch(() => {}); // the write's own error is the one to report
    throw e;
  }
  await syncFolder(dirname(file));
}

/** What `writeJsonSync` does that a test replaces: the rename, and the wait between its tries. */
export interface SyncIo {
  renameSync(from: string, to: string): void;
  sleepSync(ms: number): void;
}

const REAL_SYNC_IO = {
  renameSync,
  discardSync(tmp: string): boolean {
    try {
      unlinkSync(tmp);
      return true;
    } catch (e) {
      // The rename may have consumed its source since the last read. A retry must know that.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return false;
    }
  },
  // blocks this thread only: nothing else may run while the session ends
  sleepSync: (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  stampSync(path: string) {
    try {
      const { size, mtimeMs } = statSync(path);
      return { size, mtimeMs };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return undefined;
    }
  },
  /** As readStoreFile, only for a final save interrupting a read. */
  readStoreSync(path: string) {
    const fd = openSync(realpathSync(path), PLAIN_READ_FLAGS);
    try {
      const file = fstatSync(fd);
      if (!file.isFile() || file.size > MAX_SETTINGS_FILE_BYTES)
        throw new Error("Expected a plain file within the settings size limit");
      const bytes = Buffer.alloc(file.size + 1);
      let n = 0;
      while (n < bytes.length) {
        const read = readChunkSync(fd, bytes, n, bytes.length - n, n);
        if (!read) break;
        n += read;
      }
      if (n !== file.size) throw new FileSizeChanged("File size changed during read");
      return bytes.subarray(0, n);
    } finally {
      closeSync(fd);
    }
  },
  /** A final save must keep the existing changes before it replaces their file. */
  copyToFreeSync(path: string, nameOf: (n: number) => string): string {
    const source = lstatSync(path);
    if (!source.isFile() || source.size > MAX_SETTINGS_FILE_BYTES)
      throw new Error("Expected a plain file within the settings size limit");
    for (let n = 1; ; n++) {
      const aside = nameOf(n);
      try {
        copyFileSync(path, aside, constants.COPYFILE_EXCL);
        return aside;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST" || n >= 1000) throw e;
      }
    }
  },
};

export const { copyToFreeSync, readStoreSync, stampSync } = REAL_SYNC_IO;

/** The bytes of `path` now, for a synchronous write onto them (`writeJsonSync`); undefined when
    there are none or they can't be read. */
export function readSync(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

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
  discardEarlier?: () => void,
): boolean {
  let file = join(dir, name);
  try {
    file = realpathSync(file);
  } catch {
    // no file yet: write the path itself; a link whose target was set aside: write its target
    file = linkTargetSync(file) ?? file;
  }
  const tmp = `${file}.${process.pid}.sync.tmp`;
  try {
    // a read-only file is never written over (as `writeTextAtomic`)
    accessSync(file, constants.W_OK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return false;
  }
  try {
    writeFileSync(tmp, jsonFileText(data));
    // Only once this write is ready. A rename already dispatched must finish first
    // or find its source gone, including on a Windows retry.
    discardEarlier?.();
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
  unlink: (path: string) => Promise<void> = (path) => io.unlink(path),
): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const to = nameOf(n);
    if ((await placeAtFree(io, from, to, { unlink })) === "placed") return to;
  }
  throw new Error(`no free name for ${from}`);
}

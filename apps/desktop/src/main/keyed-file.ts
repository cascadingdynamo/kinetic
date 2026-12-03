/**
 * A settings file keyed by setting id: `settings.json` (user scope) or `machine.json` (machine
 * scope) in the user data folder, `{ "version": 2, "values": { "<id>": value } }`. Values are
 * stored as they are: each is checked by the registry when read (`resolveValue`), so a bad value
 * costs only itself and stays in the file until that setting changes. Unknown ids, unknown top-level
 * fields and a newer `version` are kept on every write. Writes are atomic (temp file, then rename)
 * and run one at a time. Loading never throws (ADR 0009).
 */
import { randomBytes } from "node:crypto";
import { readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Notice } from "../shared/notices.js";

/**
 * The file writes the stores and the migration make, so a test can fail any write step: `writeFile`
 * (each temp file and the v1 copy) and `rename` (each atomic replace). Reads go to `node:fs`.
 */
export interface SettingsIo {
  rename(from: string, to: string): Promise<void>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  /** Reads one of the files `readJsonFile` loads (a test can refuse it for a while). */
  readFile(path: string): Promise<Buffer>;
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

const REAL_IO: SettingsIo = {
  rename: (from, to) => fsp.rename(from, to),
  writeFile: durableWrite,
  readFile: (path) => fsp.readFile(path),
};

/** `io` with the real operation for each one a test left out. */
export function ioOf(io: Partial<SettingsIo> = {}): SettingsIo {
  return { ...REAL_IO, ...io };
}

export const RESET_NOTICE: Notice = { key: "settings.notice.reset" };
/** A broken file was set aside and its backup (`<name>.backup`) is in use instead. */
export const BACKUP_NOTICE: Notice = { key: "settings.notice.backupUsed" };
/** As `BACKUP_NOTICE`, but the file couldn't be replaced: the backup's values stay in memory. */
export const BACKUP_UNSAVED_NOTICE: Notice = { key: "settings.notice.backupUnsaved" };

/** The notice for a file that can't be read at all (no permission, a folder in its place). */
export function unreadableNotice(e: unknown): Notice {
  return { key: "settings.notice.unreadable", reason: reasonOf(e) };
}

/** A short, plain reason for a failed read or write ("permission denied"), for the diagnostics log. */
export function reasonOf(e: unknown): string {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EACCES" || code === "EPERM") return "permission denied";
  if (code === "ENOSPC") return "the disk is full";
  if (code === "EROFS") return "the disk is read-only";
  if (code === "EISDIR") return "it is a folder";
  if (code === "ENOTDIR") return "its folder can't be used";
  return code ? `error ${code}` : "unknown error";
}

/** What reading one JSON file gave: its parsed content, or why there is none. "restored" also
    covers a file that couldn't be read at all but whose backup could (see `readJsonFile`). */
export type JsonRead<T> =
  /** Parsed. */
  | { kind: "ok"; value: T }
  /** No file yet. */
  | { kind: "missing" }
  /** Couldn't be read: use defaults in memory, never write the file. */
  | { kind: "unreadable"; notice: Notice }
  /** Broken and set aside as `<name>.corrupt` (or, if that failed, left alone and never written). */
  | { kind: "reset"; notice: Notice; memoryOnly: boolean }
  /** Broken and set aside as for "reset", and its backup read instead (written back in its place
      unless `memoryOnly`). */
  | { kind: "restored"; value: T; notice: Notice; memoryOnly: boolean }
  /** Broken, and left where it is (`setAside: false`): never written until it reads again. */
  | { kind: "broken" };

/** How `readJsonFile` treats the folder and a broken file. */
export interface ReadOptions {
  /** False: a missing folder is a missing file, never created by a read (project-local prefs). */
  createDir?: boolean;
  /** False: a broken file stays where it is ("broken") instead of moving to `<name>.corrupt`. */
  setAside?: boolean;
  /**
   * Keep `<name>.backup`, the last copy that loaded cleanly (the app's own settings files only):
   * a clean read that differs from it rewrites it (atomically, flushed; once per load, never on a
   * later write), and a broken file is replaced by it when it reads cleanly ("restored"). A
   * broken file never touches it. v0.7 and older never read this name.
   */
  backup?: boolean;
  /** The writes the backup (and a restore) make; a test can fail them. */
  io?: Partial<SettingsIo>;
  /** Told when a backup couldn't be written (for the log); a backup never fails a load. */
  onBackupError?: (path: string, error: unknown) => void;
}

/** Backup writes still in flight: a load never waits for them (the bytes are in memory). */
const backupWrites = new Set<Promise<void>>();

/** Resolves once every backup write started so far has ended (tests; a quit needn't wait). */
export async function whenBackupsWritten(): Promise<void> {
  while (backupWrites.size > 0) await Promise.all([...backupWrites]);
}

/** JSON text (or its UTF-8 bytes) to a value, a leading UTF-8 BOM (some Windows editors save one)
    ignored. Throws on text that isn't JSON. Every reader of the settings files uses it. */
export function parseJsonText(text: string | Uint8Array): unknown {
  const s = typeof text === "string" ? text : Buffer.from(text).toString("utf8");
  return JSON.parse(s.startsWith("\uFEFF") ? s.slice(1) : s);
}

/**
 * Reads `<dir>/<name>` and parses it with `parse` (undefined = broken). A leading UTF-8 BOM (some
 * Windows editors save one) is ignored. A broken file is copied to `<name>.corrupt` (flushed to
 * the disk) and then removed; if that fails, it is left alone and the caller must not write it. A
 * symlinked file has its target set aside, beside the target, and the link stays (the next write
 * goes through it). With `setAside: false` a broken file is never moved: "broken". Not `.bad`:
 * v0.7 sets its own unreadable files aside under that name, and a downgrade would mix them.
 */
export async function readJsonFile<T>(
  dir: string,
  name: string,
  parse: (json: unknown) => T | undefined,
  {
    createDir = true,
    setAside = true,
    backup = false,
    io: ioPart = {},
    onBackupError = () => {},
  }: ReadOptions = {},
): Promise<JsonRead<T>> {
  const file = join(dir, name);
  const io = ioOf(ioPart);
  let bytes: Buffer;
  try {
    if (createDir) await fsp.mkdir(dir, { recursive: true });
    bytes = await readWithRetry(io, file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    const saved = backup && setAside ? await readBackup(file, parse) : undefined;
    if (saved === undefined) return { kind: "unreadable", notice: unreadableNotice(e) };
    // held by another program (still locked after the retries): never moved; its backup's
    // values for this session only
    if (!REFUSED.has((e as NodeJS.ErrnoException).code ?? ""))
      return {
        kind: "restored",
        value: saved.value,
        notice: BACKUP_UNSAVED_NOTICE,
        memoryOnly: true,
      };
    return replaceUnreadable(file, saved, io);
  }
  let value: T | undefined;
  try {
    value = parse(parseJsonText(bytes));
  } catch {
    // corrupt JSON: handled below
  }
  if (value !== undefined) {
    if (backup) {
      // not awaited: the values are already read; a failure is only logged
      const write = refreshBackup(file, bytes, io).catch((e: unknown) =>
        onBackupError(`${file}.backup`, e),
      );
      backupWrites.add(write);
      void write.finally(() => backupWrites.delete(write));
    }
    return { kind: "ok", value };
  }
  if (!setAside) return { kind: "broken" };
  // the broken bytes are kept first; until that copy is on the disk the file stays where it is
  let target: string;
  try {
    target = await fsp.realpath(file);
    await writeNewFile((n) => (n === 1 ? `${target}.corrupt` : `${target}.corrupt.${n}`), bytes);
  } catch {
    const saved = backup ? await readBackup(file, parse) : undefined;
    if (saved === undefined) return { kind: "reset", notice: RESET_NOTICE, memoryOnly: true };
    return {
      kind: "restored",
      value: saved.value,
      notice: BACKUP_UNSAVED_NOTICE,
      memoryOnly: true,
    };
  }
  const saved = backup ? await readBackup(file, parse) : undefined;
  if (saved === undefined) {
    try {
      await fsp.rm(target, { force: true });
    } catch {
      return { kind: "reset", notice: RESET_NOTICE, memoryOnly: true };
    }
    return { kind: "reset", notice: RESET_NOTICE, memoryOnly: false };
  }
  try {
    // over the broken file (through a symlink, to its target): the rename replaces it, so the
    // file is never missing, and the next start reads the backup's bytes
    await writeTextAtomic(file, saved.bytes, io);
  } catch {
    // the broken file is still in place: run from the backup's values, writing nothing
    return {
      kind: "restored",
      value: saved.value,
      notice: BACKUP_UNSAVED_NOTICE,
      memoryOnly: true,
    };
  }
  return { kind: "restored", value: saved.value, notice: BACKUP_NOTICE, memoryOnly: false };
}

/** Read errors that pass with time: a file another program holds. On Windows a scanner also
    shows as permission denied; elsewhere that is lasting, so it fails at once. */
const PASSING: ReadonlySet<string> = new Set(
  process.platform === "win32" ? ["EBUSY", "EPERM", "EACCES"] : ["EBUSY"],
);

/** Reads `file`, trying again for about 2 s (`RENAME_RETRY_MS`) while another program holds it
    (a Windows scanner can, for a moment). */
async function readWithRetry(io: SettingsIo, file: string): Promise<Buffer> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await io.readFile(file);
    } catch (e) {
      const wait = RENAME_RETRY_MS[attempt];
      if (wait === undefined || !PASSING.has((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** Errors that say the file itself can't be read (not held by another program for now): such a
    file may be moved aside for its backup. */
const REFUSED = new Set(["EACCES", "EPERM", "EISDIR"]);

/**
 * Moves `from` to the first free name `nameOf(1)`, `nameOf(2)`, …, never over a file there: a
 * hard link then an unlink (a rename would replace one), or, where links aren't allowed, a rename
 * to a name that was free. Needs only the folder's permission, not the file's. Returns the name.
 */
export async function moveToFree(
  io: SettingsIo,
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

/** Puts a moved file back at `to`, unless something is there now. Best effort. */
async function moveBack(io: SettingsIo, from: string, to: string): Promise<void> {
  try {
    await fsp.link(from, to);
    await fsp.unlink(from);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return;
    await fsp
      .lstat(to)
      .catch(() => renameWithRetry(io, from, to))
      .catch(() => {});
  }
}

/**
 * A file that stays unreadable, with a backup that reads: the file (a symlink's target) is moved
 * aside as `<name>.unreadable` (never deleted, never over an earlier one), and the backup written
 * in its place. If either step fails, the backup's values are used in memory only (and a moved
 * file is put back).
 */
async function replaceUnreadable<T>(
  file: string,
  saved: { value: T; bytes: Buffer },
  io: SettingsIo,
): Promise<JsonRead<T>> {
  const unsaved = {
    kind: "restored" as const,
    value: saved.value,
    notice: BACKUP_UNSAVED_NOTICE,
    memoryOnly: true,
  };
  let target: string;
  let aside: string;
  try {
    target = await fsp.realpath(file);
    aside = await moveToFree(io, target, (n) =>
      n === 1 ? `${target}.unreadable` : `${target}.unreadable.${n}`,
    );
  } catch {
    return unsaved;
  }
  try {
    await writeTextAtomic(file, saved.bytes, io);
  } catch {
    // put the original back where it was: the next start tries again
    await moveBack(io, aside, target);
    return unsaved;
  }
  return { kind: "restored", value: saved.value, notice: BACKUP_NOTICE, memoryOnly: false };
}

/** `<file>.backup` when it parses, with its bytes; undefined when missing or unusable. */
async function readBackup<T>(
  file: string,
  parse: (json: unknown) => T | undefined,
): Promise<{ value: T; bytes: Buffer } | undefined> {
  try {
    const bytes = await fsp.readFile(`${file}.backup`);
    const value = parse(parseJsonText(bytes));
    return value === undefined ? undefined : { value, bytes };
  } catch {
    return undefined;
  }
}

/**
 * Makes `<file>.backup` hold `bytes` (a clean read), unless it already does. Throws if it
 * can't. The
 * backup is the app's own file: written onto that name itself, never through a symlink there.
 */
async function refreshBackup(file: string, bytes: Buffer, io: SettingsIo): Promise<void> {
  const path = `${file}.backup`;
  try {
    const own = !(await fsp.lstat(path)).isSymbolicLink();
    if (own && (await fsp.readFile(path)).equals(bytes)) return;
  } catch {
    // none yet (or unreadable): write it
  }
  // a failure throws to the caller's log; a missing backup only matters if the file breaks
  // later, and the next start tries again
  await writeTextAtomic(path, bytes, io, { follow: false });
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

export async function renameWithRetry(io: SettingsIo, from: string, to: string): Promise<void> {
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
  io: SettingsIo,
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
  io: SettingsIo,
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
 * How a write's failure is told. `reported`: the caller tells the user itself (the page asked
 * for it and shows its own error, an import shows its own toast), so the queue's once-a-session
 * `onSaveFailed` is not used for it; only writes nobody asked for (state, a migration) use it.
 * One failure is then said once, never twice.
 */
export interface WriteOptions {
  reported?: boolean;
}

/** One write at a time, each after the last, and the first failure nobody reports reported once. */
export class WriteQueue {
  private queue: Promise<unknown> = Promise.resolve();
  private failed = false;
  /** Called the first time a save fails that its caller doesn't report (once per session), so
      the user can be told once. */
  onSaveFailed: ((e: unknown) => void) | undefined;

  run<T>(job: () => Promise<T>, options: WriteOptions = {}): Promise<T> {
    const run = this.queue.then(async () => {
      try {
        return await job();
      } catch (e) {
        if (!options.reported && !this.failed) {
          this.failed = true;
          try {
            this.onSaveFailed?.(e);
          } catch {
            // telling the user must not change the result
          }
        }
        throw e;
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A keyed file's content: its version (2 or newer), its values, and any other top-level field. */
export interface KeyedContent {
  version: number;
  values: Record<string, unknown>;
  rest: Record<string, unknown>;
}

/** A keyed file read as JSON: version 2 or newer, and a `values` object. Anything else is broken. */
export function parseKeyed(json: unknown): KeyedContent | undefined {
  if (!isRecord(json)) return undefined;
  const { version, values, ...rest } = json;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 2) return undefined;
  if (!isRecord(values)) return undefined;
  return { version, values: { ...values }, rest };
}

/** The user and machine files, and a project's `.kinetic/prefs.json` (project-local scope). */
export type KeyedFileName = "settings.json" | "machine.json" | "prefs.json";

/** A write waiting in the queue: what it will set and remove, worked out from the values then. */
export type PlannedWrite = (values: Readonly<Record<string, unknown>>) => {
  patch?: Record<string, unknown>;
  removed?: readonly string[];
};

export class KeyedFile {
  private readonly writes = new WriteQueue();
  /** Writes given to `setMany` or `update` that haven't finished, oldest first (for `flushSync`). */
  private readonly pending: PlannedWrite[] = [];

  private constructor(
    private readonly dir: string,
    private readonly name: KeyedFileName,
    private content: KeyedContent,
    private readonly io: SettingsIo,
    /** True when the file couldn't be read or set aside: changes stay in memory, never written. */
    private readonly memoryOnly: boolean,
  ) {}

  /** Never throws. A broken file is kept as `<name>.corrupt`, with a notice; see `readJsonFile`. */
  static async load(
    dir: string,
    name: KeyedFileName,
    ioPart: Partial<SettingsIo> = {},
    /** How the folder and a broken file are treated (see `readJsonFile`). */
    options: ReadOptions = {},
  ): Promise<{ file: KeyedFile; notice?: Notice; read: JsonRead<KeyedContent>["kind"] }> {
    const io = ioOf(ioPart);
    const read = await readJsonFile(dir, name, parseKeyed, { io: ioPart, ...options });
    const empty = (): KeyedContent => ({ version: 2, values: {}, rest: {} });
    switch (read.kind) {
      case "ok":
        return { file: new KeyedFile(dir, name, read.value, io, false), read: read.kind };
      case "missing":
        return { file: new KeyedFile(dir, name, empty(), io, false), read: read.kind };
      case "unreadable":
        return {
          file: new KeyedFile(dir, name, empty(), io, true),
          notice: read.notice,
          read: read.kind,
        };
      case "reset":
        return {
          file: new KeyedFile(dir, name, empty(), io, read.memoryOnly),
          notice: read.notice,
          read: read.kind,
        };
      case "restored":
        return {
          file: new KeyedFile(dir, name, read.value, io, read.memoryOnly),
          notice: read.notice,
          read: read.kind,
        };
      case "broken":
        // left where it is: never written over until it reads again (the caller says so)
        return { file: new KeyedFile(dir, name, empty(), io, true), read: read.kind };
    }
  }

  /** True when changes stay in memory and are never written (see `load`). */
  get isMemoryOnly(): boolean {
    return this.memoryOnly;
  }

  /** In memory only, never written: for a session whose files couldn't be updated. */
  static inMemory(dir: string, name: KeyedFileName, values: Record<string, unknown>): KeyedFile {
    return new KeyedFile(dir, name, { version: 2, values: { ...values }, rest: {} }, REAL_IO, true);
  }

  set onSaveFailed(cb: ((e: unknown) => void) | undefined) {
    this.writes.onSaveFailed = cb;
  }

  get onSaveFailed(): ((e: unknown) => void) | undefined {
    return this.writes.onSaveFailed;
  }

  /** The stored values, as they are in the file (unchecked: read them through `resolveValue`). */
  values(): Readonly<Record<string, unknown>> {
    return this.content.values;
  }

  set(id: string, value: unknown, options?: WriteOptions): Promise<void> {
    return this.setMany({ [id]: value }, [], options);
  }

  remove(id: string, options?: WriteOptions): Promise<void> {
    return this.setMany({}, [id], options);
  }

  /** Sets `patch` and removes `removed` in one write. Rejects, changing nothing, if the write fails. */
  setMany(
    patch: Record<string, unknown>,
    removed: readonly string[] = [],
    options?: WriteOptions,
  ): Promise<void> {
    return this.queued(
      () => ({ patch, removed }),
      () => this.write(patch, removed),
      options,
    );
  }

  /**
   * Writes the file now, synchronously: the values as they are plus every write still waiting
   * (see `writeJsonSync`). Nothing is written when no write is waiting or the file is memory-only.
   * A waiting `update` whose function throws is left out. `later`: writes the caller has queued
   * but not yet given to this file (project-local prefs), applied after the file's own. Never
   * throws.
   */
  flushSync(later: readonly PlannedWrite[] = []): void {
    const plans = [...this.pending, ...later];
    if (this.memoryOnly || plans.length === 0) return;
    let values: Record<string, unknown> = { ...this.content.values };
    for (const plan of plans) {
      try {
        const { patch = {}, removed = [] } = plan(values);
        values = { ...values, ...patch };
        for (const id of removed) delete values[id];
      } catch {
        // the rest is still worth writing
      }
    }
    const next = { ...this.content, values };
    if (writeJsonSync(this.dir, this.name, { version: next.version, values, ...next.rest }))
      this.content = next;
  }

  /** Runs `job` in the write queue, keeping `plan` in `pending` until it has finished. */
  private queued<T>(plan: PlannedWrite, job: () => Promise<T>, options?: WriteOptions): Promise<T> {
    this.pending.push(plan);
    const done = () => {
      const i = this.pending.indexOf(plan);
      if (i >= 0) this.pending.splice(i, 1);
    };
    const run = this.writes.run(job, options);
    run.then(done, done);
    return run;
  }

  /**
   * Runs `fn` on the values as they are once every earlier write has landed (in the write queue,
   * so no write in flight can make what it sees stale), then writes the `patch` and `removed` it
   * gives in one write, if there are any. Resolves with its `result`; rejects, changing nothing,
   * if the write fails.
   */
  update<T>(
    fn: (values: Readonly<Record<string, unknown>>) => {
      patch?: Record<string, unknown>;
      removed?: readonly string[];
      result: T;
    },
    options?: WriteOptions,
  ): Promise<T> {
    const run = async () => {
      // only the write counts as a failed save: a throwing `fn` is its caller's error
      let planned: ReturnType<typeof fn>;
      try {
        planned = fn(this.content.values);
      } catch (e) {
        return { threw: e };
      }
      const { patch = {}, removed = [], result } = planned;
      if (Object.keys(patch).length > 0 || removed.length > 0) await this.write(patch, removed);
      return { result };
    };
    return this.queued(fn, run, options).then((r) => {
      if ("threw" in r) throw r.threw;
      return r.result;
    });
  }

  private async write(patch: Record<string, unknown>, removed: readonly string[]): Promise<void> {
    const values = { ...this.content.values, ...patch };
    for (const id of removed) delete values[id];
    const next = { ...this.content, values };
    if (!this.memoryOnly) {
      await writeJsonAtomic(
        this.dir,
        this.name,
        { version: next.version, values: next.values, ...next.rest },
        this.io,
      );
    }
    this.content = next;
  }
}

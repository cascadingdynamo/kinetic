/**
 * A settings file keyed by setting id: `settings.json` (user scope) or `machine.json` (machine
 * scope) in the user data folder, `{ "version": 2, "values": { "<id>": value } }`. Values are
 * stored as they are: each is checked by the registry when read (`resolveValue`), so a bad value
 * costs only itself and stays in the file until that setting changes. Unknown ids, unknown top-level
 * fields and a newer `version` are kept on every write. Writes are atomic (temp file, then rename)
 * and run one at a time. Loading never throws (ADR 0009).
 *
 * Another Kinetic process may write the same file (`kinetic settings` beside the app, #104), so a
 * write holds the write lock (`write-lock.ts`) from a fresh read of the file through its rename,
 * and puts only its own changes on what it read: neither process ever writes back an old copy.
 */

import { constants } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { named, type Sentence, say } from "@kinetic/engine";
import type { Notice } from "../shared/notices.js";
import {
  type FileIo,
  ioOf,
  jsonFileText,
  moveToFree,
  numberedName,
  parseJsonText,
  placeAtFree,
  REAL_IO,
  RENAME_RETRY_MS,
  readStoreFile,
  readStoreSync,
  StoreWriter,
  writeJsonAtomic,
  writeNewFile,
  writeTextAtomic,
} from "./atomic-file.js";
import { LOCAL_FILE } from "./local-folder.js";
import {
  APPLIED_FIELD,
  applyPending,
  besideStale,
  type FileStamp,
  lockedNotice,
  markLost,
  newRecord,
  PendingLock,
  type PendingLog,
  type PendingRecord,
  removePending,
  setAsideStale,
  stampOf,
  startPending,
} from "./pending-file.js";
import { AsarPathError } from "./way-out.js";
import { WriteLocked, WriteLockFailed, withWriteLock, withWriteLockSync } from "./write-lock.js";

export {
  type FileIo,
  ioOf,
  MAX_SETTINGS_FILE_BYTES,
  moveToFree,
  numberedName,
  parseJsonText,
  RENAME_RETRY_MS,
  readStoreFile,
  renameWithRetry,
  type SyncIo,
  syncFolder,
  writeJsonAtomic,
  writeJsonSync,
  writeNewFile,
  writeTextAtomic,
} from "./atomic-file.js";

/** A broken file was reset to defaults: `name` is the file, `kept` its broken bytes' copy
    (`<name>.corrupt`), when that copy could be written. The copy is named by its name when it is
    in `folder`, the file's folder as `realpath` spells it (`realFolder`; `kept` comes from the
    file's real path too, so a short name or a linked folder never reads as elsewhere), else by its
    path (a linked file's copy goes beside the link's target). */
export function resetNotice(name: string, kept?: string, folder?: string): Notice {
  if (kept === undefined) return { key: "settings.notice.resetNotKept", file: name };
  const beside = folder === undefined || dirname(kept) === folder;
  return { key: "settings.notice.reset", file: name, kept: beside ? basename(kept) : kept };
}

/** The folder `file` is in, spelled as `io.realpath` spells the file's real path (a Windows 8.3
    short name expanded, a linked folder resolved), so paths from both compare; as given when it
    can't be resolved. */
async function realFolder(file: string, io: FileIo): Promise<string> {
  try {
    return await io.realpath(dirname(file));
  } catch {
    return dirname(file);
  }
}
/** A broken file was set aside and its backup (`<name>.backup`) is in use instead. */
export const BACKUP_NOTICE: Notice = { key: "settings.notice.backupUsed" };
/** As `BACKUP_NOTICE`, but the file couldn't be replaced: the backup's values stay in memory. */
export const BACKUP_UNSAVED_NOTICE: Notice = { key: "settings.notice.backupUnsaved" };

/** The notice for a file that can't be read at all (no permission, a folder in its place). */
export function unreadableNotice(e: unknown): Notice {
  return { key: "settings.notice.unreadable", reason: reasonOf(e) };
}

/** A short, plain reason for a failed read or write ("permission denied"), for the diagnostics log. */
export function reasonOf(e: unknown): Sentence {
  if (e instanceof AsarPathError) return e.why;
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EACCES" || code === "EPERM") return say`permission denied`;
  if (code === "ENOSPC") return say`the disk is full`;
  if (code === "EROFS") return say`the disk is read-only`;
  if (code === "EISDIR") return say`it is a folder`;
  if (code === "ENOTDIR") return say`its folder can't be used`;
  if (code === "EBUSY") return say`another program is using it`;
  if (code === "EFBIG") return say`it is too large`;
  if (code === "ENOTFILE") return say`it is not a regular file`;
  if (code === "ENOENT") return say`it or its folder is missing`;
  return code ? say`error ${named(String(code))}` : say`unknown error`;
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
  /** Held by another program after the retries (`backup` files only), in a folder that can be
      written: the backup's value (undefined: none), changes go to `<name>.pending` meanwhile. */
  | { kind: "locked"; value: T | undefined }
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
  io?: Partial<FileIo>;
  /** Told when a backup couldn't be written (for the log); a backup never fails a load. */
  onBackupError?: (path: string, error: unknown) => void;
  /** For the log: what happened to a pending file (`pending-file.ts`). */
  log?: PendingLog;
  /** Runs before each write, under the write lock: a throw refuses the write (`KeyedFile`). */
  beforeWrite?: () => Promise<void>;
  /** What to make of values that stand in for ones Kinetic lost (a backup or the defaults for a
      file it couldn't use, a file whose pending changes were damaged): used in their place, and
      written in the repair's own write (`KeyedFile`). Default: as they are. */
  standIn?: StandIn;
}

export type StandIn = (values: Readonly<Record<string, unknown>>) => Record<string, unknown>;

/** Backup writes still in flight: a load never waits for them (the bytes are in memory). */
const backupWrites = new Set<Promise<void>>();

/** Resolves once every backup write started so far has ended (tests; a quit needn't wait). */
export async function whenBackupsWritten(): Promise<void> {
  while (backupWrites.size > 0) await Promise.all([...backupWrites]);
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
    repairText,
  }: ReadOptions & {
    /** The text a repair writes in the file's place, from its backup's value (undefined: none, so
        the file starts over). Default: the backup's bytes, or no file. */
    repairText?: (saved: T | undefined) => string;
  } = {},
): Promise<JsonRead<T>> {
  const file = join(dir, name);
  const io = ioOf(ioPart);
  let bytes: Buffer;
  try {
    if (createDir) await io.mkdir(dir, true);
    bytes = await readWithRetry(io, file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (code === "ENOENT") return { kind: "missing" };
    const saved = backup && setAside ? await readBackup(file, parse, io) : undefined;
    // held by another program (still locked after the retries): never moved. Its backup (or
    // the defaults) until it reads, and this session's changes beside it (`pending-file.ts`),
    // where the folder can be written
    if (backup && setAside && passes(code) && (await canWrite(dir, io)))
      return { kind: "locked", value: saved?.value };
    if (saved === undefined) return { kind: "unreadable", notice: unreadableNotice(e) };
    // anything else (or a lock in a folder nothing can be written in): the backup, this session
    if (!refused(code))
      return {
        kind: "restored",
        value: saved.value,
        notice: BACKUP_UNSAVED_NOTICE,
        memoryOnly: true,
      };
    return replaceUnreadable(file, saved, repairText, io);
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
  let kept: string;
  try {
    target = await io.realpath(file);
    kept = await writeNewFile(numberedName(target, ".corrupt", 2), bytes, io);
  } catch {
    const saved = backup ? await readBackup(file, parse, io) : undefined;
    if (saved === undefined) return { kind: "reset", notice: resetNotice(name), memoryOnly: true };
    return {
      kind: "restored",
      value: saved.value,
      notice: BACKUP_UNSAVED_NOTICE,
      memoryOnly: true,
    };
  }
  const saved = backup ? await readBackup(file, parse, io) : undefined;
  if (saved === undefined) {
    try {
      if (repairText) await writeTextAtomic(file, repairText(undefined), io);
      else await io.rm(target);
    } catch {
      return {
        kind: "reset",
        notice: resetNotice(name, kept, await realFolder(file, io)),
        memoryOnly: true,
      };
    }
    return {
      kind: "reset",
      notice: resetNotice(name, kept, await realFolder(file, io)),
      memoryOnly: false,
    };
  }
  try {
    // over the broken file (through a symlink, to its target): the rename replaces it, so the
    // file is never missing, and the next start reads the backup's bytes
    await writeTextAtomic(file, repairText?.(saved.value) ?? saved.bytes, io);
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
export function passes(code: string | undefined): boolean {
  if (code === "EBUSY") return true;
  return process.platform === "win32" && (code === "EPERM" || code === "EACCES");
}

/** Reads `file` (`readStoreFile`), trying again for about 2 s (`RENAME_RETRY_MS`) while another
    program holds it (a Windows scanner can, for a moment). */
export async function readWithRetry(io: FileIo, file: string): Promise<Buffer> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readStoreFile(io, file);
    } catch (e) {
      const wait = RENAME_RETRY_MS[attempt];
      if (wait === undefined || !passes((e as NodeJS.ErrnoException).code)) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** True when files can be created in `dir` (a pending file could be written there). */
async function canWrite(dir: string, io: FileIo): Promise<boolean> {
  try {
    await io.access(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Errors that say the file itself can't be read (not held by another program for now): such a
    file may be moved aside for its backup. Permission denied only off Windows (there it is a
    lock: `passes`). */
function refused(code: string): boolean {
  if (code === "EISDIR") return true;
  return process.platform !== "win32" && (code === "EACCES" || code === "EPERM");
}

/**
 * Puts a moved file back at `to`, never over anything there now (`placeAtFree`: a name it can't
 * look at counts as taken). Best effort: when it can't, the moved file stays where it is.
 */
async function moveBack(io: FileIo, from: string, to: string): Promise<void> {
  await placeAtFree(io, from, to).catch(() => {});
}

/**
 * A file that stays unreadable, with a backup that reads: the file (a symlink's target) is moved
 * aside as `<name>.unreadable` (never deleted, never over an earlier one), and the backup
 * written in its place (`repairText`: that text instead, and `markLost` first, since the file is gone
 * between the two steps). If a step fails, the backup's values are used in memory only (and a
 * moved file is put back).
 */
async function replaceUnreadable<T>(
  file: string,
  saved: { value: T; bytes: Buffer },
  repairText: ((saved: T) => string) | undefined,
  io: FileIo,
): Promise<JsonRead<T>> {
  const unsaved = {
    kind: "restored" as const,
    value: saved.value,
    notice: BACKUP_UNSAVED_NOTICE,
    memoryOnly: true,
  };
  let target: string | undefined;
  let aside: string | undefined;
  let unmark: (() => Promise<void>) | undefined;
  try {
    const repair = repairText?.(saved.value);
    target = await io.realpath(file);
    if (repair !== undefined) unmark = await markLost(file, io);
    aside = await moveToFree(io, target, numberedName(target, ".unreadable", 2));
    await writeTextAtomic(file, repair ?? saved.bytes, io);
  } catch {
    // put the original back where it was: the next start tries again
    if (target && aside) await moveBack(io, aside, target);
    // the mark stays unless the file is there again
    if (target && unmark)
      await io
        .lstat(target)
        .then(unmark)
        .catch(() => {});
    return unsaved;
  }
  return { kind: "restored", value: saved.value, notice: BACKUP_NOTICE, memoryOnly: false };
}

/** `<file>.backup` when it parses, with its bytes; undefined when missing or unusable. */
async function readBackup<T>(
  file: string,
  parse: (json: unknown) => T | undefined,
  io: FileIo,
): Promise<{ value: T; bytes: Buffer } | undefined> {
  try {
    const bytes = await readStoreFile(io, `${file}.backup`);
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
async function refreshBackup(file: string, bytes: Buffer, io: FileIo): Promise<void> {
  const path = `${file}.backup`;
  try {
    const own = !(await io.lstat(path)).isSymbolicLink();
    if (own && (await readStoreFile(io, path)).equals(bytes)) return;
  } catch {
    // none yet (or unreadable): write it
  }
  // a failure throws to the caller's log; a missing backup only matters if the file breaks
  // later, and the next start tries again
  await writeTextAtomic(path, bytes, io, { follow: false });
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
  /** Writes that failed so far, reported or not (a restart's ending checks none failed during it). */
  failures = 0;
  /** Called the first time a save fails that its caller doesn't report (once per session), so
      the user can be told once. */
  onSaveFailed: ((e: unknown) => void) | undefined;

  run<T>(job: () => Promise<T>, options: WriteOptions = {}): Promise<T> {
    const run = this.queue.then(async () => {
      try {
        return await job();
      } catch (e) {
        this.failures++;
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

  /** Resolves once every job queued so far has ended, written or failed. */
  whenIdle(): Promise<void> {
    return this.queue.then(() => {});
  }
}

/** What one folded change came to: its result, or the error its own plan threw. */
export type FoldOutcome<R> = { ok: true; value: R } | { ok: false; error: unknown };

/**
 * Changes that fold: while a write is in flight (or queued), each later change joins the one
 * write waiting behind it instead of queueing its own, so a burst of changes is one more write
 * of the latest content, however slow the disk. `writeAll` gets the folded changes in order,
 * records each one's outcome (a change whose plan throws fails alone), then writes once; if that
 * write fails, every change in it rejects with the write's error. Each caller's promise settles
 * once the write holding its change has.
 */
export class FoldedWrites<C, R> {
  private waiting:
    | {
        changes: C[];
        outcomes: FoldOutcome<R>[];
        options: WriteOptions;
        done: PromiseWithResolvers<void>;
      }
    | undefined;
  private writing: typeof this.waiting;

  constructor(
    private readonly queue: WriteQueue,
    private readonly writeAll: (changes: readonly C[], outcomes: FoldOutcome<R>[]) => Promise<void>,
  ) {}

  pending(): C[] {
    return [...(this.writing?.changes ?? []), ...(this.waiting?.changes ?? [])];
  }

  /** The store now contains these changes. A flush during notification or lock
      cleanup starts from that result, even while the queue still owns this turn. */
  applied(): void {
    this.writing = undefined;
  }

  /** A synchronous takeover saved both batches. A cancelled shutdown must neither run
      them again nor fold a later edit into their completed write. */
  savedSync(outcomes: readonly FoldOutcome<R>[]): void {
    let i = 0;
    for (const batch of [this.writing, this.waiting]) {
      if (!batch) continue;
      for (let j = 0; j < batch.changes.length; j++) {
        const outcome = outcomes[i++];
        if (outcome) batch.outcomes[j] = outcome;
      }
      batch.changes.length = 0;
      batch.done.resolve();
    }
    this.waiting = undefined;
  }

  add(change: C, options: WriteOptions = {}): Promise<R> {
    let batch = this.waiting;
    if (!batch) {
      // reported only if every change in it is: one a caller doesn't report makes it unreported
      const b = {
        changes: [] as C[],
        outcomes: [] as FoldOutcome<R>[],
        options: { reported: true } as WriteOptions,
        done: Promise.withResolvers<void>(),
      };
      const run = this.queue.run(async () => {
        // from here on a new change waits for the next write
        if (this.waiting !== b) return;
        this.waiting = undefined;
        this.writing = b;
        try {
          await this.writeAll(b.changes, b.outcomes);
        } finally {
          this.writing = undefined;
        }
      }, b.options);
      run.then(b.done.resolve, b.done.reject);
      this.waiting = batch = b;
    }
    const i = batch.changes.push(change) - 1;
    if (!options.reported) batch.options.reported = false;
    const { outcomes } = batch;
    const own = () => outcomes[i];
    return batch.done.promise.then(
      () => {
        const o = own();
        if (o?.ok) return o.value;
        throw o ? o.error : new Error("a folded change was never planned");
      },
      (e: unknown) => {
        const o = own();
        throw o && !o.ok ? o.error : e;
      },
    );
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

/** A keyed file's content as written. */
const keyedJson = (c: KeyedContent) => ({ version: c.version, values: c.values, ...c.rest });

export class KeyedFile {
  private readonly writes = new WriteQueue();
  private readonly writer = new StoreWriter();
  private readonly folded = new FoldedWrites<PlannedWrite, unknown>(
    this.writes,
    (plans, outcomes) => this.writePlans(plans, outcomes),
  );
  /** While the file is locked: this session's changes (kept in `<name>.pending`) and the watch
      that reads the file again (`pending-file.ts`). */
  private lock: PendingLock | undefined;
  /** The freed file is in use, still inside `exclusive` while its pending file goes away. */
  private cleaningPending = false;
  private log: PendingLog | undefined;
  private beforeWrite: (() => Promise<void>) | undefined;
  private standIn: StandIn = (values) => ({ ...values });
  /** The file was held at the start: until it reads, the values are its backup's (or none). */
  private fromBackup = false;
  /** The app's own file: what can't be written yet waits in its pending file. */
  private keepsPending = false;
  /** Keys held across a deletion until the replacement file supplies them or we save them. */
  private held = new Set<string>();
  /** A notice that comes after the start (still locked after 30 s, or changes set aside). */
  onLateNotice: ((notice: Notice) => void) | undefined;
  /** Called once values from outside this process are in use: the locked file read (with the
      changes on top), or another process wrote the file. */
  onReloaded: (() => void) | undefined;

  private constructor(
    private readonly dir: string,
    private readonly name: KeyedFileName,
    private content: KeyedContent,
    private readonly io: FileIo,
    /** True when the file couldn't be read or set aside: changes stay in memory, never written. */
    private readonly memoryOnly: boolean,
  ) {}

  /** Never throws. A broken file is kept as `<name>.corrupt`, with a notice; see `readJsonFile`. */
  static async load(
    dir: string,
    name: KeyedFileName,
    ioPart: Partial<FileIo> = {},
    /** How the folder and a broken file are treated (see `readJsonFile`). */
    options: ReadOptions = {},
  ): Promise<{
    file: KeyedFile;
    /** The read's notice (see `readJsonFile`). */
    notice?: Notice;
    /** Every notice of this start: the read's, then a pending file's (set aside). */
    notices: Notice[];
    read: JsonRead<KeyedContent>["kind"];
  }> {
    // the file as found: Kinetic's own repair below (a backup put in its place) is not a change
    // made elsewhere (`startPending`)
    const found = options.backup ? await stampOf(join(dir, name), ioOf(ioPart)) : undefined;
    const r = await KeyedFile.open(dir, name, ioPart, options);
    r.file.log = options.log;
    r.file.beforeWrite = options.beforeWrite;
    r.file.keepsPending = options.backup === true;
    if (options.standIn) r.file.standIn = options.standIn;
    const notices = r.notice ? [r.notice] : [];
    // the app's own files: changes left from a session that ended while the file was locked
    if (!options.backup) return { ...r, notices };
    const notice = await r.file.startUp(r.read, found);
    if (notice) notices.push(notice);
    return { ...r, notices };
  }

  private static async open(
    dir: string,
    name: KeyedFileName,
    ioPart: Partial<FileIo>,
    options: ReadOptions,
  ): Promise<{ file: KeyedFile; notice?: Notice; read: JsonRead<KeyedContent>["kind"] }> {
    const io = ioOf(ioPart);
    const empty = (): KeyedContent => ({ version: 2, values: {}, rest: {} });
    const { standIn } = options;
    const inPlace = (c: KeyedContent) => (standIn ? { ...c, values: standIn(c.values) } : c);
    const read = await readJsonFile(dir, name, parseKeyed, {
      io: ioPart,
      ...options,
      ...(standIn
        ? { repairText: (saved) => jsonFileText(keyedJson(inPlace(saved ?? empty()))) }
        : {}),
    });
    switch (read.kind) {
      case "locked":
        // `startUp` begins the watch
        return {
          file: new KeyedFile(dir, name, read.value ?? empty(), io, false),
          read: read.kind,
        };
      case "ok":
        return { file: new KeyedFile(dir, name, read.value, io, false), read: read.kind };
      case "missing":
        return { file: new KeyedFile(dir, name, empty(), io, false), read: read.kind };
      case "unreadable":
        return {
          file: new KeyedFile(dir, name, inPlace(empty()), io, true),
          notice: read.notice,
          read: read.kind,
        };
      case "reset":
        return {
          file: new KeyedFile(dir, name, inPlace(empty()), io, read.memoryOnly),
          notice: read.notice,
          read: read.kind,
        };
      case "restored":
        return {
          file: new KeyedFile(dir, name, inPlace(read.value), io, read.memoryOnly),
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

  private get path(): string {
    return join(this.dir, this.name);
  }

  /** A project's prefs.json, not one of the app's own files. */
  private get inProject(): boolean {
    return LOCAL_FILE === this.name;
  }

  /** The folder whose `.kinetic` has this file's write lock: the project's for its prefs.json. */
  private get lockDir(): string {
    return this.inProject ? dirname(this.dir) : this.dir;
  }

  /** Runs `job` holding the write lock, so no other Kinetic process writes the file meanwhile.
      The lock's own dozen small steps don't go through `io`: the slow-disk mode, which is there to
      slow the read and the write, would make each save of one setting take three times as long. */
  private async exclusive<T>(job: () => Promise<T>): Promise<T> {
    try {
      return await withWriteLock(this.lockDir, job);
    } catch (e) {
      // the disk's own error: what the caller reports
      throw e instanceof WriteLockFailed ? e.cause : e;
    }
  }

  private heldValues() {
    return Object.fromEntries(
      Object.entries(this.content.values).filter(([id]) => this.held.has(id)),
    );
  }

  /** True if the values changed, undefined if the bytes were broken. */
  private adopt(bytes: Buffer): boolean | undefined {
    let read: KeyedContent | undefined;
    try {
      read = parseKeyed(parseJsonText(bytes));
    } catch {
      // not JSON
    }
    if (read === undefined) return;
    if (this.held.size) {
      // Once a key appears on disk, a later absence is a reset by another writer.
      for (const id of Object.keys(read.values)) this.held.delete(id);
      read.values = { ...this.heldValues(), ...read.values };
    }
    if (isDeepStrictEqual(read, this.content)) return false;
    this.content = read;
    return true;
  }

  /** True when the content changed, undefined without a usable file. A temporary read error rejects. */
  private async takeOutside(): Promise<boolean | undefined> {
    if (this.memoryOnly || this.lock) return;
    const before = this.content;
    let bytes: Buffer;
    try {
      bytes = await readWithRetry(this.io, this.path);
    } catch (e) {
      if (this.content !== before) return;
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (code === "ENOENT") this.held = new Set(Object.keys(this.content.values));
      else if (!refused(code)) throw e;
      return;
    }
    if (this.content === before) return this.adopt(bytes);
  }

  private reloaded(): void {
    try {
      this.onReloaded?.();
    } catch {
      // listeners must not undo the save
    }
  }

  /** Takes another process's changes now, if there are any (`onReloaded` hears of them). Never
      rejects: a file that can't be read is read again by the next write. */
  refresh(): Promise<void> {
    return this.writes.run(async () => {
      const changed = await this.takeOutside().catch(() => undefined);
      if (changed === undefined) return;
      // Save the merged content without treating held values as explicit edits.
      if (this.held.size)
        void this.fold(() => ({ write: this.held.size > 0, result: 0 })).catch(() => {});
      if (changed) this.reloaded();
    });
  }

  /** `values` with `record`'s changes on top. */
  private withChanges(values: KeyedContent["values"], record: PendingRecord) {
    return applyPending(record.lost ? this.standIn(values) : values, record.changes);
  }

  /** The content with `record`'s changes on top and its id recorded (applied once only). */
  private withPending(c: KeyedContent, record: PendingRecord): KeyedContent {
    return {
      ...c,
      values: this.withChanges(c.values, record),
      rest: { ...c.rest, [APPLIED_FIELD]: record.id },
    };
  }

  /**
   * At the start: a pending file left beside the file is applied (saved, then deleted), set
   * aside when the file changed elsewhere since (the returned notice), or skipped when it was
   * applied before. A locked file: its changes are kept on top, and the watch begins.
   */
  private async startUp(
    read: JsonRead<unknown>["kind"],
    found: FileStamp | undefined,
  ): Promise<Notice | undefined> {
    const locked = read === "locked";
    const pending = await startPending(
      this.path,
      this.content.rest[APPLIED_FIELD],
      { locked, repaired: read === "restored" || read === "reset", found },
      this.io,
      this.log,
    );
    if (locked) {
      const record = pending.kind === "apply" ? pending.record : newRecord(found);
      if (pending.kind === "apply")
        this.content = { ...this.content, values: this.withChanges(this.content.values, record) };
      this.fromBackup = true;
      this.holdBeside(record, pending.kind === "apply");
      return undefined;
    }
    if (pending.kind === "stale") {
      const values = besideStale(this.content.values, pending.record, this.standIn);
      if (!isDeepStrictEqual(values, this.content.values)) {
        this.content = { ...this.content, values };
        try {
          // before the move: a stop between the two finds the changes stale again
          await writeJsonAtomic(this.dir, this.name, keyedJson(this.content), this.io);
        } catch {
          return undefined; // the changes stay there, stale, for the next start
        }
      }
      return setAsideStale(this.path, this.io, this.log);
    }
    if (pending.kind !== "apply") return undefined;
    const next = this.withPending(this.content, pending.record);
    if (!this.memoryOnly) {
      try {
        await writeJsonAtomic(this.dir, this.name, keyedJson(next), this.io);
      } catch {
        // the pending file stays, and takes this session's changes too until a save works: a write
        // reads the file again first, so the changes must not be in memory alone
        this.content = next;
        this.holdBeside(pending.record, true);
        return undefined;
      }
      await removePending(this.path, this.io, this.log);
    }
    this.content = next;
    return undefined;
  }

  /** The writer that holds the lock may still supply some of the missing keys. */
  private waitForWriter(): void {
    const record = newRecord(undefined);
    if (this.held.size) record.changes.fill = this.heldValues();
    this.holdBeside(record, false);
  }

  /** From now on changes go to the pending file, until the watch finds the file free. */
  private holdBeside(record: PendingRecord, written: boolean): void {
    this.lock = new PendingLock(
      this.path,
      this.io,
      record,
      written,
      // the write lock first: changes meanwhile don't wait for it, they go to the pending file
      () =>
        this.exclusive(() => this.writes.run(() => this.lockFreed().catch(() => false))).catch(
          () => false,
        ),
      () => this.onLateNotice?.(lockedNotice(this.path)),
      {
        standIn: this.standIn,
        values: () => {
          const outside = parseKeyed(parseJsonText(readStoreSync(this.path)));
          if (!outside) throw new Error("Could not read outside choices");
          return outside.values;
        },
      },
    );
  }

  /** Ends the background reads of a locked file (the app quits); the pending file stays. */
  stop(): void {
    this.lock?.stop();
  }

  /**
   * The locked file reads again (in the write queue, under the write lock). Its values with this
   * session's changes on top are saved, the pending file deleted, and saving goes back to normal;
   * if it was changed elsewhere meanwhile, the changes are set aside instead and its values taken
   * as they are. One that isn't there is made from what this session uses.
   * False to try later.
   */
  private async lockFreed(): Promise<boolean> {
    const lock = this.lock;
    if (!lock) return true;
    let read: KeyedContent | undefined;
    const bytes = await readStoreFile(this.io, this.path).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
    try {
      if (bytes) read = parseKeyed(parseJsonText(bytes));
    } catch {
      // not JSON: below
    }
    let next: KeyedContent;
    const outside = read;
    const stale =
      outside !== undefined &&
      (await lock.checkStale({
        values: outside.values,
        standIn: this.standIn,
        save: async (values) => {
          read = { ...outside, values };
          await writeJsonAtomic(this.dir, this.name, keyedJson(read), this.io);
        },
      }));
    if (stale === "retry") return false;
    if (read) next = lock.written && !stale ? this.withPending(read, lock.record) : read;
    else {
      // broken: kept as .corrupt (once); what this session uses (backup and changes) replaces it
      if (bytes) await lock.keepCorrupt(bytes);
      const { values } = this.content;
      next = {
        ...this.content,
        // the choices made this session are the user's own; the backup under them may be old
        values: this.fromBackup ? applyPending(this.standIn(values), lock.record.changes) : values,
        rest: lock.written
          ? { ...this.content.rest, [APPLIED_FIELD]: lock.record.id }
          : this.content.rest,
      };
    }
    const save = () => writeJsonAtomic(this.dir, this.name, keyedJson(next), this.io);
    if (next !== read && !(await lock.join(save))) return false;
    this.lock = undefined;
    this.fromBackup = false;
    this.held.clear();
    this.content = next;
    this.cleaningPending = true;
    try {
      const notice = await lock.finish(stale, this.log);
      if (notice) this.onLateNotice?.(notice);
    } finally {
      this.cleaningPending = false;
    }
    this.reloaded();
    return true;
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
    // written even when empty, as it always was
    return this.fold(() => ({ patch, removed, result: undefined, write: true }), options);
  }

  /**
   * Writes the file now, synchronously: the values as they are plus every write still waiting
   * (see `writeJsonSync`), on top of what another process wrote meanwhile. While another process
   * holds the write lock the changes go to the pending file, which the next start puts on top (a
   * project's prefs have none: written without the lock). Nothing is written when no write is waiting or the file is
   * memory-only.
   * A waiting `update` whose function throws is left out. `later`: writes the caller has queued
   * but not yet given to this file (project-local prefs), applied after the file's own. Never
   * throws. True when everything it holds is on disk (or beside it in the pending file); false
   * when the write failed or a memory-only file holds changes (a restart would lose them).
   */
  flushSync(later: readonly PlannedWrite[] = []): boolean {
    const plans = [...this.folded.pending(), ...later];
    if (this.memoryOnly) return !this.unsaved && plans.length === 0;
    if (plans.length === 0) return true;
    if (this.lock) return this.flushPlans(plans);
    const write = () => {
      const current = this.writer.readForFlush(this.path);
      if (!current) return false;
      const { bytes, landed } = current;
      if (landed) {
        // An outside save since our rename wins, even on the same key.
        this.held.clear();
        if (!bytes || this.adopt(bytes) === undefined) return false;
        this.folded.applied();
        const remaining = [...this.folded.pending(), ...later];
        return !remaining.length || this.flushPlans(remaining);
      }
      if (bytes) this.adopt(bytes);
      return this.flushPlans(plans);
    };
    // Reuse lockFreed's turn even when a file blocks .kinetic. Starting a new pending file
    // here would put the last save under the very name being moved or deleted.
    if (this.cleaningPending) return write();
    const done = withWriteLockSync(this.lockDir, write);
    if (done) return done.value;
    // shortcut: what another process writes between this read and rename is lost, which beats
    // surely losing the changes; give a project's prefs a pending file if that ever shows
    if (this.inProject) return write();
    this.waitForWriter();
    return this.flushPlans(plans);
  }

  private flushPlans(plans: readonly PlannedWrite[]): boolean {
    const outcomes: FoldOutcome<unknown>[] = [];
    const { values, patch, removed } = this.planChanges(plans, outcomes);
    if (this.lock) {
      // locked: the changes go beside it, as every write does meanwhile
      if (!this.lock.addSync(this.dir, this.name, [{ patch, removed }])) return false;
      this.content = { ...this.content, values };
      this.folded.savedSync(outcomes);
      return true;
    }
    const next = { ...this.content, values };
    if (!this.writer.saveSync(this.dir, this.name, keyedJson(next))) return false;
    this.held.clear();
    this.content = next;
    this.folded.savedSync(outcomes);
    return true;
  }

  /** Resolves once every change asked for so far is written (or its write has failed). */
  whenWritten(): Promise<void> {
    return this.writes.whenIdle();
  }

  /** Writes of this file that failed so far (`WriteQueue.failures`). */
  failedWrites(): number {
    return this.writes.failures;
  }

  /**
   * The folded changes' plans, run in order on the values as each earlier one leaves them, then
   * one write of what they set and remove together (see `FoldedWrites`).
   */
  private async writePlans(
    plans: readonly PlannedWrite[],
    outcomes: FoldOutcome<unknown>[],
  ): Promise<void> {
    if (this.memoryOnly || this.lock) return this.runPlans(plans, outcomes);
    try {
      await this.exclusive(async () => {
        await this.beforeWrite?.();
        if (!plans.length) return;
        const outside = await this.takeOutside();
        try {
          await this.runPlans(plans, outcomes);
        } finally {
          if (outside) this.reloaded();
        }
      });
    } catch (e) {
      // nothing ran. Another process keeps the lock: the changes wait beside the file
      if (!(e instanceof WriteLocked) || !this.keepsPending) throw e;
      if (!plans.length) return;
      if (!this.lock) this.waitForWriter();
      await this.runPlans(plans, outcomes);
    }
  }

  private async runPlans(
    plans: readonly PlannedWrite[],
    outcomes: FoldOutcome<unknown>[],
  ): Promise<void> {
    const { patch, removed, force } = this.planChanges(plans, outcomes);
    if (force || Object.keys(patch).length > 0 || removed.length > 0)
      await this.write(patch, removed);
    this.folded.applied();
  }

  private planChanges(plans: readonly PlannedWrite[], outcomes: FoldOutcome<unknown>[]) {
    let values: Record<string, unknown> = { ...this.content.values };
    const patch: Record<string, unknown> = {};
    const removed = new Set<string>();
    let force = false;
    for (const plan of plans) {
      // only the write counts as a failed save: a throwing plan is its caller's error
      let planned: ReturnType<PlannedWrite> & { result?: unknown; write?: boolean };
      try {
        planned = plan(values);
      } catch (e) {
        outcomes.push({ ok: false, error: e });
        continue;
      }
      const { patch: p = {}, removed: r = [] } = planned;
      if (planned.write) force = true;
      values = { ...values, ...p };
      for (const [id, v] of Object.entries(p)) {
        patch[id] = v;
        removed.delete(id);
      }
      for (const id of r) {
        delete values[id];
        delete patch[id];
        removed.add(id);
      }
      outcomes.push({ ok: true, value: planned.result });
    }
    return { values, patch, removed: [...removed], force };
  }

  /**
   * Runs `fn` on the values as they are once every earlier write has landed (in the write queue,
   * so no write in flight can make what it sees stale) and every change folded before it is
   * applied, then writes the `patch` and `removed` it gives, if there are any, in one write with
   * the changes folded beside it (`FoldedWrites`). Resolves with its `result`; rejects, changing
   * nothing, if the write fails.
   */
  update<T>(
    fn: (values: Readonly<Record<string, unknown>>) => {
      patch?: Record<string, unknown>;
      removed?: readonly string[];
      result: T;
    },
    options?: WriteOptions,
  ): Promise<T> {
    return this.fold(fn, options);
  }

  /** `update`, where `write` makes the change write the file even when it changes nothing. */
  private fold<T>(
    fn: (values: Readonly<Record<string, unknown>>) => {
      patch?: Record<string, unknown>;
      removed?: readonly string[];
      result: T;
      write?: boolean;
    },
    options?: WriteOptions,
  ): Promise<T> {
    return this.folded.add(fn, options) as Promise<T>;
  }

  private async write(patch: Record<string, unknown>, removed: readonly string[]): Promise<void> {
    const values = { ...this.content.values, ...patch };
    for (const id of removed) delete values[id];
    const next = { ...this.content, values };
    if (this.lock) {
      // locked: only this session's changes, beside it; never the file or its backup
      if (!(await this.lock.add(patch, removed))) return;
    } else if (!this.memoryOnly) {
      if (!(await this.writer.write(this.path, keyedJson(next), this.io))) return;
      this.held.clear();
    } else this.unsaved = true;
    this.content = next;
  }

  /** A change was made that only memory holds (`memoryOnly`): a restart would lose it. */
  private unsaved = false;
}

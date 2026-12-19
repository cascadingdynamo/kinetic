/**
 * Changes made while a settings file is locked (another program holds it, `readJsonFile` says
 * "locked"): kept in `<name>.pending` beside it, holding only the keys changed (a reset is a
 * removal), never in the locked file or its backup. A `LockWatch` keeps trying to read the real
 * file in the background; once it reads, the store loads it, puts the pending changes on top and
 * saves as usual, then deletes the pending file. A pending file found at start is applied the same
 * way. Each pending file has an `id`, and the save that applies it records it in the file
 * (`pendingApplied`), so a pending file whose delete failed is never applied twice. One made for
 * a file that was rewritten elsewhere meanwhile (its size or time differ from `base`, and it is
 * newer than the pending file's last write) is never applied: it is moved to `.pending.stale`.
 * v0.7 and older never read these names.
 */
import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Notice } from "../shared/notices.js";
import {
  copyToFreeSync,
  type FileIo,
  jsonFileText,
  moveToFree,
  numberedName,
  parseJsonText,
  RENAME_RETRY_MS,
  readStoreFile,
  StoreWriter,
  stampSync,
  writeNewFile,
} from "./atomic-file.js";

/** Explicit changes win over the file. Values held across a deletion fill only missing keys. */
export interface PendingChanges {
  fill?: Record<string, unknown>;
  set: Record<string, unknown>;
  removed: string[];
}

/** A settings file's size and time of last change. */
export interface FileStamp {
  mtimeMs: number;
  size: number;
}

/** A pending file: its id, the locked file's stamp when the lock began, and the changes. */
export interface PendingRecord {
  id: string;
  /** An earlier pending file was damaged: changes it held are lost, so the values under these may
      not be the user's last (`StandIn`, keyed-file.ts). */
  lost?: true;
  base?: FileStamp;
  changes: PendingChanges;
}

/** For the log (the diagnostics log in the app). */
export type PendingLog = (message: string, data: Record<string, unknown>) => void;

export const PENDING_SUFFIX = ".pending";
/** The field of a settings file naming the last pending file applied to it. */
export const APPLIED_FIELD = "pendingApplied";
/** Said once if a file is still locked this long after the start (ms). */
export const LOCKED_NOTICE_AFTER_MS = 30_000;
/** Another program has held `file` for `LOCKED_NOTICE_AFTER_MS`: the notice names it. */
export function lockedNotice(file: string): Notice {
  return { key: "settings.notice.locked", file: basename(file) };
}
/** A settings file changed elsewhere while it was locked: the changes made meanwhile are in
    `kept` (the set-aside pending file, or the pending file itself when it couldn't move). */
export function staleNotice(file: string, kept: string): Notice {
  return { key: "settings.notice.pendingStale", file: basename(file), kept: basename(kept) };
}
/** Waits between tries to read a locked file, the last repeated. */
export const LOCK_RETRY_MS = [1000, 2000, 4000, 8000, 16000, 30000];

export const emptyPending = (): PendingChanges => ({ set: {}, removed: [] });

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isStamp = (v: unknown): v is FileStamp =>
  isRecord(v) && typeof v.mtimeMs === "number" && typeof v.size === "number";

/** A pending file's JSON, or undefined when it is none. */
export function parsePending(json: unknown): PendingRecord | undefined {
  if (!isRecord(json) || typeof json.id !== "string") return undefined;
  if (!isRecord(json.set) || !Array.isArray(json.removed)) return undefined;
  if (json.fill !== undefined && !isRecord(json.fill)) return undefined;
  if (!json.removed.every((k) => typeof k === "string")) return undefined;
  if (json.base !== undefined && !isStamp(json.base)) return undefined;
  return {
    id: json.id,
    ...(json.lost === true ? { lost: true } : {}),
    ...(json.base ? { base: { mtimeMs: json.base.mtimeMs, size: json.base.size } } : {}),
    changes: {
      ...(json.fill ? { fill: { ...json.fill } } : {}),
      set: { ...json.set },
      removed: [...(json.removed as string[])],
    },
  };
}

/** `path`'s stamp, or undefined when it can't be read. */
export async function stampOf(path: string, io: FileIo): Promise<FileStamp | undefined> {
  try {
    const st = await io.stat(path);
    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return undefined;
  }
}

/** A new pending record for a lock that began when `file` had `base`. */
export const newRecord = (base: FileStamp | undefined): PendingRecord => ({
  id: randomUUID(),
  ...(base ? { base } : {}),
  changes: emptyPending(),
});

/**
 * The pending changes left beside `file`, or undefined when there are none. One that can't be
 * read as pending changes is kept as `<file>.pending.corrupt` (never applied), and a record in its
 * place says that changes were lost, until it is applied.
 */
export async function readPending(file: string, io: FileIo): Promise<PendingRecord | undefined> {
  const path = `${file}${PENDING_SUFFIX}`;
  let bytes: Buffer;
  try {
    bytes = await readStoreFile(io, path);
  } catch {
    return undefined;
  }
  let pending: PendingRecord | undefined;
  try {
    pending = parsePending(parseJsonText(bytes));
  } catch {
    // not JSON: below
  }
  if (pending) return pending;
  const record: PendingRecord = { ...newRecord(undefined), lost: true };
  try {
    await writeNewFile(numberedName(path, ".corrupt", 2), bytes, io);
    await writePending(file, record, io);
  } catch {
    return undefined; // left where it is, for the next start; still never applied
  }
  return record;
}

/**
 * Before Kinetic moves `file` away to put a stand-in there: `.pending` says that what it held is
 * lost, so a stop before the stand-in is written never reads as "no settings yet". Changes already
 * there stay, without their base (the repair itself changes the file). Returns how to take the
 * mark back. Throws when it can't be made (a damaged pending file that couldn't be kept, too).
 */
export async function markLost(file: string, io: FileIo): Promise<() => Promise<void>> {
  const before = await readPending(file, io);
  if (before) {
    const { id, changes } = before;
    await writePending(file, { id, lost: true, changes }, io);
    return () => writePending(file, before, io);
  }
  const record: PendingRecord = { ...newRecord(undefined), lost: true };
  await io.writeNew(`${file}${PENDING_SUFFIX}`, jsonFileText(pendingJson(record)));
  return () => removePending(file, io);
}

/**
 * `values` of a file changed elsewhere since `r`, whose changes are not applied: each value they
 * changed as `standIn` has it, since one of the two was the user's last.
 */
export function besideStale(
  values: Readonly<Record<string, unknown>>,
  r: PendingRecord,
  standIn: (values: Readonly<Record<string, unknown>>) => Record<string, unknown>,
): Record<string, unknown> {
  return { ...values, ...stalePatch(values, r, standIn) };
}

/** Only the choices that need a reset. A new pending file mustn't pin unrelated outside values. */
function stalePatch(
  values: Readonly<Record<string, unknown>>,
  r: PendingRecord,
  standIn: (values: Readonly<Record<string, unknown>>) => Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  const marked = standIn(values);
  for (const k of [...Object.keys(r.changes.set), ...r.changes.removed])
    if (Object.hasOwn(marked, k) && !isDeepStrictEqual(marked[k], values[k])) next[k] = marked[k];
  return next;
}

/** Apply the held values below the current file and the user's edits above it. */
export function applyPending(
  record: Readonly<Record<string, unknown>>,
  p: PendingChanges,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...p.fill, ...record, ...p.set };
  for (const k of p.removed) delete next[k];
  return next;
}

/** `p` with `patch` set and `removed` removed after it. */
export function addToPending(
  p: PendingChanges,
  patch: Readonly<Record<string, unknown>>,
  removed: readonly string[] = [],
): PendingChanges {
  const fill = { ...p.fill };
  const set = { ...p.set, ...patch };
  const gone = new Set(p.removed);
  for (const k of Object.keys(patch)) {
    delete fill[k];
    gone.delete(k);
  }
  for (const k of removed) {
    delete fill[k];
    delete set[k];
    gone.add(k);
  }
  return { ...(Object.keys(fill).length ? { fill } : {}), set, removed: [...gone] };
}

const pendingJson = (r: PendingRecord) => ({
  version: 1,
  id: r.id,
  ...(r.lost ? { lost: true } : {}),
  ...(r.base ? { base: r.base } : {}),
  ...(r.changes.fill ? { fill: r.changes.fill } : {}),
  set: r.changes.set,
  removed: r.changes.removed,
});

/** Writes the pending file beside `file` (atomic and flushed; onto that name itself). */
export async function writePending(
  file: string,
  r: PendingRecord,
  io: FileIo,
  writer = new StoreWriter(),
): Promise<void> {
  await writer.write(`${file}${PENDING_SUFFIX}`, pendingJson(r), io, false);
}

/** As `writePending`, synchronously (the session is ending). Never throws. */
export function writePendingSync(
  dir: string,
  name: string,
  r: PendingRecord,
  writer = new StoreWriter(),
): boolean {
  return writer.saveSync(dir, `${name}${PENDING_SUFFIX}`, pendingJson(r));
}

/**
 * Deletes the pending file beside `file`, trying again for about 2 s (Windows may hold it for a
 * moment). If it still can't, it is logged: the id saved in the file keeps it from being applied
 * again. Never throws.
 */
export async function removePending(file: string, io: FileIo, log?: PendingLog): Promise<void> {
  const path = `${file}${PENDING_SUFFIX}`;
  for (let attempt = 0; ; attempt++) {
    try {
      await io.rm(path);
      return;
    } catch (e) {
      const wait = RENAME_RETRY_MS[attempt];
      if (wait === undefined) {
        log?.("Could not delete a settings pending file", { file: path, error: String(e) });
        return;
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/**
 * True when `file` was changed elsewhere after the pending file was made for it: its stamp is not
 * the one the lock began with, and it is newer than the pending file's last write.
 */
export async function isStale(
  r: PendingRecord,
  file: string,
  io: FileIo,
  /** The file's stamp as found (before the start read it); now when not given. */
  found?: FileStamp,
): Promise<boolean> {
  if (!r.base) return false;
  const now = found ?? (await stampOf(file, io));
  const pending = await stampOf(`${file}${PENDING_SUFFIX}`, io);
  return staleAt(r.base, now, pending);
}

function staleAt(
  base: FileStamp,
  now: FileStamp | undefined,
  pending: FileStamp | undefined,
): boolean {
  if (!now || !pending) return false;
  const changed = now.mtimeMs !== base.mtimeMs || now.size !== base.size;
  return changed && now.mtimeMs > pending.mtimeMs;
}

function keptStale(file: string, aside: string, log?: PendingLog): Notice {
  log?.(
    "A settings file changed elsewhere while it was locked; its pending changes were set aside",
    { file, aside },
  );
  return staleNotice(file, aside);
}

/** Moves the pending file to `.pending.stale` (then `.stale.2`, …: never over one), logged. The
    notice names where the changes are now. */
export async function setAsideStale(file: string, io: FileIo, log?: PendingLog): Promise<Notice> {
  const path = `${file}${PENDING_SUFFIX}`;
  try {
    const aside = await moveToFree(io, path, numberedName(path, ".stale", 2));
    return keptStale(file, aside, log);
  } catch (e) {
    // left where it is: the next start finds it stale again
    log?.("Could not set aside a stale settings pending file", { file: path, error: String(e) });
    return staleNotice(file, path);
  }
}

/** What a pending file found at start means. */
export type StartPending =
  | { kind: "none" }
  /** Changed elsewhere since: the caller sets it aside (`setAsideStale`). */
  | { kind: "stale"; record: PendingRecord }
  | { kind: "apply"; record: PendingRecord };

/**
 * The pending file beside `file` at start. Already applied (its id is `appliedId`): deleted,
 * nothing to do. Made for a file changed elsewhere since: "stale", unless the file
 * is still locked (then that is decided when the lock clears) or Kinetic repaired it at this
 * start. Otherwise its changes apply.
 */
export async function startPending(
  file: string,
  appliedId: unknown,
  /** How the start found the file: still `locked` (decided when it clears), `repaired` by
      Kinetic itself (its backup or defaults put in its place: never "changed elsewhere"), and
      its stamp before the start read it (Kinetic's own repair doesn't count). */
  at: { locked: boolean; repaired: boolean; found: FileStamp | undefined },
  io: FileIo,
  log?: PendingLog,
): Promise<StartPending> {
  const record = await readPending(file, io);
  if (!record) return { kind: "none" };
  if (record.id === appliedId) {
    await removePending(file, io, log);
    return { kind: "none" };
  }
  if (!at.locked && !at.repaired && at.found && (await isStale(record, file, io, at.found))) {
    return { kind: "stale", record };
  }
  return { kind: "apply", record };
}

/**
 * A store's lock episode: the pending record (and whether its file was written), the watch, and
 * the one `.corrupt` copy a broken file found when it clears gets.
 */
export class PendingLock {
  private copied: string | undefined;
  private reading: PendingRecord | undefined;
  private stale: { record: PendingRecord; reset: Record<string, unknown> } | undefined;
  private aside: string | undefined;
  private readonly writer = new StoreWriter();
  readonly watch: LockWatch;

  constructor(
    private readonly file: string,
    private readonly io: FileIo,
    public record: PendingRecord,
    /** True once the pending file holds this episode's changes. */
    public written: boolean,
    onFree: (bytes: Buffer | undefined) => Promise<boolean>,
    onLong: () => void,
    private readonly atEnd?: {
      values: () => Record<string, unknown>;
      standIn: (values: Readonly<Record<string, unknown>>) => Record<string, unknown>;
    },
  ) {
    this.watch = new LockWatch(file, io, onFree, onLong, (active) => {
      this.reading = active ? this.record : undefined;
    });
  }

  /** From the watch's first read, a final save must check the stamps before rewriting
      .pending would make stale changes look new. Keep the original until its replacement
      is ready. Only a conflicting choice needs a synchronous read of outside values. */
  private recordForEdit(ending: boolean): PendingRecord {
    const record = this.record;
    let reset = this.stale?.record === record ? this.stale.reset : undefined;
    if (!reset) {
      if (!ending || this.reading !== record || !this.written || !record.base) return record;
      if (!staleAt(record.base, stampSync(this.file), stampSync(`${this.file}${PENDING_SUFFIX}`)))
        return record;
      const guard = this.atEnd;
      reset =
        guard && Object.keys(stalePatch({}, record, guard.standIn)).length
          ? stalePatch(guard.values(), record, guard.standIn)
          : {};
    }
    const fresh = newRecord(undefined);
    fresh.changes.set = reset;
    return fresh;
  }

  /** False when a last save took over and already updated the store, including this change. */
  async add(
    patch: Readonly<Record<string, unknown>>,
    removed: readonly string[] = [],
  ): Promise<boolean> {
    const before = this.record;
    const record = this.recordForEdit(false);
    if (record !== before && !this.aside) {
      const path = `${this.file}${PENDING_SUFFIX}`;
      const bytes = await readStoreFile(this.io, path);
      if (this.record !== before) return false;
      this.aside = await writeNewFile(numberedName(path, ".stale", 2), bytes, this.io);
      if (this.record !== before) return false;
    }
    const next = { ...record, changes: addToPending(record.changes, patch, removed) };
    await writePending(this.file, next, this.io, this.writer);
    if (this.record !== before) return false;
    this.record = next;
    this.written = true;
    return true;
  }

  /** As `add`, synchronously, for several changes (the session is ending). False if not written. */
  addSync(
    dir: string,
    name: string,
    changes: readonly { patch: Readonly<Record<string, unknown>>; removed?: readonly string[] }[],
  ): boolean {
    let record: PendingRecord;
    try {
      record = this.recordForEdit(true);
      if (record !== this.record && !this.aside) {
        const path = `${this.file}${PENDING_SUFFIX}`;
        this.aside = copyToFreeSync(path, numberedName(path, ".stale", 2));
      }
    } catch {
      return false;
    }
    let c = record.changes;
    for (const { patch, removed = [] } of changes) c = addToPending(c, patch, removed);
    const next = { ...record, changes: c };
    if (!writePendingSync(dir, name, next, this.writer)) return false;
    this.record = next;
    this.written = true;
    return true;
  }

  /** A replacement record needs a fresh read before joining, even if a last save
      interrupted the watch before it got as far as checking the stamps. */
  async checkStale(guard?: {
    values: Record<string, unknown>;
    standIn: (values: Readonly<Record<string, unknown>>) => Record<string, unknown>;
    save: (values: Record<string, unknown>) => Promise<void>;
  }): Promise<boolean | "retry"> {
    const record = this.record;
    if (this.reading && this.reading !== record) return "retry";
    if (!this.written || !record.base) return false;
    const stale = await isStale(record, this.file, this.io);
    if (record !== this.record) return "retry";
    if (!stale) return false;
    const reset = guard ? stalePatch(guard.values, record, guard.standIn) : {};
    // If saving the reset fails, edits before the next try must still leave this record aside.
    this.stale = { record, reset };
    if (guard && Object.keys(reset).length) await guard.save({ ...guard.values, ...reset });
    return record === this.record ? true : "retry";
  }

  /**
   * Runs `save`, which puts this record's changes in the file and names its id there. A change
   * the ending session adds meanwhile (`addSync`) goes under a new id, or the next start would
   * take it for applied; with no base, since the save itself changes the file. False when the save
   * failed or a change was added: to be joined again.
   */
  async join(save: () => Promise<void>): Promise<boolean> {
    const joined = this.record;
    const later: PendingRecord = {
      id: randomUUID(),
      ...(joined.lost ? { lost: true } : {}),
      changes: joined.changes,
    };
    this.record = later;
    const saved = await save().then(
      () => true,
      () => false,
    );
    if (this.record !== later) return false;
    this.record = joined;
    return saved;
  }

  /** After the store has adopted the file and stopped sending changes here, a last synchronous
      save can no longer replace the pending file we're about to move or delete. */
  async finish(stale: boolean, log?: PendingLog): Promise<Notice | undefined> {
    this.stop();
    if (!this.written) return;
    if (stale) return setAsideStale(this.file, this.io, log);
    await removePending(this.file, this.io, log);
    if (this.aside) return keptStale(this.file, this.aside, log);
  }

  /** The broken bytes found when the lock cleared, copied to `.corrupt` once per episode. */
  async keepCorrupt(bytes: Buffer): Promise<void> {
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (hash === this.copied) return;
    const target = await this.io.realpath(this.file);
    await writeNewFile(numberedName(target, ".corrupt", 2), bytes, this.io);
    this.copied = hash;
  }

  stop(): void {
    this.watch.stop();
  }
}

/** Tries in flight, for `whenLockChecksDone` (tests). */
const checks = new Set<Promise<unknown>>();

/** Resolves once every try to read a locked file started so far has ended (tests). */
export async function whenLockChecksDone(): Promise<void> {
  while (checks.size > 0) await Promise.all([...checks]);
}

/**
 * Tries to read a locked file now and then (`LOCK_RETRY_MS`) until it reads; then `onFree` gets
 * its bytes (undefined: there is no file). `onLong` is called once if it is still locked `LOCKED_NOTICE_AFTER_MS` after the
 * watch began. Timers never keep the process alive; `stop` ends the watch (the app quits).
 */
export class LockWatch {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private longTimer: ReturnType<typeof setTimeout> | undefined;
  private attempt = 0;
  private stopped = false;

  constructor(
    private readonly file: string,
    private readonly io: FileIo,
    private readonly onFree: (bytes: Buffer | undefined) => Promise<boolean>,
    private readonly onLong: () => void,
    private readonly onChecking: (active: boolean) => void,
  ) {
    this.longTimer = setTimeout(() => {
      this.longTimer = undefined;
      if (!this.stopped) this.onLong();
    }, LOCKED_NOTICE_AFTER_MS);
    this.longTimer.unref?.();
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.longTimer) clearTimeout(this.longTimer);
    this.timer = undefined;
    this.longTimer = undefined;
  }

  private schedule(): void {
    if (this.stopped) return;
    const wait = LOCK_RETRY_MS[Math.min(this.attempt, LOCK_RETRY_MS.length - 1)] ?? 30000;
    this.attempt++;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.onChecking(true);
      const run = this.tryOnce();
      checks.add(run);
      void run.finally(() => {
        this.onChecking(false);
        checks.delete(run);
      });
    }, wait);
    this.timer.unref?.();
  }

  private async tryOnce(): Promise<void> {
    if (this.stopped) return;
    let bytes: Buffer | undefined;
    try {
      bytes = await readStoreFile(this.io, this.file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
        this.schedule();
        return;
      }
    }
    if (this.stopped) return;
    let done = false;
    try {
      done = await this.onFree(bytes);
    } catch {
      done = false;
    }
    if (done) this.stop();
    else this.schedule();
  }
}

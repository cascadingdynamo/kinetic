/**
 * The state store: `<userData>/state.json`, what the app remembers on its own (ADR 0009). Read once
 * at start and written atomically. Each field is read on its own: a bad one falls back to its own
 * default and its raw value stays in the file until that field is written (ADR 0009). Only a file
 * that isn't a JSON object is kept as `state.json.corrupt` and replaced by defaults; a file that can't
 * be read gives defaults for the session only. Fields a newer build adds, and a newer `version`,
 * are kept. Loading never stops the app.
 */

import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Notice } from "../shared/notices.js";
import { type AppState, DEFAULT_STATE, StateSchema } from "../shared/state-schema.js";
import {
  type FileIo,
  FoldedWrites,
  type FoldOutcome,
  ioOf,
  type JsonRead,
  parseJsonText,
  type ReadOptions,
  readJsonFile,
  type WriteOptions,
  WriteQueue,
  writeJsonAtomic,
  writeJsonSync,
} from "./keyed-file.js";
import {
  APPLIED_FIELD,
  applyPending,
  type FileStamp,
  isStale,
  lockedNotice,
  newRecord,
  PendingLock,
  type PendingLog,
  type PendingRecord,
  removePending,
  setAsideStale,
  stampOf,
  startPending,
} from "./pending-file.js";

const NAME = "state.json";

/** Parsed state, plus the raw values of bad fields, kept for the file until each is written. */
interface StateRead {
  state: AppState;
  kept: Record<string, unknown>;
}

/** Reads each known field through its own schema; undefined when `json` isn't an object. */
export function parseState(json: unknown): StateRead | undefined {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return undefined;
  const raw = json as Record<string, unknown>;
  const fields: Record<string, unknown> = { ...raw };
  const kept: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(StateSchema.shape)) {
    if (!Object.hasOwn(raw, key)) continue;
    if (!schema.safeParse(raw[key]).success) {
      kept[key] = raw[key];
      delete fields[key];
    }
  }
  // every known field now parses alone, so the whole does too
  return { state: StateSchema.parse(fields), kept };
}

/** A change derived from previous writes must see them even when they fold together.
 * Functions are pure, since the synchronous ending may also apply a queued change. */
type StateChange = Partial<AppState> | ((state: Readonly<AppState>) => Partial<AppState>);

function applyChange(current: AppState, change: StateChange) {
  const patch = typeof change === "function" ? change(current) : change;
  return { patch, state: StateSchema.parse({ ...current, ...patch }) };
}

export class StateStore {
  private readonly writes = new WriteQueue();
  private readonly folded = new FoldedWrites<StateChange, void>(this.writes, (patches, outcomes) =>
    this.writePatches(patches, outcomes),
  );
  /** Patches given to `update` whose write hasn't finished, oldest first (for `flushSync`). */
  private readonly pending: StateChange[] = [];
  /** While the file is locked: this session's changes (in `state.json.pending`) and the watch. */
  private lock: PendingLock | undefined;
  private log: PendingLog | undefined;
  /** A change was made that only memory holds (`memoryOnly`): a restart would lose it. */
  private unsaved = false;
  /** The file holds what this run last wrote, which is `current` and `kept`: an update that
      changes neither needs no write (#165: a layout or the window's bounds saved again unchanged
      would otherwise be one more write a slow disk can still owe at a quit). */
  private written = false;
  /** A notice that comes after the start (still locked after 30 s, or changes set aside). */
  onLateNotice: ((notice: Notice) => void) | undefined;

  private constructor(
    private readonly dir: string,
    private current: AppState,
    /** Raw values of fields that were bad when read: written back until each field is set. */
    private kept: Record<string, unknown>,
    private readonly io: FileIo,
    /** True when the file couldn't be read or set aside: changes stay in memory, never written. */
    private readonly memoryOnly: boolean,
  ) {}

  /** Never throws: whatever goes wrong, the app starts (see `readJsonFile`). */
  static async load(
    dir: string,
    ioPart: Partial<FileIo> = {},
    onBackupError?: ReadOptions["onBackupError"],
    log?: PendingLog,
  ): Promise<{ store: StateStore; notice?: Notice; notices: Notice[] }> {
    const io = ioOf(ioPart);
    // the file as found, before any repair of Kinetic's own (see `KeyedFile.load`)
    const found = await stampOf(join(dir, NAME), io);
    const read = await readJsonFile(dir, NAME, parseState, {
      backup: true,
      io: ioPart,
      ...(onBackupError ? { onBackupError } : {}),
    });
    const r = StateStore.from(dir, io, read);
    r.store.log = log;
    // changes left from a session that ended while the file was locked
    const notices = r.notice ? [r.notice] : [];
    const notice = await r.store.startUp(read.kind, found);
    if (notice) notices.push(notice);
    return { ...r, notices };
  }

  private static from(
    dir: string,
    io: FileIo,
    read: Awaited<ReturnType<typeof readJsonFile<StateRead>>>,
  ): { store: StateStore; notice?: Notice } {
    const defaults = () => structuredClone(DEFAULT_STATE);
    switch (read.kind) {
      case "locked":
        // `startUp` begins the watch
        return {
          store: new StateStore(
            dir,
            read.value?.state ?? defaults(),
            read.value?.kept ?? {},
            io,
            false,
          ),
        };
      case "ok":
        return { store: new StateStore(dir, read.value.state, read.value.kept, io, false) };
      case "missing":
        return { store: new StateStore(dir, defaults(), {}, io, false) };
      case "unreadable":
        return { store: new StateStore(dir, defaults(), {}, io, true), notice: read.notice };
      case "reset":
        return {
          store: new StateStore(dir, defaults(), {}, io, read.memoryOnly),
          notice: read.notice,
        };
      case "restored":
        return {
          store: new StateStore(dir, read.value.state, read.value.kept, io, read.memoryOnly),
          notice: read.notice,
        };
      case "broken":
        // not asked for here (state.json is set aside); kept whole and never written
        return { store: new StateStore(dir, defaults(), {}, io, true) };
    }
  }

  private get path(): string {
    return join(this.dir, NAME);
  }

  /** The whole object as written: the state, and the raw values of fields that were bad. */
  private raw(): Record<string, unknown> {
    return { ...this.current, ...this.kept };
  }

  /** Takes `raw` as the state (each field through its schema, as when read). */
  private adopt(raw: Record<string, unknown>): void {
    this.written = false;
    const r = parseState(raw);
    if (!r) return;
    this.current = r.state;
    this.kept = r.kept;
  }

  /** `raw` with `record`'s changes on top and its id recorded (applied once only). */
  private static withPending(raw: Record<string, unknown>, record: PendingRecord) {
    return { ...applyPending(raw, record.changes), [APPLIED_FIELD]: record.id };
  }

  /** At the start: as `KeyedFile`'s (a pending file applied, set aside or skipped; a lock's watch). */
  private async startUp(
    read: JsonRead<unknown>["kind"],
    found: FileStamp | undefined,
  ): Promise<Notice | undefined> {
    const locked = read === "locked";
    const pending = await startPending(
      this.path,
      this.raw()[APPLIED_FIELD],
      { locked, repaired: read === "restored" || read === "reset", found },
      this.io,
      this.log,
    );
    if (locked) {
      const record = pending.kind === "apply" ? pending.record : newRecord(found);
      if (pending.kind === "apply") this.adopt(applyPending(this.raw(), record.changes));
      this.lock = new PendingLock(
        this.path,
        this.io,
        record,
        pending.kind === "apply",
        async (bytes) => bytes !== undefined && this.writes.run(() => this.lockFreed(bytes)),
        () => this.onLateNotice?.(lockedNotice(this.path)),
      );
      return undefined;
    }
    if (pending.kind === "stale") return setAsideStale(this.path, this.io, this.log);
    if (pending.kind !== "apply") return undefined;
    const raw = StateStore.withPending(this.raw(), pending.record);
    if (!this.memoryOnly) {
      try {
        await writeJsonAtomic(this.dir, NAME, raw, this.io);
      } catch {
        // the pending file stays, and the next start tries again
        this.adopt(raw);
        return undefined;
      }
      await removePending(this.path, this.io, this.log);
    }
    this.adopt(raw);
    return undefined;
  }

  /** Ends the background reads of a locked file (the app quits); the pending file stays. */
  stop(): void {
    this.lock?.stop();
  }

  /** The locked file read again (in the write queue): as `KeyedFile`'s. False to try later. */
  private async lockFreed(bytes: Buffer): Promise<boolean> {
    const lock = this.lock;
    if (!lock) return true;
    let read: Record<string, unknown> | undefined;
    try {
      const json = parseJsonText(bytes);
      if (parseState(json)) read = json as Record<string, unknown>;
    } catch {
      // not JSON: below
    }
    let raw: Record<string, unknown>;
    let stale: Notice | undefined;
    if (read && lock.written && (await isStale(lock.record, this.path, this.io))) {
      stale = await setAsideStale(this.path, this.io, this.log);
      raw = read;
    } else if (read) raw = lock.written ? StateStore.withPending(read, lock.record) : read;
    else {
      // broken: kept as .corrupt (once); what this session uses replaces it
      await lock.keepCorrupt(bytes);
      raw = lock.written ? { ...this.raw(), [APPLIED_FIELD]: lock.record.id } : this.raw();
    }
    const save = () => writeJsonAtomic(this.dir, NAME, raw, this.io);
    if (raw !== read && !(await lock.join(save))) return false;
    // before the delete: a last save during it goes to the file, not to a file about to go
    this.lock = undefined;
    this.adopt(raw);
    if (lock.written && !stale) await removePending(this.path, this.io, this.log);
    if (stale) this.onLateNotice?.(stale);
    return true;
  }

  /** In memory only, never written: for a session whose files couldn't be updated. */
  static inMemory(dir: string, state: unknown): StateStore {
    const r = parseState(state);
    return new StateStore(dir, r?.state ?? structuredClone(DEFAULT_STATE), {}, ioOf(), true);
  }

  set onSaveFailed(cb: ((e: unknown) => void) | undefined) {
    this.writes.onSaveFailed = cb;
  }

  get onSaveFailed(): ((e: unknown) => void) | undefined {
    return this.writes.onSaveFailed;
  }

  get(): AppState {
    return this.current;
  }

  /** Resolves once every update asked for so far is written (or its write has failed). */
  whenWritten(): Promise<void> {
    return this.writes.whenIdle();
  }

  /** Writes of state.json that failed so far (`WriteQueue.failures`). */
  failedWrites(): number {
    return this.writes.failures;
  }

  /** The folded patches, each validated on the state the ones before it leave, in one write. */
  private async writePatches(
    patches: readonly StateChange[],
    outcomes: FoldOutcome<void>[],
  ): Promise<void> {
    let next = this.current;
    const kept = { ...this.kept };
    const patch: Partial<AppState> = {};
    for (const change of patches) {
      try {
        const result = applyChange(next, change);
        next = result.state;
        for (const key of Object.keys(result.patch)) delete kept[key];
        Object.assign(patch, result.patch);
        outcomes.push({ ok: true, value: undefined });
      } catch (e) {
        outcomes.push({ ok: false, error: e });
      }
    }
    if (outcomes.every((o) => !o.ok)) return;
    // nothing changed since this run's last write (a kept raw field set is a change)
    if (
      this.written &&
      !this.lock &&
      isDeepStrictEqual(next, this.current) &&
      Object.keys(kept).length === Object.keys(this.kept).length
    )
      return;
    if (this.lock) {
      // locked: only this session's changes, beside it; never the file or its backup
      await this.lock.add(patch);
    } else if (!this.memoryOnly) {
      await writeJsonAtomic(this.dir, NAME, { ...next, ...kept }, this.io);
      this.written = true;
    } else this.unsaved = true;
    this.current = next;
    this.kept = kept;
  }

  /**
   * Merges `patch`, validates the result and writes it. Rejects (changing nothing) on bad data or
   * a failed write. While a write is in flight, later updates fold into one write of the latest
   * state (`FoldedWrites`), so a burst of them is one more write, not one each.
   */
  update(patch: StateChange, options?: WriteOptions): Promise<void> {
    this.pending.push(patch);
    const run = this.folded.add(patch, options);
    const done = () => {
      const i = this.pending.indexOf(patch);
      if (i >= 0) this.pending.splice(i, 1);
    };
    run.then(done, done);
    return run;
  }

  /**
   * Writes the state now, synchronously: what it is, every update still waiting, then `patch`
   * (see `writeJsonSync`). For the moment the process is about to be ended (Windows logoff),
   * when the queued writes would never run. An update that doesn't validate is left out, and so
   * is `patch` if working it out throws. Never throws. True when it is all on disk (or beside it
   * in the pending file), or a memory-only state holds no change; false when the write failed or
   * a memory-only state holds changes (a restart would lose them), as `KeyedFile.flushSync`.
   */
  flushSync(patch: Partial<AppState> | (() => Partial<AppState>) = {}): boolean {
    let last: Partial<AppState> = {};
    try {
      last = typeof patch === "function" ? patch() : patch;
    } catch {
      // the rest is still worth writing
    }
    const updates = [...this.pending, last];
    const nothingNew = updates.every((p) => typeof p !== "function" && Object.keys(p).length === 0);
    // memory-only: fine while it holds nothing a restart would lose
    if (this.memoryOnly) return nothingNew && !this.unsaved;
    if (nothingNew) return true;
    let next = this.current;
    const kept = { ...this.kept };
    const changes: { patch: Partial<AppState> }[] = [];
    for (const change of updates) {
      try {
        const result = applyChange(next, change);
        next = result.state;
        for (const key of Object.keys(result.patch)) delete kept[key];
        changes.push({ patch: result.patch });
      } catch {
        // As in writePatches, a rejected change cannot block the rest.
      }
    }
    if (this.lock) {
      // locked: the changes go beside it
      if (this.lock.addSync(this.dir, NAME, changes)) {
        this.current = next;
        this.kept = kept;
        return true;
      }
      return false;
    }
    if (!writeJsonSync(this.dir, NAME, { ...next, ...kept })) return false;
    this.current = next;
    this.kept = kept;
    return true;
  }
}

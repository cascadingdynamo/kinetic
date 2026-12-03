/**
 * The state store: `<userData>/state.json`, what the app remembers on its own (ADR 0009). Read once
 * at start and written atomically. Each field is read on its own: a bad one falls back to its own
 * default and its raw value stays in the file until that field is written (ADR 0009). Only a file
 * that isn't a JSON object is kept as `state.json.corrupt` and replaced by defaults; a file that can't
 * be read gives defaults for the session only. Fields a newer build adds, and a newer `version`,
 * are kept. Loading never stops the app.
 */

import * as fsp from "node:fs/promises";
import { join } from "node:path";
import type { Notice } from "../shared/notices.js";
import { type AppState, DEFAULT_STATE, StateSchema } from "../shared/state-schema.js";
import {
  ioOf,
  parseJsonText,
  type ReadOptions,
  readJsonFile,
  type SettingsIo,
  WriteQueue,
  writeJsonAtomic,
  writeJsonSync,
  writeNewFile,
} from "./keyed-file.js";
import {
  addToPending,
  applyPending,
  emptyPending,
  LOCKED_NOTICE,
  LockWatch,
  type PendingChanges,
  readPending,
  removePending,
  writePending,
  writePendingSync,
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

export class StateStore {
  private readonly writes = new WriteQueue();
  /** Patches given to `update` whose write hasn't finished, oldest first (for `flushSync`). */
  private readonly pending: Partial<AppState>[] = [];
  /** While the file is locked: this session's changes (in `state.json.pending`) and the watch. */
  private lock: { changes: PendingChanges; watch: LockWatch } | undefined;
  /** A notice that comes after the start (the file still locked after 30 s). */
  onLateNotice: ((notice: Notice) => void) | undefined;

  private constructor(
    private readonly dir: string,
    private current: AppState,
    /** Raw values of fields that were bad when read: written back until each field is set. */
    private kept: Record<string, unknown>,
    private readonly io: SettingsIo,
    /** True when the file couldn't be read or set aside: changes stay in memory, never written. */
    private readonly memoryOnly: boolean,
  ) {}

  /** Never throws: whatever goes wrong, the app starts (see `readJsonFile`). */
  static async load(
    dir: string,
    ioPart: Partial<SettingsIo> = {},
    onBackupError?: ReadOptions["onBackupError"],
  ): Promise<{ store: StateStore; notice?: Notice }> {
    const io = ioOf(ioPart);
    const read = await readJsonFile(dir, NAME, parseState, {
      backup: true,
      io: ioPart,
      ...(onBackupError ? { onBackupError } : {}),
    });
    const r = StateStore.from(dir, io, read);
    // changes left from a session that ended while the file was locked
    await r.store.takePending();
    return r;
  }

  private static from(
    dir: string,
    io: SettingsIo,
    read: Awaited<ReturnType<typeof readJsonFile<StateRead>>>,
  ): { store: StateStore; notice?: Notice } {
    const defaults = () => structuredClone(DEFAULT_STATE);
    switch (read.kind) {
      case "locked": {
        const store = new StateStore(
          dir,
          read.value?.state ?? defaults(),
          read.value?.kept ?? {},
          io,
          false,
        );
        store.watchLock();
        return { store };
      }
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
    const r = parseState(raw);
    if (!r) return;
    this.current = r.state;
    this.kept = r.kept;
  }

  /** The file is locked: changes go to the pending file until a background read succeeds. */
  private watchLock(): void {
    this.lock = {
      changes: emptyPending(),
      watch: new LockWatch(
        this.path,
        this.io,
        (bytes) => this.writes.run(() => this.lockFreed(bytes)),
        () => this.onLateNotice?.(LOCKED_NOTICE),
      ),
    };
  }

  /** Ends the background reads of a locked file (the app quits); the pending file stays. */
  stop(): void {
    this.lock?.watch.stop();
  }

  /** At the start: a pending file's changes on top, saved (unless locked or memory-only). */
  private async takePending(): Promise<void> {
    const changes = await readPending(this.path);
    if (!changes) return;
    const raw = applyPending(this.raw(), changes);
    if (this.lock) this.lock.changes = changes;
    if (this.lock || this.memoryOnly) {
      this.adopt(raw);
      return;
    }
    try {
      await writeJsonAtomic(this.dir, NAME, raw, this.io);
      await removePending(this.path);
    } catch {
      // the pending file stays, and the next start tries again
    }
    this.adopt(raw);
  }

  /** The locked file read again (in the write queue): its fields with this session's changes on
      top are saved and the pending file deleted. False to try later. */
  private async lockFreed(bytes: Buffer): Promise<boolean> {
    const lock = this.lock;
    if (!lock) return true;
    let base: Record<string, unknown> | undefined;
    try {
      const json = parseJsonText(bytes);
      if (parseState(json)) base = json as Record<string, unknown>;
    } catch {
      // not JSON: below
    }
    let raw: Record<string, unknown>;
    if (base) raw = applyPending(base, lock.changes);
    else {
      // broken: kept as .corrupt; what this session uses takes its place
      const target = await fsp.realpath(this.path);
      await writeNewFile((n) => (n === 1 ? `${target}.corrupt` : `${target}.corrupt.${n}`), bytes);
      raw = this.raw();
    }
    try {
      await writeJsonAtomic(this.dir, NAME, raw, this.io);
    } catch {
      return false;
    }
    await removePending(this.path).catch(() => {});
    this.lock = undefined;
    this.adopt(raw);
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

  /** Merges `patch`, validates the result and writes it. Rejects (changing nothing) on bad data or a failed write. */
  update(patch: Partial<AppState>): Promise<void> {
    this.pending.push(patch);
    const run = this.writes.run(async () => {
      const next = StateSchema.parse({ ...this.current, ...patch });
      const kept = { ...this.kept };
      for (const key of Object.keys(patch)) delete kept[key];
      if (this.lock) {
        // locked: only this session's changes, beside it; never the file or its backup
        const changes = addToPending(this.lock.changes, patch);
        await writePending(this.path, changes, this.io);
        this.lock.changes = changes;
      } else if (!this.memoryOnly)
        await writeJsonAtomic(this.dir, NAME, { ...next, ...kept }, this.io);
      this.current = next;
      this.kept = kept;
    });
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
   * is `patch` if working it out throws. Never throws.
   */
  flushSync(patch: Partial<AppState> | (() => Partial<AppState>) = {}): void {
    if (this.memoryOnly) return;
    let last: Partial<AppState> = {};
    try {
      last = typeof patch === "function" ? patch() : patch;
    } catch {
      // the rest is still worth writing
    }
    const updates = [...this.pending, last];
    if (updates.every((p) => Object.keys(p).length === 0)) return;
    let next = this.current;
    const kept = { ...this.kept };
    for (const p of updates) {
      const r = StateSchema.safeParse({ ...next, ...p });
      if (!r.success) continue;
      next = r.data;
      for (const key of Object.keys(p)) delete kept[key];
    }
    if (this.lock) {
      // locked: the changes go beside it
      let changes = this.lock.changes;
      for (const p of updates) changes = addToPending(changes, p);
      if (writePendingSync(this.dir, NAME, changes)) {
        this.lock.changes = changes;
        this.current = next;
        this.kept = kept;
      }
      return;
    }
    if (writeJsonSync(this.dir, NAME, { ...next, ...kept })) {
      this.current = next;
      this.kept = kept;
    }
  }
}

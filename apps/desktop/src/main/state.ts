/**
 * The state store: `<userData>/state.json`, what the app remembers on its own (ADR 0009). Read once
 * at start and written atomically. A corrupt file is kept as `state.json.bad` and replaced by
 * defaults; a file that can't be read gives defaults for the session only. Fields a newer build
 * adds, and a newer `version`, are kept. Loading never stops the app.
 */
import * as fsp from "node:fs/promises";
import { type AppState, DEFAULT_STATE, StateSchema } from "../shared/state-schema.js";
import { readJsonFile, type SettingsIo, WriteQueue, writeJsonAtomic } from "./keyed-file.js";

const NAME = "state.json";

export class StateStore {
  private readonly writes = new WriteQueue();

  private constructor(
    private readonly dir: string,
    private current: AppState,
    private readonly io: SettingsIo,
    /** True when the file couldn't be read or set aside: changes stay in memory, never written. */
    private readonly memoryOnly: boolean,
  ) {}

  /** Never throws: whatever goes wrong, the app starts (see `readJsonFile`). */
  static async load(
    dir: string,
    io: SettingsIo = fsp,
  ): Promise<{ store: StateStore; notice?: string }> {
    const read = await readJsonFile(dir, NAME, (json) => {
      const r = StateSchema.safeParse(json);
      return r.success ? r.data : undefined;
    });
    const defaults = () => structuredClone(DEFAULT_STATE);
    switch (read.kind) {
      case "ok":
        return { store: new StateStore(dir, read.value, io, false) };
      case "missing":
        return { store: new StateStore(dir, defaults(), io, false) };
      case "unreadable":
        return { store: new StateStore(dir, defaults(), io, true), notice: read.notice };
      case "reset":
        return { store: new StateStore(dir, defaults(), io, read.memoryOnly), notice: read.notice };
    }
  }

  /** In memory only, never written: for a session whose files couldn't be updated. */
  static inMemory(dir: string, state: unknown): StateStore {
    const r = StateSchema.safeParse(state);
    return new StateStore(dir, r.success ? r.data : structuredClone(DEFAULT_STATE), fsp, true);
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
    return this.writes.run(async () => {
      const next = StateSchema.parse({ ...this.current, ...patch });
      if (!this.memoryOnly) await writeJsonAtomic(this.dir, NAME, next, this.io);
      this.current = next;
    });
  }
}

/**
 * The state store: `<userData>/state.json`, what the app remembers on its own (ADR 0009). Read once
 * at start and written atomically. Each field is read on its own: a bad one falls back to its own
 * default and its raw value stays in the file until that field is written (ADR 0009). Only a file
 * that isn't a JSON object is kept as `state.json.bad` and replaced by defaults; a file that can't
 * be read gives defaults for the session only. Fields a newer build adds, and a newer `version`,
 * are kept. Loading never stops the app.
 */
import type { Notice } from "../shared/notices.js";
import { type AppState, DEFAULT_STATE, StateSchema } from "../shared/state-schema.js";
import { ioOf, readJsonFile, type SettingsIo, WriteQueue, writeJsonAtomic } from "./keyed-file.js";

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
  ): Promise<{ store: StateStore; notice?: Notice }> {
    const io = ioOf(ioPart);
    const read = await readJsonFile(dir, NAME, parseState);
    const defaults = () => structuredClone(DEFAULT_STATE);
    switch (read.kind) {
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
      case "broken":
        // not asked for here (state.json is set aside); kept whole and never written
        return { store: new StateStore(dir, defaults(), {}, io, true) };
    }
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
    return this.writes.run(async () => {
      const next = StateSchema.parse({ ...this.current, ...patch });
      const kept = { ...this.kept };
      for (const key of Object.keys(patch)) delete kept[key];
      if (!this.memoryOnly) await writeJsonAtomic(this.dir, NAME, { ...next, ...kept }, this.io);
      this.current = next;
      this.kept = kept;
    });
  }
}

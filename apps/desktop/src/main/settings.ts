/**
 * The settings store: `<userData>/settings.json`, read once at start and written atomically
 * (temp file, then rename) so a crash never leaves a half-written file. A corrupt or
 * future-version file is kept as `settings.json.bad` and replaced by defaults. A file that
 * can't be read at all gives defaults for the session only. Loading never stops the app.
 */
import { renameSync, rmSync, writeFileSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_SETTINGS,
  type Rect,
  type Settings,
  SettingsSchema,
} from "../shared/settings-schema.js";

export { DEFAULT_SETTINGS };

const RESET_NOTICE = "Settings were unreadable and were reset";
const MAX_RECENT = 10;

/** A short, plain reason for a failed read ("permission denied"), for the notice. */
function reasonOf(e: unknown): string {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EACCES" || code === "EPERM") return "permission denied";
  if (code === "EISDIR") return "it is a folder";
  if (code === "ENOTDIR") return "its folder can't be used";
  return code ? `error ${code}` : "unknown error";
}

/** File operations the store uses; tests replace `rename` to simulate a crash mid-write. */
export interface SettingsIo {
  rename(from: string, to: string): Promise<void>;
}

export class SettingsStore {
  private current: Settings;
  private queue: Promise<unknown> = Promise.resolve();
  private saveFailed = false;
  /** Patches given to `update` whose write hasn't finished, oldest first (for `flushSync`). */
  private readonly pending: Partial<Settings>[] = [];
  /** Called the first time a save fails (once per session), so the user can be told once. */
  onSaveFailed: ((e: unknown) => void) | undefined;

  private constructor(
    private readonly dir: string,
    initial: Settings,
    private readonly io: SettingsIo,
    /** True when the file couldn't be read: changes are kept in memory, never written. */
    private readonly memoryOnly = false,
  ) {
    this.current = initial;
  }

  /**
   * Never throws: whatever goes wrong, the app starts. A file that can't be read, or a broken
   * file that can't be set aside, gives in-memory defaults for this session and a notice; the
   * file on disk is then never written, so nothing the user had is overwritten.
   */
  static async load(
    dir: string,
    io: SettingsIo = fsp,
  ): Promise<{ store: SettingsStore; notice?: string }> {
    const file = join(dir, "settings.json");
    const defaults = () => structuredClone(DEFAULT_SETTINGS);
    const memoryOnly = (e: unknown) => ({
      store: new SettingsStore(dir, defaults(), io, true),
      notice: `Settings couldn't be read (${reasonOf(e)}). Using defaults for this session.`,
    });
    let text: string;
    try {
      await fsp.mkdir(dir, { recursive: true });
      text = await fsp.readFile(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { store: new SettingsStore(dir, defaults(), io) };
      }
      return memoryOnly(e);
    }
    let parsed: Settings | undefined;
    try {
      const r = SettingsSchema.safeParse(JSON.parse(text));
      if (r.success) parsed = r.data;
    } catch {
      // corrupt JSON: handled below
    }
    if (parsed) return { store: new SettingsStore(dir, parsed, io) };
    try {
      await fsp.writeFile(`${file}.bad`, text);
      await fsp.rm(file, { force: true });
    } catch {
      // Couldn't set the broken file aside: keep it as it is and save nothing this session.
      return { store: new SettingsStore(dir, defaults(), io, true), notice: RESET_NOTICE };
    }
    return { store: new SettingsStore(dir, defaults(), io), notice: RESET_NOTICE };
  }

  get(): Settings {
    return this.current;
  }

  /** Merges `patch`, validates the result and writes it. Rejects (changing nothing) on bad data or a failed write. */
  update(patch: Partial<Settings>): Promise<void> {
    this.pending.push(patch);
    const run = this.queue.then(async () => {
      const next = SettingsSchema.parse({ ...this.current, ...patch });
      if (!this.memoryOnly) {
        try {
          await this.write(next);
        } catch (e) {
          if (!this.saveFailed) {
            this.saveFailed = true;
            try {
              this.onSaveFailed?.(e);
            } catch {
              // telling the user must not change the result
            }
          }
          throw e;
        }
      }
      this.current = next;
    });
    const done = () => {
      const i = this.pending.indexOf(patch);
      if (i >= 0) this.pending.splice(i, 1);
    };
    this.queue = run.then(done, done);
    return run;
  }

  /**
   * Writes the settings now, synchronously: what they are, every update still waiting, then
   * `patch`. For the moment the process is about to be ended (Windows logoff), when the queued
   * writes would never run. An update that doesn't validate is left out, and so is `patch` if
   * working it out throws. Never throws.
   */
  flushSync(patch: Partial<Settings> | (() => Partial<Settings>) = {}): void {
    if (this.memoryOnly) return;
    let last: Partial<Settings> = {};
    try {
      last = typeof patch === "function" ? patch() : patch;
    } catch {
      // the rest is still worth writing
    }
    let next = this.current;
    for (const p of [...this.pending, last]) {
      const r = SettingsSchema.safeParse({ ...next, ...p });
      if (r.success) next = r.data;
    }
    const file = join(this.dir, "settings.json");
    const tmp = `${file}.${process.pid}.sync.tmp`;
    try {
      writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
      renameSync(tmp, file);
      this.current = next;
    } catch {
      try {
        rmSync(tmp, { force: true });
      } catch {
        // nothing more to do
      }
    }
  }

  private async write(s: Settings): Promise<void> {
    const file = join(this.dir, "settings.json");
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fsp.writeFile(tmp, `${JSON.stringify(s, null, 2)}\n`);
      await this.io.rename(tmp, file);
    } catch (e) {
      await fsp.rm(tmp, { force: true });
      throw e;
    }
  }
}

/** Puts `dir` first, drops an earlier copy, keeps at most 10. */
export function addRecent(list: string[], dir: string): string[] {
  return [dir, ...list.filter((d) => d !== dir)].slice(0, MAX_RECENT);
}

const area = (r: Rect) => Math.max(0, r.width) * Math.max(0, r.height);
function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return area({ x: 0, y: 0, width: w, height: h });
}

/**
 * Makes saved window bounds safe to use: the window is shrunk to fit the work area it mostly sits
 * on and moved fully inside it. A window on a display that is gone goes to the primary one.
 * Bounds with no saved position keep no position (the OS places them); only the size is capped.
 */
export function clampBounds(
  b: Settings["window"],
  displays: { id: number; workArea: Rect }[],
  primaryId: number,
): Settings["window"] {
  const primary = displays.find((d) => d.id === primaryId) ?? displays[0];
  if (!primary) return b;
  if (b.x === undefined || b.y === undefined) {
    return {
      ...b,
      width: Math.min(b.width, primary.workArea.width),
      height: Math.min(b.height, primary.workArea.height),
    };
  }
  const rect: Rect = { x: b.x, y: b.y, width: b.width, height: b.height };
  let target = primary.workArea;
  let best = 0;
  for (const d of displays) {
    const o = overlap(rect, d.workArea);
    if (o > best) {
      best = o;
      target = d.workArea;
    }
  }
  const width = Math.min(b.width, target.width);
  const height = Math.min(b.height, target.height);
  const x = Math.min(Math.max(b.x, target.x), target.x + target.width - width);
  const y = Math.min(Math.max(b.y, target.y), target.y + target.height - height);
  return { ...b, x, y, width, height };
}

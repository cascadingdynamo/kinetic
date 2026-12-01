/**
 * The settings store: `<userData>/settings.json`, read once at start and written atomically
 * (temp file, then rename) so a crash never leaves a half-written file. An unreadable or
 * future-version file is kept as `settings.json.bad` and replaced by defaults.
 */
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

/** File operations the store uses; tests replace `rename` to simulate a crash mid-write. */
export interface SettingsIo {
  rename(from: string, to: string): Promise<void>;
}

export class SettingsStore {
  private current: Settings;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly dir: string,
    initial: Settings,
    private readonly io: SettingsIo,
  ) {
    this.current = initial;
  }

  static async load(
    dir: string,
    io: SettingsIo = fsp,
  ): Promise<{ store: SettingsStore; notice?: string }> {
    await fsp.mkdir(dir, { recursive: true });
    const file = join(dir, "settings.json");
    let text: string;
    try {
      text = await fsp.readFile(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { store: new SettingsStore(dir, structuredClone(DEFAULT_SETTINGS), io) };
      }
      throw e;
    }
    let parsed: Settings | undefined;
    try {
      const r = SettingsSchema.safeParse(JSON.parse(text));
      if (r.success) parsed = r.data;
    } catch {
      // corrupt JSON: handled below
    }
    if (parsed) return { store: new SettingsStore(dir, parsed, io) };
    await fsp.writeFile(`${file}.bad`, text);
    await fsp.rm(file, { force: true });
    return {
      store: new SettingsStore(dir, structuredClone(DEFAULT_SETTINGS), io),
      notice: RESET_NOTICE,
    };
  }

  get(): Settings {
    return this.current;
  }

  /** Merges `patch`, validates the result and writes it. Rejects (changing nothing) on bad data or a failed write. */
  update(patch: Partial<Settings>): Promise<void> {
    const run = this.queue.then(async () => {
      const next = SettingsSchema.parse({ ...this.current, ...patch });
      await this.write(next);
      this.current = next;
    });
    this.queue = run.catch(() => {});
    return run;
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

/**
 * The settings stores (ADR 0009): `settings.json` (user scope) and `machine.json` (machine scope),
 * keyed by setting id, and `state.json`, what the app remembers on its own. A v1 `settings.json`
 * is migrated first, once (`settings-migrate.ts`). Loading never stops the app.
 */
import { CORE_SETTINGS } from "../shared/settings/core.js";
import { resolveValue, schemaOf } from "../shared/settings/define.js";
import type { AnySettingDef } from "../shared/settings/types.js";
import { type Settings, SettingsSchema } from "../shared/settings-schema.js";
import type { AppState, Rect } from "../shared/state-schema.js";
import { KeyedFile, reasonOf, type SettingsIo } from "./keyed-file.js";
import {
  type MigrationLog,
  planMigration,
  readV1,
  runMigrationIfNeeded,
} from "./settings-migrate.js";
import { StateStore } from "./state.js";

export type { SettingsIo };

const MAX_RECENT = 10;
const BAD_VALUES_NOTICE = "Some settings had unusable values and use their defaults";

export interface LoadedStores {
  user: KeyedFile;
  machine: KeyedFile;
  state: StateStore;
  /** One notice per kind of problem, each shown as its own toast; the bad ids go to the
      diagnostics log. */
  notices: string[];
  /** Core settings whose stored value is bad (they use their default). */
  badIds: string[];
}

/** The keyed file a core setting of user or machine scope lives in. */
function fileOf(stores: { user: KeyedFile; machine: KeyedFile }, def: AnySettingDef) {
  if (def.scope === "user") return stores.user;
  if (def.scope === "machine") return stores.machine;
  return undefined;
}

export const SettingsStores = {
  /**
   * Migrates a v1 file if there is one, then loads the three files. Never throws. If the
   * migration can't write, this session runs on the migrated values in memory and the files stay
   * as they were, so the next start tries again.
   */
  async load(
    dir: string,
    io: Partial<SettingsIo> = {},
    log: MigrationLog = () => {},
  ): Promise<LoadedStores> {
    const { stores, notices } = await loadFiles(dir, io, log);
    const badIds = CORE_SETTINGS.filter((def) => {
      const values = fileOf(stores, def)?.values();
      return (
        values !== undefined && resolveValue(def, values[def.id], Object.hasOwn(values, def.id)).bad
      );
    })
      .map((def) => def.id)
      .sort();
    if (badIds.length > 0) notices.push(BAD_VALUES_NOTICE);
    return { ...stores, notices, badIds };
  },
};

/** The three files, after the migration; their notices, each once. */
async function loadFiles(
  dir: string,
  io: Partial<SettingsIo>,
  log: MigrationLog,
): Promise<{ stores: Pick<LoadedStores, "user" | "machine" | "state">; notices: string[] }> {
  try {
    await runMigrationIfNeeded(dir, io, log);
  } catch (e) {
    // the same merge as on disk, in memory: the files stay as they were for the next start
    const plan = await planMigration(dir, (await readV1(dir))?.v1);
    return {
      stores: {
        user: KeyedFile.inMemory(dir, "settings.json", plan.user.values),
        machine: KeyedFile.inMemory(dir, "machine.json", plan.machine.values),
        state: StateStore.inMemory(dir, plan.state),
      },
      notices: [`Settings couldn't be updated (${reasonOf(e)}); changes last until you quit`],
    };
  }
  const user = await KeyedFile.load(dir, "settings.json", io);
  const machine = await KeyedFile.load(dir, "machine.json", io);
  const state = await StateStore.load(dir, io);
  const notices: string[] = [];
  for (const n of [user.notice, machine.notice, state.notice])
    if (n !== undefined && !notices.includes(n)) notices.push(n);
  return { stores: { user: user.file, machine: machine.file, state: state.store }, notices };
}

const coreDef = (id: string): AnySettingDef => {
  const def = CORE_SETTINGS.find((d) => d.id === id);
  if (!def) throw new Error(`no core setting ${id}`);
  return def;
};
const UI_SCALE = coreDef("kinetic.appearance.uiScale");
const EDITOR = coreDef("kinetic.editing.editorCommand");
const PRESETS = coreDef("kinetic.layout.presets");
/** The old bridge fields that live in state. */
const STATE_KEYS = ["window", "recent", "lastProject", "layout", "dismissedCompactHint"] as const;

/**
 * The old bridge shape (`settings:get`, `settings:update`) over the new stores, so the bridge and
 * its callers keep working until they move to settings and state (plan Task 6 deletes this).
 */
export class LegacySettingsView {
  private saveFailed = false;
  private failedCb: ((e: unknown) => void) | undefined;

  constructor(private readonly stores: Pick<LoadedStores, "user" | "machine" | "state">) {
    const once = (e: unknown) => {
      if (this.saveFailed) return;
      this.saveFailed = true;
      this.failedCb?.(e);
    };
    stores.user.onSaveFailed = once;
    stores.machine.onSaveFailed = once;
    stores.state.onSaveFailed = once;
  }

  /** Called the first time any of the three files fails to save (once per session). */
  set onSaveFailed(cb: ((e: unknown) => void) | undefined) {
    this.failedCb = cb;
  }

  get onSaveFailed(): ((e: unknown) => void) | undefined {
    return this.failedCb;
  }

  private value(def: AnySettingDef): unknown {
    const values = (def.scope === "machine" ? this.stores.machine : this.stores.user).values();
    return resolveValue(def, values[def.id], Object.hasOwn(values, def.id)).value;
  }

  get(): Settings {
    const s = this.stores.state.get();
    const editor = this.value(EDITOR);
    return {
      version: 1,
      window: s.window,
      recent: s.recent,
      ...(s.lastProject !== undefined ? { lastProject: s.lastProject } : {}),
      ...(s.layout !== undefined ? { layout: s.layout } : {}),
      dismissedCompactHint: s.dismissedCompactHint,
      uiScale: this.value(UI_SCALE) as number,
      ...(typeof editor === "string" && editor !== "" ? { editorCommand: editor } : {}),
      userPresets: this.value(PRESETS) as Settings["userPresets"],
    };
  }

  /** Checks the whole patch first, then writes each part to its home. Rejects on a bad value. */
  async update(patch: Partial<Settings>): Promise<void> {
    SettingsSchema.parse({ ...this.get(), ...patch });
    const has = (k: keyof Settings) => Object.hasOwn(patch, k);
    const check = (def: AnySettingDef, v: unknown) => {
      const r = schemaOf(def).safeParse(v);
      if (!r.success) throw new Error(`${def.id}: ${r.error.issues[0]?.message ?? "bad value"}`);
    };
    const user: Record<string, unknown> = {};
    if (has("uiScale")) {
      check(UI_SCALE, patch.uiScale);
      user[UI_SCALE.id] = patch.uiScale;
    }
    if (has("userPresets")) {
      check(PRESETS, patch.userPresets);
      user[PRESETS.id] = patch.userPresets;
    }
    const editor = patch.editorCommand;
    if (has("editorCommand") && editor !== undefined && editor !== "") check(EDITOR, editor);
    const statePatch: Partial<AppState> = {};
    for (const k of STATE_KEYS) if (has(k)) Object.assign(statePatch, { [k]: patch[k] });
    const jobs: Promise<void>[] = [];
    if (Object.keys(user).length > 0) jobs.push(this.stores.user.setMany(user));
    if (has("editorCommand")) {
      jobs.push(
        editor === undefined || editor === ""
          ? this.stores.machine.remove(EDITOR.id)
          : this.stores.machine.set(EDITOR.id, editor),
      );
    }
    if (Object.keys(statePatch).length > 0) jobs.push(this.stores.state.update(statePatch));
    const results = await Promise.allSettled(jobs);
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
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
  b: AppState["window"],
  displays: { id: number; workArea: Rect }[],
  primaryId: number,
): AppState["window"] {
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

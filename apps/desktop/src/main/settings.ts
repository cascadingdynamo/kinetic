/**
 * The settings stores (ADR 0009): `settings.json` (user scope) and `machine.json` (machine scope),
 * keyed by setting id, and `state.json`, what the app remembers on its own. A v1 `settings.json`
 * is migrated first, once (`settings-migrate.ts`). Loading never stops the app.
 */

import { join } from "node:path";
import {
  dotted,
  jsonBytes,
  MAX_JSON_DEPTH,
  MAX_PAYLOAD_DEPTH,
  quoted,
  type Sentence,
  say,
  tooDeepProblem,
  zodSays,
} from "@kinetic/engine";
import { isPlainJson, isWritableJson, prefCallOf } from "@kinetic/project";
import {
  AGENT_ACCESS_SETTINGS,
  accessUnset,
  chooseAgain,
  isAccessSetting,
} from "../shared/agent-access.js";
import { type Notice, sameNotice } from "../shared/notices.js";
import { MAX_RECENT } from "../shared/recent-projects.js";
import { AUTOMATIC_UPDATES_ID, CORE_SETTINGS, LANGUAGE_ID } from "../shared/settings/core.js";
import {
  isSettingId,
  MAX_STRING_VALUE_BYTES,
  ownerOf,
  replacedValue,
  resolveValue,
  schemaOf,
} from "../shared/settings/define.js";
import type { AnySettingDef, Scope, ValueOf } from "../shared/settings/types.js";
import type { AppState, Rect, UpdateTiming } from "../shared/state-schema.js";
import { isLocaleCode } from "../shared/strings/languages.js";
import { ioOf } from "./atomic-file.js";
import { type FileIo, KeyedFile, reasonOf } from "./keyed-file.js";
import { PENDING_SUFFIX } from "./pending-file.js";
import {
  type MigrationLog,
  planMigration,
  readV1,
  runMigrationIfNeeded,
} from "./settings-migrate.js";
import { StateStore } from "./state.js";

export type { FileIo };

export interface LoadedStores {
  user: KeyedFile;
  machine: KeyedFile;
  state: StateStore;
  /** One notice per kind of problem, each shown as its own toast; the bad ids go to the
      diagnostics log. */
  notices: Notice[];
  /** Core settings whose stored value is bad (they use their default). */
  badIds: string[];
  /** Kinetic's settings as this build declares them (`coreSettings`: its languages included). */
  core: readonly AnySettingDef[];
  /** The saved times of the update checks. Undefined: machine.json or state.json wasn't read
      cleanly, so the choice or the times may be old and nothing checks by itself this session. */
  updateTiming: UpdateTiming | undefined;
}

const AGENTS_CHOOSE: Notice = { key: "settings.notice.agentsChoose" };
const OUTSIDE_RESET: Notice = { key: "settings.notice.outsideFilesReset" };

/** What Files Outside the Project counts as when `values` hold its Allowed from before it covered
    reading, else undefined. */
const outsideReset = (values: Readonly<Record<string, unknown>>) =>
  replacedValue(AGENT_ACCESS_SETTINGS.outsideFiles, values[AGENT_ACCESS_SETTINGS.outsideFiles.id]);

/** Stores that reset, so it is said only once. Decided on what the file holds at the write, so a
    choice made meanwhile stays. A failed write changes nothing: the old value counts as Ask First
    wherever it is read, and the next start says it and tries again. */
async function storeOutsideReset(user: KeyedFile): Promise<void> {
  await user
    .update(
      (values) => {
        const value = outsideReset(values);
        const patch = value === undefined ? {} : { [AGENT_ACCESS_SETTINGS.outsideFiles.id]: value };
        return { patch, result: undefined };
      },
      { reported: true },
    )
    .catch(() => {});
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
   * as they were, so the next start tries again. `core` is Kinetic's settings as this build
   * declares them (`coreSettings(listLocales(...))`, so a language with a file is a valid value).
   * A stored language code without a file is not a bad value here: the page says so in its own
   * notice (it uses English and keeps the setting).
   */
  async load(
    dir: string,
    io: Partial<FileIo> = {},
    log: MigrationLog = () => {},
    core: readonly AnySettingDef[] = CORE_SETTINGS,
  ): Promise<LoadedStores> {
    const { stores, notices, clean, held } = await loadFiles(dir, io, log);
    if (outsideReset(stores.user.values()) !== undefined) {
      notices.push(OUTSIDE_RESET);
      // a held file's values are its backup's: `onReloaded` does it once the file reads again
      if (!held) await storeOutsideReset(stores.user);
    }
    const badIds = core
      .filter((def) => {
        const values = fileOf(stores, def)?.values();
        if (values === undefined || !Object.hasOwn(values, def.id)) return false;
        const raw = values[def.id];
        if (def.id === LANGUAGE_ID && isLocaleCode(raw)) return false;
        return resolveValue(def, raw, true).bad;
      })
      .map((def) => def.id)
      .sort();
    // an access setting's bad value doesn't count as its default: agents are refused
    const access = badIds.filter(isAccessSetting).length;
    const count = badIds.length - access;
    if (count > 0) notices.push({ key: "settings.notice.badValues", count });
    if (access > 0) notices.push(AGENTS_CHOOSE);
    const updateTiming =
      clean && !badIds.includes(AUTOMATIC_UPDATES_ID)
        ? (stores.state.get().updateChecks ?? { nextAt: 0, retryAt: 0 })
        : undefined;
    return { ...stores, notices, badIds, core, updateTiming };
  },
};

/** True when `file` has no pending file beside it (one that can't be looked at counts as there). */
const noPending = (file: string, io: FileIo) =>
  io.lstat(file + PENDING_SUFFIX).then(
    () => false,
    (e: NodeJS.ErrnoException) => e.code === "ENOENT",
  );

/** The three files, after the migration; their notices, each once. `clean`: machine.json and
    state.json were used as found, with no migration, repair, lock or pending file. */
async function loadFiles(
  dir: string,
  io: Partial<FileIo>,
  log: MigrationLog,
): Promise<{
  stores: Pick<LoadedStores, "user" | "machine" | "state">;
  notices: Notice[];
  clean: boolean;
  /** Another program holds settings.json. */
  held: boolean;
}> {
  // looked at first: the loads below use a pending file up
  const unpended = await Promise.all(
    ["machine.json", "state.json"].map((name) => noPending(join(dir, name), ioOf(io))),
  );
  let migration: Awaited<ReturnType<typeof runMigrationIfNeeded>>;
  // files the migration set aside, told as the loader tells its own
  const setAside: Notice[] = [];
  try {
    migration = await runMigrationIfNeeded(dir, io, log, setAside);
  } catch (e) {
    // the same merge as on disk, in memory: the files stay as they were for the next start
    // a look only: nothing is set aside or written, and an unreadable file counts as missing
    // never throws: failing even that, the session starts from the defaults
    const look = { write: false, io: ioOf(io) };
    const plan = await readV1(dir, look.io)
      .then((v1) => planMigration(dir, v1?.v1, look))
      .catch(() => planMigration(dir, undefined, look))
      .catch(() => ({ user: { values: {} }, machine: { values: {} }, state: {} }));
    return {
      stores: {
        user: KeyedFile.inMemory(dir, "settings.json", plan.user.values),
        machine: KeyedFile.inMemory(dir, "machine.json", plan.machine.values),
        state: StateStore.inMemory(dir, plan.state),
      },
      notices: [...setAside, { key: "settings.notice.notUpdated", reason: reasonOf(e) }],
      clean: false,
      held: false,
    };
  }
  // each keeps a backup to fall back on (`readJsonFile`)
  const onBackupError = (file: string, e: unknown) =>
    log("Could not write a settings backup", { file, error: reasonOf(e) });
  const options = { backup: true, onBackupError, log };
  const user = await KeyedFile.load(dir, "settings.json", io, { ...options, standIn: chooseAgain });
  const machine = await KeyedFile.load(dir, "machine.json", io, options);
  const state = await StateStore.load(dir, io, onBackupError, log);
  const notices: Notice[] = [];
  for (const n of [...setAside, ...user.notices, ...machine.notices, ...state.notices])
    if (!notices.some((m) => sameNotice(m, n))) notices.push(n);
  const clean =
    migration === "none" &&
    unpended.every(Boolean) &&
    [machine, state].every(({ read }) => read === "ok" || read === "missing");
  return {
    stores: { user: user.file, machine: machine.file, state: state.store },
    notices,
    clean,
    held: user.read === "locked",
  };
}

/** The scopes main keeps files for (project scopes come with the project, Task 9). */
export type FileScope = "user" | "machine";

/** Largest value an extension setting may store, as JSON (plan Task 6). */
export const MAX_VALUE_BYTES = MAX_STRING_VALUE_BYTES;
/** Largest value a core setting may store, as JSON: room for 50 layout presets. */
export const MAX_CORE_VALUE_BYTES = 1024 * 1024;
/** Longest setting id. */
export const MAX_ID_LENGTH = 200;
/** Largest state patch, as JSON: room for a dock layout many times over. */
export const MAX_STATE_PATCH_BYTES = 1024 * 1024;

const SCOPES: readonly FileScope[] = ["user", "machine"];

/** How a value is checked: the rule its file is written with, and how deep it may nest. */
export interface JsonRule {
  /** The levels it may nest (`tooDeepAt`): what its file allows, less the levels above it there. */
  maxDepth: number;
  /** -0 allowed: true for project.json, whose text writer prints it; false for files written
      with JSON.stringify (settings, state), where -0 would come back 0. */
  zero: boolean;
}

/**
 * A setting value: it sits two levels into its file (`values.<id>` in a settings file, `set.<id>`
 * in its pending file, `prefs.<id>` in project.json), and the file must load again
 * (`parseJsonText` and `parseProjectText` refuse one nested past `MAX_JSON_DEPTH`, #263).
 */
export const SETTING_VALUE: JsonRule = { maxDepth: MAX_JSON_DEPTH - 2, zero: false };
/** A state patch is the top of the state file (`{ field: value }`); in its pending file each
    field is one level deeper (`set.<field>`). */
export const STATE_PATCH: JsonRule = { maxDepth: MAX_JSON_DEPTH - 1, zero: false };
/** An operation's payload: the project's rule (-0 kept), as deep as `applyOperation` takes. */
export const PROJECT_PAYLOAD: JsonRule = { maxDepth: MAX_PAYLOAD_DEPTH, zero: true };

/**
 * Throws unless `value` is plain JSON (it comes back from JSON deep-equal: no undefined, NaN,
 * Infinity, Date, BigInt, Map...; -0 only under a rule that allows it) of at most `cap` bytes,
 * nested no deeper than the rule's `maxDepth`. Each check walks the value as received, never its
 * written-out form, so the time stays linear in what came over IPC. So what is stored is what a restart reads, and a
 * value that can't be written, or would make its file unreadable, never reaches the file (nor
 * uses up the once-a-session save-failed notice).
 */
/** A write the checks refuse, with why in Kinetic's words. */
export class SettingError extends Error {
  constructor(readonly said: Sentence) {
    super(said);
  }
}

export function checkPlainJson(
  value: unknown,
  cap: number,
  what: string,
  rule: JsonRule = SETTING_VALUE,
): void {
  // first, so a value nested too deep gets that reason (#263), not "must be plain JSON"
  // stops at half the cap in members (each writes 2 bytes or more): a sparse list or shared
  // references from IPC can stand for billions of them; jsonBytes then refuses it (#78)
  const deep = tooDeepProblem(value, say`${dotted(what)}: the value`, rule.maxDepth, cap / 2);
  if (deep !== null) throw new SettingError(deep);
  if (!(rule.zero ? isWritableJson : isPlainJson)(value))
    throw new SettingError(say`${dotted(what)}: the value must be plain JSON`);
  // measured, never written out: a value with shared references (IPC keeps them) can stand for
  // billions of bytes once written (#78)
  if (jsonBytes(value, cap) > cap)
    throw new SettingError(say`${dotted(what)}: the value is over ${cap / 1024} KiB`);
}

/**
 * Checks a write from the UI before anything is stored; throws with the reason. The id is at most
 * 200 characters. A value is plain JSON within its cap (1 MiB for a core setting, 64 KiB for any
 * other), checked first. A core id must then be in its own scope and pass its schema (a check's
 * message is its strings key). An id starting `kinetic.` that isn't core is refused. Any other id
 * must be `<owner>.<section>.<name>`. Ids already in a file under another shape (a bare v1 key
 * such as `futureThing`) are never touched: they stay, unread and unwritten.
 */
export function checkSettingWrite(
  scope: unknown,
  id: unknown,
  write: { value: unknown } | undefined,
  core: readonly AnySettingDef[] = CORE_SETTINGS,
): asserts scope is FileScope {
  if (typeof scope !== "string" || !SCOPES.includes(scope as FileScope))
    throw new Error("the scope must be user or machine");
  checkScopedWrite(scope as FileScope, id, write, core);
}

/**
 * `checkSettingWrite`'s checks for a write to a known scope (the project scopes come here from
 * the project calls): id, plain JSON within its cap, a core id in its own scope and passing its
 * schema, no unknown `kinetic.` id, and the `<owner>.<section>.<name>` shape.
 */
export function checkScopedWrite(
  scope: Scope,
  id: unknown,
  write: { value: unknown } | undefined,
  core: readonly AnySettingDef[] = CORE_SETTINGS,
): asserts id is string {
  if (typeof id !== "string") throw new SettingError(say`a setting id must be a string`);
  if (id.length > MAX_ID_LENGTH) throw new SettingError(say`the setting id is too long`);
  const def = core.find((d) => d.id === id);
  if (write) checkPlainJson(write.value, def ? MAX_CORE_VALUE_BYTES : MAX_VALUE_BYTES, id);
  if (def) {
    if (def.scope !== scope) throw new SettingError(say`${dotted(id)} is a ${def.scope} setting`);
    if (!write) return;
    const r = schemaOf(def).safeParse(write.value);
    if (!r.success) {
      const [issue] = r.error.issues;
      throw new SettingError(issue ? zodSays(issue) : say`${dotted(id)}: bad value`);
    }
    return;
  }
  if (ownerOf(id) === "kinetic") throw new SettingError(say`no Kinetic setting ${dotted(id)}`);
  if (!isSettingId(id))
    throw new SettingError(say`setting id ${quoted(id)} is not <owner>.<section>.<name>`);
}

/** A write the page asked for: the page shows its own error when it fails (the Settings dialog's
    "Couldn't save …" toast), so main's notice doesn't say it again. */
const REPORTED = { reported: true } as const;

/**
 * Settings (user and machine files) and state, as main and the bridge use them. A write stores
 * exactly the value given, never a resolved one. Each accepted write is announced once
 * (`onChanged`). A failed save the page asked for (`set`, `reset`, an import) rejects, and the
 * page says so; any other failed save (state, a migration) is reported once across the three
 * files through `onSaveFailed`.
 */
export class SettingsService {
  private saveFailed = false;
  private failedCb: ((e: unknown) => void) | undefined;
  /** `id` is absent for a batch (an import or its undo). */
  private readonly listeners = new Set<(scope: FileScope, id?: string) => void>();

  /** Kinetic's settings as this build declares them (its languages included). */
  private readonly core: readonly AnySettingDef[];

  constructor(
    private readonly stores: Pick<LoadedStores, "user" | "machine" | "state"> &
      Partial<Pick<LoadedStores, "core">>,
  ) {
    this.core = stores.core ?? CORE_SETTINGS;
    const once = (e: unknown) => {
      if (this.saveFailed) return;
      this.saveFailed = true;
      this.failedCb?.(e);
    };
    stores.user.onSaveFailed = once;
    stores.machine.onSaveFailed = once;
    stores.state.onSaveFailed = once;
    // a file locked at the start: said once if it lasts, announced once it reads again
    for (const store of [stores.user, stores.machine, stores.state])
      store.onLateNotice = (n) => this.lateNotice(n);
    // the load said it when the file was like that at the start
    if (accessUnset(stores.user.values())) this.noticesSaid.add(AGENTS_CHOOSE.key);
    if (outsideReset(stores.user.values()) !== undefined) this.noticesSaid.add(OUTSIDE_RESET.key);
    stores.user.onReloaded = () => {
      this.announce("user");
      if (accessUnset(stores.user.values())) this.lateNotice(AGENTS_CHOOSE);
      if (outsideReset(stores.user.values()) !== undefined) {
        this.lateNotice(OUTSIDE_RESET);
        void storeOutsideReset(stores.user);
      }
    };
    stores.machine.onReloaded = () => this.announce("machine");
  }

  /** The late notices already said (each once a session, whichever file raised it). */
  private readonly noticesSaid = new Set<string>();
  private readonly noticeListeners = new Set<(notice: Notice) => void>();
  private readonly noticesWaiting: Notice[] = [];

  /** A notice after the start (a file still locked after 30 s, changes set aside), each kind
      once a session. */
  private lateNotice(n: Notice): void {
    if (this.noticesSaid.has(n.key)) return;
    this.noticesSaid.add(n.key);
    if (this.noticeListeners.size === 0) this.noticesWaiting.push(n);
    for (const l of this.noticeListeners) l(n);
  }

  /** Calls `cb` with each notice raised after the start (those raised before it listens too). */
  onNotice(cb: (notice: Notice) => void): () => void {
    this.noticeListeners.add(cb);
    for (const n of this.noticesWaiting.splice(0)) cb(n);
    return () => this.noticeListeners.delete(cb);
  }

  /** Takes what another process (`kinetic settings`) wrote to the user and machine files: the
      listeners hear of each file that changed. */
  refresh(): Promise<void> {
    return Promise.all([this.stores.user.refresh(), this.stores.machine.refresh()]).then(() => {});
  }

  /** Resolves once every write asked for so far, in all three files, has ended (written or failed). */
  whenWritten(): Promise<void> {
    return Promise.all([
      this.stores.user.whenWritten(),
      this.stores.machine.whenWritten(),
      this.stores.state.whenWritten(),
    ]).then(() => {});
  }

  /** Writes of the three files that failed so far: a restart's ending checks that none failed
      during it, since the page no longer waits for its writes' answers (#182). */
  failedWrites(): number {
    return (
      this.stores.user.failedWrites() +
      this.stores.machine.failedWrites() +
      this.stores.state.failedWrites()
    );
  }

  /** Ends the background reads of locked files (the app quits); their pending files stay. */
  stop(): void {
    this.stores.user.stop();
    this.stores.machine.stop();
    this.stores.state.stop();
  }

  /** Called the first time any of the three files fails a save nobody else reports (once per
      session): state writes and the like; never a `set`, `reset` or import. */
  set onSaveFailed(cb: ((e: unknown) => void) | undefined) {
    this.failedCb = cb;
  }

  get onSaveFailed(): ((e: unknown) => void) | undefined {
    return this.failedCb;
  }

  get state(): StateStore {
    return this.stores.state;
  }

  /** Every stored value of both files, as stored (unknown and bad ones included). */
  all(): { user: Record<string, unknown>; machine: Record<string, unknown> } {
    return {
      user: structuredClone({ ...this.stores.user.values() }),
      machine: structuredClone({ ...this.stores.machine.values() }),
    };
  }

  /** The value to use for a core setting of user or machine scope (`resolveValue`). */
  value<D extends AnySettingDef>(def: D): ValueOf<D> {
    const file = fileOf(this.stores, def);
    if (!file) throw new Error(`${def.id} is not kept by main`);
    const values = file.values();
    return resolveValue(def, values[def.id], Object.hasOwn(values, def.id)).value;
  }

  /** Checks (`checkSettingWrite`), then stores `value` as given. Rejects with the reason. */
  async set(scope: unknown, id: unknown, value: unknown): Promise<void> {
    checkSettingWrite(scope, id, { value }, this.core);
    await this.file(scope).set(id as string, value, REPORTED);
    this.emit(scope, id as string);
  }

  /**
   * Writes the user and machine files and the state now, synchronously, each with every write
   * still waiting, the state with `statePatch` last (the window's bounds). For the moment the
   * process is about to be ended (Windows logoff, `session-end.ts`), when queued writes would
   * never run. Each file on its own, so one failing doesn't skip the others. Never throws.
   */
  flushSync(statePatch: Partial<AppState> | (() => Partial<AppState>) = {}): void {
    for (const flush of [
      () => this.stores.state.flushSync(statePatch),
      () => this.stores.user.flushSync(),
      () => this.stores.machine.flushSync(),
    ]) {
      try {
        flush();
      } catch {
        // nothing more to do while the session ends
      }
    }
  }
  /**
   * The same, for a restart: writes the state (with `statePatch` last), the user and the machine
   * file now, and throws, naming each, if any of them couldn't be saved (a failed write, or a file
   * whose changes stay in memory), so nothing is relaunched over unsaved changes. Each file is
   * tried even when one before it failed.
   */
  flushOrThrow(statePatch: Partial<AppState> | (() => Partial<AppState>) = {}): void {
    const failed: string[] = [];
    const steps: [string, () => boolean][] = [
      ["state.json", () => this.stores.state.flushSync(statePatch)],
      ["settings.json", () => this.stores.user.flushSync()],
      ["machine.json", () => this.stores.machine.flushSync()],
    ];
    for (const [name, flush] of steps) {
      let ok = false;
      try {
        ok = flush();
      } catch {
        // counted as failed below
      }
      if (!ok) failed.push(name);
    }
    if (failed.length > 0) throw new Error(`Couldn't save ${failed.join(", ")}`);
  }

  /** Removes the stored value, so the default applies. */
  async reset(scope: unknown, id: unknown): Promise<void> {
    checkSettingWrite(scope, id, undefined, this.core);
    await this.file(scope).remove(id as string, REPORTED);
    this.emit(scope, id as string);
  }

  /** The user file and Kinetic's settings, for settings import and export (settings-transfer.ts),
      which check every id themselves and then call `announce`. */
  get userStore(): { user: KeyedFile; core: readonly AnySettingDef[] } {
    return { user: this.stores.user, core: this.core };
  }

  /** Tells the listeners, once, that values of `scope` were written outside `set` and `reset`
      (an import, its undo): one event with no id, however many ids changed. */
  announce(scope: FileScope): void {
    for (const l of this.listeners) l(scope);
  }

  /** Calls `cb` after each accepted write; returns the unsubscribe function. */
  onChanged(cb: (scope: FileScope, id?: string) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private file(scope: FileScope): KeyedFile {
    return scope === "user" ? this.stores.user : this.stores.machine;
  }

  private emit(scope: FileScope, id: string): void {
    for (const l of this.listeners) l(scope, id);
  }
}

/** Puts the opened folder first, dropping duplicates and the shortcut Locate replaced before trimming. */
export function addRecent(list: string[], dir: string, replaceRecent?: string): string[] {
  return [dir, ...list.filter((d) => d !== dir && d !== replaceRecent)].slice(0, MAX_RECENT);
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

/**
 * Why a pref call (`prefCallOf`: a setProjectPref change, or its undo, which may be the internal
 * restorePref) can't be written, or null: a core
 * project setting's value must pass its own schema, and an id its shape, as `settings:set` checks.
 * Any other call: null. The app's writes (ipc.ts) and `kinetic apply` both check with it.
 */
export function projectPrefProblem(call: { type: string; payload: unknown }): Sentence | null {
  const p = prefCallOf(call);
  if (p === null) return null;
  try {
    checkScopedWrite("project", p.id, "value" in p ? { value: p.value } : undefined);
    return null;
  } catch (err) {
    return err instanceof SettingError
      ? err.said
      : say`${quoted(err instanceof Error ? err.message : String(err))}`;
  }
}

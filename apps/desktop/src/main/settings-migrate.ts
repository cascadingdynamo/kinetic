/**
 * The one-time v1 → v2 migration of `settings.json` (ADR 0009): the v1 file's keys go to their new
 * homes, and nothing is lost.
 *
 * | v1 key | new home |
 * |---|---|
 * | `uiScale` | user `kinetic.appearance.uiScale` |
 * | `userPresets` | user `kinetic.layout.presets` |
 * | `safeZonesShowOptional` | user `kinetic.preview.safeZones.showOptional` |
 * | `editorCommand` | machine `kinetic.editing.editorCommand` |
 * | `window`, `recent`, `lastProject`, `layout`, `dismissedCompactHint` | state, same name |
 * | any other key | user, under its own name (kept, unused) |
 *
 * Values that fit their new home are copied as they are. A setting nested too deeply stays in
 * the v1 backup and gets a notice. Other bad values are found when read. Write order:
 * `settings.v1.json` (a byte copy), `machine.json`, `state.json`, then `settings.json` last, by
 * an atomic rename. Until that rename the old file is still v1, so a crash migrates again from
 * scratch, with the same result.
 *
 * One state field became a setting later (Task 18): a `safeZonesShowOptional` that a build before
 * it left in state.json moves to the user setting and leaves state (`moveStateToSettings`), on
 * every start that finds it there.
 */
import { constants } from "node:fs";
import { join } from "node:path";
import { tooDeepAt } from "@kinetic/engine";
import { chooseAgain, isAccessSetting } from "../shared/agent-access.js";
import type { Notice } from "../shared/notices.js";
import { MAX_RECENT } from "../shared/recent-projects.js";
import { SAFE_ZONES_SHOW_OPTIONAL_ID } from "../shared/settings/core.js";
import { SettingsV1Schema } from "../shared/settings-schema.js";
import {
  BACKUP_NOTICE,
  type FileIo,
  ioOf,
  type KeyedContent,
  numberedName,
  parseJsonText,
  parseKeyed,
  readStoreFile,
  renameWithRetry,
  resetNotice,
  writeJsonAtomic,
  writeNewFile,
} from "./keyed-file.js";
import { withWriteLock } from "./write-lock.js";

// Maps, not objects: a v1 key named like an Object member ("constructor") must not match.
const TO_USER = new Map([
  ["uiScale", "kinetic.appearance.uiScale"],
  ["userPresets", "kinetic.layout.presets"],
  ["safeZonesShowOptional", SAFE_ZONES_SHOW_OPTIONAL_ID],
]);
const TO_MACHINE = new Map([["editorCommand", "kinetic.editing.editorCommand"]]);
const TO_STATE = new Set(["window", "recent", "lastProject", "layout", "dismissedCompactHint"]);
/** State fields that became user settings: state key → setting id. */
const STATE_TO_USER = new Map([["safeZonesShowOptional", SAFE_ZONES_SHOW_OPTIONAL_ID]]);

/** True for a v1 key that has a new home (user, machine or state): its bare name is no setting. */
export function isMovedV1Key(key: string): boolean {
  return TO_USER.has(key) || TO_MACHINE.has(key) || TO_STATE.has(key);
}

/** Sets an own property, even one named `__proto__`, as JSON.parse would. */
function put(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export interface MigratedV1 {
  user: Record<string, unknown>;
  machine: Record<string, unknown>;
  state: Record<string, unknown>;
}

/** Splits a v1 file's content into its new homes (pure). Only keys present are moved. */
export function migrateV1(v1: unknown): MigratedV1 {
  const out: MigratedV1 = { user: {}, machine: {}, state: {} };
  if (typeof v1 !== "object" || v1 === null || Array.isArray(v1)) return out;
  for (const [key, value] of Object.entries(v1)) {
    if (key === "version") continue;
    const user = TO_USER.get(key);
    const machine = TO_MACHINE.get(key);
    if (user !== undefined) put(out.user, user, value);
    else if (machine !== undefined) put(out.machine, machine, value);
    else if (TO_STATE.has(key)) put(out.state, key, value);
    else put(out.user, key, value);
  }
  return out;
}

/** The v1 content of `settings.json`, if it is a readable v1 file; anything else isn't ours to migrate. */
export async function readV1(
  dir: string,
  io: FileIo,
): Promise<{ bytes: Buffer; v1: unknown } | undefined> {
  let bytes: Buffer;
  try {
    bytes = await readStoreFile(io, join(dir, "settings.json"));
  } catch {
    // missing or unreadable: the settings loader handles it
    return undefined;
  }
  let json: unknown;
  try {
    json = parseJsonText(bytes);
  } catch {
    return undefined; // corrupt: the settings loader sets it aside
  }
  if (!SettingsV1Schema.safeParse(json).success) return undefined;
  // no version but a `values` object: a half-written v2 file, not v1
  const r = json as Record<string, unknown>;
  if (r.version === undefined && Object.hasOwn(r, "values")) return undefined;
  return { bytes, v1: json };
}

/**
 * How the migration reads a file it will write over. `write`: it will be written, so a file that
 * is there but can't be used is first copied byte for byte to `<name>.corrupt` (then `.corrupt.2`,
 * …), and one that can't be read at all throws (the migration stops; nothing is written over it).
 * Without `write` (the in-memory fallback, or a read-only look) both just count as missing. Either
 * way an unusable file's `<name>.backup`, if it reads cleanly, is the base in its place.
 */
interface ReadMode {
  write: boolean;
  /** The file steps it reads and writes through. */
  io: FileIo;
  /** Where a file set aside is told, as the loader tells one (`resetNotice`, `BACKUP_NOTICE`). */
  notices?: Notice[];
}

/** `<dir>/<name>` parsed by `parse` (undefined: unusable), or undefined when it isn't there. */
async function readExisting<T>(
  dir: string,
  name: string,
  parse: (json: unknown) => T | undefined,
  { write, io, notices }: ReadMode,
): Promise<T | undefined> {
  const file = join(dir, name);
  let bytes: Buffer;
  try {
    bytes = await readStoreFile(io, file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT" || !write) return undefined;
    throw e;
  }
  let value: T | undefined;
  try {
    value = parse(parseJsonText(bytes));
  } catch {
    // not JSON: unusable, below
  }
  if (value !== undefined) return value;
  const kept = write ? await writeNewFile(numberedName(file, ".corrupt", 2), bytes, io) : undefined;
  // unusable: its backup (the last copy that loaded cleanly) is the base instead, if it reads
  let saved: T | undefined;
  try {
    saved = parse(parseJsonText(await readStoreFile(io, `${file}.backup`)));
  } catch {
    saved = undefined;
  }
  // the migration writes the file afresh, so its loader finds nothing to tell: told here (#78)
  if (kept !== undefined)
    notices?.push(saved !== undefined ? BACKUP_NOTICE : resetNotice(name, kept, dir));
  return saved;
}

/** A keyed file already there (from a crashed earlier run, say): its content, to merge into. */
const existingKeyed = (dir: string, name: string, mode: ReadMode) =>
  readExisting(dir, name, parseKeyed, mode);

const asRecord = (json: unknown) =>
  typeof json === "object" && json !== null && !Array.isArray(json)
    ? (json as Record<string, unknown>)
    : undefined;

async function existingState(dir: string, mode: ReadMode): Promise<Record<string, unknown>> {
  return (await readExisting(dir, "state.json", asRecord, mode)) ?? {};
}

/**
 * The newest v2 (or later) settings file an old build (v0.6, v0.7) set aside as
 * `settings.json.bad*` when it found it: the base a re-upgrade after a downgrade starts from, so
 * v2-only values come back.
 */
async function setAsideV2(
  dir: string,
  io: FileIo,
): Promise<{ name: string; bytes: Buffer; content: KeyedContent } | undefined> {
  let names: string[];
  try {
    names = (await io.readdir(dir)).filter((n) => n.startsWith("settings.json.bad"));
  } catch {
    return undefined;
  }
  let best: { mtime: number; name: string; bytes: Buffer; content: KeyedContent } | undefined;
  for (const name of names) {
    let bytes: Buffer;
    let content: KeyedContent | undefined;
    let mtime: number;
    try {
      bytes = await readStoreFile(io, join(dir, name));
      content = parseKeyed(parseJsonText(bytes));
      if (content === undefined) continue;
      // gone or unreadable since the listing: not a base (loading never throws for it)
      mtime = (await io.stat(join(dir, name))).mtimeMs;
    } catch {
      continue;
    }
    if (best === undefined || mtime >= best.mtime) best = { mtime, name, bytes, content };
  }
  return best;
}

/**
 * The defaults v0.6 and v0.7 write into every v1 file they save, by their new names: a v1 value
 * equal to one of these is no change of the user's. Every defaulted field of their schema is here
 * (the optional ones, `lastProject`, `editorCommand` and `layout`, are written only when set).
 */
const V1_DEFAULTS = new Map<string, unknown>([
  ["kinetic.appearance.uiScale", 1],
  ["kinetic.layout.presets", []],
  ["window", { width: 1280, height: 800, maximized: false }],
  ["recent", []],
  ["dismissedCompactHint", false],
  [SAFE_ZONES_SHOW_OPTIONAL_ID, true], // v0.7 only; state.json held it until Task 18
]);

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return (
    ka.length === kb.length &&
    ka.every(
      (k) =>
        Object.hasOwn(b, k) &&
        sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  );
}

/**
 * `top` (the v1 file's values) over `base` (what a newer build left). A v1 value wins, being the
 * most recent, unless it is only a v0.6 or v0.7 default for a key the base already holds: plain
 * defaults never clobber newer values. Unknown keys of both are kept.
 */
function overlay(
  base: Record<string, unknown>,
  top: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) put(out, k, v);
  for (const [k, v] of Object.entries(top)) {
    if (Object.hasOwn(base, k) && sameJson(v, V1_DEFAULTS.get(k))) continue;
    put(out, k, v);
  }
  return out;
}

/** Recent projects of both: v1's order first, then the newer build's not already in it, capped. */
function mergeRecent(v1: unknown, base: unknown): unknown {
  const list = (x: unknown) =>
    Array.isArray(x) ? x.filter((d): d is string => typeof d === "string") : [];
  if (!Array.isArray(v1) || !Array.isArray(base)) return Array.isArray(v1) ? v1 : base;
  return [...new Set([...list(v1), ...list(base)])].slice(0, MAX_RECENT);
}

/**
 * Keeps the v1 file byte for byte as `settings.v1.json`, never over an earlier backup (then
 * `settings.v1.2.json`, …). A backup with the same bytes already there (a crash retry) is enough.
 */
async function backUpV1(dir: string, bytes: Buffer, io: FileIo): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? "settings.v1.json" : `settings.v1.${n}.json`;
    const path = join(dir, name);
    let existing: Buffer;
    try {
      existing = await readStoreFile(io, path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      await writeBytesAtomic(path, bytes, io);
      return name;
    }
    if (existing.equals(bytes)) return name;
  }
  throw new Error("too many settings.v1 backups");
}

/** `bytes` to `path` through a temp file and a rename: a crash never leaves a partial file. */
async function writeBytesAtomic(path: string, bytes: Buffer, io: FileIo): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    await io.writeFile(tmp, bytes);
    await renameWithRetry(io, tmp, path);
  } catch (e) {
    await io.rm(tmp).catch(() => {});
    throw e;
  }
}

/**
 * When settings.json is missing but an old build (v0.6, v0.7) set a v2 file aside (it opened,
 * then quit without writing), puts that file back, byte for byte. Only an old build sets aside a
 * file that parses as v2: this build sets aside only what `parseKeyed` refuses, and retires every
 * set-aside it has used.
 */
async function restoreSetAside(dir: string, io: FileIo): Promise<"none" | "restored"> {
  try {
    await io.access(join(dir, "settings.json"), constants.F_OK);
    return "none";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return "none";
  }
  const aside = await setAsideV2(dir, io);
  if (aside === undefined) return "none";
  await writeBytesAtomic(join(dir, "settings.json"), aside.bytes, io);
  return "restored";
}

/**
 * Renames every `settings.json.bad*` that parses as v2 to a backup outside that pattern
 * (`settings.v2.json`, then `settings.v2.2.json`, …), byte for byte, never over another; one with
 * the same bytes as a backup already there is simply removed. Run once settings.json is a v2 file:
 * a used set-aside is then never restored again, so a later reset (deleting settings.json, or a
 * corrupt file reset with a notice) stays a reset, and an old build can't overwrite it.
 */
async function retireSetAsides(dir: string, io: FileIo, log: MigrationLog): Promise<void> {
  let names: string[];
  try {
    names = await io.readdir(dir);
  } catch {
    return;
  }
  for (const name of names.filter((n) => n.startsWith("settings.json.bad"))) {
    try {
      await retireOne(dir, name, io);
    } catch (e) {
      // best effort: settings.json is already right, and the next start tries again
      log("Could not retire a set-aside settings file", { file: name, error: String(e) });
    }
  }
}

async function retireOne(dir: string, name: string, io: FileIo): Promise<void> {
  const from = join(dir, name);
  let bytes: Buffer;
  try {
    bytes = await readStoreFile(io, from);
    if (parseKeyed(parseJsonText(bytes)) === undefined) return;
  } catch {
    return; // not JSON, or unreadable: v0.7's own copy of a broken file, not ours to retire
  }
  for (let n = 1; n < 1000; n++) {
    const to = join(dir, n === 1 ? "settings.v2.json" : `settings.v2.${n}.json`);
    let existing: Buffer;
    try {
      existing = await readStoreFile(io, to);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") continue; // a folder, say: next number
      await renameWithRetry(io, from, to);
      return;
    }
    if (existing.equals(bytes)) {
      await io.unlink(from);
      return;
    }
  }
}

/** The three files' content after a migration of `v1Json` onto what is already there. */
export interface MigrationPlan {
  user: KeyedContent;
  machine: KeyedContent;
  state: Record<string, unknown>;
  skipped: number;
}

/**
 * User and machine settings gain a level under `values`. Check each in the writer's
 * envelope before it can replace a usable value from a previous install. Values too deep
 * to move stay in the v1 backup. A lost access choice must never restore permission.
 * State fields gain no level.
 */
function setAsideDeepSettings(
  values: Record<string, unknown>,
  base: Record<string, unknown>,
): number {
  let skipped = 0;
  for (const [id, value] of Object.entries(values)) {
    if (value === null || typeof value !== "object") continue;
    if (tooDeepAt(keyedJson({ version: 2, values: { value }, rest: {} })) === null) continue;
    if (isAccessSetting(id)) put(values, id, chooseAgain(base)[id]);
    else delete values[id];
    skipped++;
  }
  return skipped;
}

/**
 * What migrating `v1Json` gives, merged onto the files a newer build left (a crash retry, or a
 * downgrade to v0.6 or v0.7 and back, owner decision 2026-12-02): the v2 file the old build set
 * aside as `settings.json.bad*` is the base for user values, and the files it never read
 * (machine.json, state.json) the base for theirs. On each base the v1 values go on top where they
 * differ from v0.6's and v0.7's defaults; recent projects are merged. With no v1 file, the bases alone.
 */
export async function planMigration(
  dir: string,
  v1Json: unknown,
  mode: ReadMode,
): Promise<MigrationPlan> {
  const { user, machine, state } = migrateV1(v1Json);
  const oldMachine = await existingKeyed(dir, "machine.json", mode);
  const oldState = await existingState(dir, mode);
  const nextState = overlay(oldState, state);
  if (Object.hasOwn(state, "recent") && Object.hasOwn(oldState, "recent"))
    put(nextState, "recent", mergeRecent(state.recent, oldState.recent));
  const oldUser = (await setAsideV2(dir, mode.io))?.content;
  const skipped =
    setAsideDeepSettings(user, oldUser?.values ?? {}) +
    setAsideDeepSettings(machine, oldMachine?.values ?? {});
  // A field an older build left in state.json only fills a setting the base doesn't hold, and goes
  // under the v1 file's values (newer still). state.json is written before settings.json here, so
  // a crash between them loses such a field; only unreleased builds ever wrote it to state.
  const moved = takeStateSettings(nextState);
  return {
    skipped,
    machine: {
      version: oldMachine?.version ?? 2,
      values: overlay(oldMachine?.values ?? {}, machine),
      rest: oldMachine?.rest ?? {},
    },
    state: { ...nextState, version: oldState.version ?? 1 },
    user: {
      version: oldUser?.version ?? 2,
      values: overlay(fillMissing(oldUser?.values ?? {}, moved), user),
      rest: oldUser?.rest ?? {},
    },
  };
}

/**
 * Takes the fields that became user settings out of `state`; returns them by setting id. Only a
 * boolean moves (each such field is a switch): anything else is dropped quietly, so the setting
 * keeps its default rather than becoming a bad value with a notice.
 */
function takeStateSettings(state: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, id] of STATE_TO_USER)
    if (Object.hasOwn(state, key)) {
      if (typeof state[key] === "boolean") put(out, id, state[key]);
      delete state[key];
    }
  return out;
}

/** `base` with each of `extra` that `base` doesn't hold yet; what `base` holds always wins. */
function fillMissing(
  base: Record<string, unknown>,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) put(out, k, v);
  for (const [k, v] of Object.entries(extra)) if (!Object.hasOwn(base, k)) put(out, k, v);
  return out;
}

/** settings.json's content: missing gives an empty v2 file; anything else unusable, undefined. */
async function currentUser(dir: string, io: FileIo): Promise<KeyedContent | undefined> {
  let text: Buffer;
  try {
    text = await readStoreFile(io, join(dir, "settings.json"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { version: 2, values: {}, rest: {} };
    return undefined;
  }
  try {
    return parseKeyed(parseJsonText(text));
  } catch {
    return undefined;
  }
}

/**
 * Moves state.json's fields that became user settings (`safeZonesShowOptional`, Task 18) into
 * settings.json, then takes them out of state.json; a value only fills a setting settings.json
 * doesn't hold yet, never overwrites one. settings.json is written first, so a crash between
 * the two writes repeats the move with the same result. A settings.json that can't be used is
 * left to the loader (which sets it aside), and state keeps the field until a later start. Best
 * effort: a failed write is logged, and the next start tries again.
 */
async function moveStateToSettings(dir: string, io: FileIo, log: MigrationLog): Promise<void> {
  // a state.json that can't be used is left to its loader (it sets it aside)
  const state = await existingState(dir, { write: false, io });
  if (![...STATE_TO_USER.keys()].some((k) => Object.hasOwn(state, k))) return;
  try {
    // under the write lock: `kinetic settings` may write settings.json too (#104)
    await withWriteLock(
      dir,
      async () => {
        const current = await currentUser(dir, io);
        if (current === undefined) return;
        const rest = { ...state };
        const moved = takeStateSettings(rest);
        // once settings.json holds the setting (an earlier move whose state write failed, then the
        // user's own change), the state value is stale: it only fills a missing key
        const values = fillMissing(current.values, moved);
        if (!sameJson(values, current.values))
          await writeJsonAtomic(dir, "settings.json", keyedJson({ ...current, values }), io);
        await writeJsonAtomic(dir, "state.json", rest, io);
      },
      { io },
    );
  } catch (e) {
    log("Could not move a state field to its setting", { error: String(e) });
  }
}

/** Where the migration reports what it couldn't do but needn't stop for (the diagnostics log). */
export type MigrationLog = (message: string, data?: Record<string, unknown>) => void;

const keyedJson = (c: KeyedContent) => ({ version: c.version, values: c.values, ...c.rest });

/**
 * Whether the app's next start has files to bring up to date first (`runMigrationIfNeeded`): a v1
 * settings.json, or none beside a v2 file an old build set aside. Another process's write before
 * that would hide the values it brings over, so `kinetic settings` writes nothing then.
 */
export async function migrationWaits(dir: string, ioPart: Partial<FileIo> = {}): Promise<boolean> {
  const io = ioOf(ioPart);
  if ((await readV1(dir, io)) !== undefined) return true;
  try {
    await io.lstat(join(dir, "settings.json"));
    return false;
  } catch {
    return (await setAsideV2(dir, io)) !== undefined;
  }
}

/**
 * Migrates `<dir>/settings.json` if it is a v1 file (see `planMigration`), or puts back a v2 file
 * an old build set aside if settings.json is missing (`restoreSetAside`). Throws if a write fails;
 * the v1 file is then still in place, and the next start tries again.
 */
export async function runMigrationIfNeeded(
  dir: string,
  ioPart: Partial<FileIo> = {},
  log: MigrationLog = () => {},
  /** Where each damaged file the migration set aside is told. */
  notices: Notice[] = [],
): Promise<"none" | "migrated" | "restored"> {
  const io = ioOf(ioPart);
  const found = await readV1(dir, io);
  if (found === undefined) {
    const restored = await restoreSetAside(dir, io);
    await retireSetAsides(dir, io, log);
    await moveStateToSettings(dir, io, log);
    return restored;
  }
  const plan = await planMigration(dir, found.v1, { write: true, io, notices });
  const kept = await backUpV1(dir, found.bytes, io);
  await writeJsonAtomic(dir, "machine.json", keyedJson(plan.machine), io);
  await writeJsonAtomic(dir, "state.json", plan.state, io);
  await writeJsonAtomic(dir, "settings.json", keyedJson(plan.user), io);
  if (plan.skipped) notices.push({ key: "settings.notice.skipped", count: plan.skipped, kept });
  await retireSetAsides(dir, io, log);
  return "migrated";
}

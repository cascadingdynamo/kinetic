/**
 * Settings import and export (plan Task 11, docs/guide/settings.md): one JSON file of the user's
 * non-default user-scope settings, so they move between computers (Windows and Linux alike) and
 * double as a backup. Machine settings (the editor command: a command line Kinetic runs), state
 * and project prefs are never written, and never read back.
 *
 * The file to import comes from anywhere, so nothing in it is trusted: it is read only when it is
 * a regular file of at most 1 MiB (a device, a FIFO or a folder is refused before any read), it
 * must be UTF-8 JSON of the export's shape, and each id is then checked on its own, as a write
 * from the page is (`checkScopedWrite`). One id that can't be used is skipped with its reason; it
 * never stops the others. All accepted ids are written in one atomic write, or none.
 */
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { CORE_SETTINGS, LANGUAGE_ID } from "../shared/settings/core.js";
import { isSettingId, ownerOf, resolveValue } from "../shared/settings/define.js";
import type { AnySettingDef } from "../shared/settings/types.js";
import type {
  ImportResult,
  PreviousValue,
  SettingsFileProblem,
} from "../shared/settings-transfer.js";
import { isLocaleCode } from "../shared/strings/languages.js";
import { ioOf, type KeyedFile, type SettingsIo, writeTextAtomic } from "./keyed-file.js";
import {
  checkPlainJson,
  checkScopedWrite,
  MAX_ID_LENGTH,
  MAX_VALUE_BYTES,
  type SettingsService,
} from "./settings.js";
import { isMovedV1Key } from "./settings-migrate.js";

/** The `kind` of an exported settings file. */
export const SETTINGS_FILE_KIND = "kinetic-settings";
/** The version this build writes. A newer one is still read, id by id. */
export const EXPORT_VERSION = 1;
/** The largest file import reads. */
export const MAX_IMPORT_BYTES = 1024 * 1024;
/** The deepest value import accepts (the same bound as a project pref). */
export const MAX_IMPORT_DEPTH = 100;
export const DEFAULT_EXPORT_NAME = "kinetic-settings.json";

/** Why a file wasn't imported at all: a strings key the page turns into an error toast. */
export type ImportProblem = Extract<SettingsFileProblem, { key: `settings.import.${string}` }>;

export type { ImportResult, PreviousValue };

export type ImportOutcome = ImportResult | { problem: ImportProblem };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A bare v1-style key (`futureThing`): settings.json may hold one from Kinetic 0.6. */
const BARE_KEY = /^[A-Za-z][A-Za-z0-9]*$/;

/** A name every object has (`constructor`, `toString`): never an id, so never a lookup trap. */
const isObjectMember = (id: string) => id in Object.prototype;

/** Sets an own property, even one named `__proto__`, as JSON.parse would. */
function put(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** True when `v` nests deeper than `max` (an empty array or object is one level). Iterative. */
function tooDeep(v: unknown, max: number): boolean {
  const stack: [unknown, number][] = [[v, 0]];
  while (stack.length > 0) {
    const [x, depth] = stack.pop() as [unknown, number];
    if (typeof x !== "object" || x === null) continue;
    if (depth + 1 > max) return true;
    for (const c of Object.values(x)) stack.push([c, depth + 1]);
  }
  return false;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a stored user value goes into the export. */
function exportable(id: string, raw: unknown, core: readonly AnySettingDef[]): boolean {
  const def = core.find((d) => d.id === id);
  if (def) {
    if (def.scope !== "user") return false; // a machine value in the wrong file: never exported
    // a well-formed language this build has no file for is still the user's choice
    if (def.id === LANGUAGE_ID && isLocaleCode(raw)) return raw !== def.default;
    const r = resolveValue(def, raw, true);
    return !r.bad && !sameJson(r.value, def.default);
  }
  if (isSettingId(id)) return true;
  return BARE_KEY.test(id) && !isObjectMember(id);
}

/**
 * The export file's text: `{ kind, version, app, values }` with every stored user value that
 * differs from its default (Kinetic's own settings in use, extension ids, bare keys an older
 * Kinetic left), ids sorted. UTF-8, LF, a final newline. Machine values, state and project
 * prefs never get here; a stored value its setting can't use is left out.
 */
export function exportSettings(
  stores: { user: KeyedFile; core?: readonly AnySettingDef[] },
  appVersion: string,
): string {
  const core = stores.core ?? CORE_SETTINGS;
  const stored = stores.user.values();
  const values: Record<string, unknown> = {};
  for (const id of Object.keys(stored).sort()) {
    if (exportable(id, stored[id], core)) put(values, id, stored[id]);
  }
  const file = { kind: SETTINGS_FILE_KIND, version: EXPORT_VERSION, app: appVersion, values };
  return `${JSON.stringify(file, null, 2)}\n`;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What import does with one id: apply it (a core setting), keep it (unknown) or skip it. */
function verdict(
  id: string,
  value: unknown,
  core: readonly AnySettingDef[],
): "apply" | "keep" | { reason: string } {
  if (id.length > MAX_ID_LENGTH) return { reason: "the id is too long" };
  if (isObjectMember(id)) return { reason: "not a setting id" };
  const def = core.find((d) => d.id === id);
  if (def && def.scope === "machine") return { reason: "set on each computer, never imported" };
  if (def && def.scope !== "user") return { reason: "kept in each project, never imported" };
  const bare = !def && !isSettingId(id);
  if (bare && !BARE_KEY.test(id)) return { reason: "not a setting id" };
  if (bare && isMovedV1Key(id))
    return { reason: "an old Kinetic 0.6 name; that setting has a new id now" };
  if (!def && !bare && ownerOf(id) === "kinetic")
    return { reason: "not a setting in this version of Kinetic" };
  if (tooDeep(value, MAX_IMPORT_DEPTH))
    return { reason: `its value is nested too deep (over ${MAX_IMPORT_DEPTH} levels)` };
  try {
    if (bare) checkPlainJson(value, MAX_VALUE_BYTES, id);
    else checkScopedWrite("user", id, { value }, core);
  } catch (e) {
    return { reason: `its value can't be used here (${message(e)})` };
  }
  return def ? "apply" : "keep";
}

/** The file's `values`, or undefined when the text isn't an export of this shape. */
function valuesOf(text: string): Record<string, unknown> | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);
  } catch {
    return undefined;
  }
  if (!isRecord(json) || json.kind !== SETTINGS_FILE_KIND) return undefined;
  const { version, values } = json;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return undefined;
  return isRecord(values) ? values : undefined;
}

/**
 * Imports an exported file's text into the user settings: only the ids in the file change, each
 * checked on its own (`verdict`); everything accepted is written in one atomic write. A file that
 * isn't an export (not JSON, no `kind`, wrong types) or is over 1 MiB changes nothing and gives
 * its problem; so does a failed write.
 */
export async function importSettings(
  stores: { user: KeyedFile; core?: readonly AnySettingDef[] },
  text: string,
): Promise<ImportOutcome> {
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES)
    return { problem: { key: "settings.import.tooLarge" } };
  const values = valuesOf(text);
  if (!values) return { problem: { key: "settings.import.notSettings" } };
  const core = stores.core ?? CORE_SETTINGS;
  const current = stores.user.values();
  const result: ImportResult = { applied: [], kept: [], skipped: [], previous: [] };
  const patch: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(values)) {
    const v = verdict(id, value, core);
    if (typeof v === "object") {
      result.skipped.push({ id, reason: v.reason });
      continue;
    }
    (v === "apply" ? result.applied : result.kept).push(id);
    const had = Object.hasOwn(current, id);
    result.previous.push(had ? { id, had, value: current[id] } : { id, had });
    put(patch, id, value);
  }
  if (result.previous.length === 0) return result;
  try {
    await stores.user.setMany(patch);
  } catch {
    return { problem: { key: "settings.import.failed" } };
  }
  return result;
}

/** Puts back what an import changed (`ImportResult.previous`): each value as it was stored, and
    an id that wasn't there is removed. One atomic write; rejects, changing nothing, if it fails. */
export function restoreSettings(
  user: KeyedFile,
  previous: readonly PreviousValue[],
): Promise<void> {
  const patch: Record<string, unknown> = {};
  const removed: string[] = [];
  for (const p of previous) {
    if (p.had) put(patch, p.id, p.value);
    else removed.push(p.id);
  }
  return user.setMany(patch, removed);
}

/** O_NONBLOCK where the system has it: opening a FIFO for reading then never waits for a writer. */
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0);

/**
 * Reads the file the user chose to import. It must be a regular file (a link to one is followed)
 * of at most 1 MiB, checked on the open handle before anything is read, so a device such as
 * /dev/zero, a FIFO or a folder is refused at once and never read or waited on; and its bytes
 * must be UTF-8. Never throws.
 */
export async function readImportFile(
  path: string,
): Promise<{ text: string } | { problem: ImportProblem }> {
  let fh: fsp.FileHandle;
  try {
    fh = await fsp.open(path, OPEN_FLAGS);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EISDIR") return { problem: { key: "settings.import.notSettings" } };
    return { problem: { key: "settings.import.unreadable" } };
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { problem: { key: "settings.import.notSettings" } };
    if (st.size > MAX_IMPORT_BYTES) return { problem: { key: "settings.import.tooLarge" } };
    // read at most one byte past the cap: a file that grew meanwhile is still refused
    const buf = Buffer.alloc(MAX_IMPORT_BYTES + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await fh.read(buf, n, buf.length - n, n);
      if (bytesRead === 0) break;
      n += bytesRead;
    }
    if (n > MAX_IMPORT_BYTES) return { problem: { key: "settings.import.tooLarge" } };
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        buf.subarray(0, n),
      );
      return { text };
    } catch {
      return { problem: { key: "settings.import.notSettings" } };
    }
  } catch {
    return { problem: { key: "settings.import.unreadable" } };
  } finally {
    await fh.close().catch(() => {});
  }
}

/**
 * Writes the export to the path the save dialog gave (which asked before replacing a file):
 * atomically, so an old file there is replaced whole or kept whole. Rejects on failure.
 */
export function writeExportFile(
  path: string,
  text: string,
  io: Partial<SettingsIo> = {},
): Promise<void> {
  return writeTextAtomic(path, text, ioOf(io));
}

/**
 * Import and export for the bridge, on the session's settings: every accepted id is announced
 * (`settings:changed`), and each import's `previous` is remembered, so `restore` accepts only a
 * list main itself handed out (once), never values the page made up.
 */
export class SettingsTransfer {
  /** Each import's `previous` not yet restored, with its JSON to compare against. */
  private readonly restorable: { json: string; previous: PreviousValue[] }[] = [];

  constructor(
    private readonly service: SettingsService,
    private readonly appVersion: string,
  ) {}

  exportText(): string {
    return exportSettings(this.service.userStore, this.appVersion);
  }

  async importText(text: string): Promise<ImportOutcome> {
    const r = await importSettings(this.service.userStore, text);
    if ("problem" in r || r.previous.length === 0) return r;
    this.restorable.push({ json: JSON.stringify(r.previous), previous: r.previous });
    this.service.announce("user", [...r.applied, ...r.kept]);
    return r;
  }

  /** Undoes one import: `previous` must be what that import answered. Rejects otherwise, or if
      the write fails (it can then be tried again). */
  async restore(previous: unknown): Promise<void> {
    let json: string | undefined;
    try {
      json = Array.isArray(previous) ? JSON.stringify(previous) : undefined;
    } catch {
      json = undefined;
    }
    const i = this.restorable.findIndex((r) => r.json === json);
    const found = this.restorable[i];
    if (!found) throw new Error("settings:restore expects the previous values of an import");
    await restoreSettings(this.service.userStore.user, found.previous);
    this.restorable.splice(this.restorable.indexOf(found), 1);
    this.service.announce(
      "user",
      found.previous.map((p) => p.id),
    );
  }
}

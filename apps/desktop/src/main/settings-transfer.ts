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
  ImportPlan,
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
/** The most ids one file may hold: Kinetic has a handful, so this leaves room for many
    extensions while a crafted file can't flood settings.json, the page or Output. */
export const MAX_IMPORT_IDS = 1000;
/** The most imports whose Undo is kept. */
export const MAX_RESTORABLE = 20;
/** The deepest value import accepts (the same bound as a project pref). */
export const MAX_IMPORT_DEPTH = 100;
export const DEFAULT_EXPORT_NAME = "kinetic-settings.json";

/** Why a file wasn't imported at all: a strings key the page turns into an error toast. */
export type ImportProblem = Extract<SettingsFileProblem, { key: `settings.import.${string}` }>;

export type { ImportResult, PreviousValue };

/** An import as main keeps it: the page's result, plus each applied and kept id's value as
    written (JSON), so Undo can tell whether it changed since. */
export interface ImportDone extends ImportResult {
  written: Record<string, string>;
}

export type ImportOutcome = ImportDone | { problem: ImportProblem };

export type ExportOutcome = { text: string } | { problem: { key: "settings.export.tooLarge" } };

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
  // a 0.6 name with a new home (`recent`, `lastProject`) is never exported, as never imported
  return BARE_KEY.test(id) && !isObjectMember(id) && !isMovedV1Key(id);
}

/**
 * The export file's text: `{ kind, version, app, values }` with every stored user value that
 * differs from its default (Kinetic's own settings in use, extension ids, bare keys an older
 * Kinetic left), ids sorted. UTF-8, LF, a final newline. Machine values, state and project
 * prefs never get here; a stored value its setting can't use is left out. An export is always
 * importable: when the pretty-printed text would be over the import cap it is written compact,
 * on one line, and when even that is over the cap the export is refused.
 */
export function exportSettings(
  stores: { user: KeyedFile; core?: readonly AnySettingDef[] },
  appVersion: string,
): ExportOutcome {
  const core = stores.core ?? CORE_SETTINGS;
  const stored = stores.user.values();
  const values: Record<string, unknown> = {};
  for (const id of Object.keys(stored).sort()) {
    if (exportable(id, stored[id], core)) put(values, id, stored[id]);
  }
  const file = { kind: SETTINGS_FILE_KIND, version: EXPORT_VERSION, app: appVersion, values };
  const pretty = `${JSON.stringify(file, null, 2)}\n`;
  if (Buffer.byteLength(pretty, "utf8") <= MAX_IMPORT_BYTES) return { text: pretty };
  const compact = `${JSON.stringify(file)}\n`;
  if (Buffer.byteLength(compact, "utf8") <= MAX_IMPORT_BYTES) return { text: compact };
  return { problem: { key: "settings.export.tooLarge" } };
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
  // a well-formed language code is the user's choice even where this build has no file for it
  // (main loads it the same way; the page falls back to English with one notice)
  if (def?.id === LANGUAGE_ID && isLocaleCode(value)) return "apply";
  if (tooDeep(value, MAX_IMPORT_DEPTH))
    return { reason: `its value is nested too deep (over ${MAX_IMPORT_DEPTH} levels)` };
  try {
    if (bare) checkPlainJson(value, MAX_VALUE_BYTES, id);
    else checkScopedWrite("user", id, { value }, core);
  } catch (e) {
    // the checks name the id first; the Output line names it already
    const m = message(e);
    return {
      reason: `its value can't be used here (${m.startsWith(`${id}: `) ? m.slice(id.length + 2) : m})`,
    };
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

/** An accepted id of an import: its value, and whether Kinetic knows the setting. */
type Candidate = { id: string; value: unknown; kind: "apply" | "keep" };

/** What the file's valid ids are, and what it skips. Shared by the plan and the import. */
function candidatesOf(
  text: string,
  core: readonly AnySettingDef[],
):
  | { problem: ImportProblem }
  | { cands: Candidate[]; skipped: { id: string; reason: string }[]; total: number } {
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES)
    return { problem: { key: "settings.import.tooLarge" } };
  const values = valuesOf(text);
  if (!values) return { problem: { key: "settings.import.notSettings" } };
  const entries = Object.entries(values);
  if (entries.length > MAX_IMPORT_IDS) return { problem: { key: "settings.import.tooMany" } };
  const cands: Candidate[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const [id, value] of entries) {
    const v = verdict(id, value, core);
    if (typeof v === "object") skipped.push({ id, reason: v.reason });
    else cands.push({ id, value, kind: v });
  }
  return { cands, skipped, total: entries.length };
}

/** The value in use for `id` right now: the stored one, else the setting's default (none for an
    id Kinetic doesn't know). */
function inUse(id: string, current: Record<string, unknown>, core: readonly AnySettingDef[]) {
  if (Object.hasOwn(current, id)) return { has: true as const, value: current[id] };
  const def = core.find((d) => d.id === id);
  return def ? { has: true as const, value: def.default } : { has: false as const };
}

/** An imported value that equals the one in use changes nothing (the same JSON equality restore
    uses). */
function unchanged(c: Candidate, current: Record<string, unknown>, core: readonly AnySettingDef[]) {
  const now = inUse(c.id, current, core);
  return now.has && sameJson(now.value, c.value);
}

/** What the page learns before anything is written (`planImport`). */
export interface ImportPlanOutcome {
  /** The ids that would really change (never an id whose imported value is the one in use). */
  changes: string[];
  /** Of `changes`, the ones now holding a value the user set (not the default): those would be
      lost. */
  lost: string[];
  /** How many ids the file has, and how many of them it skips. */
  total: number;
  skipped: number;
}

/**
 * A dry run of an import: which ids would change, and which of those would overwrite a value the
 * user set. Writes nothing. A file that isn't an export gives its problem, as the import would.
 */
export function planImport(
  stores: { user: KeyedFile; core?: readonly AnySettingDef[] },
  text: string,
): ImportPlanOutcome | { problem: ImportProblem } {
  const core = stores.core ?? CORE_SETTINGS;
  const r = candidatesOf(text, core);
  if ("problem" in r) return r;
  const current = stores.user.values();
  const changed = r.cands.filter((c) => !unchanged(c, current, core));
  const lost = changed.filter((c) => {
    if (!Object.hasOwn(current, c.id)) return false;
    const def = core.find((d) => d.id === c.id);
    if (!def) return true;
    const now = resolveValue(def, current[c.id], true);
    return !now.bad && !sameJson(now.value, def.default);
  });
  return {
    changes: changed.map((c) => c.id),
    lost: lost.map((c) => c.id),
    total: r.total,
    skipped: r.skipped.length,
  };
}

/**
 * Imports an exported file's text into the user settings: only the ids in the file that really
 * change are written (an id whose value is already in use is neither written nor counted), each
 * checked on its own (`verdict`), all in one atomic write. A file that isn't an export (not JSON,
 * no `kind`, wrong types) or is over 1 MiB changes nothing and gives its problem; so does a
 * failed write.
 */
export async function importSettings(
  stores: { user: KeyedFile; core?: readonly AnySettingDef[] },
  text: string,
): Promise<ImportOutcome> {
  const core = stores.core ?? CORE_SETTINGS;
  const found = candidatesOf(text, core);
  if ("problem" in found) return found;
  const done: ImportDone = {
    applied: [],
    kept: [],
    skipped: found.skipped,
    previous: [],
    written: {},
  };
  // nothing to write when every value is already in use: no write at all
  if (found.cands.every((c) => unchanged(c, stores.user.values(), core))) return done;
  let changed: Candidate[] = [];
  try {
    // "before" and the changes are decided in the write queue, after every earlier write has landed
    done.previous = await stores.user.update(
      (current) => {
        changed = found.cands.filter((c) => !unchanged(c, current, core));
        const patch: Record<string, unknown> = {};
        for (const c of changed) put(patch, c.id, c.value);
        return {
          patch,
          result: changed.map((c) =>
            Object.hasOwn(current, c.id)
              ? { id: c.id, had: true, value: current[c.id] }
              : { id: c.id, had: false },
          ),
        };
      },
      // the page's own error toast says it ("Couldn't save the imported settings…")
      { reported: true },
    );
  } catch {
    return { problem: { key: "settings.import.failed" } };
  }
  for (const c of changed) {
    (c.kind === "apply" ? done.applied : done.kept).push(c.id);
    put(done.written, c.id, JSON.stringify(c.value));
  }
  if (stores.user.isMemoryOnly) done.notSaved = true;
  return done;
}

/**
 * Undoes an import: each id that still holds the value the import wrote goes back to what it was
 * (or is removed if it had none). An id changed or reset since is left as it is, and listed in
 * `left`: Undo never throws away a later change. Decided in the write queue, then one atomic
 * write; rejects, changing nothing, if it fails.
 */
export function restoreSettings(
  user: KeyedFile,
  done: Pick<ImportDone, "previous" | "written">,
): Promise<{ left: string[] }> {
  return user.update(
    (current) => {
      const patch: Record<string, unknown> = {};
      const removed: string[] = [];
      const left: string[] = [];
      for (const p of done.previous) {
        const now = Object.hasOwn(current, p.id) ? JSON.stringify(current[p.id]) : undefined;
        if (now === undefined || now !== done.written[p.id]) left.push(p.id);
        else if (p.had) put(patch, p.id, p.value);
        else removed.push(p.id);
      }
      return { patch, removed, result: { left } };
    },
    { reported: true },
  );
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
  /** The newest imports not yet undone (at most `MAX_RESTORABLE`), with their `previous` as JSON
      to compare against what the page sends back. */
  private readonly restorable: { json: string; done: ImportDone }[] = [];

  constructor(
    private readonly service: SettingsService,
    private readonly appVersion: string,
  ) {}

  exportText(): ExportOutcome {
    return exportSettings(this.service.userStore, this.appVersion);
  }

  /** The newest chosen file, kept for `applyPlan` (once). */
  private chosen: { token: string; text: string; lost: string[] } | undefined;
  private tokens = 0;

  /** A dry run of importing `text` (nothing is written); the file is kept for `applyPlan`. */
  plan(text: string): ImportPlan | { problem: ImportProblem } {
    const r = planImport(this.service.userStore, text);
    if ("problem" in r) return r;
    const token = `import-${++this.tokens}`;
    this.chosen = { token, text, lost: r.lost };
    return { token, ...r };
  }

  /** Imports the file of the plan `token` (once). If settings changed since the plan so that the
      import would now replace a value the page was not asked about, nothing is written and the
      fresh plan comes back as `stale`: the page asks again. */
  async applyPlan(
    token: unknown,
  ): Promise<ImportResult | { problem: ImportProblem } | { stale: ImportPlan }> {
    const chosen = this.chosen;
    if (!chosen || chosen.token !== token)
      throw new Error("settings:importApply expects the token of a plan");
    const now = planImport(this.service.userStore, chosen.text);
    if (!("problem" in now) && now.lost.some((id) => !chosen.lost.includes(id))) {
      const fresh = `import-${++this.tokens}`;
      this.chosen = { token: fresh, text: chosen.text, lost: now.lost };
      return { stale: { token: fresh, ...now } };
    }
    this.chosen = undefined;
    return this.importText(chosen.text);
  }

  /** The user said no: the chosen file's text is not kept. */
  dropPlan(token: unknown): void {
    if (this.chosen?.token === token) this.chosen = undefined;
  }

  /** Imports `text`; the page gets the result only (never the written values). One change
      event for the whole import. */
  async importText(text: string): Promise<ImportResult | { problem: ImportProblem }> {
    const r = await importSettings(this.service.userStore, text);
    if ("problem" in r) return r;
    const { written: _, ...result } = r;
    if (r.previous.length === 0) return result;
    this.restorable.push({ json: JSON.stringify(r.previous), done: r });
    if (this.restorable.length > MAX_RESTORABLE) this.restorable.shift();
    this.service.announce("user");
    return result;
  }

  /**
   * Undoes one import: `previous` must be what that import answered (once). Ids changed since
   * the import are left alone and listed in `left`. Rejects for any other list, or if the write
   * fails (then it can be tried again).
   */
  async restore(previous: unknown): Promise<{ left: string[] }> {
    let json: string | undefined;
    try {
      json = Array.isArray(previous) ? JSON.stringify(previous) : undefined;
    } catch {
      json = undefined;
    }
    const i = this.restorable.findIndex((r) => r.json === json);
    const found = this.restorable[i];
    if (!found) throw new Error("settings:restore expects the previous values of an import");
    // out before the write: the same list sent twice can't both pass
    this.restorable.splice(i, 1);
    let r: { left: string[] };
    try {
      r = await restoreSettings(this.service.userStore.user, found.done);
    } catch (e) {
      this.restorable.push(found);
      throw e;
    }
    this.service.announce("user");
    return r;
  }
}

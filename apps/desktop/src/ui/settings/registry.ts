/**
 * The settings runtime of the UI window: every setting the window knows (Kinetic's own, plus any
 * an extension registers while it runs), their values, and each write routed by scope. The
 * Settings dialog, `useSetting` and the extension door read and write only through here.
 *
 * Values: user and machine values come from main (`window.kinetic.settings`), loaded once by
 * `loadSettings` and read again after each change main announces. Project values come with each
 * project payload (`setProjectValues`, the `prefs` of project.json) and project-local ones with
 * the open payload (`localPrefs`, read by main before it sends the open; `setLocalValues`). Each is used through
 * `resolveValue`, so a bad stored value gives the default and `isBad`, and stays in its file.
 * With no project open the project scopes read their defaults and a write rejects.
 *
 * Writes by scope: user and machine to `settings.set`; project-local to `project.setLocalPref`;
 * project as a `setProjectPref` operation through the history (`ui/history.ts`), so Ctrl+Z takes it
 * back (hard rule 3).
 */

import { isPlainJson, prefCallOf } from "@kinetic/project";
import { ipcMessage } from "../../shared/project-error.js";
import {
  CORE_SECTIONS,
  CORE_SETTINGS,
  LANGUAGE_ID,
  withLanguages,
} from "../../shared/settings/core.js";
import { defineSetting, resolveValue, schemaOf } from "../../shared/settings/define.js";
import type { AnySettingDef, Scope, SectionDef, Tab } from "../../shared/settings/types.js";
import { sendDiag } from "../diagnostics.js";
import { applyOp, type ChangeBy, onOperationApplied } from "../history.js";
import { notifyAll } from "../listeners.js";
import { carryWindow, MAIN_WINDOW, runningInWindow } from "../window-scope.js";
import { checkSettingGuard, settingGuard } from "./guards.js";
import { SETTINGS_WINDOW } from "./window-key.js";

export type Unregister = () => void;

type FileScope = "user" | "machine";
/** The scopes a write goes to directly (the project scope goes through the history). */
type DirectScope = FileScope | "project-local";
type Stored = Record<Scope, Record<string, unknown>>;

const settings = new Map<string, AnySettingDef>();
const sections = new Map<string, SectionDef>();
/** Each registration's token: an old unregister function never removes a newer registration. */
const tokens = new Map<string, object>();
/** As main stores them: unknown ids (an extension not registered yet) included. */
let stored: Stored = { user: {}, machine: {}, project: {}, "project-local": {} };
/** True while a project is open: the project scopes can be written. */
let projectOpen = false;
/** Bumped when the open project goes: an answer for an earlier project's write is dropped. */
let projectEra = 0;
/** Resolved values by id, kept while the declaration and the raw value are the same objects, so
    a reader (`useSyncExternalStore`) gets the same value until that setting changes. */
const resolved = new Map<
  string,
  { def: AnySettingDef; raw: unknown; present: boolean; value: unknown; bad: boolean }
>();
const listeners = new Set<() => void>();
let listedSettings: readonly AnySettingDef[] = [];
/**
 * What a setting that applies after a restart is still using, as stored, by where it is read
 * (`appliesIn`). `pageStart`: the user and machine values this page first read (a page reload
 * starts it again, and so applies a page setting such as the language). `mainStart`: main's
 * values at the app's start (`settings.atStart`; a page reload keeps them; until it answers, or
 * if it can't, `pageStart` stands in). `projectStart`: the open project's values when it opened
 * (each open starts them again). Absent: not known yet. `restartPending` compares against them.
 */
let pageStart: Pick<Stored, "user" | "machine"> | undefined;
let mainStart: Pick<Stored, "user" | "machine"> | undefined;
let projectStart: Partial<Pick<Stored, "project" | "project-local">> = {};
/** True from an open whose payload came without its project-local prefs until they arrive. */
let localStartNext = false;
const listedSections = new Map<Tab | "all", readonly SectionDef[]>();

/** Tells every listener; one that throws (an extension's) never stops the others or a write. */
function announce(own?: string): void {
  // Take an outside change before blur or restart can submit the old draft. Settings' own
  // writes and their rollbacks already have an owner that knows which typing came later.
  for (const [id, draft] of drafts) {
    const value = getValue(id);
    const era = isProjectSetting(id) ? projectEra : 0;
    if (draft.value === value && draft.era === era) continue;
    draft.value = value;
    draft.era = era;
    if (id !== own && !askedOfMain.has(id)) draft.putAside()(true);
  }
  notifyAll(listeners, "settings");
}

function settingsChanged(): void {
  listedSettings = [...settings.values()];
  announce();
}

function sectionsChanged(): void {
  listedSections.clear();
  announce();
}

/**
 * Adds a setting (`defineSetting` checks it: id, default). Throws on an id already registered.
 * The returned function hides it again and keeps its stored value, so registering it later (an
 * extension turned back on) gives the value back.
 */
export function registerSetting(def: AnySettingDef): Unregister {
  if (settings.has(def.id)) throw new Error(`setting ${def.id} is already registered`);
  defineSetting(def);
  const token = {};
  settings.set(def.id, def);
  tokens.set(`setting ${def.id}`, token);
  settingsChanged();
  return () => {
    if (tokens.get(`setting ${def.id}`) !== token) return;
    tokens.delete(`setting ${def.id}`);
    settings.delete(def.id);
    settingsChanged();
  };
}

/**
 * Puts this build's languages on the language setting (`withLanguages`: each named in itself,
 * English always): an updated declaration in place of the registered one, never a change to
 * `CORE_SETTINGS`. Its stored value is untouched; a language without a file reads as English.
 */
export function setLanguageOptions(codes: readonly string[]): void {
  if (!settings.has(LANGUAGE_ID)) return;
  settings.set(LANGUAGE_ID, withLanguages(codes));
  settingsChanged();
}

/** Adds a section of the Settings dialog. Throws on an id already registered. */
export function registerSettingsSection(def: SectionDef): Unregister {
  if (sections.has(def.id)) throw new Error(`settings section ${def.id} is already registered`);
  const token = {};
  sections.set(def.id, def);
  tokens.set(`section ${def.id}`, token);
  sectionsChanged();
  return () => {
    if (tokens.get(`section ${def.id}`) !== token) return;
    tokens.delete(`section ${def.id}`);
    sections.delete(def.id);
    sectionsChanged();
  };
}

/** Every registered setting, in registration order (the same array until one is added or removed). */
export function listSettings(): readonly AnySettingDef[] {
  return listedSettings;
}

/** The sections of one tab (or all), by `order`. */
export function listSections(tab?: Tab): readonly SectionDef[] {
  const key = tab ?? "all";
  let list = listedSections.get(key);
  if (!list) {
    list = [...sections.values()]
      .filter((s) => tab === undefined || s.tab === tab)
      .sort((a, b) => a.order - b.order);
    listedSections.set(key, list);
  }
  return list;
}

function resolve(id: string): { value: unknown; bad: boolean } | undefined {
  const def = settings.get(id);
  if (!def) return undefined;
  const values: Record<string, unknown> = stored[def.scope];
  const present = Object.hasOwn(values, id);
  const raw = values[id];
  const cached = resolved.get(id);
  if (cached && cached.def === def && cached.raw === raw && cached.present === present)
    return cached;
  const r = { def, raw, present, ...resolveValue(def, raw, present) };
  resolved.set(id, r);
  return r;
}

/** The value to use: the stored one if it is valid, else the default. Undefined for an id not registered. */
export function getValue(id: string): unknown {
  return resolve(id)?.value;
}

/** True when the value in use differs from the default (a bad stored value is not a change). */
export function isChanged(id: string): boolean {
  const def = settings.get(id);
  const r = resolve(id);
  if (!def || !r) return false;
  return JSON.stringify(r.value) !== JSON.stringify(def.default);
}

/**
 * The value as stored (in its scope's file), whether or not the setting can use it; undefined
 * when none is. For a reader that must tell "nothing stored" from "stored but unusable" (the
 * language: a code whose file is gone). Never write it back as is.
 */
export function storedValue(id: string): unknown {
  const def = settings.get(id);
  if (!def || !Object.hasOwn(stored[def.scope], id)) return undefined;
  return stored[def.scope][id];
}

/** True when a value is stored that its setting can't use, so the default is in use. */
export function isBad(id: string): boolean {
  return resolve(id)?.bad ?? false;
}

/** True when a reset would do something: a value other than the default, or one it can't use. */
export const canReset = (id: string): boolean => isChanged(id) || isBad(id);

function settingOf(id: string): AnySettingDef {
  const def = settings.get(id);
  if (!def) throw new Error(`no setting ${id}`);
  return def;
}

/** A write refused before anything was written (not plain JSON, a value its kind refuses, no
    project open): the caller's own mistake, never said as a failed save. */
export class SettingRefused extends Error {}

function noProject(): never {
  throw new SettingRefused("no project open");
}

/**
 * Checks `value` (plain JSON, then its schema: a check's error message is its strings key) and
 * writes it to the setting's scope, exactly as given. Rejects, writing nothing, when it is
 * refused (`SettingRefused`). The new value is in use at once; if main can't store it, the old
 * value is back when this rejects, and the caller says so (`reportSaveFailed`, feedback.ts):
 * main's notice is only for writes nobody asked for. `over` (project-local only): the value it is
 * to replace; if another program stored a different one since, that one stays and is in use.
 */
export async function setValue(
  id: string,
  value: unknown,
  by: ChangeBy = "you",
  over?: unknown,
): Promise<void> {
  const def = settingOf(id);
  if (!isPlainJson(value)) throw new SettingRefused(`${id}: the value must be plain JSON`);
  const r = schemaOf(def).safeParse(value);
  if (!r.success) throw new SettingRefused(r.error.issues[0]?.message ?? `${id}: bad value`);
  // the write goes on in the window it was asked in, after the guard's question too (I2)
  const back = carryWindow();
  if (settingGuard(id)) await checkSettingGuard(id, value);
  await back(() => writeTo(def.scope, id, { value }, by, over));
}

/** Removes the stored value, so the default applies (in the project: an undoable operation). */
export async function resetValue(id: string): Promise<void> {
  const def = settingOf(id);
  const back = carryWindow();
  if (settingGuard(id)) await checkSettingGuard(id, def.default);
  await back(() => writeTo(def.scope, id, undefined));
}

/**
 * Who changed a user, machine or project-local setting last, as far as this page knows: its own
 * write (`by` a ChangeBy) or an import or an import's undo it asked main for, each with the window
 * it was asked in (`window`: the main window for a click outside every window's action); or
 * another program, which changed the file (`file`: settings.json, machine.json).
 */
export type SettingWriter =
  | { by: ChangeBy | "import" | "importUndo"; window: string }
  | { by: "file"; file: "settings.json" | "machine.json" };
const writers = new Map<string, SettingWriter>();
/** The settings main is changing for this page now (an import, its undo), by id. */
const askedOfMain = new Map<string, SettingWriter>();

// A reset, import or history step replaces any older text edit, including a failed save awaiting
// retry. Each mounted field can put that edit aside and return a way to restore it on failure.
type PutAside = () => (saved: boolean) => void;
const drafts = new Map<string, { putAside: PutAside; value: unknown; era: number }>();

export function onSettingReplacement(id: string, putAside: PutAside): Unregister {
  const draft = { putAside, value: getValue(id), era: isProjectSetting(id) ? projectEra : 0 };
  drafts.set(id, draft);
  return () => {
    if (drafts.get(id) === draft) drafts.delete(id);
  };
}

export function isProjectSetting(id: string): boolean {
  const scope = settings.get(id)?.scope;
  return scope === "project" || scope === "project-local";
}

/** A later row may wait on earlier writes. Don't replace a newer edit or another project's value. */
export function putAsideDrafts(ids: readonly string[]) {
  const era = projectEra;
  return new Map(
    ids.map((id) => {
      const writer = lastWriterOf(id);
      const value = storedValue(id);
      const current = () =>
        (!isProjectSetting(id) || projectEra === era) &&
        lastWriterOf(id) === writer &&
        storedValue(id) === value;
      return [id, { current, finish: drafts.get(id)?.putAside() }];
    }),
  );
}

/**
 * Runs `run`, which asks main to change the settings `ids` for this page (an import, its undo):
 * the changes main announces for them meanwhile, read once it has ended, are this page's, by
 * `by` in the window it was asked in; any other change main announces is another program's.
 */
export async function askMainToWrite<T>(
  ids: readonly string[],
  by: "import" | "importUndo",
  run: () => Promise<T>,
): Promise<T> {
  const writer: SettingWriter = { by, window: runningInWindow() ?? MAIN_WINDOW };
  const edits = putAsideDrafts(ids);
  for (const id of ids) askedOfMain.set(id, writer);
  try {
    return await run();
  } finally {
    await settleSettings();
    for (const id of ids) {
      if (askedOfMain.get(id) === writer) askedOfMain.delete(id);
      edits.get(id)?.finish?.(lastWriterOf(id) === writer);
    }
  }
}

/**
 * Who changed setting `id` (user, machine or project-local) last, as far as this page knows: its
 * own writes (`setValue`, `resetValue`), an import or its undo it asked for (`askMainToWrite`),
 * another program's change to the file; undefined when none yet. A project setting's is the
 * history's (`lastChangeTo`). Settings' undo names them.
 */
export function lastWriterOf(id: string): SettingWriter | undefined {
  return writers.get(id);
}

/** Project writes not handed to main yet (they queue in the history), for `settingsWritesHanded`. */
const queued = new Set<Promise<unknown>>();

async function writeTo(
  scope: Scope,
  id: string,
  next: StoredValue,
  by: ChangeBy = "you",
  over?: unknown,
) {
  if (scope === "project-local" && !projectOpen) noProject();
  if (scope !== "project") {
    writers.set(id, { by, window: runningInWindow() ?? MAIN_WINDOW });
    // main has the request as soon as `write` is called (its IPC is sent before any wait)
    await write(scope, id, next, by, over);
    return;
  }
  const p = writeProject(id, next, by);
  queued.add(p);
  try {
    await p;
  } finally {
    queued.delete(p);
  }
}

/**
 * Resolves once every write asked for so far is main's (an ending's page save, #182): a user,
 * machine or project-local write is the moment it is asked for, and main's writes step waits for
 * its write; a project write queues in the history first, so it is waited for, answered or not.
 * Never rejects.
 */
export async function settingsWritesHanded(): Promise<void> {
  await Promise.allSettled([...queued]);
}

/**
 * A project pref: a `setProjectPref` operation through the history. In use at once; put back if
 * main refuses it (the history's toast says why), and this rejects.
 */
async function writeProject(id: string, next: StoredValue, by: ChangeBy): Promise<void> {
  if (!projectOpen) noProject();
  const finish = beginWrite("project", id, next);
  let ok = false;
  try {
    showWrite("project", id, next, by);
    ok = await applyOp(
      { type: "setProjectPref", payload: next ? { id, value: next.value } : { id } },
      by,
    );
  } finally {
    finish(ok);
  }
  if (!ok) throw new Error(`${id}: the change wasn't saved to project.json`);
}

/** The project's prefs, from a project payload (an open, or a reload after any edit). */
export function setProjectValues(prefs: Record<string, unknown>): void {
  projectOpen = true;
  let next: Stored = { ...stored, project: keepEqual(stored.project, prefs) };
  for (const p of pending.values()) if (p.scope === "project") next = withLatest(next, p);
  stored = next;
  announce();
}

/**
 * A project is open (every open payload, even one whose project.json gave no prefs): the project
 * scopes can be written, and main says why if it refuses. `prefs` and `localPrefs` are the open
 * payload's (none: nothing stored); they are what its restart settings are using. Project-local
 * prefs that come later (asked for when a payload came without them) are, when they arrive.
 */
export function markProjectOpen(
  prefs: Record<string, unknown> = {},
  localPrefs?: Record<string, unknown>,
): void {
  projectOpen = true;
  projectStart = { project: prefs, "project-local": localPrefs ?? {} };
  localStartNext = localPrefs === undefined;
}

/** The project's project-local prefs (`.kinetic/prefs.json`), read when it opens. */
export function setLocalValues(values: Record<string, unknown>): void {
  if (localStartNext) {
    localStartNext = false;
    projectStart = { ...projectStart, "project-local": values };
  }
  let next: Stored = { ...stored, "project-local": keepEqual(stored["project-local"], values) };
  for (const p of pending.values()) if (p.scope === "project-local") next = withLatest(next, p);
  stored = next;
  announce();
}

/** No project open: both project scopes read their defaults, and writes reject. */
export function clearProjectValues(): void {
  projectOpen = false;
  projectEra++;
  for (const [key, p] of pending)
    if (p.scope === "project" || p.scope === "project-local") pending.delete(key);
  stored = { ...stored, project: {}, "project-local": {} };
  // no project, so no start values for its scopes until the next one opens
  projectStart = {};
  localStartNext = false;
  announce();
}

// An undo or redo of a pref shows its value at once; the watcher's reload confirms it.
onOperationApplied((call) => {
  const p = prefCallOf(call);
  // An earlier write can be confirmed while the next already owns the field.
  if (p === null || !projectOpen || pending.has(`project ${p.id}`)) return;
  const next = "value" in p ? { value: p.value } : undefined;
  stored = withValue(stored, "project", p.id, next);
  announce();
});

type StoredValue = { value: unknown } | undefined;
interface Pending {
  scope: Scope;
  id: string;
  /** The last confirmed value, followed by writes still in flight, in request order. */
  values: { next: StoredValue }[];
}
const pending = new Map<string, Pending>();

function withLatest(base: Stored, p: Pending): Stored {
  return withValue(base, p.scope, p.id, p.values.at(-1)?.next);
}

/** Only the newest write owns the field. An older failure still changes what it can roll back to. */
function beginWrite(scope: Scope, id: string, next: StoredValue) {
  const key = `${scope} ${id}`;
  let p = pending.get(key);
  if (!p) {
    const before = Object.hasOwn(stored[scope], id) ? { value: stored[scope][id] } : undefined;
    p = { scope, id, values: [{ next: before }] };
    pending.set(key, p);
  }
  const entry = { next };
  p.values.push(entry);
  return (saved: boolean): boolean => {
    if (pending.get(key) !== p) return false;
    const at = p.values.indexOf(entry);
    if (at < 1) return false; // a newer write already succeeded
    const current = at === p.values.length - 1;
    if (saved) p.values.splice(0, at);
    else p.values.splice(at, 1);
    if (p.values.length === 1) pending.delete(key);
    if (current && !saved) {
      stored = withLatest(stored, p);
      announce(id);
    }
    return current;
  };
}

/** `base` with one value put in (`next`) or taken out (undefined). */
function withValue(base: Stored, scope: Scope, id: string, next: StoredValue): Stored {
  const copy = { ...base[scope] };
  if (next) copy[id] = next.value;
  else delete copy[id];
  return { ...base, [scope]: copy };
}

function showWrite(scope: Scope, id: string, next: StoredValue, by: ChangeBy) {
  stored = withValue(stored, scope, id, next);
  announce(by === "you" && runningInWindow() === SETTINGS_WINDOW ? id : undefined);
}

/** Puts the change in place, asks main to store it, and puts the old value back if main can't. */
async function write(
  scope: DirectScope,
  id: string,
  next: StoredValue,
  by: ChangeBy,
  over: unknown,
) {
  const finish = beginWrite(scope, id, next);
  const era = projectEra;
  let saved: unknown;
  try {
    showWrite(scope, id, next, by);
    if (scope === "project-local") {
      try {
        const { project } = window.kinetic;
        saved = await (over === undefined
          ? project.setLocalPref(id, next?.value)
          : project.setLocalPref(id, next?.value, over));
      } catch (e) {
        // main's reason is a strings key (`projectWriteProblemOf`); drop Electron's wrapper
        throw new Error(ipcMessage(e));
      }
    } else if (next) await window.kinetic.settings.set(scope, id, next.value);
    else await window.kinetic.settings.reset(scope, id);
  } catch (e) {
    if (finish(false)) void readAll().catch(() => {});
    throw e;
  }
  const current = finish(true);
  // what main now holds (a fixed file read again brings its values back), only while this write
  // is still the latest for the setting and its project is still the open one
  if (
    scope === "project-local" &&
    current &&
    era === projectEra &&
    typeof saved === "object" &&
    saved !== null
  )
    setLocalValues(saved as Record<string, unknown>);
}

/** Calls `fn` after any setting, section or value changes; returns the unsubscribe function. */
export function subscribeSettings(fn: () => void): Unregister {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let reads = 0;
let listening = false;

/** Same JSON: plain JSON values from main, compared as text. */
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `next` with each value equal to the one in `prev` replaced by that one, so a setting's value
 * keeps its object (and `getValue` its identity) until that setting really changes.
 */
function keepEqual(prev: Record<string, unknown>, next: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [id, v] of Object.entries(next))
    out[id] = Object.hasOwn(prev, id) && sameJson(prev[id], v) ? prev[id] : v;
  return out;
}

/** Reads every stored value from main; an older read that answers late is dropped. */
async function readAll(): Promise<void> {
  const mine = ++reads;
  const all = await window.kinetic.settings.all();
  if (mine !== reads) return;
  // the page's own start values: its first read
  pageStart ??= { user: all.user, machine: all.machine };
  let next: Stored = {
    ...stored,
    user: keepEqual(stored.user, all.user),
    machine: keepEqual(stored.machine, all.machine),
  };
  for (const p of pending.values())
    if (p.scope === "user" || p.scope === "machine") next = withLatest(next, p);
  // a value main changed: an import or its undo this page asked for, else another program's
  // change to the file
  for (const scope of ["user", "machine"] as const)
    for (const id of new Set([...Object.keys(stored[scope]), ...Object.keys(next[scope])]))
      if (JSON.stringify(stored[scope][id]) !== JSON.stringify(next[scope][id]))
        writers.set(
          id,
          askedOfMain.get(id) ?? {
            by: "file",
            file: scope === "user" ? "settings.json" : "machine.json",
          },
        );
  stored = next;
  announce();
}

/** The re-read after main's changes now running, and whether another change came meanwhile. */
let rereading: Promise<void> | undefined;
let readAgainAfter = false;

/**
 * Reads every value again after main announced a change. A burst of changes (an import) costs at
 * most one read in flight plus one after it, never one read each: a change that lands during a
 * read asks for one more read when it ends.
 */
function readAgain(): Promise<void> {
  if (rereading) {
    readAgainAfter = true;
    return rereading;
  }
  rereading = (async () => {
    try {
      // a failed read still makes the read a later change asked for; only the last one's
      // failure is reported
      let failed: { error: unknown } | undefined;
      do {
        readAgainAfter = false;
        try {
          await readAll();
          failed = undefined;
        } catch (error) {
          failed = { error };
        }
      } while (readAgainAfter);
      if (failed) throw failed.error;
    } finally {
      rereading = undefined;
    }
  })();
  return rereading;
}

/**
 * Resolves once the page holds what main holds, after a write main made (an import): the
 * announced change has been read. Never rejects. Whoever offers an Undo for such a write waits
 * for it first, so the late read is not mistaken for a newer change.
 */
export async function settleSettings(): Promise<void> {
  try {
    await readAgain();
  } catch {
    // reported by the change listener
  }
}

/** A warning in the diagnostics log (the page's own lines, proc "ui"). */
function warn(msg: string, error?: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg,
      ...(error !== undefined ? { data: { error: String(error) } } : {}),
    },
  });
}

/** Main's values at its start (`mainStart`); if it can't say, the page's stand in. Never rejects. */
async function readStart(): Promise<void> {
  try {
    const start = await window.kinetic.settings.atStart();
    mainStart = { user: start.user, machine: start.machine };
    announce();
  } catch (e) {
    warn("Settings: no start values from main; the first values read stand in", e);
  }
}

/** The values `def` started with in this run, by where it is read; undefined: not known yet. */
function startOf(def: AnySettingDef): Record<string, unknown> | undefined {
  if (def.scope === "project" || def.scope === "project-local") return projectStart[def.scope];
  const files = def.appliesIn === "main" ? (mainStart ?? pageStart) : pageStart;
  return files?.[def.scope];
}

/** True when `def`'s value in use differs from the one in use when it was last applied. */
function differsFromStart(def: AnySettingDef): boolean {
  const start = startOf(def);
  if (!start) return false;
  const was = resolveValue(def, start[def.id], Object.hasOwn(start, def.id)).value;
  return !sameJson(was, getValue(def.id));
}

/** Whether `def` would wait for a restart if its value in use became `value` (it differs from
    the one this run started with). True while the start value isn't known yet. */
export function wouldWaitWith(def: AnySettingDef, value: unknown): boolean {
  const start = startOf(def);
  if (!start) return true;
  const was = resolveValue(def, start[def.id], Object.hasOwn(start, def.id)).value;
  return !sameJson(was, value);
}

let lastPending: readonly AnySettingDef[] = [];

/**
 * The settings that wait for a restart: each registered setting with `applies: "restart"` whose
 * value in use differs from the one this run started with (never "from its default"), in
 * registration order. Set back, it is gone. The same array until the list changes.
 */
export function restartPending(): readonly AnySettingDef[] {
  const now = listedSettings.filter((d) => d.applies === "restart" && differsFromStart(d));
  const same = now.length === lastPending.length && now.every((d, i) => d === lastPending[i]);
  if (!same) lastPending = now;
  return lastPending;
}

/** How long the first render waits for the stored values before it uses the defaults. */
export const LOAD_WAIT_MS = 3000;

/**
 * Loads the stored values and follows main's changes. Called once at start, before the first
 * render. Never rejects: if main can't answer, or hasn't within `waitMs`, it resolves with the
 * defaults in use (logged), and values that arrive later are applied then.
 */
export async function loadSettings(waitMs = LOAD_WAIT_MS): Promise<void> {
  if (!listening) {
    listening = true;
    try {
      window.kinetic.settings.onChanged(() => {
        void readAgain().catch((e) => warn("Settings: couldn't read them again", e));
      });
    } catch (e) {
      warn("Settings: can't follow changes", e);
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), waitMs);
  });
  const read = Promise.all([readAll(), readStart()]).then(
    () => "read" as const,
    (e: unknown) => {
      warn("Settings: couldn't load them; using the defaults", e);
      return "failed" as const;
    },
  );
  const first = await Promise.race([read, late]);
  clearTimeout(timer);
  if (first === "late")
    warn(`Settings: no answer within ${waitMs} ms; using the defaults until it comes`);
}

for (const s of CORE_SECTIONS) registerSettingsSection(s);
for (const d of CORE_SETTINGS) registerSetting(d);

/**
 * The settings runtime of the UI window: every setting the window knows (Kinetic's own, plus any
 * an extension registers while it runs), their values, and each write routed by scope. The
 * Settings dialog, `useSetting` and the extension door read and write only through here.
 *
 * Values: user and machine values come from main (`window.kinetic.settings`), loaded once by
 * `loadSettings` and read again after each change main announces. Each is used through
 * `resolveValue`, so a bad stored value gives the default and `isBad`, and stays in its file.
 * Project and project-local values come with the project (plan Task 10); until then they read
 * their defaults and a write rejects with "no project open".
 */
import { isPlainJson } from "../../shared/plain-json.js";
import {
  CORE_SECTIONS,
  CORE_SETTINGS,
  LANGUAGE_ID,
  withLanguages,
} from "../../shared/settings/core.js";
import { defineSetting, resolveValue, schemaOf } from "../../shared/settings/define.js";
import type { AnySettingDef, Scope, SectionDef, Tab } from "../../shared/settings/types.js";
import { sendDiag } from "../diagnostics.js";

export type Unregister = () => void;

type FileScope = "user" | "machine";
type Stored = Record<FileScope, Record<string, unknown>>;

const settings = new Map<string, AnySettingDef>();
const sections = new Map<string, SectionDef>();
/** Each registration's token: an old unregister function never removes a newer registration. */
const tokens = new Map<string, object>();
/** As main stores them: unknown ids (an extension not registered yet) included. */
let stored: Stored = { user: {}, machine: {} };
/** Resolved values by id, kept while the declaration and the raw value are the same objects, so
    a reader (`useSyncExternalStore`) gets the same value until that setting changes. */
const resolved = new Map<
  string,
  { def: AnySettingDef; raw: unknown; present: boolean; value: unknown; bad: boolean }
>();
const listeners = new Set<() => void>();
let listedSettings: readonly AnySettingDef[] = [];
const listedSections = new Map<Tab | "all", readonly SectionDef[]>();

function announce(): void {
  for (const l of [...listeners]) l();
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

function fileScope(scope: Scope): FileScope | undefined {
  return scope === "user" || scope === "machine" ? scope : undefined;
}

function resolve(id: string): { value: unknown; bad: boolean } | undefined {
  const def = settings.get(id);
  if (!def) return undefined;
  const scope = fileScope(def.scope);
  const values: Record<string, unknown> = scope ? stored[scope] : {};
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
 * The value as stored (in the user or machine file), whether or not the setting can use it;
 * undefined when none is. For a reader that must tell "nothing stored" from "stored but unusable"
 * (the language: a code whose file is gone). Never write it back as is.
 */
export function storedValue(id: string): unknown {
  const def = settings.get(id);
  const scope = def ? fileScope(def.scope) : undefined;
  if (!scope || !Object.hasOwn(stored[scope], id)) return undefined;
  return stored[scope][id];
}

/** True when a value is stored that its setting can't use, so the default is in use. */
export function isBad(id: string): boolean {
  return resolve(id)?.bad ?? false;
}

function settingOf(id: string): AnySettingDef {
  const def = settings.get(id);
  if (!def) throw new Error(`no setting ${id}`);
  return def;
}

/** The project scopes' writes arrive with project prefs (plan Task 10). */
function noProject(): never {
  throw new Error("no project open");
}

/**
 * Checks `value` (plain JSON, then its schema: a check's error message is its strings key) and
 * writes it to the setting's scope, exactly as given. Rejects, writing nothing, when it is
 * refused. The new value is in use at once; if main can't store it, the old value is back when
 * this rejects (main's own notice says a save failed, so a caller toasts only a refused value).
 */
export async function setValue(id: string, value: unknown): Promise<void> {
  const def = settingOf(id);
  if (!isPlainJson(value)) throw new Error(`${id}: the value must be plain JSON`);
  const r = schemaOf(def).safeParse(value);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? `${id}: bad value`);
  const scope = fileScope(def.scope);
  if (!scope) noProject();
  await write(scope, id, { value });
}

/** Removes the stored value, so the default applies. */
export async function resetValue(id: string): Promise<void> {
  const def = settingOf(id);
  const scope = fileScope(def.scope);
  if (!scope) noProject();
  await write(scope, id, undefined);
}

/** Writes main hasn't answered yet: a read of every value that lands meanwhile keeps them. */
const pending = new Map<
  string,
  { scope: FileScope; id: string; next: { value: unknown } | undefined }
>();

/** `base` with one value put in (`next`) or taken out (undefined). */
function withValue(
  base: Stored,
  scope: FileScope,
  id: string,
  next: { value: unknown } | undefined,
): Stored {
  const copy = { ...base[scope] };
  if (next) copy[id] = next.value;
  else delete copy[id];
  return { ...base, [scope]: copy };
}

/** Puts the change in place, asks main to store it, and puts the old value back if main can't. */
async function write(scope: FileScope, id: string, next: { value: unknown } | undefined) {
  const key = `${scope} ${id}`;
  const had = Object.hasOwn(stored[scope], id);
  const before = stored[scope][id];
  const entry = { scope, id, next };
  pending.set(key, entry);
  stored = withValue(stored, scope, id, next);
  announce();
  try {
    if (next) await window.kinetic.settings.set(scope, id, next.value);
    else await window.kinetic.settings.reset(scope, id);
  } catch (e) {
    // a later write to the same setting owns its value now
    if (pending.get(key) === entry) {
      pending.delete(key);
      stored = withValue(stored, scope, id, had ? { value: before } : undefined);
      announce();
      void readAll().catch(() => {});
    }
    throw e;
  }
  if (pending.get(key) === entry) pending.delete(key);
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
  let next: Stored = {
    user: keepEqual(stored.user, all.user),
    machine: keepEqual(stored.machine, all.machine),
  };
  for (const p of pending.values()) next = withValue(next, p.scope, p.id, p.next);
  stored = next;
  announce();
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
        void readAll().catch((e) => warn("Settings: couldn't read them again", e));
      });
    } catch (e) {
      warn("Settings: can't follow changes", e);
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), waitMs);
  });
  const read = readAll().then(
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

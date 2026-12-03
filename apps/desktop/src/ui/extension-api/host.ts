/**
 * The app side of the extension API: builds a `KineticApi` for one owner on top of the real
 * registries and the store, and activates a list of extension modules. Features get the object it
 * builds; code under src/ui/extensions/ never imports this file.
 */

import type { FC } from "react";
import { CORE_SECTIONS } from "../../shared/settings/core.js";
import { isSettingId } from "../../shared/settings/define.js";
import type {
  AgentAccess,
  AnySettingDef,
  JsonKind,
  Scope,
  SettingKind,
  Tab,
} from "../../shared/settings/types.js";
import { strict } from "../../shared/strings/format.js";
import {
  t as coreT,
  currentLocale,
  en,
  formatMessage,
  MessageError,
  type StringKey,
  type UiText,
} from "../../shared/strings/index.js";
import { isLocaleCode } from "../../shared/strings/languages.js";
import { type LintFinding, lintEntry, lintLocale, namesOf } from "../../shared/strings/lint.js";
import type { Slot, StringEntry } from "../../shared/strings/types.js";
import { checkCounts, registerCheckSource, subscribeChecks } from "../checks/registry.js";
import { type CommandCategory, registerCommand, runCommand } from "../commands/registry.js";
import type { ToastTone } from "../look/kit/Toast.js";
import { type Placement, registerPanel } from "../panels/registry.js";
import {
  getValue,
  registerSettingsSection as registerRuntimeSection,
  registerSetting as registerRuntimeSetting,
  setValue,
  subscribeSettings,
} from "../settings/registry.js";
import { registerStatusItem } from "../shell/status-items.js";
import { type StoreState, useStore } from "../store.js";
import { videoSizeOf } from "../video-size.js";
import {
  type ApiAsset,
  type ApiCategory,
  type ApiPlacement,
  type ApiSetting,
  type ApiSettingKind,
  type ApiSettingsSection,
  type ApiSlot,
  type ApiText,
  type ApiTone,
  type ApiTrack,
  type ExtensionModule,
  KINETIC_API_VERSION,
  type KineticApi,
  type ProjectSnapshot,
  type Unregister,
} from "./index.js";

// Contract checks at compile time: the public copies must stay equal to the internal types.
// If the app adds or drops one, typecheck fails here, not inside a feature built on the API.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
type Within<A, B> = [A] extends [B] ? true : never;
// Every API category is a command category. The app's own "Edit" (Undo, Redo; plan Task 10) is
// not in the API yet: whether extensions may add to it is decided with kineticApi 0.4.0 (Task 14).
const sameCategory: Within<ApiCategory, CommandCategory> = true;
const onlyEditIsAppOwn: Same<Exclude<CommandCategory, ApiCategory>, "Edit"> = true;
void onlyEditIsAppOwn;
const samePlacement: Same<ApiPlacement, Placement> = true;
const sameTone: Same<ApiTone, ToastTone> = true;
// Settings and strings (0.4.0): the API's copies of the registry's and the strings file's types.
const sameSlot: Same<ApiSlot, Slot> = true;
const sameScope: Same<ApiSetting["scope"], Scope> = true;
const sameTab: Same<ApiSettingsSection["tab"], Tab> = true;
const sameAgent: Same<NonNullable<ApiSetting["agent"]>, AgentAccess> = true;
// Every API kind is a registry kind (json aside); an API enum option has no untranslated `name`.
const kindWithin: Within<ApiSettingKind, Exclude<SettingKind, JsonKind>> = true;
const sameKindTypes: Same<ApiSettingKind["type"], Exclude<SettingKind, JsonKind>["type"]> = true;
// Text the app formats for any slot is text the API takes.
const uiTextIsApiText: Within<UiText, ApiText> = true;
void sameCategory;
void samePlacement;
void sameTone;
void sameSlot;
void sameScope;
void sameTab;
void sameAgent;
void kindWithin;
void sameKindTypes;
void uiTextIsApiText;

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

/** The snapshot of the open project. The store keeps project.json unvalidated: read defensively. */
function snapshotOf(p: NonNullable<StoreState["project"]>): ProjectSnapshot {
  const json = obj(p.load.project);
  const tracks: ApiTrack[] = arr(json?.tracks).flatMap((t) => {
    const o = obj(t);
    if (!o) return [];
    return [
      {
        id: str(o.id),
        name: str(o.name, str(o.id)),
        kind: o.kind === "audio" ? "audio" : "visual",
        clipCount: arr(o.clips).length,
      },
    ];
  });
  const assets: ApiAsset[] = arr(json?.assets).flatMap((a) => {
    const o = obj(a);
    return o ? [{ id: str(o.id), type: str(o.type), path: str(o.path) }] : [];
  });
  const { width, height } = videoSizeOf(json);
  return {
    name: p.name,
    width,
    height,
    fps: p.fps,
    durationFrames: p.durationFrames,
    tracks,
    assets,
  };
}

/** One snapshot shared by every API object, rebuilt only when the store's project changes. */
let cache: { project: StoreState["project"]; snap: ProjectSnapshot | null } | undefined;
function currentSnapshot(): ProjectSnapshot | null {
  const { project } = useStore.getState();
  if (cache?.project !== project) {
    cache = { project, snap: project ? snapshotOf(project) : null };
  }
  return cache.snap;
}

function subscribeProject(onChange: () => void): Unregister {
  let last = currentSnapshot();
  return useStore.subscribe(() => {
    const next = currentSnapshot();
    if (next === last) return;
    last = next;
    onChange();
  });
}

/** The largest minimum a panel may ask for, per axis, in CSS px (larger than any screen). */
const MAX_PANEL_MIN = 4000;

/** `minSize` as the API allows it (each axis finite, 0 to MAX_PANEL_MIN), or a throw. */
function checkedMinSize(id: string, v: unknown): { width?: number; height?: number } | undefined {
  if (v === undefined) return undefined;
  const o = obj(v);
  if (!o) throw new Error(`Panel "${id}": minSize must be { width?, height? }`);
  const out: { width?: number; height?: number } = {};
  for (const axis of ["width", "height"] as const) {
    const n = o[axis];
    if (n === undefined) continue;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_PANEL_MIN) {
      throw new Error(
        `Panel "${id}": minSize.${axis} must be a number from 0 to ${MAX_PANEL_MIN} (px)`,
      );
    }
    out[axis] = n;
  }
  return out;
}

/** An owner id: lower case, letters, digits and dashes (it starts every id the owner registers). */
const OWNER = /^[a-z][a-z0-9-]*$/;
/** Kinetic's own owner: its settings are `kinetic.…`; no extension may be it. */
const KINETIC = "kinetic";
/** A strings key (docs/guide/strings.md). */
const STRING_KEY = /^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+)+$/;
/** A settings section id of an extension's: `<owner>.<name>`. */
const SECTION_ID = /^[a-z][a-z0-9-]*(\.[a-zA-Z0-9-]+)+$/;
const SLOTS: ReadonlySet<string> = new Set<Slot>(
  Object.keys({
    button: 0,
    menu: 0,
    label: 0,
    title: 0,
    aria: 0,
    tooltip: 0,
    placeholder: 0,
    description: 0,
    toast: 0,
    emptyTitle: 0,
    emptyHint: 0,
    errorWhat: 0,
    errorFix: 0,
    confirm: 0,
    notice: 0,
    status: 0,
    console: 0,
  } satisfies Record<Slot, 0>) as Slot[],
);
const SCOPES: readonly Scope[] = ["user", "machine", "project", "project-local"];
const TABS: readonly Tab[] = ["app", "project"];
const AGENT: readonly AgentAccess[] = ["allowed", "ask", "blocked"];
const CORE_SECTION_IDS: ReadonlySet<string> = new Set(CORE_SECTIONS.map((s) => s.id));
/** An extension section's order when it gives none: after Kinetic's own. */
const DEFAULT_SECTION_ORDER = 1000;
/** The most options an enum, and the most search words a setting, may have. */
const MAX_OPTIONS = 200;
const MAX_KEYWORDS = 20;
/** The longest text a string setting may hold (main caps an extension value at 64 KiB as JSON). */
const MAX_STRING_LENGTH = 16 * 1024;

/**
 * Strings extensions registered, by locale then key. A key's owner is its prefix; each entry keeps
 * the token of the call that added it, so an old unregister never removes a newer one.
 */
const extensionStrings = new Map<string, Map<string, { entry: StringEntry; token: object }>>();

function ownStrings(owner: string, locale: string): Record<string, StringEntry> {
  const out: Record<string, StringEntry> = {};
  for (const [key, { entry }] of extensionStrings.get(locale) ?? [])
    if (key.startsWith(`${owner}.`)) out[key] = entry;
  return out;
}

/** Whether `key` has English text: in Kinetic's strings file or registered by an extension. */
function hasText(key: string): boolean {
  return Object.hasOwn(en, key) || (extensionStrings.get("en")?.has(key) ?? false);
}

const findingLines = (findings: readonly LintFinding[]) =>
  findings.map((f) => `${f.key}: ${f.rule}: ${f.message}`).join("\n");

/** The entries of a `registerStrings` call, checked and copied (only the fields the API names). */
function checkedEntries(owner: string, locale: string, entries: unknown): Map<string, StringEntry> {
  const o = obj(entries);
  if (!o) throw new Error(`Strings for "${locale}" must be an object of entries`);
  const out = new Map<string, StringEntry>();
  const table = extensionStrings.get(locale);
  for (const key of Object.keys(o)) {
    if (!key.startsWith(`${owner}.`))
      throw new Error(`String key "${key}" must start with "${owner}."`);
    if (!STRING_KEY.test(key)) throw new Error(`String key "${key}" is not a dotted strings key`);
    if (Object.hasOwn(en, key)) throw new Error(`String key "${key}" is Kinetic's own`);
    if (table?.has(key))
      throw new Error(`String key "${key}" is already registered in "${locale}"`);
    // each field read once: a getter can't pass the checks and then hand over something else
    const { text, slot, note } = obj(o[key]) ?? {};
    if (typeof text !== "string" || typeof note !== "string" || typeof slot !== "string")
      throw new Error(`String "${key}" must be { text, slot, note }, each a string`);
    if (!SLOTS.has(slot)) throw new Error(`String "${key}": "${slot}" is not a slot`);
    out.set(key, { text, slot: slot as Slot, note });
  }
  return out;
}

/** Adds an owner's strings in one locale, or throws (registering nothing) with every finding. */
function addStrings(owner: string, locale: unknown, entries: unknown): Unregister {
  if (locale !== "en" && !isLocaleCode(locale))
    throw new Error(`"${String(locale)}" is not a language code (en, de, pt-BR)`);
  const added = checkedEntries(owner, locale, entries);
  const english = ownStrings(owner, "en");
  if (locale === "en") {
    const mine = { ...english, ...Object.fromEntries(added) };
    const names = [...namesOf(en), ...namesOf(mine)];
    const findings = [...added].flatMap(([key, entry]) =>
      lintEntry(key, entry, { optOuts: {}, names }),
    );
    if (findings.length > 0)
      throw new Error(`Strings refused by the copy lint:\n${findingLines(findings)}`);
  } else {
    if (Object.keys(english).length === 0)
      throw new Error(`Register "${owner}" strings in English ("en") before "${locale}"`);
    const table = Object.fromEntries([...added].map(([key, e]) => [key, e.text]));
    const findings = lintLocale(locale, table, english);
    if (findings.length > 0)
      throw new Error(`Strings for "${locale}" refused:\n${findingLines(findings)}`);
  }
  let table = extensionStrings.get(locale);
  if (!table) {
    table = new Map();
    extensionStrings.set(locale, table);
  }
  const token = {};
  for (const [key, entry] of added) table.set(key, { entry, token });
  return () => {
    const now = extensionStrings.get(locale);
    for (const key of added.keys()) if (now?.get(key)?.token === token) now.delete(key);
  };
}

/** One of the owner's texts in the current language; English when that lacks it (as `t` does). */
function ownerText(owner: string, key: unknown, values: unknown): ApiText {
  if (typeof key !== "string" || !key.startsWith(`${owner}.`))
    throw new Error(`String key "${String(key)}" must start with "${owner}."`);
  const vals = (obj(values) ?? {}) as Record<string, string | number>;
  const locale = currentLocale();
  const local = locale === "en" ? undefined : extensionStrings.get(locale)?.get(key);
  if (local) {
    try {
      return formatMessage(local.entry.text, vals, locale) as ApiText;
    } catch (e) {
      if (strict() && !(e instanceof MessageError)) throw e;
    }
  }
  const english = extensionStrings.get("en")?.get(key);
  if (!english) return coreT(key as StringKey, vals) as ApiText;
  if (strict()) return formatMessage(english.entry.text, vals, "en") as ApiText;
  try {
    return formatMessage(english.entry.text, vals, "en") as ApiText;
  } catch {
    return english.entry.text as ApiText;
  }
}

/** Deep-frozen copies of setting values handed to extensions, by the runtime's value. */
const frozenValues = new WeakMap<object, unknown>();

function deepFreeze<T>(v: T): T {
  if (typeof v === "object" && v !== null) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

/**
 * The value as an extension may see it: a primitive as is; an object as a frozen copy, the same
 * copy until the value changes, so the runtime's own value can never be changed in place.
 */
function readOnly(v: unknown): unknown {
  if (typeof v !== "object" || v === null) return v;
  let copy = frozenValues.get(v);
  if (copy === undefined) {
    copy = deepFreeze(structuredClone(v));
    frozenValues.set(v, copy);
  }
  return copy;
}

function oneOf<T extends string>(what: string, v: unknown, list: readonly T[]): T {
  if (typeof v !== "string" || !(list as readonly string[]).includes(v))
    throw new Error(`${what} must be one of ${list.join(", ")}`);
  return v as T;
}

/** A setting's kind as the API allows it (no json), copied: only the fields the API names. */
function checkedKind(owner: string, id: string, v: unknown): Exclude<SettingKind, JsonKind> {
  const k = obj(v);
  const type = k?.type;
  if (!k || (type !== "boolean" && type !== "number" && type !== "enum" && type !== "string"))
    throw new Error(`Setting "${id}": kind must be boolean, number, enum or string`);
  if (type === "boolean") return { type };
  if (type === "number") {
    const { min, max, step, unit } = k;
    if (typeof min !== "number" || typeof max !== "number" || typeof step !== "number")
      throw new Error(`Setting "${id}": a number kind needs min, max and step`);
    if (unit !== undefined && unit !== "%" && unit !== "MB")
      throw new Error(`Setting "${id}": unit must be "%" or "MB"`);
    return { type, min, max, step, ...(unit ? { unit } : {}) };
  }
  if (type === "string") {
    const { maxLength } = k;
    if (
      typeof maxLength !== "number" ||
      !Number.isInteger(maxLength) ||
      maxLength < 1 ||
      maxLength > MAX_STRING_LENGTH
    )
      throw new Error(
        `Setting "${id}": maxLength must be a whole number from 1 to ${MAX_STRING_LENGTH}`,
      );
    return { type, maxLength };
  }
  const options = k.options;
  if (!Array.isArray(options) || options.length === 0 || options.length > MAX_OPTIONS)
    throw new Error(`Setting "${id}": an enum needs 1 to ${MAX_OPTIONS} options`);
  return {
    type,
    options: options.map((raw) => {
      const o = obj(raw);
      const value = o?.value;
      if (!o || typeof value !== "string" || o.name !== undefined)
        throw new Error(`Setting "${id}": each option is { value, title }`);
      const title = ownKey(owner, `Setting "${id}": option title`, o.title);
      return { value, title };
    }),
  };
}

/** A strings key of the owner's that has English text, or a throw naming `what`. */
function ownKey(owner: string, what: string, key: unknown): string {
  if (typeof key !== "string" || !key.startsWith(`${owner}.`))
    throw new Error(`${what} "${String(key)}" must be a strings key starting "${owner}."`);
  if (!hasText(key))
    throw new Error(`${what} "${key}" has no English text (registerStrings first)`);
  return key;
}

/** A setting declaration from the API's fields only, checked (the runtime then runs `defineSetting`). */
function settingOf(owner: string, raw: unknown): AnySettingDef {
  // each field is read once: a getter can't pass a check and then hand over something else
  const s = obj(raw);
  const id = s?.id;
  if (!s || typeof id !== "string") throw new Error("A setting needs an id");
  if (!id.startsWith(`${owner}.`)) throw new Error(`Setting "${id}" must start with "${owner}."`);
  if (!isSettingId(id)) throw new Error(`Setting "${id}" is not <owner>.<section>.<name>`);
  const section = s.section;
  if (
    typeof section !== "string" ||
    !(CORE_SECTION_IDS.has(section) || section.startsWith(`${owner}.`))
  )
    throw new Error(`Setting "${id}": section must be the owner's own or one of Kinetic's`);
  const keywords = s.keywords;
  if (
    keywords !== undefined &&
    !(
      Array.isArray(keywords) &&
      keywords.length <= MAX_KEYWORDS &&
      keywords.every((w) => typeof w === "string" && w.length <= 64)
    )
  )
    throw new Error(`Setting "${id}": keywords are up to ${MAX_KEYWORDS} short words`);
  const { applies, agent, description: rawDescription } = s;
  const title = ownKey(owner, `Setting "${id}": title`, s.title);
  const description =
    rawDescription === undefined
      ? undefined
      : ownKey(owner, `Setting "${id}": description`, rawDescription);
  const def = {
    id,
    section,
    scope: oneOf(`Setting "${id}": scope`, s.scope, SCOPES),
    kind: checkedKind(owner, id, s.kind),
    default: s.default,
    title,
    ...(description !== undefined ? { description } : {}),
    ...(keywords !== undefined ? { keywords: Object.freeze([...(keywords as string[])]) } : {}),
    ...(applies !== undefined
      ? { applies: oneOf(`Setting "${id}": applies`, applies, ["live", "restart"] as const) }
      : {}),
    ...(agent !== undefined ? { agent: oneOf(`Setting "${id}": agent`, agent, AGENT) } : {}),
    // an extension has no Kinetic version that added it
    since: "extension",
  };
  return def as AnySettingDef;
}

/** Ids an owner may read: its own and Kinetic's (`kinetic.…`), never another extension's. */
function readable(owner: string, id: unknown): string {
  if (typeof id !== "string" || !(id.startsWith(`${owner}.`) || id.startsWith(`${KINETIC}.`)))
    throw new Error(`Setting "${String(id)}" must start with "${owner}." or "${KINETIC}."`);
  return id;
}

export interface HostDeps {
  copyText(text: string): Promise<void>;
  /** Left out: read from the bridge (false without one). */
  sandboxDisabled?: boolean;
}
const defaultDeps: HostDeps = {
  copyText: (text) => window.kinetic.clipboard.writeText(text),
};

/** An API object plus a way to undo everything registered (and subscribed) through it. */
function buildApi(owner: string, deps: HostDeps): { api: KineticApi; undo(): void } {
  if (typeof owner !== "string" || !OWNER.test(owner) || owner === KINETIC)
    throw new Error(
      `"${String(owner)}" can't own an extension: use lower-case letters, digits and dashes, not "${KINETIC}"`,
    );
  const own = (kind: string, id: string) => {
    if (!id.startsWith(`${owner}.`)) {
      throw new Error(`${kind} "${id}" must start with "${owner}."`);
    }
  };
  const live = new Set<Unregister>();
  const track = (off: Unregister): Unregister => {
    const un = () => {
      live.delete(un);
      off();
    };
    live.add(un);
    return un;
  };
  const api: KineticApi = {
    apiVersion: KINETIC_API_VERSION,
    owner,
    app: Object.freeze({
      sandboxDisabled:
        deps.sandboxDisabled ??
        (typeof window !== "undefined" && window.kinetic?.app?.sandboxDisabled === true),
    }),
    registerPanel(panel) {
      // each field read once: a getter can't pass the owner check and then name another id
      const { id, title, component, defaultPlacement } = panel;
      own("Panel", id);
      // Only the fields the API names: a script can pass anything at run time.
      const minSize = checkedMinSize(id, (panel as { minSize?: unknown }).minSize);
      const tabBadge: unknown = (panel as { tabBadge?: unknown }).tabBadge;
      if (tabBadge !== undefined && typeof tabBadge !== "function") {
        throw new Error(`Panel "${id}": the component drawn in its tab must be a function`);
      }
      return track(
        registerPanel({
          id,
          title,
          component,
          defaultPlacement,
          props: { api },
          ...(minSize ? { minSize } : {}),
          ...(tabBadge ? { tabBadge: tabBadge as FC<{ api: KineticApi }> } : {}),
        }),
      );
    },
    registerCommand(command) {
      const copy = { ...command };
      own("Command", copy.id);
      return track(registerCommand(copy));
    },
    runCommand: (id) => runCommand(id),
    project: {
      get: currentSnapshot,
      subscribe: (onChange) => track(subscribeProject(onChange)),
    },
    checks: {
      counts: checkCounts,
      subscribe: (onChange) => track(subscribeChecks(onChange)),
    },
    toast(text, tone) {
      if (typeof text !== "string") throw new Error("A toast's text must come from api.t");
      useStore.getState().toast(text, tone);
    },
    copyText: (text) => deps.copyText(text),
    registerCheckSource(source) {
      // the registry reads the id again and again: give it one that can't change
      const id = source.id;
      own("Check source", id);
      return track(
        registerCheckSource({
          id,
          get: () => source.get(),
          subscribe: (onChange) => source.subscribe(onChange),
        }),
      );
    },
    registerStatusItem(item) {
      const copy = { ...item, api };
      own("Status item", copy.id);
      return track(registerStatusItem(copy));
    },
    registerSettingsSection(section) {
      // each field read once: a getter can't pass a check and then hand over something else
      const o = obj(section);
      const id = o?.id;
      if (!o || typeof id !== "string") throw new Error("A settings section needs an id");
      own("Settings section", id);
      if (!SECTION_ID.test(id)) throw new Error(`Settings section "${id}" is not <owner>.<name>`);
      const order = o.order ?? DEFAULT_SECTION_ORDER;
      if (typeof order !== "number" || !Number.isFinite(order))
        throw new Error(`Settings section "${id}": order must be a number`);
      const title = ownKey(owner, `Settings section "${id}": title`, o.title);
      const tab = oneOf(`Settings section "${id}": tab`, o.tab, TABS);
      return track(registerRuntimeSection({ id, title, tab, order }));
    },
    registerSetting(setting) {
      return track(registerRuntimeSetting(settingOf(owner, setting)));
    },
    settings: Object.freeze({
      get: (id: string) => readOnly(getValue(readable(owner, id))),
      subscribe(id: string, onChange: () => void): Unregister {
        const key = readable(owner, id);
        let last = getValue(key);
        return track(
          subscribeSettings(() => {
            const next = getValue(key);
            if (Object.is(next, last)) return;
            last = next;
            onChange();
          }),
        );
      },
      async set(id: string, value: unknown): Promise<void> {
        // own ids only: never Kinetic's, never another extension's
        if (typeof id !== "string" || !id.startsWith(`${owner}.`))
          throw new Error(`Setting "${String(id)}" must start with "${owner}."`);
        await setValue(id, value);
      },
    }),
    registerStrings(locale, entries) {
      return track(addStrings(owner, locale, entries));
    },
    t: (key, values) => ownerText(owner, key, values),
  };
  return {
    api,
    undo() {
      for (const un of [...live].reverse()) un();
    },
  };
}

/** The API object for `owner`. Every id it registers must start with "<owner>.". */
export function createKineticApi(owner: string, deps: HostDeps = defaultDeps): KineticApi {
  return buildApi(owner, deps).api;
}

export interface ActivationResult {
  active: string[];
  failed: { id: string; reason: string }[];
  /** Removes everything the active extensions registered. */
  deactivate(): void;
}

/**
 * Activates each module in order, as owner `<module id>`. One that throws while activating (or
 * whose `activate` returns a promise that rejects, later) has what it registered undone, leaves
 * `active` for `failed` and gets a warning toast; the others still start.
 */
export function activateExtensions(
  list: readonly ExtensionModule[],
  deps: HostDeps = defaultDeps,
): ActivationResult {
  const active: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  const running: { id: string; undo(): void }[] = [];
  const fail = (ext: ExtensionModule, undo: () => void, e: unknown) => {
    undo();
    const reason = e instanceof Error ? e.message : String(e);
    failed.push({ id: ext.id, reason });
    useStore.getState().toast(`“${ext.title}” didn't start: ${reason}`, "warn");
  };
  for (const ext of list) {
    let built: ReturnType<typeof buildApi>;
    try {
      built = buildApi(ext.id, deps);
    } catch (e) {
      fail(ext, () => {}, e);
      continue;
    }
    const { api, undo } = built;
    let returned: unknown;
    try {
      returned = ext.activate(api);
    } catch (e) {
      fail(ext, undo, e);
      continue;
    }
    const entry = { id: ext.id, undo };
    active.push(ext.id);
    running.push(entry);
    if (returned instanceof Promise) {
      returned.catch((e: unknown) => {
        const i = running.indexOf(entry);
        if (i < 0) return; // already deactivated
        running.splice(i, 1);
        active.splice(active.indexOf(ext.id), 1);
        fail(ext, undo, e);
      });
    }
  }
  return {
    active,
    failed,
    deactivate() {
      for (const r of running.splice(0).reverse()) r.undo();
    },
  };
}

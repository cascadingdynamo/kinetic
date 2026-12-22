/**
 * The app side of the extension API: builds a `KineticApi` for one owner on top of the real
 * registries and the store, and activates a list of extension modules. Features get the object it
 * builds; code under src/ui/extensions/ never imports this file.
 */

import type { PropKind, PropMeta } from "@kinetic/engine";
import type { ChangeResult } from "@kinetic/project";
import type { FC } from "react";
import { AGENTS_SECTION } from "../../shared/agent-access.js";
import type { ComponentTable } from "../../shared/component-table.js";
import type { MachineFacts } from "../../shared/machine-facts.js";
import { type ProjectSelection, sameSelection } from "../../shared/selection.js";
import { CORE_SECTIONS } from "../../shared/settings/core.js";
import { agentAccessOf, isSettingId, ownerOf } from "../../shared/settings/define.js";
import type {
  AgentAccess,
  AnySettingDef,
  JsonKind,
  Scope,
  SettingKind,
  Tab,
} from "../../shared/settings/types.js";
import { checkMessage, strict } from "../../shared/strings/format.js";
import {
  currentLocale,
  en,
  formatMessage,
  MessageError,
  type StringKey,
  subscribeLocale,
  t,
  type UiText,
} from "../../shared/strings/index.js";
import { isLocaleCode } from "../../shared/strings/languages.js";
import { type LintFinding, lintEntry, lintLocale, namesOf } from "../../shared/strings/lint.js";
import type { Slot, StringEntry } from "../../shared/strings/types.js";
import {
  checkCounts,
  checkSourceIds,
  registerCheckSource,
  subscribeChecks,
} from "../checks/registry.js";
import {
  type CommandCategory,
  getCommands,
  registerExtensionCommand,
  runBy,
  runCommand,
} from "../commands/registry.js";
import {
  badLabel,
  batchFailed,
  checkedCalls,
  READ_ONLY,
  refusalError,
} from "../editing/api-batch.js";
import { clipSectionsOf, findVisualClip } from "../extension-host/clip-sections.js";
import { copyList } from "../extension-host/copy-list.js";
import {
  asCallback,
  callbackOf,
  commandRun,
  listenForUserInput,
  startedByUser,
} from "../extension-host/user-action.js";
import { BUILT_IN_EXTENSIONS } from "../extensions/index.js";
import {
  applyBatchResult,
  type BatchRefusal,
  NO_PROJECT,
  subscribeHistory,
  unsavedCount,
} from "../history.js";
import { labelName } from "../history-names.js";
import {
  inspectorSections,
  registerInspectorSection as registerRuntimeInspectorSection,
} from "../inspector/sections.js";
import { guarded, reportListener } from "../listeners.js";
import { mainWindow } from "../look/kit/host-window.js";
import type { ToastTone } from "../look/kit/Toast.js";
import { machineFacts } from "../machine-facts.js";
import { appendOutput } from "../output/log.js";
import { pageComponents, subscribePageComponents } from "../page-components.js";
import { getPanels, type Placement, registerPanel } from "../panels/registry.js";
import { modifierPropWords, modifierWords, propWords, type Words } from "../prop-words.js";
import { getProjectSelection, subscribeProjectSelection } from "../selection.js";
import {
  getValue,
  listSections,
  listSettings,
  registerSettingsSection as registerRuntimeSection,
  registerSetting as registerRuntimeSetting,
  SettingRefused,
  setValue,
  subscribeSettings,
} from "../settings/registry.js";
import { registerStatusItem, statusItems } from "../shell/status-items.js";
import { type StoreState, useStore } from "../store.js";
import { videoSizeOf } from "../video-size.js";
import {
  type ApiAsset,
  type ApiCategory,
  type ApiChangeResult,
  type ApiClip,
  type ApiClipSections,
  type ApiInspectorSection,
  type ApiMachineFacts,
  type ApiModifier,
  type ApiPlacement,
  type ApiPropDef,
  type ApiPropKind,
  type ApiRefusal,
  type ApiSelection,
  type ApiSetting,
  type ApiSettingKind,
  type ApiSettingsSection,
  type ApiSlot,
  type ApiText,
  type ApiTone,
  type ApiTrack,
  type ApiValues,
  type ApiWords,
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
// Every API category is a command category. "Edit" is the app's own: it holds Undo and Redo of
// the user's work, so extensions may not add to it (decided with kineticApi 0.4.0; checked at run
// time too, `API_CATEGORIES`). "Add" is the app's own until an extension needs it. "Settings" is the app's own too: Settings and one entry per
// setting, an extension's included, which the app adds itself.
const API_CATEGORIES: readonly ApiCategory[] = [
  "File",
  "View",
  "Window",
  "Playback",
  "Help",
  "Layout",
];
const sameApiCategories: Same<(typeof API_CATEGORIES)[number], ApiCategory> = true;
void sameApiCategories;
const sameCategory: Within<ApiCategory, CommandCategory> = true;
const onlyEditIsAppOwn: Same<
  Exclude<CommandCategory, ApiCategory>,
  "Edit" | "Add" | "Settings"
> = true;
void onlyEditIsAppOwn;
const samePlacement: Same<ApiPlacement, Placement> = true;
const sameFacts: Same<ApiMachineFacts, MachineFacts> = true;
void sameFacts;
const sameTone: Same<ApiTone, ToastTone> = true;
// Settings and strings (0.4.0): the API's copies of the registry's and the strings file's types.
const sameSlot: Same<ApiSlot, Slot> = true;
const sameScope: Same<ApiSetting["scope"], Scope> = true;
const sameTab: Same<ApiSettingsSection["tab"], Tab> = true;
const sameAgent: Same<NonNullable<ApiSetting["agent"]>, AgentAccess> = true;
// Every API kind is a registry kind (json aside); an API enum option has no untranslated `name`.
const kindWithin: Within<ApiSettingKind, Exclude<SettingKind, JsonKind>> = true;
const sameKindTypes: Same<ApiSettingKind["type"], Exclude<SettingKind, JsonKind>["type"]> = true;
// The API's text has its own mark: Kinetic's text of one slot can't pass as API text, and so
// can't pass a kit prop of another slot (look/kit/text.ts).
const apiTextIsNotUiText: Same<Extract<ApiText, UiText>, never> = true;
void sameCategory;
void samePlacement;
void sameTone;
void sameSlot;
void sameScope;
void sameTab;
void sameAgent;
void kindWithin;
void sameKindTypes;
void apiTextIsNotUiText;
// Clip sections (0.6.0): the API's copies of the engine's prop kinds and asset kinds.
const samePropKind: Same<ApiPropKind, PropKind> = true;
const sameAssetKind: Same<
  NonNullable<ApiPropDef["assetKind"]>,
  NonNullable<PropMeta["assetKind"]>
> = true;
void samePropKind;
void sameAssetKind;
// Editing (0.6.0): the API's copies of the selection, the refusal and the change result.
const sameSelectionType: Same<ApiSelection, ProjectSelection> = true;
const sameRefusal: Same<ApiRefusal, BatchRefusal> = true;
const resultWithin: Within<ChangeResult, ApiChangeResult> = true;
const sameResultKeys: Same<keyof ApiChangeResult, keyof ChangeResult> = true;
const sameVerifyKinds: Same<ApiChangeResult["verify"]["kind"], ChangeResult["verify"]["kind"]> =
  true;
void sameSelectionType;
void sameRefusal;
void resultWithin;
void sameResultKeys;
void sameVerifyKinds;

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

const num = (v: unknown, fallback = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const optStr = <K extends string>(k: K, v: unknown): { [P in K]?: string } =>
  (typeof v === "string" ? { [k]: v } : {}) as { [P in K]?: string };
/** A JSON object from the store's document, copied (the snapshot is frozen, the store's is not). */
const values = (v: unknown): ApiValues => {
  const o = obj(v);
  return o ? (structuredClone(o) as ApiValues) : {};
};

function modifierOf(m: unknown): ApiModifier[] {
  const o = obj(m);
  if (!o) return [];
  return [
    { id: str(o.id), type: str(o.type), enabled: o.enabled !== false, props: values(o.props) },
  ];
}

function clipOf(c: unknown, kind: "visual" | "audio"): ApiClip[] {
  const o = obj(c);
  if (!o) return [];
  return [
    {
      id: str(o.id),
      from: num(o.from),
      duration: num(o.duration),
      offset: num(o.offset),
      ...optStr("name", o.name),
      ...optStr("label", o.label),
      enabled: o.enabled !== false,
      ...optStr("group", o.group),
      component: kind === "visual" ? str(o.component) : null,
      asset: kind === "audio" ? str(o.asset) : null,
      props: kind === "visual" ? values(o.props) : {},
      transform: kind === "visual" ? values(o.transform) : {},
      modifiers: kind === "visual" ? arr(o.modifiers).flatMap(modifierOf) : [],
    },
  ];
}

/** The snapshot of the open project, frozen. The store keeps project.json unvalidated: read
    defensively, and copy (never freeze the store's own objects). */
function snapshotOf(p: NonNullable<StoreState["project"]>, unsaved: number): ProjectSnapshot {
  const json = obj(p.load.project);
  const tracks: ApiTrack[] = arr(json?.tracks).flatMap((t) => {
    const o = obj(t);
    if (!o) return [];
    const kind = o.kind === "audio" ? "audio" : "visual";
    const clips = arr(o.clips);
    return [
      {
        id: str(o.id),
        name: str(o.name, str(o.id)),
        kind,
        clipCount: clips.length,
        clips: clips.flatMap((c) => clipOf(c, kind)),
        locked: o.locked === true,
        hidden: kind === "visual" && o.hidden === true,
        muted: kind === "audio" && o.muted === true,
      },
    ];
  });
  const assets: ApiAsset[] = arr(json?.assets).flatMap((a) => {
    const o = obj(a);
    return o ? [{ id: str(o.id), type: str(o.type), path: str(o.path) }] : [];
  });
  const { width, height } = videoSizeOf(json);
  return deepFreeze({
    name: p.name,
    width,
    height,
    fps: p.fps,
    durationFrames: p.length,
    tracks,
    assets,
    readOnly: p.load.readOnly ?? null,
    unsaved,
  });
}

/** One snapshot shared by every API object, rebuilt only when the store's project or the count of
    unsaved changes (the history's, plan Task 20) changes. */
let cache:
  | { project: StoreState["project"]; unsaved: number; snap: ProjectSnapshot | null }
  | undefined;
function currentSnapshot(): ProjectSnapshot | null {
  const { project } = useStore.getState();
  const unsaved = unsavedCount();
  if (cache?.project !== project || cache.unsaved !== unsaved) {
    cache = { project, unsaved, snap: project ? snapshotOf(project, unsaved) : null };
  }
  return cache.snap;
}

function subscribeProject(onChange: () => void): Unregister {
  let last = currentSnapshot();
  const check = () => {
    const next = currentSnapshot();
    if (next === last) return;
    last = next;
    onChange();
  };
  const offStore = useStore.subscribe(check);
  const offHistory = subscribeHistory(check);
  // the snapshot stays, but clipSections may answer differently once components are described
  // or the language changes
  const offComponents = subscribePageComponents(onChange);
  const offLocale = subscribeLocale(onChange);
  return () => {
    offStore();
    offHistory();
    offComponents();
    offLocale();
  };
}

/** The selection as extensions see it: a frozen copy, the same one until the selection changes. */
let selectionCache: { src: ProjectSelection; copy: ApiSelection } | undefined;
function currentSelection(): ApiSelection {
  const src = getProjectSelection();
  if (selectionCache?.src !== src)
    selectionCache = { src, copy: deepFreeze(structuredClone(src)) as ApiSelection };
  return selectionCache.copy;
}

function subscribeSelection(onChange: () => void): Unregister {
  let last = currentSelection();
  return subscribeProjectSelection(() => {
    const next = currentSelection();
    if (sameSelection(next, last)) return;
    last = next;
    onChange();
  });
}

/** A path into props: 1 to 16 non-empty names (`api.words`), copied. */
function checkedPath(path: unknown): string[] {
  const copy = copyList(path, 16);
  if (
    !("list" in copy) ||
    copy.list.length < 1 ||
    !copy.list.every((x) => typeof x === "string" && x !== "" && x.length <= 200)
  )
    throw new Error('A prop path is a list of 1 to 16 names, such as ["radius"]');
  return copy.list as string[];
}

function checkedName(what: string, v: unknown): string {
  if (typeof v !== "string" || v === "" || v.length > 200)
    throw new Error(`The ${what} must be its name, such as "Rect"`);
  return v;
}

/** The most Inspector sections one extension may register. */
const MAX_INSPECTOR_SECTIONS = 100;
/** A section's order when it gives none. */
const DEFAULT_INSPECTOR_ORDER = 1000;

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

/** An owner id: lower case, letters, digits and dashes, at most 64 (it starts every id the owner
    registers, and names it in the history: `extension:<owner>`). */
const OWNER = /^[a-z][a-z0-9-]{0,63}$/;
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
/** Kinetic's sections an extension's setting may show in: not Agents, whose rows are only what
    Kinetic itself checks (shared/agent-access.ts). */
const CORE_SECTION_IDS: ReadonlySet<string> = new Set(
  CORE_SECTIONS.map((s) => s.id).filter((id) => id !== AGENTS_SECTION),
);
/** An extension section's order when it gives none: after Kinetic's own. */
const DEFAULT_SECTION_ORDER = 1000;
/** The most options an enum, and the most search words a setting, may have. */
const MAX_OPTIONS = 200;
const MAX_KEYWORDS = 20;
/** The longest text a string setting may hold, in characters; its value is also refused over
    64 KiB as JSON in UTF-8 bytes (`MAX_STRING_VALUE_BYTES`), as main caps it. */
const MAX_STRING_LENGTH = 16 * 1024;

/** What one extension (owner) may register at most, and how long its texts may be. */
export const EXTENSION_LIMITS = Object.freeze({
  /** Settings, and settings sections. */
  settings: 200,
  sections: 50,
  /** Strings keys per language. */
  strings: 2000,
  /** Characters of a string's text and of its translator note (checked before the copy lint). */
  textLength: 1000,
  noteLength: 1000,
  /** Characters of one enum option's value. */
  enumValueLength: 200,
});

/**
 * Owner ids Kinetic uses itself, fixed: its own name, the menu categories, and the owners its own
 * features register through the API ("output", "checks", the test hooks' "test").
 */
const FIXED_RESERVED = [
  "kinetic",
  "app",
  "file",
  "edit",
  "view",
  "window",
  "layout",
  "help",
  "playback",
  "output",
  "checks",
  "settings",
  "test",
];

/**
 * Every owner id an extension may not take: the fixed ones, plus the prefixes Kinetic's own things
 * use right now (strings keys, settings sections and ids, commands, panels, status items, check
 * sources). The built-in extensions keep their own (their keys are in the core strings file).
 */
export function reservedOwners(): Set<string> {
  const builtIn = new Set(BUILT_IN_EXTENSIONS.map((e) => e.id));
  const out = new Set<string>(FIXED_RESERVED);
  const add = (id: string) => {
    const owner = ownerOf(id);
    if (!builtIn.has(owner)) out.add(owner);
  };
  for (const key of Object.keys(en)) add(key);
  for (const s of CORE_SECTIONS) add(s.id);
  for (const d of listSettings()) if (ownerOf(d.id) === KINETIC) add(d.id);
  for (const c of getCommands()) add(c.id);
  for (const p of getPanels()) add(p.id);
  for (const side of ["left", "right"] as const) for (const i of statusItems(side)) add(i.id);
  for (const id of checkSourceIds()) add(id);
  for (const s of inspectorSections()) add(s.id);
  return out;
}

/** The most texts remembered per owner as returned by its `t` (the oldest are forgotten first). */
const MAX_ISSUED = 5000;
/** Texts each owner's `t` returned: only these may be a title or a toast (`checkedText`). */
const issued = new Map<string, Set<string>>();

function remember(owner: string, text: string): void {
  let set = issued.get(owner);
  if (!set) {
    set = new Set();
    issued.set(owner, set);
  }
  set.delete(text);
  set.add(text);
  if (set.size > MAX_ISSUED) set.delete(set.values().next().value as string);
}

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

/** `key`'s English entry (Kinetic's or an extension's), or undefined. */
function englishEntry(key: string): StringEntry | undefined {
  if (Object.hasOwn(en, key)) return (en as Record<string, StringEntry>)[key];
  return extensionStrings.get("en")?.get(key)?.entry;
}

/** Whether `key`'s English text has placeholders (or doesn't parse): a text shown with no values
    to fill it, such as a History entry's name, can't use it. */
function hasPlaceholders(key: string): boolean {
  const text = englishEntry(key)?.text;
  if (text === undefined) return false;
  try {
    return checkMessage(text).placeholders.length > 0;
  } catch {
    return true;
  }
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
  const keys = Object.keys(o);
  if (Object.keys(ownStrings(owner, locale)).length + keys.length > EXTENSION_LIMITS.strings)
    throw new Error(
      `An extension has at most ${EXTENSION_LIMITS.strings} strings per language ("${owner}", "${locale}")`,
    );
  for (const key of keys) {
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
    if (text.length > EXTENSION_LIMITS.textLength || note.length > EXTENSION_LIMITS.noteLength)
      throw new Error(
        `String "${key}" is too long (text and note: at most ${EXTENSION_LIMITS.textLength} characters)`,
      );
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

/** Words for an owner, frozen; their real texts may be shown as its own (a section's title). */
/** The texts of `w` that count as the owner's: never a fallback title (the caller's own text
    handed back, never made showable by asking). */
function realTexts(w: Words): string[] {
  return [
    ...(w.fallback !== true ? [w.title] : []),
    ...(w.description !== undefined ? [w.description] : []),
  ];
}

function ownWords(owner: string, w: Words): ApiWords {
  for (const text of realTexts(w)) remember(owner, text);
  return Object.freeze({
    title: w.title as ApiText,
    ...(w.description !== undefined ? { description: w.description as ApiText } : {}),
    ...(w.unit !== undefined ? { unit: w.unit } : {}),
  });
}

/** One of the owner's texts in the current language; remembered as text the owner may show. */
function ownerText(owner: string, key: unknown, values: unknown): ApiText {
  if (typeof key !== "string" || !key.startsWith(`${owner}.`))
    throw new Error(`String key "${String(key)}" must start with "${owner}."`);
  const text = formatText(key, values);
  remember(owner, text);
  return text;
}

/**
 * The text of a key (an extension's, or Kinetic's own) in the current language; English when that
 * lacks it, as `t` does.
 */
function formatText(key: string, values: unknown): ApiText {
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
  if (!english) return t(key as StringKey, vals) as string as ApiText;
  if (strict()) return formatMessage(english.entry.text, vals, "en") as ApiText;
  try {
    return formatMessage(english.entry.text, vals, "en") as ApiText;
  } catch {
    return english.entry.text as ApiText;
  }
}

/**
 * The text of a strings key for Kinetic's own UI (the Settings dialog shows an extension's section,
 * setting and option titles with it): an extension's registered key or one of Kinetic's, in the
 * current language; undefined when no text has that key (an extension's strings were removed).
 */
export function extensionText(
  key: string,
  values?: Record<string, string | number>,
): string | undefined {
  const registered = extensionStrings.get("en")?.has(key) ?? false;
  if (!registered && !Object.hasOwn(en, key)) return undefined;
  try {
    return formatText(key, values);
  } catch {
    return undefined;
  }
}

/**
 * The English text of a strings key (an extension's registered one or Kinetic's), as shown:
 * Settings search matches English words whatever the language. Undefined when English has no
 * text for it.
 */
export function englishText(key: string): string | undefined {
  const text =
    extensionStrings.get("en")?.get(key)?.entry.text ??
    (Object.hasOwn(en, key) ? en[key as StringKey].text : undefined);
  if (text === undefined) return undefined;
  try {
    return formatMessage(text, {}, "en");
  } catch {
    return text;
  }
}

const withText = (labelText: string | undefined) => (labelText === undefined ? {} : { labelText });

/**
 * How the History names an entry of its own (`labelName` in `history-names.ts`, the one rule):
 * an agent's own words (`title`), else its label's text in the current language (Kinetic's or a
 * running extension's key), else the label's English text kept when it was recorded (the
 * extension stopped and its strings went). Undefined: no name.
 */
export function historyLabel(e: {
  readonly label?: string;
  readonly labelText?: string;
  readonly title?: string;
}): string | undefined {
  return labelName(e, extensionText);
}

/**
 * Whether every text a setting shows still exists (title, description, option titles). The
 * Settings dialog hides a setting whose extension took its strings away.
 */
export function settingHasText(def: AnySettingDef): boolean {
  const keys = [def.title, ...(def.description ? [def.description] : [])];
  if (def.kind.type === "enum")
    for (const o of def.kind.options) if (o.title !== undefined) keys.push(o.title);
  return keys.every((k) => extensionText(k) !== undefined);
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
  const copy = copyList(k.options, MAX_OPTIONS);
  const options = "list" in copy ? copy.list : [];
  if (options.length === 0)
    throw new Error(`Setting "${id}": an enum needs 1 to ${MAX_OPTIONS} options`);
  return {
    type,
    options: options.map((raw) => {
      const o = obj(raw);
      const value = o?.value;
      if (!o || typeof value !== "string" || o.name !== undefined)
        throw new Error(`Setting "${id}": each option is { value, title }`);
      if (value.length > EXTENSION_LIMITS.enumValueLength)
        throw new Error(
          `Setting "${id}": an option's value has at most ${EXTENSION_LIMITS.enumValueLength} characters`,
        );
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
  const rawKeywords = s.keywords;
  const keywordCopy = rawKeywords === undefined ? undefined : copyList(rawKeywords, MAX_KEYWORDS);
  const keywords = keywordCopy && "list" in keywordCopy ? keywordCopy.list : undefined;
  if (keywordCopy !== undefined && !keywords?.every((w) => typeof w === "string" && w.length <= 64))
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
    ...(keywords !== undefined ? { keywords: Object.freeze(keywords as string[]) } : {}),
    ...(applies !== undefined
      ? { applies: oneOf(`Setting "${id}": applies`, applies, ["live", "restart"] as const) }
      : {}),
    ...(agent !== undefined ? { agent: oneOf(`Setting "${id}": agent`, agent, AGENT) } : {}),
    // an extension has no Kinetic version that added it
    since: "extension",
  };
  return def as AnySettingDef;
}

/**
 * An extension's `when`, wrapped: true or false only, never a throw (reported once instead), so a
 * broken one only hides its own command. The registry guards every `when` too (`isAvailable`).
 */
function safeWhen(id: string, when: () => boolean): () => boolean {
  return () => {
    try {
      const v: unknown = when();
      if (typeof v === "boolean") return v;
      reportListener(when, `when of command "${id}" (not true or false)`, v);
    } catch (e) {
      reportListener(when, `when of command "${id}"`, e);
    }
    return false;
  };
}

/** Ids an owner may read: its own and Kinetic's (`kinetic.…`), never another extension's. */
function readable(owner: string, id: unknown): string {
  if (typeof id !== "string" || !(id.startsWith(`${owner}.`) || id.startsWith(`${KINETIC}.`)))
    throw new Error(`Setting "${String(id)}" must start with "${owner}." or "${KINETIC}."`);
  if (id.startsWith(`${KINETIC}.`)) {
    // Kinetic's settings agents may not touch (the editor command) stay hidden from extensions
    // too, unless the declaration says extensions may read it
    const def = listSettings().find((d) => d.id === id);
    if (def && agentAccessOf(def) === "blocked" && def.extensions !== "read")
      throw new Error(`Setting "${id}" can't be read by an extension`);
  }
  return id;
}

export interface HostDeps {
  copyText(text: string): Promise<void>;
  /** Left out: read from the bridge (`machineFacts()`, the fallback without one). */
  facts?: MachineFacts;
  /**
   * Titles and toasts may be any string, not only text from this owner's `api.t`. Only for the
   * test hooks' API object (`window.__kineticTest.api`, test builds), whose page scripts register
   * test panels and commands; never for an extension.
   */
  anyText?: boolean;
}
const defaultDeps: HostDeps = {
  copyText: (text) => window.kinetic.clipboard.writeText(text),
};

/** `api.app`: the facts as the API names them (the type check keeps the two lists equal). */
function appFacts(facts: MachineFacts): KineticApi["app"] {
  const f: ApiMachineFacts = Object.isFrozen(facts) ? facts : Object.freeze({ ...facts });
  return Object.freeze({ facts: f, sandboxDisabled: f.sandbox === "off" });
}

/**
 * An API object plus a way to undo everything registered (and subscribed) through it. `name` is
 * the extension's name as shown (`nameOf`): its commands carry it as their `source`.
 */
/** Inside an `appliesTo` (any section's): nothing may change anything then (review I4). */
let inPredicate = 0;

function notInPredicate(): void {
  if (inPredicate > 0)
    throw new Error(
      "appliesTo must not change anything: it is asked as often as the Inspector draws. Read only, and return true or false",
    );
}

/** Runs an `appliesTo`: a host callback (never the user's action) that may only read. */
function asPredicate<T>(fn: () => T): T {
  inPredicate++;
  try {
    return asCallback(fn);
  } finally {
    inPredicate--;
  }
}

/**
 * How long one `appliesTo` call may take (ms), and how many slow calls in a row turn its section
 * off for the session. It runs on the UI thread and can't be stopped midway (true preemption needs
 * the extension isolation of #16), so a section that keeps freezing the UI stops being asked.
 */
export const APPLIES_TO_BUDGET_MS = 16;
export const SLOW_IN_A_ROW = 3;

interface Budget {
  slow: number;
  off: boolean;
}

/** Counts a call that took `ms`; true when it just turned the section off. */
function overBudget(b: Budget, ms: number): boolean {
  b.slow = ms > APPLIES_TO_BUDGET_MS ? b.slow + 1 : 0;
  if (b.off || b.slow < SLOW_IN_A_ROW) return false;
  b.off = true;
  return true;
}

function buildApi(owner: string, deps: HostDeps, name?: string): { api: KineticApi; undo(): void } {
  listenForUserInput(typeof window === "undefined" ? undefined : mainWindow());
  if (typeof owner !== "string" || !OWNER.test(owner) || owner === KINETIC)
    throw new Error(
      `"${String(owner)}" can't own an extension: use lower-case letters, digits and dashes, not "${KINETIC}"`,
    );
  const own = (kind: string, id: string) => {
    if (!id.startsWith(`${owner}.`)) {
      throw new Error(`${kind} "${id}" must start with "${owner}."`);
    }
  };
  /** `text` if this owner's `api.t` returned it (any string with `anyText`), else a throw. */
  const checkedText = (what: string, text: unknown): string => {
    if (typeof text === "string" && (deps.anyText || issued.get(owner)?.has(text))) return text;
    throw new Error(`${what} must be text from api.t of "${owner}"`);
  };
  const live = new Set<Unregister>();
  /** `project.clipSections` answers by the store's clip object (a changed clip is a new one). */
  const sectionsCache = new WeakMap<
    object,
    {
      table: ComponentTable | null;
      locale: string;
      sections: ApiClipSections;
      /** The real words it gave, remembered again on each hit (the memory forgets old texts). */
      texts: readonly string[];
    }
  >();
  /** Set by `undo`: the extension has stopped (deactivated, or failed to start, maybe after an
      await). From then on nothing it asks for stays: a registration throws, and a subscription
      is removed at once. */
  let disposed = false;
  const alive = () => {
    if (disposed) throw new Error(`"${owner}" has stopped; it can't register or save anything`);
  };
  /** Alive, and not inside an `appliesTo`: anything that changes something calls it. */
  const running = () => {
    alive();
    notInPredicate();
  };
  const track = (off: Unregister): Unregister => {
    if (disposed) {
      off();
      return () => {};
    }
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
    app: appFacts(deps.facts ?? machineFacts()),
    registerPanel(panel) {
      running();
      // each field read once: a getter can't pass the owner check and then name another id
      const { id, title: rawTitle, component, defaultPlacement } = panel;
      own("Panel", id);
      const title = checkedText(`Panel "${id}": title`, rawTitle) as ApiText;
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
      running();
      // only the fields the API names, each read once; never altShortcuts or menu
      const { id, title, category, shortcut, when, repeat, run } = command;
      own("Command", id);
      const checkedTitle = checkedText(`Command "${id}": title`, title);
      if ((category as string) === "Edit")
        throw new Error(`Command "${id}": the Edit menu is Kinetic's own (Undo and Redo)`);
      oneOf(`Command "${id}": category`, category, API_CATEGORIES);
      if (typeof run !== "function") throw new Error(`Command "${id}": run must be a function`);
      if (shortcut !== undefined && typeof shortcut !== "string")
        throw new Error(`Command "${id}": shortcut must be text such as "Ctrl+K"`);
      if (when !== undefined && typeof when !== "function")
        throw new Error(`Command "${id}": when must be a function`);
      if (repeat !== undefined && typeof repeat !== "boolean")
        throw new Error(`Command "${id}": repeat must be true or false`);
      return track(
        registerExtensionCommand({
          id,
          title: checkedTitle,
          category,
          // while it runs, the owner's batches are the user's (user-action.ts)
          run: commandRun(owner, run, runBy),
          ...(shortcut !== undefined ? { shortcut } : {}),
          ...(when !== undefined ? { when: safeWhen(id, when) } : {}),
          ...(repeat !== undefined ? { repeat } : {}),
          ...(name !== undefined ? { source: name } : {}),
        }),
      );
    },
    runCommand: (id) => {
      running();
      // a command run on the extension's own (not in an action the user started) isn't theirs;
      // in the synchronous part of an agent's run it stays the agent's
      return startedByUser(owner, runBy)
        ? runCommand(id)
        : runCommand(id, { by: runBy() ?? `extension:${owner}` });
    },
    project: {
      get: currentSnapshot,
      clipSections(clipId) {
        // a read, but its words become the owner's texts: not once stopped (as api.words)
        alive();
        const project = useStore.getState().project;
        const clip = project ? findVisualClip(project.load.project, clipId) : undefined;
        if (!clip) return null;
        // the same object while the clip, the components and the language are the same
        const table = pageComponents();
        const locale = currentLocale();
        const hit = sectionsCache.get(clip);
        if (hit && hit.table === table && hit.locale === locale) {
          for (const text of hit.texts) remember(owner, text);
          return hit.sections;
        }
        const texts: string[] = [];
        const sections = deepFreeze(
          clipSectionsOf(clip, table, (w) => {
            texts.push(...realTexts(w));
            return ownWords(owner, w);
          }),
        );
        sectionsCache.set(clip, { table, locale, sections, texts });
        return sections;
      },
      subscribe: (onChange) =>
        track(subscribeProject(guarded(callbackOf(onChange), `project.subscribe of "${owner}"`))),
      async applyOperations(calls, options) {
        running();
        // decided now, before anything waits: yours only when the user started it
        const track = startedByUser(owner, runBy) ? "you" : "others";
        // each field read once, and the calls copied, before anything waits
        const label = obj(options)?.label;
        if (
          typeof label !== "string" ||
          !label.startsWith(`${owner}.`) ||
          !hasText(label) ||
          // the History lists labels as menu items, with no values for placeholders
          englishEntry(label)?.slot !== "menu" ||
          hasPlaceholders(label)
        )
          throw refusalError(badLabel(owner));
        const list = checkedCalls(calls);
        const snap = currentSnapshot();
        if (!snap) throw refusalError(NO_PROJECT);
        if (snap.readOnly !== null) throw refusalError(READ_ONLY);
        let r: Awaited<ReturnType<typeof applyBatchResult>>;
        try {
          r = await applyBatchResult(list, {
            by: `extension:${owner}`,
            label: label as StringKey,
            // kept on the entry: the owner's strings go when it stops (R3)
            ...withText(englishText(label)),
            track,
          });
        } catch (e) {
          // always the documented shape: whatever broke past the checks is a refusal too
          throw refusalError(batchFailed(e));
        }
        if (!r.ok) throw refusalError(r.refusal);
        return deepFreeze(r.result) as ApiChangeResult;
      },
    },
    selection: Object.freeze({
      get: currentSelection,
      subscribe: (onChange: () => void) =>
        track(
          subscribeSelection(guarded(callbackOf(onChange), `selection.subscribe of "${owner}"`)),
        ),
    }),
    registerInspectorSection(section) {
      running();
      // each field read once: a getter can't pass a check and then hand over something else
      const o = obj(section);
      const id = o?.id;
      if (!o || typeof id !== "string") throw new Error("An Inspector section needs an id");
      own("Inspector section", id);
      if (!SECTION_ID.test(id)) throw new Error(`Inspector section "${id}" is not <owner>.<name>`);
      const title = checkedText(`Inspector section "${id}": title`, o.title);
      const appliesTo = o.appliesTo;
      if (typeof appliesTo !== "function")
        throw new Error(`Inspector section "${id}": appliesTo must be a function`);
      const component = o.component;
      if (typeof component !== "function")
        throw new Error(`Inspector section "${id}": component must be a function`);
      const order = o.order ?? DEFAULT_INSPECTOR_ORDER;
      if (typeof order !== "number" || !Number.isFinite(order))
        throw new Error(`Inspector section "${id}": order must be a number`);
      if (inspectorSections().filter((x) => x.owner === owner).length >= MAX_INSPECTOR_SECTIONS)
        throw new Error(`An extension has at most ${MAX_INSPECTOR_SECTIONS} Inspector sections`);
      const predicate = appliesTo as ApiInspectorSection["appliesTo"];
      const budget: Budget = { slow: 0, off: false };
      return track(
        registerRuntimeInspectorSection({
          id,
          owner,
          title,
          order,
          component: component as ApiInspectorSection["component"],
          api,
          // the predicate sees frozen copies only, and a throw or a non-boolean is false
          appliesTo(sel) {
            if (budget.off) return false;
            const started = performance.now();
            try {
              const v: unknown = asPredicate(() =>
                predicate(
                  sel === getProjectSelection()
                    ? currentSelection()
                    : deepFreeze(structuredClone(sel)),
                  currentSnapshot(),
                ),
              );
              if (overBudget(budget, performance.now() - started))
                reportListener(
                  predicate,
                  `appliesTo of Inspector section "${id}"`,
                  `slow ${SLOW_IN_A_ROW} times in a row (over ${APPLIES_TO_BUDGET_MS} ms each): the section is off until the app restarts`,
                );
              if (budget.off) return false;
              if (typeof v === "boolean") return v;
              reportListener(
                predicate,
                `appliesTo of Inspector section "${id}" (not true or false)`,
                v,
              );
            } catch (e) {
              reportListener(predicate, `appliesTo of Inspector section "${id}"`, e);
            }
            return false;
          },
        }),
      );
    },
    // reads, so allowed inside appliesTo; but they keep texts as the owner's, so not once stopped
    words: Object.freeze({
      prop: (component: string, path: readonly string[]) => {
        alive();
        return ownWords(owner, propWords(checkedName("component", component), checkedPath(path)));
      },
      modifier: (type: string) => {
        alive();
        return ownWords(owner, modifierWords(checkedName("modifier", type)));
      },
      modifierProp: (type: string, path: readonly string[]) => {
        alive();
        return ownWords(owner, modifierPropWords(checkedName("modifier", type), checkedPath(path)));
      },
    }),
    checks: {
      counts: checkCounts,
      subscribe: (onChange) =>
        track(subscribeChecks(guarded(callbackOf(onChange), `checks.subscribe of "${owner}"`))),
    },
    toast(text, tone) {
      running();
      const shown = checkedText("A toast's text", text);
      useStore.getState().toast(shown as ApiText, tone);
    },
    copyText: (text) => {
      notInPredicate();
      return deps.copyText(text);
    },
    registerCheckSource(source) {
      running();
      // the registry reads the id again and again: give it one that can't change
      const id = source.id;
      own("Check source", id);
      return track(
        registerCheckSource({
          id,
          get: () => asCallback(() => source.get()),
          subscribe: (onChange) => asCallback(() => source.subscribe(onChange)),
          titleOf: (code) => asCallback(() => source.titleOf?.(code)),
        }),
      );
    },
    registerStatusItem(item) {
      running();
      const copy = { ...item, api };
      own("Status item", copy.id);
      return track(registerStatusItem(copy));
    },
    registerSettingsSection(section) {
      running();
      // each field read once: a getter can't pass a check and then hand over something else
      const o = obj(section);
      const id = o?.id;
      if (!o || typeof id !== "string") throw new Error("A settings section needs an id");
      own("Settings section", id);
      if (!SECTION_ID.test(id)) throw new Error(`Settings section "${id}" is not <owner>.<name>`);
      const asked = o.order ?? DEFAULT_SECTION_ORDER;
      if (typeof asked !== "number" || !Number.isFinite(asked))
        throw new Error(`Settings section "${id}": order must be a number`);
      // always after Kinetic's own sections: an extension orders only among extensions
      const order = Math.max(asked, Math.max(...CORE_SECTIONS.map((c) => c.order)) + 1);
      const title = ownKey(owner, `Settings section "${id}": title`, o.title);
      const tab = oneOf(`Settings section "${id}": tab`, o.tab, TABS);
      if (
        listSections().filter((x) => x.id.startsWith(`${owner}.`)).length >=
        EXTENSION_LIMITS.sections
      )
        throw new Error(`An extension has at most ${EXTENSION_LIMITS.sections} settings sections`);
      return track(registerRuntimeSection({ id, title, tab, order }));
    },
    registerSetting(setting) {
      running();
      const def = settingOf(owner, setting);
      if (
        listSettings().filter((d) => d.id.startsWith(`${owner}.`)).length >=
        EXTENSION_LIMITS.settings
      )
        throw new Error(`An extension has at most ${EXTENSION_LIMITS.settings} settings`);
      return track(registerRuntimeSetting(def));
    },
    settings: Object.freeze({
      get: (id: string) => readOnly(getValue(readable(owner, id))),
      subscribe(id: string, onChange: () => void): Unregister {
        const key = readable(owner, id);
        const call = guarded(callbackOf(onChange), `settings.subscribe of "${owner}"`);
        let last = getValue(key);
        let on = true;
        const unsub = subscribeSettings(() => {
          const next = getValue(key);
          if (Object.is(next, last)) return;
          last = next;
          // in a microtask, never inside the change: a callback that sets a value again
          // can't recurse, and Kinetic's own listeners have all run first
          queueMicrotask(() => {
            if (on) call();
          });
        });
        // also when the extension stops: a change already queued is then never delivered
        return track(() => {
          on = false;
          unsub();
        });
      },
      async set(id: string, value: unknown): Promise<void> {
        running();
        // own ids only: never Kinetic's, never another extension's
        if (typeof id !== "string" || !id.startsWith(`${owner}.`))
          throw new Error(`Setting "${String(id)}" must start with "${owner}."`);
        try {
          await setValue(id, value, `extension:${owner}`);
        } catch (e) {
          // a value main couldn't save is said once, as for Kinetic's own settings; a refused
          // one (the extension's own mistake) only rejects
          const def = listSettings().find((d) => d.id === id);
          if (def && !(e instanceof SettingRefused)) saveFailed(def, e);
          throw e;
        }
      },
    }),
    registerStrings(locale, entries) {
      running();
      return track(addStrings(owner, locale, entries));
    },
    t: (key, values) => ownerText(owner, key, values),
  };
  return {
    api,
    undo() {
      disposed = true;
      for (const un of [...live].reverse()) un();
    },
  };
}

/** Says that an extension's write couldn't be saved; set by `ui/settings/feedback.ts` (which
    needs this module's texts, so it can't be imported here). */
let saveFailed: (def: AnySettingDef, error: unknown) => void = () => {};
export function setSaveFailedReporter(fn: (def: AnySettingDef, error: unknown) => void): void {
  saveFailed = fn;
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

/** Owners active now (from any `activateExtensions` call): one id never runs twice at once. */
const activeOwners = new Set<string>();

/** Reads `read()`, or gives `fallback` if it throws or isn't non-empty text (a hostile module). */
function safely(read: () => unknown, fallback: string): string {
  try {
    const v = read();
    if (typeof v === "string" && v.trim() !== "") return v;
  } catch {
    // the fallback
  }
  return fallback;
}

/** Why it failed, in words that never throw: an Error's message, else the value as text. */
function reasonOf(e: unknown): string {
  try {
    return e instanceof Error ? String(e.message) : String(e);
  } catch {
    return "it threw a value that can't be shown";
  }
}

/** A name to show for a module: its title (cut to 60 characters, no control characters), else its id. */
function nameOf(ext: ExtensionModule, id: string): string {
  // control and format characters (line breaks, bidi overrides and isolates, zero-width marks)
  // become spaces, so a name can't reorder or hide the toast's own words
  return safely(() => ext.title, id)
    .slice(0, 60)
    .replace(/[\p{Cc}\p{Cf}]/gu, " ");
}

/**
 * Activates each module in order, as owner `<module id>`. One that can't start (its id is taken,
 * reserved or already active, or `activate` throws, or returns a promise that rejects later) has
 * what it registered undone, leaves `active` for `failed`, and gets a warning toast in fixed words;
 * the reason goes to Output. The others still start, and this never throws.
 */
export function activateExtensions(
  list: readonly ExtensionModule[],
  deps: HostDeps = defaultDeps,
): ActivationResult {
  const active: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  const running: { id: string; undo(): void }[] = [];
  const reserved = reservedOwners();
  const fail = (ext: ExtensionModule, id: string, undo: () => void, e: unknown) => {
    const reason = reasonOf(e).slice(0, 1000);
    failed.push({ id, reason });
    try {
      undo();
    } catch {
      // what it registered is gone as far as it could be; the failure below is still reported
    }
    try {
      const name = nameOf(ext, id);
      useStore.getState().toast(t("extensions.failed", { extension: name }), "warn");
      appendOutput({
        level: "warn",
        source: "Extensions",
        text: `${name} didn't start: ${reason}`,
      });
    } catch {
      // reporting must never stop the next extension
    }
  };
  for (const ext of list) {
    const id = safely(() => ext.id, "?");
    // a built-in's id is its own only: never another module's, running or not
    const takesBuiltIn =
      BUILT_IN_EXTENSIONS.some((e) => e.id === id) && !BUILT_IN_EXTENSIONS.includes(ext);
    if (reserved.has(id) || activeOwners.has(id) || takesBuiltIn) {
      fail(ext, id, () => {}, new Error(`the id "${id}" is Kinetic's own or already in use`));
      continue;
    }
    let built: ReturnType<typeof buildApi>;
    try {
      built = buildApi(id, deps, nameOf(ext, id));
    } catch (e) {
      fail(ext, id, () => {}, e);
      continue;
    }
    const { api, undo } = built;
    let returned: unknown;
    try {
      // activation is never the user's action (user-action.ts)
      returned = asCallback(() => ext.activate(api));
    } catch (e) {
      fail(ext, id, undo, e);
      continue;
    }
    const entry = { id, undo };
    activeOwners.add(id);
    active.push(id);
    running.push(entry);
    if (returned instanceof Promise) {
      returned.catch((e: unknown) => {
        const i = running.indexOf(entry);
        if (i < 0) return; // already deactivated
        running.splice(i, 1);
        active.splice(active.indexOf(id), 1);
        activeOwners.delete(id);
        fail(ext, id, undo, e);
      });
    }
  }
  return {
    active,
    failed,
    deactivate() {
      for (const r of running.splice(0).reverse()) {
        activeOwners.delete(r.id);
        r.undo();
      }
    },
  };
}

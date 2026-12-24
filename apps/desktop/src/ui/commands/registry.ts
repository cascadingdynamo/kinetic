/**
 * The command registry: every action in the app is a named command. Shortcuts, menus, the
 * palette (Ctrl+K) and later the AI all run commands from here, so one action has one name,
 * one shortcut and one implementation.
 */

import type { FactName } from "../../shared/machine-facts.js";
import { t, type UiText } from "../../shared/strings/index.js";
import { sendDiag } from "../diagnostics.js";
import { notifyAll, reportListener } from "../listeners.js";
import { modalOpen } from "../look/kit/close-guard.js";
import { focusedByKeyboard, insideMenu } from "../look/kit/focus-modality.js";
import type { Text } from "../look/kit/text.js";
import { applies, machineFacts } from "../machine-facts.js";
import { isOnScreen, subscribeOnScreen } from "../panels/on-screen.js";
import { getPanel, panelName } from "../panels/registry.js";
import { useStore } from "../store.js";
import {
  carryWindow,
  currentWindowKey,
  drawsUi,
  MAIN_WINDOW,
  runInWindow,
  runningInWindow,
  uiWindowKey,
  windowKindOf,
} from "../window-scope.js";
import { canonicalShortcut, eventToShortcut, isCompositionKey } from "./keys.js";
import { KEPT_BY_FIELD, LENDS_SHORTCUTS } from "./lends-shortcuts.js";
import { overlayAct, shortcutsOff } from "./overlays.js";

/**
 * A command's menu (and palette group): an id, never shown. Its name is a key (`menuName`,
 * `groupName`). "Settings" holds the app's own items, apart from File's project items (owner): in
 * the menu bar it is the first menu, named "Kinetic" (on macOS the system's app menu: still this
 * one definition); in the palette and the shortcut list it is the "Settings" group, with one entry
 * per setting (those are `menu: false`).
 */
export type CommandCategory =
  | "File"
  | "Edit"
  | "Add"
  | "View"
  | "Window"
  | "Playback"
  | "Help"
  | "Layout"
  | "Settings";

export interface Command {
  id: string;
  title: string;
  category: CommandCategory;
  /** Like "Ctrl+K", "Shift+ArrowLeft" or "Space". */
  shortcut?: string;
  /** More keys that run it, not shown in menus (Ctrl+Y for Redo). Same rules as `shortcut`. */
  altShortcuts?: readonly string[];
  /** When it returns false the command is hidden from the palette and its shortcut does nothing. */
  when?: () => boolean;
  /**
   * A panel-bound command (Go to line, Timeline zoom): the id of the panel it only means something
   * in. While that panel is not on screen (closed, a background tab, behind a maximized group) the
   * command can't run and its key does nothing; the palette shows it dimmed with the reason
   * (`unavailableReason`) while its `when` passes. Nothing ever opens the panel for it. A
   * command that edits a value shown in a panel is a value request instead (`requestValue`,
   * `apps/desktop/src/ui/values/`).
   */
  needsPanel?: string;
  /** The shortcut applies only inside this command's needsPanel. It takes precedence over
      the global binding even when the panel command is unavailable. A selector: only inside that
      part of the panel, so the panel's other controls keep the key. */
  panelShortcut?: true | string;
  /**
   * true: it acts on the open project (Save Layout Preset…, Play, Show {panel}: the dock sits
   * inert behind the start screen). With no project open it can't run and its key does nothing;
   * menus grey it and the palette leaves it out until a project is open (owner, 2026-12-05; the
   * switch is `paletteProjectRows` in `palette/commands-provider.ts`). A `when` that has no
   * meaning without a project hides it.
   */
  needsProject?: true;
  /**
   * Why it can't run right now though it means something (Play in a project 0 frames long: "No
   * clips to play", #273), or undefined when it can. Menus and buttons grey it with the reason as
   * their tooltip, the palette dims it, and its key does nothing. Read often: keep it cheap and
   * pure.
   */
  unavailable?: () => Text<"description"> | undefined;
  /**
   * The machine facts it only applies under (ADR 0012, `apps/desktop/src/shared/machine-facts.ts`):
   * `["sandbox:off"]` for the Sandbox Guide. Where they don't hold it is hidden everywhere (menus,
   * the palette, the shortcut list) and its key does nothing; the facts are fixed for the run, so
   * this never changes while the app runs (#174). Never a `when` that reads the machine.
   */
  requires?: readonly FactName[];
  /** false: a palette command only (Ctrl+K), in no menu-bar menu. E.g. user-level items such as
      Export Settings stay out of File (owner), and the safe-zone choices, whose one menu is the
      Preview toolbar's chooser. */
  menu?: false;
  /** Its group in its menu: a separator stands where the group changes from one item to the
      next (Undo and Redo, then the clip edits: "clip"). None: the same group as other items
      without one. */
  menuGroup?: string;
  /** false: in no palette list (Ctrl+K) of its own; a palette provider that draws it another way
      claims it instead (`ui/palette/entries.ts`). */
  palette?: false;
  /** true: it opens something elsewhere (a dialog, the file picker, a panel) rather than acting
      in place; the palette marks it. */
  opens?: true;
  /** What it does, in a few words for the palette's action line ("Turns Loop Playback off"). A
      getter, read when shown: it may follow the command's state and the language. Without it the
      palette says "Runs {command}". */
  readonly does?: Text<"description">;
  /** Other words people look for it by ("render"): the palette finds it by them too, below
      a name that matches as well. */
  keywords?: readonly string[];
  /** The value kind it asks for (`requestValue`), when it asks for one: the palette then asks in
      place. Whether it can run also follows the kind (`setAskCheck`): a project value whose home
      panel is off screen can't be asked for, so the command is dimmed with the reason and its key
      does nothing, as with `needsPanel`. */
  asks?: string;
  /** The name of the extension that registered it (`registerExtensionCommand`); built-ins have
      none. */
  source?: string;
  /** An on/off state: the menu item and the palette entry show a check while it returns true
      ("Full Screen"). Read when shown, and again while the palette is open whenever the store, a
      setting or the panels on screen change; state kept anywhere else calls
      `commandStatesChanged` when it changes. */
  checked?: () => boolean;
  /**
   * The app windows it runs in (ADR 0016): `"any"` (the default: it acts on the project, the
   * playback or the app, whichever window it is run from), `"main"` (it acts on the main window's
   * own parts: the dock's layout and panels, focus mode), or the window kinds it means something
   * in (`"main"` names the main window there too). In another window a `"main"` command is shown
   * dimmed with "Only in the main window" and its key does nothing; one with a list of kinds is
   * hidden there. `{ except: [...] }`: every window but those kinds' (it is hidden there: the
   * project's Undo is in every window but Settings, whose Ctrl+Z is its own). One shortcut may be
   * bound by several commands whose windows don't meet.
   */
  windows?: "any" | "main" | readonly string[] | { except: readonly string[] };
  /** Runs again while the key is held (key auto-repeat), e.g. stepping frames. Off by default. */
  repeat?: boolean;
  /**
   * Its key works while an overlay with `noShortcuts` (a draft's review) is open: it only plays,
   * moves the playhead or changes the view, and closes or replaces nothing. An allow list, since
   * nothing else says that a new or an extension's command changes neither project nor review.
   * "anywhere": in every window. "elsewhere": it acts on what the review covers, so in the review's
   * own window it does what the review gives for it (`setOverlayActs`), else nothing.
   */
  whileReviewing?: "anywhere" | "elsewhere";
  run: () => void | Promise<void>;
}

/**
 * A command's title as the kit takes it (a menu item, a button's name): Kinetic's commands set it
 * from `t()` of a menu key (the literal-text guard finds anything else), an extension's from its
 * own `api.t` (the host refuses any other text), so it is a reviewed name either way.
 */
export const commandName = (c: Pick<Command, "title">): UiText<"menu"> => c.title as UiText<"menu">;

/**
 * Keys the editor keeps for itself (undo, redo, split, delete). No command may bind them, except
 * the built-in commands named in `KEY_OWNERS`: Ctrl+Z is Undo's, Ctrl+Shift+Z and Ctrl+Y Redo's
 * (`app.undo`, `app.redo` in defaults.ts, registered before any extension starts: every window
 * but Settings; in the Settings window `settings.undo` and `settings.redo`, whose scopes never
 * meet theirs), S splits and Delete deletes the selected clips (`clip.split`, `clip.delete`,
 * panels/timeline/commands.ts).
 */
export const RESERVED_SHORTCUTS = ["Ctrl+Z", "Ctrl+Shift+Z", "Ctrl+Y", "S", "Delete"] as const;
const RESERVED = new Set<string>(RESERVED_SHORTCUTS.map(canonicalShortcut));
const KEY_OWNERS = new Map<string, readonly string[]>(
  (
    [
      ["Ctrl+Z", ["app.undo", "settings.undo"]],
      ["Ctrl+Shift+Z", ["app.redo", "settings.redo"]],
      ["Ctrl+Y", ["app.redo", "settings.redo"]],
      ["S", ["clip.split"]],
      ["Delete", ["clip.delete"]],
    ] as const
  ).map(([k, ids]) => [canonicalShortcut(k), ids]),
);

/** Group order in the palette and the shortcut list. */
export const CATEGORY_ORDER: CommandCategory[] = [
  "File",
  "Edit",
  "Add",
  "View",
  "Playback",
  "Layout",
  "Window",
  "Settings",
  "Help",
];

/** Menu bar order: the app's own menu (Kinetic) first. Menus with no available command are left out. */
export const MENU_ORDER: CommandCategory[] = [
  "Settings",
  ...CATEGORY_ORDER.filter((c) => c !== "Settings"),
];

/** The menu bar's name of a category. Read when shown (the language loads after registration). */
export function menuName(category: CommandCategory): UiText<"menu"> {
  switch (category) {
    case "Settings":
      return t("menu.kinetic");
    case "File":
      return t("menu.file");
    case "Edit":
      return t("menu.edit");
    case "Add":
      return t("menu.add");
    case "View":
      return t("menu.view");
    case "Playback":
      return t("menu.playback");
    case "Layout":
      return t("menu.layout");
    case "Window":
      return t("menu.window");
    case "Help":
      return t("menu.help");
  }
}

/** A category's group name in the palette and the shortcut list: the menu's name, except the
    Kinetic menu's commands, which are the Settings group there. */
export function groupName(category: CommandCategory): UiText<"menu"> | UiText<"title"> {
  return category === "Settings" ? t("command.group.settings") : menuName(category);
}

const commands = new Map<string, Command>();
/** Each key's commands: one per window scope (their `windows` never meet, counting the kinds a
    yielding one gave the key away in). */
const byShortcut = new Map<string, Command[]>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const l of listeners) l();
}

/** The registration token of each command id: an old unregister never removes a newer one. */
const tokens = new Map<string, object>();
/** Commands whose keys give way to Kinetic's own (an extension's: `registerExtensionCommand`). */
const yielding = new WeakSet<Command>();

function keyOf(shortcut: string | undefined): string | undefined {
  return shortcut === undefined ? undefined : canonicalShortcut(shortcut);
}

/** Takes `c` off `key`. */
function unbindKey(key: string, c: Command): void {
  const left = (byShortcut.get(key) ?? []).filter((h) => h !== c);
  if (left.length > 0) byShortcut.set(key, left);
  else byShortcut.delete(key);
}

/** The window kinds a command runs in: only those (`only`), or all but those (`except`; "any" is
    all but none). */
type Scope = { only: readonly string[] } | { except: readonly string[] };

function scopeOf(c: Pick<Command, "windows">): Scope {
  const w = c.windows ?? "any";
  if (w === "any") return { except: [] };
  if (w === "main") return { only: [MAIN_WINDOW] };
  return "except" in w ? { except: w.except } : { only: w };
}

/** Whether a scope covers the kind `k`. */
const covers = (s: Scope, k: string): boolean =>
  "only" in s ? s.only.includes(k) : !s.except.includes(k);

/**
 * The window kinds where a yielding command gave one of its keys to a built-in that runs only
 * there (review F6): per command, per key. Outside them it keeps the key.
 */
const yieldedIn = new WeakMap<Command, Map<string, Set<string>>>();

/** The kinds `c` gave `key` away in. */
function givenAway(c: Command, key: string): ReadonlySet<string> {
  return yieldedIn.get(c)?.get(key) ?? new Set();
}

/** Whether `b` could run in a window where `a` still holds `key` (so the key can't be both's). */
function keyScopesMeet(a: Command, key: string, b: Command): boolean {
  const sa = scopeOf(a);
  const sb = scopeOf(b);
  const gone = givenAway(a, key);
  const aHolds = (k: string) => covers(sa, k) && !gone.has(k);
  if ("only" in sb) return sb.only.some(aHolds);
  if ("only" in sa) return sa.only.some((k) => aHolds(k) && covers(sb, k));
  // both run in all but a few kinds: there is always another kind both run in
  return true;
}

/** Whether `c` holds `key` in a window of kind `kind` (it has not given it away there). */
function holdsKeyIn(c: Command, key: string, windowKey: string): boolean {
  const gone = givenAway(c, key);
  if (gone.size === 0) return true;
  const kind = windowKey === MAIN_WINDOW ? MAIN_WINDOW : windowKindOf(windowKey);
  return kind === undefined || !gone.has(kind);
}

/** Whether `taker` takes all of `holder`'s `key` (else only the kinds `taker` runs in). */
function takesAll(holder: Command, key: string, taker: Command): boolean {
  const st = scopeOf(taker);
  const sh = scopeOf(holder);
  const gone = givenAway(holder, key);
  // a taker of all but some kinds takes it all: the few kinds it leaves can't be named as given
  // away (a holder's give-aways are a list of kinds)
  if ("except" in st) return true;
  if ("except" in sh) return false;
  return sh.only.every((k) => gone.has(k) || st.only.includes(k));
}

/** `holder` gives `key` to `taker` in `taker`'s window kinds only; it keeps it elsewhere. */
function yieldKeyIn(holder: Command, key: string, taker: Command): void {
  const scope = scopeOf(taker);
  if (!("only" in scope)) return; // takesAll: never here
  const kinds = scope.only;
  const byKey = yieldedIn.get(holder) ?? new Map<string, Set<string>>();
  yieldedIn.set(holder, byKey);
  byKey.set(key, new Set([...(byKey.get(key) ?? []), ...kinds]));
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg: "an extension's shortcut was taken by a built-in command in some windows",
      data: { command: holder.id, shortcut: key, windows: kinds },
    },
  });
}

/** Whether `c` runs in the window `windowKey` (its kind is one of `c.windows`). */
export function runsInWindow(c: Pick<Command, "windows">, windowKey: string): boolean {
  const scope = scopeOf(c);
  const kind = windowKey === MAIN_WINDOW ? MAIN_WINDOW : windowKindOf(windowKey);
  // a bare window (the clean preview) runs only what names its kind: it draws nothing the app's
  // own commands open (review F1)
  if ("except" in scope)
    return drawsUi(windowKey) && (kind === undefined || !scope.except.includes(kind));
  return kind !== undefined && scope.only.includes(kind);
}

/** `holder` without `key`: its copy takes its place, with the shortcut gone from what it shows. */
function takeKey(holder: Command, key: string): void {
  const { shortcut, altShortcuts, ...rest } = holder;
  const copy: Command = {
    ...rest,
    ...(shortcut !== undefined && keyOf(shortcut) !== key ? { shortcut } : {}),
    ...(altShortcuts
      ? { altShortcuts: altShortcuts.filter((k) => canonicalShortcut(k) !== key) }
      : {}),
  };
  yielding.add(copy);
  const gone = yieldedIn.get(holder);
  if (gone) yieldedIn.set(copy, gone);
  commands.set(holder.id, copy);
  for (const [k, list] of byShortcut)
    byShortcut.set(
      k,
      list.map((c) => (c === holder ? copy : c)),
    );
  unbindKey(key, copy);
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg: "an extension's shortcut was taken by a built-in command",
      data: { command: holder.id, shortcut: key },
    },
  });
}

/** Registers a command; returns a function that removes it again. A shortcut that is reserved or
    already bound throws. */
export function registerCommand(c: Command): () => void {
  return register(c, false);
}

/**
 * An extension's command (the extension API): as `registerCommand`, but its keys give way to
 * Kinetic's own. A built-in command registered later with the same key takes it (the Dock's
 * commands register when it mounts, after the extensions start), so an extension can never stop
 * the shell from starting; its command still runs from the menus and the palette.
 */
export function registerExtensionCommand(c: Command): () => void {
  return register(c, true);
}

/** Panel-bound and asking commands registered now; while there are any, an on-screen change is a
    change (an ask's availability follows its home panel, `setAskCheck`). */
let panelBound = 0;
let offScreen: (() => void) | null = null;
function bindPanel(c: Command): () => void {
  if (c.needsPanel === undefined && c.asks === undefined) return () => {};
  panelBound++;
  offScreen ??= subscribeOnScreen(changed);
  return () => {
    panelBound--;
    if (panelBound === 0) {
      offScreen?.();
      offScreen = null;
    }
  };
}

function register(c: Command, yields: boolean): () => void {
  const opts = { yields };
  if (commands.has(c.id)) throw new Error(`Command "${c.id}" is already registered`);
  if (c.panelShortcut && !c.needsPanel) throw new Error(`Panel shortcut "${c.id}" needs a panel`);
  const keys: string[] = [];
  const taken: { key: string; holder: Command; all: boolean }[] = [];
  for (const shortcut of [
    ...(c.shortcut !== undefined ? [c.shortcut] : []),
    ...(c.altShortcuts ?? []),
  ]) {
    const key = canonicalShortcut(shortcut);
    if (RESERVED.has(key) && !KEY_OWNERS.get(key)?.includes(c.id)) {
      throw new Error(`Shortcut "${shortcut}" is reserved and cannot be bound (command "${c.id}")`);
    }
    if (keys.includes(key))
      throw new Error(`Shortcut "${shortcut}" for "${c.id}" is already bound to "${c.id}"`);
    for (const holder of byShortcut.get(key) ?? []) {
      if (!keyScopesMeet(holder, key, c)) continue;
      // Only built-ins may share a key this way. Extensions still yield to built-ins.
      if (!yields && !yielding.has(holder) && shortcutPanel(holder) !== shortcutPanel(c)) continue;
      if (!(!opts.yields && yielding.has(holder)))
        throw new Error(`Shortcut "${shortcut}" for "${c.id}" is already bound to "${holder.id}"`);
      // a built-in takes the key only where it runs (review F6)
      taken.push({ key, holder, all: takesAll(holder, key, c) });
    }
    keys.push(key);
  }
  for (const { key, holder, all } of taken) {
    const now = commands.get(holder.id) ?? holder;
    if (all) takeKey(now, key);
    else yieldKeyIn(now, key, c);
  }
  const token = {};
  tokens.set(c.id, token);
  commands.set(c.id, c);
  if (opts.yields) yielding.add(c);
  for (const key of keys) byShortcut.set(key, [...(byShortcut.get(key) ?? []), c]);
  const unbind = bindPanel(c);
  const unbindProject = bindProject(c);
  changed();
  return () => {
    if (tokens.get(c.id) !== token) return;
    unbind();
    unbindProject();
    const current = commands.get(c.id);
    tokens.delete(c.id);
    commands.delete(c.id);
    for (const key of [...byShortcut.keys()]) {
      if (current) unbindKey(key, current);
      unbindKey(key, c);
    }
    changed();
  };
}

export function getCommands(): Command[] {
  return [...commands.values()];
}

/** One menu-bar menu's commands, in registration order: palette-only ones (`menu: false`) and
    those that don't apply on this machine (`requires`) left out. */
export function menuCommands(category: CommandCategory): Command[] {
  return getCommands().filter((c) => c.category === category && c.menu !== false && appliesHere(c));
}

/** Whether a command applies on this machine (`requires`, ADR 0012); fixed for the run. */
function appliesHere(c: Command): boolean {
  return applies(c.requires);
}

/** Whether a project is open: the one fact `needsProject` follows. */
const projectOpen = (): boolean => useStore.getState().project !== null;

/** Whether `c` can't run only because no project is open (`needsProject`, none open). */
export function waitsForProject(c: Command): boolean {
  return c.needsProject === true && !projectOpen();
}

/** Commands with `needsProject` registered now; while there are any, opening or closing a project
    is a change (the menus and the palette read availability again). */
let projectBound = 0;
let offProject: (() => void) | null = null;
function bindProject(c: Command): () => void {
  if (c.needsProject !== true) return () => {};
  projectBound++;
  offProject ??= useStore.subscribe((now, before) => {
    if ((now.project === null) !== (before.project === null)) changed();
  });
  return () => {
    projectBound--;
    if (projectBound === 0) {
      offProject?.();
      offProject = null;
    }
  };
}

/**
 * Whether the value a command `asks` for can be asked for now: true, or false (it can't), or why
 * it can't as a reason the palette shows ("Needs the Preview panel on screen"). Value homes
 * (`apps/desktop/src/ui/values/`) install it when they load; this module imports nothing from
 * there. Until then every ask passes.
 */
export type AskCheck = (kindId: string) => Text<"description"> | boolean;
let askCheck: AskCheck = () => true;
/** Sets the ask check; the returned function puts the previous one back. */
export function setAskCheck(check: AskCheck): () => void {
  const prev = askCheck;
  askCheck = check;
  changed();
  return () => {
    if (askCheck !== check) return;
    askCheck = prev;
    changed();
  };
}
/** The ask check's answer for `c` (true when it asks for nothing); a check that throws is false
    (reported once). */
function askAnswer(c: Command): Text<"description"> | boolean {
  if (c.asks === undefined) return true;
  try {
    return askCheck(c.asks);
  } catch (e) {
    reportListener(askCheck, `ask check of command "${c.id}"`, e);
    return false;
  }
}

/**
 * Whether a command can run right now: it applies on this machine (`requires`), a project is open
 * if it `needsProject`, its `needsPanel` panel (if any) on screen, the value it
 * `asks` for (if any) askable now (`setAskCheck`), and no `when`, or a `when` that returns true.
 * A `when` that throws or returns anything but a boolean counts as false (reported once to the
 * diagnostics log), so one broken command never breaks the menus, the palette or the keys. Every
 * reader of `when` goes through here (or `whenPasses`). And it runs in the window `windowKey`
 * (`windows`; the current window unless named).
 */
export function isAvailable(c: Command, windowKey: string = currentWindowKey()): boolean {
  if (!appliesHere(c)) return false;
  if (!runsInWindow(c, windowKey)) return false;
  if (c.needsProject === true && !projectOpen()) return false;
  if (c.needsPanel !== undefined && !isOnScreen(c.needsPanel)) return false;
  if (c.unavailable?.() !== undefined) return false;
  if (askAnswer(c) !== true) return false;
  return whenPasses(c);
}

/** Whether a command's `when` passes (none passes; one that throws or answers junk does not). */
function whenPasses(c: Command): boolean {
  const when = c.when;
  if (when === undefined) return true;
  try {
    const v: unknown = when();
    if (typeof v === "boolean") return v;
    reportListener(when, `when of command "${c.id}" (not true or false)`, v);
  } catch (e) {
    reportListener(when, `when of command "${c.id}"`, e);
  }
  return false;
}

/**
 * The reason a command can't run while `panelId` is off screen: "Needs the Code panel on screen".
 * Undefined for a panel that isn't registered (its extension stopped): it has no name to give,
 * so the command is hidden. Shared by `needsPanel` and the ask check of a project value.
 */
export function needsPanelReason(panelId: string): Text<"description"> | undefined {
  const panel = getPanel(panelId);
  if (!panel) return undefined;
  return t("palette.unavailable.panel", { panel: panelName(panel.title) });
}

/**
 * Why a command that means something now can't run, when that is worth showing: one that needs
 * a project while none is open ("Open a project first"), a panel-bound command whose panel is off
 * screen, or one that asks for a project value whose home panel is ("Needs the Code panel on
 * screen"), while its `when` passes. Undefined when it can run, or when it has no meaning now (it
 * doesn't apply on this machine, its `when` fails, or its panel isn't registered: hidden).
 */
export function unavailableReason(
  c: Command,
  windowKey: string = currentWindowKey(),
): Text<"description"> | undefined {
  return stateOf(c, windowKey).reason;
}

/** Whether a command can run and, when it can't, the reason worth showing. `when` runs once. */
function stateOf(c: Command, windowKey: string): { runs: boolean; reason?: Text<"description"> } {
  // `when` once: it may be costly, and a second answer could differ from the first
  if (!appliesHere(c) || !whenPasses(c)) return { runs: false };
  if (!runsInWindow(c, windowKey))
    return c.windows === "main"
      ? { runs: false, reason: t("palette.unavailable.mainWindow") }
      : { runs: false };
  if (c.needsProject === true && !projectOpen())
    return { runs: false, reason: t("palette.unavailable.project") };
  if (c.needsPanel !== undefined && !isOnScreen(c.needsPanel)) {
    const reason = needsPanelReason(c.needsPanel);
    return reason === undefined ? { runs: false } : { runs: false, reason };
  }
  const now = c.unavailable?.();
  if (now !== undefined) return { runs: false, reason: now };
  const ask = askAnswer(c);
  if (ask === true) return { runs: true };
  return typeof ask === "string" ? { runs: false, reason: ask } : { runs: false };
}

const stateListeners = new Set<() => void>();
/**
 * A command's state outside the store, the settings and the panels changed (the window's full
 * screen, Focus Mode): whoever shows checks reads them again. A `checked` that reads only the
 * store, a setting or what is on screen needs no call; those are watched already
 * (`ui/palette/live.ts`).
 */
export function commandStatesChanged(): void {
  notifyAll(stateListeners, "command state listener");
}
/** Subscribes to `commandStatesChanged`. */
export function subscribeCommandStates(l: () => void): () => void {
  stateListeners.add(l);
  return () => stateListeners.delete(l);
}

/**
 * Whether a command is shown now: it can run, or it can't but says why (`unavailableReason`).
 * The palette lists these (dimmed when they can't run) and a menu-bar menu shows while it has one.
 */
export function isShown(c: Command, windowKey: string = currentWindowKey()): boolean {
  const state = stateOf(c, windowKey);
  return state.runs || state.reason !== undefined;
}

/** Commands that can run right now in the current window (`isAvailable`). */
/**
 * The keys `c` shows in the window `windowKey` (review M1): its shortcut and other keys, less any
 * it gave a built-in there (`yieldedIn`). Every keycap reads through this: the palette's rows, the
 * menus, the shortcut list and the controls that show their command's key.
 */
export function shortcutIn(
  c: Pick<Command, "shortcut" | "altShortcuts"> & Partial<Command>,
  windowKey: string = currentWindowKey(),
): { shortcut?: string; altShortcuts?: readonly string[] } {
  const held = (k: string) => holdsKeyIn(c as Command, canonicalShortcut(k), windowKey);
  const alt = c.altShortcuts?.filter(held);
  return {
    ...(c.shortcut !== undefined && held(c.shortcut) ? { shortcut: c.shortcut } : {}),
    ...(alt !== undefined && alt.length > 0 ? { altShortcuts: alt } : {}),
  };
}

export function availableCommands(): Command[] {
  return getCommands().filter((c) => isAvailable(c));
}

let reportError: (command: Command, error: unknown) => void = (c, e) => {
  console.error(`Command "${c.id}" failed`, e);
};

/** Sets who hears about failing commands; the returned function restores the previous one. */
export function setCommandErrorReporter(r: (command: Command, error: unknown) => void): () => void {
  const prev = reportError;
  reportError = r;
  return () => {
    reportError = prev;
  };
}

/** Where the command running now was run from, during the synchronous part of its `run`. */
let via: "palette" | undefined;
/**
 * "palette" while a command run from the palette (`runCommand(id, { via: "palette" })`) is in the
 * synchronous part of its `run`, else undefined: after its first `await` it is no longer the
 * palette's run. A command it runs in that part inherits it. `requestValue` reads it: a value
 * asked for from the palette is asked in the palette.
 */
export function runVia(): "palette" | undefined {
  return via;
}

/** Who runs a command when it isn't the user: an agent (`agent:<name>`, the MCP server's runs)
    or an extension on its own (`extension:<owner>`). */
export type CommandRunBy = `agent:${string}` | `extension:${string}`;

/** Who runs the command running now, when it isn't the user, during the synchronous part of its
    `run`. */
let by: CommandRunBy | undefined;
/**
 * Who runs the command running now when it isn't the user (`runCommand(id, { by })`), in the
 * synchronous part of its `run`, else undefined (the user: the palette, a menu, a shortcut, a
 * button). A command it runs in that part inherits it. An extension's command reads it so an
 * agent's or another extension's run never puts its edits on the user's track
 * (`extension-host/user-action.ts`).
 */
export function runBy(): CommandRunBy | undefined {
  return by;
}

/**
 * The window a run of `c` is checked in (review H1). A key press or a palette row names its own
 * window (`runInWindow`): a main-window command there does nothing. Any other run (an extension,
 * a button, an agent) is the app's: a main-window command is checked against main, anything else
 * where the app's UI shows now (a bare window counts as main).
 */
function runWindowOf(c: Command): string {
  const at = runningInWindow();
  if (at !== undefined) return at;
  return c.windows === "main" ? MAIN_WINDOW : uiWindowKey();
}

/**
 * Runs a command. An unknown id rejects (the caller asked for something that does not exist);
 * a command that throws or rejects is reported and this still resolves. `via: "palette"`: the
 * palette ran it (`runVia`). `by`: an agent or an extension runs it, not the user (`runBy`);
 * every run an agent asks for must pass it.
 */
export async function runCommand(
  id: string,
  opts?: { via?: "palette"; by?: CommandRunBy },
): Promise<void> {
  const c = commands.get(id);
  if (!c) throw new Error(`No command "${id}"`);
  if (!isAvailable(c, runWindowOf(c))) return;
  // a failure is said where the command ran, however late it comes (review I7)
  const back = carryWindow();
  const report = (e: unknown) => {
    try {
      back(() => reportError(c, e));
    } catch {
      // a broken reporter must not turn a reported failure into an unhandled one
    }
  };
  let ran: void | Promise<void>;
  const prev = via;
  const prevBy = by;
  via = opts?.via ?? prev;
  by = opts?.by ?? prevBy;
  try {
    ran = c.run();
  } catch (e) {
    return report(e);
  } finally {
    via = prev;
    by = prevBy;
  }
  try {
    await ran;
  } catch (e) {
    report(e);
  }
}

/** Subscribes to registrations (for React's useSyncExternalStore); `getVersion` is the snapshot. */
export function subscribeCommands(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getCommandsVersion(): number {
  return version;
}

function shortcutPanel(c: Command): string | undefined {
  return c.panelShortcut ? c.needsPanel : undefined;
}

/** The command a key press runs in the window `windowKey` (the current one unless named). */
export function matchShortcut(
  e: KeyboardEvent,
  windowKey: string = currentWindowKey(),
): Command | undefined {
  const s = eventToShortcut(e);
  if (s === undefined) return undefined;
  const bindings = byShortcut.get(s);
  if (!bindings) return undefined;
  let global: Command | undefined;
  for (const c of bindings) {
    if (!runsInWindow(c, windowKey) || !holdsKeyIn(c, s, windowKey)) continue;
    if (!c.panelShortcut) {
      global = c;
      continue;
    }
    // The tab strip owns its own navigation. Only focus within the panel body counts.
    // A pointer press can leave a transport button focused after returning
    // to the lanes. It no longer owns the panel's keyboard shortcuts.
    if (isControl(e.target) && !focusedByKeyboard(e.target)) continue;
    const target = e.target as Element | null;
    if (typeof c.panelShortcut === "string" && !target?.closest?.(c.panelShortcut)) continue;
    const body = target?.closest?.<HTMLElement>("[data-panel-body]");
    if (body?.dataset?.panelBody === c.needsPanel) return isAvailable(c, windowKey) ? c : undefined;
  }
  // what an overlay does itself needs neither the command's panel nor something to play there
  return global && (overlayAct(windowKey, global.id) || isAvailable(global, windowKey))
    ? global
    : undefined;
}

/** Whether `e`'s shortcut is bound in some window's scope but not in `windowKey`'s. */
function boundElsewhere(e: KeyboardEvent, windowKey: string): boolean {
  const s = eventToShortcut(e);
  const all = s === undefined ? undefined : byShortcut.get(s);
  return (
    s !== undefined &&
    all !== undefined &&
    all.length > 0 &&
    !all.some((h) => runsInWindow(h, windowKey) && holdsKeyIn(h, s, windowKey))
  );
}

type Target = {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  getAttribute?: (n: string) => string | null;
  closest?: (s: string) => unknown;
  scrollHeight?: number;
  clientHeight?: number;
  ownerDocument?: { defaultView: Pick<Window, "getComputedStyle"> | null } | null;
} | null;

/** Input types the user types into: Space and Enter (and every other key but Esc) are typing.
    Date and time fields count (digits, and arrows that step a part). */
const TEXT_TYPES = new Set([
  "",
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
]);

function inputType(el: NonNullable<Target>): string {
  const t = el.type ?? (typeof el.getAttribute === "function" ? el.getAttribute("type") : null);
  // An input's `type` property is already lower case (the DOM normalises it).
  return t ?? "";
}

/** A field the user types into: text inputs, text areas, editable content. Shared with the layout
    module (a show from code must not pull the keyboard out of a field). */
export function isTextEntry(t: unknown): boolean {
  const el = t as Target;
  if (!el) return false;
  if (el.tagName === "TEXTAREA" || el.isContentEditable === true) return true;
  return el.tagName === "INPUT" && TEXT_TYPES.has(inputType(el));
}

/** Roles whose control does something with Space or Enter (presses, checks, opens, selects). */
const CONTROL_ROLES = new Set([
  "button",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "switch",
  "checkbox",
  "radio",
  "link",
  "tab",
  "combobox",
]);
/** Native inputs that Space presses or checks (a range does nothing with Space). */
const PRESSED_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "color", "file"]);

/**
 * A control that uses Space or Enter itself: a button, link, select, checkbox, switch, menu item,
 * tab, combobox... Not a slider (the scrub bar) or a scroll region (the Output log): Space means
 * nothing to them, so it keeps playing and pausing there.
 */
function isControl(t: unknown): boolean {
  const el = t as Target;
  if (!el) return false;
  if (["BUTTON", "A", "SELECT", "SUMMARY"].includes(el.tagName ?? "")) return true;
  if (el.tagName === "INPUT" && PRESSED_INPUTS.has(inputType(el))) return true;
  const role = typeof el.getAttribute === "function" ? el.getAttribute("role") : null;
  return role != null && CONTROL_ROLES.has(role);
}

/** Keys a focused native range or select moves itself with (a scroll region: `SCROLL_KEYS`). */
const NAV_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);
/** The keys a vertical scroll region (the Output log, a list) scrolls itself with. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
function ownsNavKeys(t: unknown, key: string): boolean {
  const el = t as Target;
  if (!el) return false;
  if (el.tagName === "SELECT" || (el.tagName === "INPUT" && inputType(el) === "range")) return true;
  return SCROLL_KEYS.has(key) && scrollsVertically(el);
}

/**
 * Whether a focused element is a vertical scroll region: a log (`role="log"`), or a box that
 * scrolls on y and holds more than it shows. Its own keys scroll it (WCAG 2.1.1), as Chromium
 * makes such a box keyboard-focusable; a focused control inside one (a clip in the Timeline's
 * lanes) is not the region, so its shortcuts stay. Left and Right stay frame steps everywhere.
 */
function scrollsVertically(el: NonNullable<Target>): boolean {
  if (typeof el.getAttribute === "function" && el.getAttribute("role") === "log") return true;
  if (!(el.scrollHeight !== undefined && el.clientHeight !== undefined)) return false;
  if (el.scrollHeight <= el.clientHeight) return false;
  // the element's own window (a pop-out's element is styled there, ADR 0016)
  const view = el.ownerDocument?.defaultView;
  if (!view) return false;
  const y = view.getComputedStyle(el as unknown as Element).overflowY;
  return y === "auto" || y === "scroll";
}

/** A select picks an option from a typed letter (type-ahead), so plain printable keys are its own. */
function ownsTypeAhead(t: unknown, e: KeyboardEvent): boolean {
  const el = t as Target;
  return (
    el?.tagName === "SELECT" &&
    e.key.length === 1 &&
    e.key !== " " &&
    !(e.ctrlKey || e.metaKey || e.altKey)
  );
}

function insideDialog(t: unknown): boolean {
  const el = t as Target;
  return typeof el?.closest === "function" && el.closest("dialog") != null;
}

/** A Ctrl shortcut a lending field (the code editor) didn't use itself: the app's, except the
    editing keys, which stay the field's (`LENDS_SHORTCUTS`). */
function lent(e: KeyboardEvent): boolean {
  const el = e.target as Target;
  if (!(e.ctrlKey || e.metaKey) || el?.getAttribute?.(LENDS_SHORTCUTS) == null) return false;
  const s = eventToShortcut(e);
  return s !== undefined && !KEPT.has(s);
}
const KEPT = new Set(KEPT_BY_FIELD.map(canonicalShortcut));

/**
 * Runs shortcuts from key presses on `target`.
 * - Space and Enter go to a focused control only when the keyboard put the focus there and the
 *   control uses them (`isControl`, `focusedByKeyboard`); after a mouse click, Space plays.
 * - Keys typed into a text field (or a date or time field) are left alone (except Esc, and the
 *   Ctrl shortcuts a lending field such as the code editor didn't use: `LENDS_SHORTCUTS`); a focused
 *   native range or select keeps its arrows and paging keys, a focused vertical scroll region
 *   (the Output log, a list) its Up, Down, Home, End and paging keys, and a select its
 *   type-ahead letters.
 * - A focused menu owns its keys. Only the menu, its fields and its menu bar can act on them.
 * - Inside an open dialog only Ctrl shortcuts and Esc still work; while an overlay with
 *   `noShortcuts` is open, only those marked as safe run (`whileReviewing`), in its dialog too,
 *   and Esc in the other windows.
 * - A held key repeats only commands with `repeat`.
 * - Nothing runs while an IME composition is open: its keys are the composition's.
 * - It is the window `windowKey`'s: a key runs what that window's scope binds (`windows`), and the
 *   command runs with that window current (`runInWindow`), so what it opens opens there.
 */
export function installKeyHandler(target: Window, windowKey: string): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (isCompositionKey(e)) return;
    // an open question is app-modal: no shortcut runs behind it (look/kit/close-guard.ts)
    if (modalOpen()) return;
    const plain = !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey);
    if (e.key !== "Escape") {
      if (isTextEntry(e.target) && !lent(e)) return;
      if (plain && (e.key === " " || e.key === "Enter")) {
        // The control presses itself; running a shortcut as well would act twice.
        if (isControl(e.target) && focusedByKeyboard(e.target)) return;
      } else if (NAV_KEYS.has(e.key) && ownsNavKeys(e.target, e.key)) return;
      else if (ownsTypeAhead(e.target, e)) return;
    }
    const c = matchShortcut(e, windowKey);
    const act = c?.whileReviewing && overlayAct(windowKey, c.id);
    const inReview = shortcutsOff(windowKey);
    const safe = act || c?.whileReviewing === "anywhere" || (!inReview && c?.whileReviewing);
    if (insideDialog(e.target) && !(e.ctrlKey || e.metaKey) && e.key !== "Escape")
      if (!inReview || !safe) return;
    if (!c) {
      // bound, but only in other windows' scopes: nothing runs here, and the key keeps no
      // browser meaning either (Ctrl+R reloading a pop-out, Ctrl+P printing it: review F5). A
      // Mac's page has none: the menu bar gets the key there (Cmd+W closes the window)
      if (boundElsewhere(e, windowKey) && machineFacts().os !== "mac") e.preventDefault();
      return;
    }
    // Menu and MenuBar have already handled navigation, removals and typing.
    // An unused Delete or arrow must not act on the project behind them.
    // Preserve native button activation even after pointer focus.
    // Layout shortcuts intentionally close a chooser whose measured boxes have changed.
    const changesLayout = c.category === "Layout" && (e.ctrlKey || e.metaKey);
    if (insideMenu(e.target) && !changesLayout) {
      if (!(plain && (e.key === "Enter" || e.key === " "))) e.preventDefault();
      return;
    }
    // the dialog closes itself on Escape: held here, it would stay open
    if (e.key === "Escape" && inReview) return;
    e.preventDefault();
    if (shortcutsOff() && !safe && !(plain && e.key === "Escape")) return;
    if (e.repeat && !c.repeat) return;
    if (act) return act();
    runInWindow(windowKey, () => void runCommand(c.id).catch(() => {}));
  };
  target.addEventListener("keydown", onKey);
  return () => target.removeEventListener("keydown", onKey);
}

/** A letter or digit (an apostrophe too: "Don't" is one word). */
const IN_WORD = /[\p{L}\p{N}'’]/u;

/** How many of `q`'s letters follow each other from the start of `word`. */
function sharedStart(q: string, word: string): number {
  let n = 0;
  while (n < q.length && q[n] === word[n]) n++;
  return n;
}

/** `q` as the starts of some of `words`, in order ("gtf", "fullscreen"): the fewest it takes, or
    null. */
function wordStarts(q: string, words: readonly string[]): number | null {
  // fewest[n]: how many of the words so far make q's first n letters
  const fewest = [0, ...Array<number>(q.length).fill(Infinity)];
  // from the end, so a word is used once
  for (const word of words)
    for (let from = q.length - 1; from >= 0; from--) {
      const taken = (fewest[from] ?? Infinity) + 1;
      if (taken === Infinity) continue;
      for (let n = sharedStart(q.slice(from), word); n > 0; n--)
        fewest[from + n] = Math.min(fewest[from + n] ?? Infinity, taken);
    }
  const all = fewest[q.length] ?? Infinity;
  return all === Infinity ? null : all;
}

/** `q` in one word with small gaps ("tmln", "keybord"): the letters skipped, or null. It starts
    with the word's first letter, has three letters or more and skips at most two in a row. */
function smallGaps(q: string, word: string): number | null {
  if (q.length < 3 || q[0] !== word[0]) return null;
  let prev = 0;
  for (const ch of q.slice(1)) {
    const i = word.indexOf(ch, prev + 1);
    if (i < 0 || i - prev > 3) return null;
    prev = i;
  }
  return prev + 1 - q.length;
}

/** One typed word, or the whole query, against a title (both lower case); see `fuzzyScore`. */
function pieceScore(q: string, t: string): number | null {
  const starts = (i: number) => !IN_WORD.test(t[i - 1] ?? "") || !IN_WORD.test(q[0] ?? "");
  let at = t.indexOf(q);
  if (at >= 0) {
    // the first place at a word's start, else the first place
    for (let i = at; i >= 0; i = t.indexOf(q, i + 1))
      if (starts(i)) {
        at = i;
        break;
      }
    const whole = starts(at) && !IN_WORD.test(t[at + q.length] ?? "");
    return 1000 - at + (starts(at) ? 100 : 0) + (whole ? 10 : 0) - t.length;
  }
  const words = t.match(/[\p{L}\p{N}'’]+/gu) ?? [];
  const taken = wordStarts(q, words);
  if (taken !== null) return 500 + (words[0]?.[0] === q[0] ? 50 : 0) - 10 * taken - t.length;
  const gaps = words.map((w) => smallGaps(q, w)).filter((g) => g !== null);
  return gaps.length > 0 ? 300 - 10 * Math.min(...gaps) - t.length : null;
}

/** `pieceScore`, else that of a plural ("updates") without its s, below every match as typed. A
    word has to end there: "tabs" finds "Tab Position", not "Move to Track Above". */
function wordScore(q: string, t: string): number | null {
  const typed = pieceScore(q, t);
  if (typed !== null || !/^.{2,}[^s]s$/.test(q)) return typed;
  const one = q.slice(0, -1);
  const ends = t
    .split(one)
    .slice(1)
    .some((after) => !IN_WORD.test(after[0] ?? ""));
  const s = ends ? pieceScore(one, t) : null;
  return s === null ? null : s - 1000;
}

/**
 * Fuzzy score of `query` against `text`: null when it doesn't match, higher is better. Best first:
 * the query as typed (a word's start before its middle, a whole word before a part), then word
 * starts and initials ("gtf"), then one word with small gaps ("tmln"). Several words match each
 * on its own, in any order, below the same words as typed. A plural that doesn't match is tried
 * without its s. Letters merely scattered through the text are no match (#684).
 */
export function fuzzyScore(query: string, text: string): number | null {
  const typed = query.toLowerCase().trim().split(/\s+/);
  const t = text.toLowerCase();
  if (typed[0] === "") return 0;
  const whole = wordScore(typed.join(" "), t);
  if (whole !== null || typed.length === 1) return whole;
  let sum = 0;
  for (const word of typed) {
    const s = wordScore(word, t);
    if (s === null) return null;
    sum += s;
  }
  return sum / typed.length - 200;
}

/** Available commands matching `query`, best first. No query lists them in menu order. */
export function searchCommands(query: string): Command[] {
  const scored: { c: Command; s: number }[] = [];
  for (const c of availableCommands()) {
    const s = fuzzyScore(query, c.title);
    if (s !== null) scored.push({ c, s });
  }
  const cat = (c: Command) => CATEGORY_ORDER.indexOf(c.category);
  scored.sort((a, b) =>
    query.trim() === ""
      ? cat(a.c) - cat(b.c) || a.c.title.localeCompare(b.c.title)
      : b.s - a.s || a.c.title.localeCompare(b.c.title),
  );
  return scored.map((x) => x.c);
}

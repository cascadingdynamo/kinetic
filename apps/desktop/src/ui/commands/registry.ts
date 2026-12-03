/**
 * The command registry: every action in the app is a named command. Shortcuts, menus, the
 * palette (Ctrl+K) and later the AI all run commands from here, so one action has one name,
 * one shortcut and one implementation.
 */
import { canonicalShortcut, eventToShortcut } from "./keys.js";

export type CommandCategory = "File" | "View" | "Window" | "Playback" | "Help" | "Layout";

export interface Command {
  id: string;
  title: string;
  category: CommandCategory;
  /** Like "Ctrl+K", "Shift+ArrowLeft" or "Space". */
  shortcut?: string;
  /** When it returns false the command is hidden from the palette and its shortcut does nothing. */
  when?: () => boolean;
  /** false: a palette command only (Ctrl+K), in no menu-bar menu (e.g. the safe-zone choices,
      whose one menu is the Preview toolbar's chooser). */
  menu?: false;
  /** Runs again while the key is held (key auto-repeat), e.g. stepping frames. Off by default. */
  repeat?: boolean;
  run: () => void | Promise<void>;
}

/** Keys the editor keeps for itself (undo, redo, split, delete). No command may bind them. */
export const RESERVED_SHORTCUTS = ["Ctrl+Z", "Ctrl+Shift+Z", "S", "Delete"] as const;
const RESERVED = new Set<string>(RESERVED_SHORTCUTS.map(canonicalShortcut));

/** Menu order; categories with no available command are left out of the menu bar. */
export const CATEGORY_ORDER: CommandCategory[] = [
  "File",
  "View",
  "Playback",
  "Layout",
  "Window",
  "Help",
];

const commands = new Map<string, Command>();
const byShortcut = new Map<string, Command>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const l of listeners) l();
}

/** Registers a command; returns a function that removes it again. */
export function registerCommand(c: Command): () => void {
  if (commands.has(c.id)) throw new Error(`Command "${c.id}" is already registered`);
  let key: string | undefined;
  if (c.shortcut !== undefined) {
    key = canonicalShortcut(c.shortcut);
    if (RESERVED.has(key)) {
      throw new Error(
        `Shortcut "${c.shortcut}" is reserved and cannot be bound (command "${c.id}")`,
      );
    }
    const holder = byShortcut.get(key);
    if (holder) {
      throw new Error(`Shortcut "${c.shortcut}" for "${c.id}" is already bound to "${holder.id}"`);
    }
  }
  commands.set(c.id, c);
  if (key !== undefined) byShortcut.set(key, c);
  changed();
  return () => {
    if (commands.get(c.id) !== c) return;
    commands.delete(c.id);
    if (key !== undefined && byShortcut.get(key) === c) byShortcut.delete(key);
    changed();
  };
}

export function getCommands(): Command[] {
  return [...commands.values()];
}

/** One menu-bar menu's commands, in registration order: palette-only ones (`menu: false`) left out. */
export function menuCommands(category: CommandCategory): Command[] {
  return getCommands().filter((c) => c.category === category && c.menu !== false);
}

/** Commands that can run right now (`when` allows them). */
export function availableCommands(): Command[] {
  return getCommands().filter((c) => c.when?.() !== false);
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

/**
 * Runs a command. An unknown id rejects (the caller asked for something that does not exist);
 * a command that throws or rejects is reported and this still resolves.
 */
export async function runCommand(id: string): Promise<void> {
  const c = commands.get(id);
  if (!c) throw new Error(`No command "${id}"`);
  if (c.when?.() === false) return;
  try {
    await c.run();
  } catch (e) {
    try {
      reportError(c, e);
    } catch {
      // a broken reporter must not turn a reported failure into an unhandled one
    }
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

export function matchShortcut(e: KeyboardEvent): Command | undefined {
  const s = eventToShortcut(e);
  const c = s === undefined ? undefined : byShortcut.get(s);
  return c && c.when?.() !== false ? c : undefined;
}

function isTyping(t: unknown): boolean {
  const el = t as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable === true;
}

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
]);

/**
 * A focused control that Space or Enter presses itself (a button, link, menu item, ...). Not a
 * dock tab: clicking a tab focuses it, and Space must still play afterwards.
 */
function isControl(t: unknown): boolean {
  const el = t as { tagName?: string; getAttribute?: (n: string) => string | null } | null;
  if (!el) return false;
  if (["BUTTON", "A", "SELECT", "SUMMARY"].includes(el.tagName ?? "")) return true;
  const role = typeof el.getAttribute === "function" ? el.getAttribute("role") : null;
  return role != null && CONTROL_ROLES.has(role);
}

function insideDialog(t: unknown): boolean {
  const el = t as { closest?: (s: string) => unknown } | null;
  return typeof el?.closest === "function" && el.closest("dialog") != null;
}

/**
 * Runs shortcuts from key presses on `target`. Keys typed into a text field are left alone
 * (except Esc), and inside an open dialog only Ctrl shortcuts and Esc still work. Space and
 * Enter on a focused button go to the button. A held key repeats only commands with `repeat`.
 */
export function installKeyHandler(target: Window): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    // Space and Enter on a focused control press that control; running a shortcut as well would
    // act twice (or act on the wrong thing).
    const plain = !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey);
    if (plain && (e.key === " " || e.key === "Enter") && isControl(e.target)) return;
    if (e.key !== "Escape") {
      if (isTyping(e.target)) return;
      if (insideDialog(e.target) && !(e.ctrlKey || e.metaKey)) return;
    }
    const c = matchShortcut(e);
    if (!c) return;
    e.preventDefault();
    if (e.repeat && !c.repeat) return;
    void runCommand(c.id).catch(() => {});
  };
  target.addEventListener("keydown", onKey);
  return () => target.removeEventListener("keydown", onKey);
}

/**
 * Fuzzy score of `query` against `text`: null when the letters do not appear in order.
 * Higher is better: a run of letters beats scattered ones, and word starts count extra.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  const t = text.toLowerCase();
  if (q === "") return 0;
  const at = t.indexOf(q);
  if (at >= 0) return 1000 - at + (at === 0 || t[at - 1] === " " ? 100 : 0) - t.length;
  let score = 0;
  let from = 0;
  let prev = -2;
  for (const ch of q) {
    const i = t.indexOf(ch, from);
    if (i < 0) return null;
    score += i === prev + 1 ? 10 : 1;
    if (i === 0 || t[i - 1] === " ") score += 8;
    prev = i;
    from = i + 1;
  }
  return score - t.length / 100;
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

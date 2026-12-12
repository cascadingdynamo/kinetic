/**
 * Shortcut strings. A shortcut is written like "Ctrl+K", "Shift+ArrowLeft" or "Space". Two
 * spellings of the same keys ("shift+ctrl+z") compare equal through `canonicalShortcut`.
 */
import { keyName } from "../look/kit/key-names.js";

const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift"] as const;
const MODIFIER_ALIASES: Record<string, string> = {
  ctrl: "Ctrl",
  control: "Ctrl",
  cmd: "Ctrl",
  meta: "Ctrl",
  alt: "Alt",
  shift: "Shift",
};
const KEY_ALIASES: Record<string, string> = {
  " ": "Space",
  space: "Space",
  esc: "Escape",
  escape: "Escape",
  del: "Delete",
};

function normaliseKey(key: string): string {
  const alias = KEY_ALIASES[key.toLowerCase()];
  if (alias) return alias;
  return key.length === 1 ? key.toUpperCase() : key[0]?.toUpperCase() + key.slice(1);
}

/** A symbol typed with Shift ("?") is just that symbol; Shift is not part of its shortcut. */
function isShiftedSymbol(key: string): boolean {
  return key.length === 1 && key.toUpperCase() === key.toLowerCase() && key !== " ";
}

function build(mods: Set<string>, key: string): string {
  const parts = MODIFIER_ORDER.filter((m) => mods.has(m));
  return [...parts, key].join("+");
}

/** The one spelling used to compare shortcuts: "Ctrl+Alt+Shift+Key", key capitalised. */
export function canonicalShortcut(shortcut: string): string {
  // A trailing "+" is the plus key itself ("+", "Ctrl++").
  if (shortcut === "+") return "+";
  const parts = shortcut.endsWith("+")
    ? [...shortcut.slice(0, -2).split("+"), "+"]
    : shortcut.split("+");
  const key = parts.pop() ?? "";
  const mods = new Set<string>();
  for (const p of parts) {
    const m = MODIFIER_ALIASES[p.toLowerCase()];
    if (!m) throw new Error(`Unknown modifier "${p}" in shortcut "${shortcut}"`);
    mods.add(m);
  }
  const k = normaliseKey(key);
  if (mods.has("Shift") && isShiftedSymbol(k)) mods.delete("Shift");
  return build(mods, k);
}

/** An IME or dictation tool owns these keys, including Enter and Escape (#249).
 * Chromium can report the process key (229) before isComposing is set. */
export function isCompositionKey(e: KeyboardEvent): boolean {
  return e.isComposing || e.keyCode === 229;
}

/** The shortcut a key press makes, in canonical form. */
export function eventToShortcut(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState?: (key: string) => boolean;
}): string | undefined {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "Dead"].includes(e.key)) return undefined;
  const mods = new Set<string>();
  if (e.ctrlKey || e.metaKey) mods.add("Ctrl");
  if (e.altKey) mods.add("Alt");
  if (e.shiftKey) mods.add("Shift");
  const key = normaliseKey(e.key);
  if (isShiftedSymbol(key)) {
    mods.delete("Shift");
    // a symbol typed with AltGr ([ on a German or French keyboard) is just that symbol too;
    // Windows reports AltGr as Ctrl+Alt
    if (e.getModifierState?.("AltGraph") === true) {
      mods.delete("Ctrl");
      mods.delete("Alt");
    }
  }
  return build(mods, key);
}

/** How a shortcut reads in menus and tooltips: "Shift+←", "Ctrl+K", in the current language
    ("Strg+K" where the key caps say so). */
export function formatShortcut(shortcut: string): string {
  return canonicalShortcut(shortcut).split("+").map(keyName).join("+");
}

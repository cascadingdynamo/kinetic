/**
 * KeyCaps: a shortcut as key caps in four fixed slots, Ctrl, Alt, Shift and the key, always in
 * that order (`canonicalShortcut`) and always all four, empty when unused. So a list of rows
 * lines its caps up: every Shift sits under every Shift, and the gaps an unused modifier leaves
 * stay open, macOS style (owner, 2026-12-04). The modifiers are words (Ctrl, Alt, Shift: the
 * `key.*` strings, as menus and tooltips name them), not glyphs, so they read the same on every
 * system. Each cap is the kit's `Kbd` as a cap.
 *
 * Never truncated: each slot is at least its token wide (`--k-keycap-*-w`) and grows for a longer
 * word rather than cut it (a language's own "Shift"); in English every modifier and every key
 * name (Page Down the longest) fits its slot, so every row of a list lines up.
 *
 * `aria-hidden`: the caps are a picture of the shortcut. The row that shows them says it as
 * `aria-keyshortcuts` (`ariaKeyShortcuts(formatShortcut(shortcut))`).
 */
import { canonicalShortcut } from "../../commands/keys.js";
import { Kbd } from "./Kbd.js";
import { keyName } from "./key-names.js";

/** Each modifier (its canonical name) and its slot. */
const MODIFIERS = [
  ["Ctrl", "ctrl"],
  ["Alt", "alt"],
  ["Shift", "shift"],
] as const;

/** A shortcut's modifiers and key, from its canonical spelling ("Ctrl++" is Ctrl and the plus key). */
export function shortcutParts(shortcut: string): { mods: Set<string>; key: string } {
  const c = canonicalShortcut(shortcut);
  const plus = c === "+" || c.endsWith("++");
  const parts = plus ? [...c.slice(0, -2).split("+").filter(Boolean), "+"] : c.split("+");
  const key = parts.pop() ?? "";
  return { mods: new Set(parts), key };
}

export function KeyCaps({ shortcut }: { shortcut?: string | undefined }) {
  const { mods, key } = shortcut ? shortcutParts(shortcut) : { mods: new Set<string>(), key: "" };
  return (
    <span className="k-keycaps" aria-hidden="true">
      {MODIFIERS.map(([m, slot]) => (
        <span key={slot} className={`k-keycaps-slot k-keycaps-slot--${slot}`} data-slot={slot}>
          {mods.has(m) && <Kbd cap>{keyName(m)}</Kbd>}
        </span>
      ))}
      <span className="k-keycaps-slot k-keycaps-slot--key" data-slot="key">
        {key && <Kbd cap>{keyName(key)}</Kbd>}
      </span>
    </span>
  );
}

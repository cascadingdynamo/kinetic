/**
 * The text a key types, as a US keyboard sends it: what the harness's `press` sends as the key's
 * keypress (its `char` event). Apart from app-harness.ts so a unit test can pin it
 * (`apps/desktop/test/unit/key-chars.test.ts`).
 */

/** A modifier held through a key press. */
export type KeyModifier = "control" | "shift" | "alt" | "meta";

/** The system's shortcut key, for keys a text field or the code editor handles itself (select
    all, undo, Ctrl+End): Cmd on macOS, where Ctrl+A and Ctrl+K are line keys. The app's own
    commands take Ctrl on every system, so they keep "control", except from inside the code
    editor on macOS, which keeps Ctrl+letter keys as line keys (Ctrl+P is line up). */
export const MOD: KeyModifier = process.platform === "darwin" ? "meta" : "control";

/** What Shift makes of each key that is not a letter (a US layout): Shift+1 types "!". */
const SHIFTED: Record<string, string> = {
  "1": "!",
  "2": "@",
  "3": "#",
  "4": "$",
  "5": "%",
  "6": "^",
  "7": "&",
  "8": "*",
  "9": "(",
  "0": ")",
  "-": "_",
  "=": "+",
  "[": "{",
  "]": "}",
  "\\": "|",
  ";": ":",
  "'": '"',
  ",": "<",
  ".": ">",
  "/": "?",
  "`": "~",
};
/** The key and Shift that type each shifted character: "!" is Shift+1. */
const UNSHIFTED = new Map(Object.entries(SHIFTED).map(([key, ch]) => [ch, key]));

/**
 * The text a key types (its keypress, the `char` event), as a keyboard sends it: a printable key
 * its character (lowercase, and with Shift held uppercase or the key's shifted symbol: Shift+1
 * types "!"), Space a space, Enter a carriage return; nothing with Ctrl, Alt or Meta held (Ctrl+K
 * types no "k"), and nothing for any other key (Escape, Tab, the arrows, Delete, F-keys). A
 * button acts on Enter's keypress and on Space's keyup.
 */
export function charOf(
  keyCode: string,
  modifiers: readonly KeyModifier[] = [],
): string | undefined {
  if (modifiers.some((m) => m === "control" || m === "alt" || m === "meta")) return undefined;
  if (keyCode.length === 1) {
    if (!modifiers.includes("shift")) return keyCode.toLowerCase();
    return SHIFTED[keyCode] ?? keyCode.toUpperCase();
  }
  if (keyCode === "Space") return " ";
  if (keyCode === "Enter" || keyCode === "Return") return "\r";
  return undefined;
}

/** The key press that types `ch`: its key, and whether Shift is held (a capital, a symbol). */
export function keyFor(ch: string): { keyCode: string; shift: boolean } {
  if (ch === " ") return { keyCode: "Space", shift: false };
  const base = UNSHIFTED.get(ch);
  if (base !== undefined) return { keyCode: base, shift: true };
  if (ch !== ch.toLowerCase()) return { keyCode: ch, shift: true };
  return { keyCode: ch, shift: false };
}

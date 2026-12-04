/**
 * Real-window tests press keys through the harness's `press` (keyDown, the char a keyboard types,
 * keyUp), never by hand: a hand-made press that left out the keypress hid the palette bug (Enter
 * opened Settings and its keypress closed it). A key event literal is allowed only under a
 * `// raw-key: <reason>` line (a held key and its auto-repeats, Escape mid-drag); the marker covers
 * the statements right under it that send keys, with any `for (…)` header or brace between them.
 *
 * Read by statement, so a literal written over several lines counts as one, at its first line. A
 * key event literal is an object with a key event `type` (`"keyDown"`, `"rawKeyDown"`, `"keyUp"`,
 * `"char"`), or one with a `keyCode` whose `type` is not written out (`{ type, keyCode }`,
 * `{ type: down ? "keyDown" : "keyUp", keyCode }`): only key events carry a `keyCode`.
 */
import { type Statement, statements } from "./statement-scan.js";

/** A key event type written out. */
const KEY_TYPE = /\btype\s*:\s*["'](?:keyDown|rawKeyDown|keyUp|char)["']/;
/** An object literal holding both a `type` that is not a string and a `keyCode`. */
const KEY_OBJECT =
  /\{[^{}]*(?:\btype\b(?!\s*:\s*["'])[^{}]*\bkeyCode\b(?!\s*:\s*string)|\bkeyCode\b(?!\s*:\s*string)[^{}]*\btype\b(?!\s*:\s*["']))[^{}]*\}/;
const MARKER = /^\s*\/\/ raw-key: \S/;
/** Lines that may sit between a marker and the key statements it covers. */
const BETWEEN = /^\s*(for\s*\(.*\)\s*\{?|\{|\}|\)\s*;?)\s*$/;

/** The 1-based lines of `text` where a statement that sends a key event literal starts, with no
    `raw-key` marker above it. */
export function findRawKeys(text: string): number[] {
  const lines = text.split(/\r?\n/);
  const all = statements(text);
  const raw = all.filter(
    (st) => KEY_TYPE.test(st.text) || KEY_OBJECT.test(st.text.replace(/\s+/g, " ")),
  );
  // the raw statement each line belongs to, if any
  const rawAt = new Map<number, Statement>();
  for (const st of raw) for (let l = st.line; l <= st.end; l++) rawAt.set(l, st);
  const found: number[] = [];
  for (const st of raw) {
    let j = st.line - 1;
    for (;;) {
      if (j < 0) break;
      const covered = rawAt.get(j);
      if (covered) j = covered.line - 1;
      else if (BETWEEN.test(lines[j] ?? "")) j--;
      else break;
    }
    if (j < 0 || !MARKER.test(lines[j] ?? "")) found.push(st.line + 1);
  }
  return found;
}

/** Files that make key events themselves: `press` lives in one, the settle marker in the other. */
export const RAW_KEY_FILES = new Set(["app-harness.ts", "app-driver.ts"]);

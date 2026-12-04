/**
 * Real-window tests press keys through the harness's `press` (keyDown, the char a keyboard types,
 * keyUp), never by hand: a hand-made press that left out the keypress hid the palette bug (Enter
 * opened Settings and its keypress closed it). A key event literal is allowed only under a
 * `// raw-key: <reason>` line (a held key and its auto-repeats, Escape mid-drag); the marker covers
 * the lines right under it that send keys, with any `for (…)` header or brace between them.
 */

/** A key event literal: what `press` sends. */
const RAW = /type:\s*["'](keyDown|keyUp|char)["']/;
const MARKER = /^\s*\/\/ raw-key: \S/;
/** Lines that may sit between a marker and the key literals it covers. */
const BETWEEN = /^\s*(for\s*\(.*\)\s*\{?|\{|\}|\)\s*;?)\s*$/;

/** The 1-based lines of `text` that send a key event literal with no `raw-key` marker above. */
export function findRawKeys(text: string): number[] {
  const lines = text.split(/\r?\n/);
  const found: number[] = [];
  lines.forEach((line, i) => {
    if (!RAW.test(line)) return;
    let j = i - 1;
    while (j >= 0 && (RAW.test(lines[j] ?? "") || BETWEEN.test(lines[j] ?? ""))) j--;
    if (j < 0 || !MARKER.test(lines[j] ?? "")) found.push(i + 1);
  });
  return found;
}

/** Files that make key events themselves: `press` lives in one, the settle marker in the other. */
export const RAW_KEY_FILES = new Set(["app-harness.ts", "app-driver.ts"]);

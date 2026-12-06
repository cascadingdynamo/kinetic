/**
 * Only the window registry (apps/desktop/src/ui/windows/, ADR 0016) opens windows. Found, comments
 * left out (string contents are read as code, so a URL in a string counts):
 * - `window.open(`, `globalThis.open(`, `self.open(`, also with `?.` or spaces around the dot;
 * - the window page's name, `window.html`, anywhere: whoever names it is about to open it.
 * An open through an alias it can't see (`const w = window; w.open(…)` of another URL) is left to
 * review.
 */
import { withoutComments } from "./platform-check-scan.js";

/** The folder that opens windows: the registry's. */
export const WINDOW_OPEN_FREE = ["apps/desktop/src/ui/windows/"];

export interface WindowOpen {
  /** 1-based. */
  line: number;
  /** What was found, spaces left out (`window.open(`, `window.html`). */
  text: string;
}

const OPEN = /\b(?:window|globalThis|self)\s*\??\.\s*open\s*\(/g;
const PAGE = /\bwindow\.html\b/g;

/** The window opens in `text`, in the order they appear. */
export function findWindowOpens(text: string): WindowOpen[] {
  const code = withoutComments(text);
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  const found: { index: number; text: string }[] = [];
  for (const m of code.matchAll(OPEN))
    found.push({ index: m.index, text: m[0].replace(/\s+|\?/g, "") });
  for (const m of code.matchAll(PAGE)) found.push({ index: m.index, text: "window.html" });
  return found
    .sort((a, b) => a.index - b.index)
    .map((f) => ({ line: lineAt(f.index), text: f.text }));
}

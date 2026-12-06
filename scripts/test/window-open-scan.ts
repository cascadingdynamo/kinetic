/**
 * Only the window registry (apps/desktop/src/ui/windows/, ADR 0016) opens windows. Found, comments
 * left out (string contents are read as code, so a URL in a string counts):
 * - an `open(` on a window: `window`, `globalThis`, `self`, `top`, `parent`, `opener` or any name
 *   with "win" in it (`win.open(`, `childWindow.open(`), also with `?.` or spaces around the dot;
 *   an `open(` on a call's result (`hostWindow(el).open(`); `["open"](` by index;
 * - the window page's name, `window.html`, anywhere: whoever names it is about to open it;
 * - main's window bridge called directly (`kinetic.windows.prepare`, `bridge.windows.close`): a
 *   call around the layer leaves its state (open windows, keep on top) out of step with main.
 * An open through an alias it can't see (`const w = window; w.open(…)` of another URL) is left to
 * review.
 */
import { withoutComments } from "./platform-check-scan.js";

/** The folder that opens windows: the registry's. */
export const WINDOW_OPEN_FREE = ["apps/desktop/src/ui/windows/"];

/** Finds allowed outside it: the test hook records what main tells the page, and changes nothing. */
export const WINDOW_OPEN_ALLOWED: readonly { file: string; text: string }[] = [
  { file: "apps/desktop/src/ui/test-hooks.ts", text: "windows.onCloseRequested" },
  { file: "apps/desktop/src/ui/test-hooks.ts", text: "windows.onPlaceChanged" },
];

export interface WindowOpen {
  /** 1-based. */
  line: number;
  /** What was found, spaces left out (`window.open(`, `window.html`, `windows.prepare`). */
  text: string;
}

const OPEN = /\b([A-Za-z_$][\w$]*)\s*\??\.\s*open\s*\(/g;
const WINDOWISH = /^(?:globalThis|self|top|parent|opener)$|win/i;
const CALL_OPEN = /\)\s*\??\.\s*open\s*\(/g;
const INDEX_OPEN = /\[\s*(["'`])open\1\s*\]\s*\(/g;
const BRIDGE =
  /\bwindows\s*\??\.\s*(prepare|close|closeHeard|focus|setKeepOnTop|displays|onCloseRequested|onPlaceChanged)\b/g;
const PAGE = /\bwindow\.html\b/g;

/** The window opens in `text`, in the order they appear. */
export function findWindowOpens(text: string): WindowOpen[] {
  const code = withoutComments(text);
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  const found: { index: number; text: string }[] = [];
  for (const m of code.matchAll(OPEN))
    if (WINDOWISH.test(m[1] as string)) found.push({ index: m.index, text: `${m[1]}.open(` });
  for (const m of code.matchAll(CALL_OPEN)) found.push({ index: m.index, text: ").open(" });
  for (const m of code.matchAll(INDEX_OPEN)) found.push({ index: m.index, text: '["open"](' });
  for (const m of code.matchAll(BRIDGE)) found.push({ index: m.index, text: `windows.${m[1]}` });
  for (const m of code.matchAll(PAGE)) found.push({ index: m.index, text: "window.html" });
  return found
    .sort((a, b) => a.index - b.index)
    .map((f) => ({ line: lineAt(f.index), text: f.text }));
}

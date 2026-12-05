/**
 * Real-window tests click an element through the harness's `clickOn` (it checks that the click
 * lands on the element, #153), never by hand: a hand-made click at a measured centre missed on the
 * Windows runner's small screen and failed far from the cause. A `mouseDown` event literal is
 * allowed only under a `// raw-click: <reason>` line (a press that starts a drag, a point on a
 * backdrop or a divider that is no element's centre); the marker covers the `mouseDown`
 * statements right under it, with any `for (…)` header or brace between them. Read by line,
 * (a press fits one line).
 */

/** A mouse-press event type written out. */
const DOWN_TYPE = /\btype\s*:\s*["']mouseDown["']/;
const MARKER = /^\s*\/\/ raw-click: \S/;
/** Lines that may sit between a marker and the press it covers: a `for (…)` header, a brace, the
    first line of a press written over several lines. */
const BETWEEN = /^\s*(for\s*\(.*\)\s*\{?|\{|\}|\)\s*;?|(?:void\s+)?\w+\.input\(\{?)\s*$/;

/** The 1-based lines of `text` that send a `mouseDown` literal, with no `raw-click` marker above
    (and the presses in between: a marker covers a run of presses). Read line by line: the
    statement scan loses a function body after a return type, and a press fits one line. */
export function findRawClicks(text: string): number[] {
  const lines = text.split(/\r?\n/);
  const found: number[] = [];
  lines.forEach((line, i) => {
    if (!DOWN_TYPE.test(line.replace(/\/\/.*$/, ""))) return;
    let j = i - 1;
    while (j >= 0 && (BETWEEN.test(lines[j] ?? "") || DOWN_TYPE.test(lines[j] ?? ""))) j--;
    if (j < 0 || !MARKER.test(lines[j] ?? "")) found.push(i + 1);
  });
  return found;
}

/** Files that make mouse events themselves: `clickOn` and the drag helpers live in one. */
export const RAW_CLICK_FILES = new Set(["app-harness.ts", "app-driver.ts"]);

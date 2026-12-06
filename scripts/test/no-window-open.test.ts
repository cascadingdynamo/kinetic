/**
 * Only the window registry opens windows (ADR 0016): nothing under apps/desktop/src/ui outside
 * ui/windows/ calls `window.open` (or `globalThis.open`, `self.open`) or names the window page
 * (`window.html`). A window opened anywhere else would have no kind, no frame and no close rule.
 * The rules are in window-open-scan.ts.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findWindowOpens, WINDOW_OPEN_FREE } from "./window-open-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const UI = join(ROOT, "apps", "desktop", "src", "ui");
const src = (...lines: string[]) => lines.join("\n");
const lines = (text: string) => findWindowOpens(text).map((f) => f.line);

describe("findWindowOpens", () => {
  it("finds each open of a window and each naming of the window page, at its line", () => {
    const s = src(
      "const a = 1;",
      'window.open("kinetic-ui://app/window.html#k", "k");',
      'const w = globalThis.open(url, "k");',
      "self . open(url);",
      "const url = `kinetic-ui://app/window.html#${key}`;",
      "window?.open(url);",
    );
    // line 2 both opens and names the page
    expect(lines(s)).toEqual([2, 2, 3, 4, 5, 6]);
  });

  it("comments and look-alikes are not opens", () => {
    const s = src(
      "// window.open is the registry's alone",
      "/* window.html is its page */",
      "await window.kinetic.project.open(dir);",
      "void open(e.currentTarget);",
      "menu.open();",
      "const windowOpen = true;",
    );
    expect(lines(s)).toEqual([]);
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("the UI code", () => {
  it("opens windows only through the window registry (ui/windows/)", () => {
    const bad: string[] = [];
    for (const file of files(UI)) {
      const rel = relative(ROOT, file).split("\\").join("/");
      if (WINDOW_OPEN_FREE.some((p) => rel.startsWith(p))) continue;
      for (const f of findWindowOpens(readFileSync(file, "utf8")))
        bad.push(`${rel}:${f.line} ${f.text}`);
    }
    expect(bad, "open windows with openWindow (apps/desktop/src/ui/windows/), ADR 0016").toEqual(
      [],
    );
  });

  it("mutation: a window.open added to a UI file is reported", () => {
    const file = join(UI, "shell", "start.ts");
    const text = readFileSync(file, "utf8");
    expect(findWindowOpens(text)).toEqual([]);
    const broken = text.replace(
      "const offKeys = installKeyHandler(window);",
      'const offKeys = installKeyHandler(window); window.open("x", "y");',
    );
    expect(broken).not.toBe(text);
    expect(findWindowOpens(broken).map((f) => f.text)).toEqual(["window.open("]);
  });

  it("only the registry's folder is exempt, and it exists", () => {
    expect(WINDOW_OPEN_FREE).toEqual(["apps/desktop/src/ui/windows/"]);
    for (const f of WINDOW_OPEN_FREE) expect(statSync(join(ROOT, f)).isDirectory()).toBe(true);
  });
});

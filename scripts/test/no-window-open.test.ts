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
import { findWindowOpens, WINDOW_OPEN_ALLOWED, WINDOW_OPEN_FREE } from "./window-open-scan.js";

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

  it("finds an open on any window, by index too, and the window bridge called directly (R5)", () => {
    const s = src(
      'win.open(url, "k");',
      'hostWindow(el).open(url, "k");',
      'window["open"](url);',
      "child?.opener.open(url);",
      "await window.kinetic.windows.prepare(spec);",
      "void kinetic.windows.setKeepOnTop(key, true);",
      "bridge.windows.close(key);",
      "const w = top.open(url);",
    );
    expect(findWindowOpens(s)).toEqual([
      { line: 1, text: "win.open(" },
      { line: 2, text: ").open(" },
      { line: 3, text: '["open"](' },
      { line: 4, text: "opener.open(" },
      { line: 5, text: "windows.prepare" },
      { line: 6, text: "windows.setKeepOnTop" },
      { line: 7, text: "windows.close" },
      { line: 8, text: "top.open(" },
    ]);
  });

  it("comments and look-alikes are not opens", () => {
    const s = src(
      "// window.open is the registry's alone",
      "/* window.html is its page */",
      "await window.kinetic.project.open(dir);",
      "void open(e.currentTarget);",
      "menu.open();",
      "const windowOpen = true;",
      "host.open(req);",
      "menu.open(at);",
      "const windows = list.windows.length;",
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
        if (!WINDOW_OPEN_ALLOWED.some((a) => a.file === rel && a.text === f.text))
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
      "const offKeys = installKeyHandler(mainWindow(), MAIN_WINDOW);",
      'const offKeys = installKeyHandler(mainWindow(), MAIN_WINDOW); window.open("x", "y");',
    );
    expect(broken).not.toBe(text);
    expect(findWindowOpens(broken).map((f) => f.text)).toEqual(["window.open("]);
  });

  it("only the registry's folder is exempt, and it exists; the test hook only listens", () => {
    expect(WINDOW_OPEN_FREE).toEqual(["apps/desktop/src/ui/windows/"]);
    expect(WINDOW_OPEN_ALLOWED).toEqual([
      { file: "apps/desktop/src/ui/test-hooks.ts", text: "windows.onCloseRequested" },
      { file: "apps/desktop/src/ui/test-hooks.ts", text: "windows.onPlaceChanged" },
    ]);
    for (const f of WINDOW_OPEN_FREE) expect(statSync(join(ROOT, f)).isDirectory()).toBe(true);
  });
});

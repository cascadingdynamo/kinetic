/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * Every element asks its own window (ADR 0016, plan Task 4): one page draws every window, so UI
 * code that reaches for the page's own `document` or `window` acts on the main window even for an
 * element shown in another (a tooltip portalled into main's body, a menu that listens for clicks
 * in main, an observer serviced by main's frames). The rules are in main-document-scan.ts; the
 * lines not yet moved onto `hostWindow`/`hostDocument` (look/kit/host-window.ts) are listed, with
 * a reason, in apps/desktop/test/main-document-opt-outs.ts; the list may only shrink.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MAIN_DOCUMENT_OPT_OUTS } from "../../apps/desktop/test/main-document-opt-outs.js";
import { checkMainDocument, MAIN_DOCUMENT_FREE, scanMainDocument } from "./main-document-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const UI = join(ROOT, "apps", "desktop", "src", "ui");
const FILE = "apps/desktop/src/ui/panels/x/X.tsx";
const src = (...lines: string[]) => lines.join("\n");
const found = (s: string, file = FILE) => scanMainDocument(s, file);

describe("scanMainDocument: each rule, at its line", () => {
  const rules: [string, string, string][] = [
    // [rule, a line it finds, a clean line for the same need]
    ["document.", "const a = document.activeElement;", "const a = hostDocument(el).activeElement;"],
    ["window.", 'window.addEventListener("resize", f);', 'win.addEventListener("resize", f);'],
    [
      "requestAnimationFrame(",
      "requestAnimationFrame(tick);",
      "hostWindow(el).requestAnimationFrame(tick);",
    ],
    ["cancelAnimationFrame(", "cancelAnimationFrame(frame);", "win.cancelAnimationFrame(frame);"],
    [
      "getComputedStyle(",
      "const s = getComputedStyle(el);",
      "const s = hostWindow(el).getComputedStyle(el);",
    ],
    ["matchMedia(", 'matchMedia("(prefers-reduced-motion: reduce)");', 'win.matchMedia("(x)");'],
    ["innerWidth", "const w = innerWidth;", "const w = win.innerWidth;"],
    ["innerHeight", "const h = { h: innerHeight };", "const h = { h: view.innerHeight };"],
    [
      "new ResizeObserver(",
      "const ro = new ResizeObserver(f);",
      "const ro = new (hostWindow(el).ResizeObserver)(f);",
    ],
    [
      "new IntersectionObserver(",
      "const io = new IntersectionObserver(f);",
      "const io = new (hostWindow(el).IntersectionObserver)(f);",
    ],
    [
      "document.",
      "createPortal(tip, document.body)",
      "createPortal(tip, hostDocument(anchor).body)",
    ],
    // a node made in another window's document is not an instance of the main realm's classes
    [
      "instanceof HTMLElement",
      "if (el instanceof HTMLElement) f();",
      "if (isHTMLElement(el)) f();",
    ],
    ["instanceof Element", "if (t instanceof Element) f();", "if (isElement(t)) f();"],
    ["instanceof Node", "const n = x instanceof Node;", "const n = isNode(x);"],
    [
      "instanceof HTMLInputElement",
      "if (t instanceof HTMLInputElement) f();",
      "if (t instanceof hostWindow(t).HTMLInputElement) f();",
    ],
    // the page's window or document handed on as a value (review T1)
    ["window", "wireScrub({ keys: window, move });", "wireScrub({ keys: hostWindow(el), move });"],
    ["document", 'listen(document, "keydown", f);', 'listen(hostDocument(el), "keydown", f);'],
    ["document", "function f(doc = document) {}", "function f(doc = hostDocument(null)) {}"],
    ["window", 'const has = "focus" in window;', 'const has = "focus" in mainWindow();'],
    ["window", "const w = window ?? null;", "const w = win ?? null;"],
    ["window", "const w = window", "const w = mainWindow()"],
    ["addEventListener(", 'addEventListener("keydown", f);', 'win.addEventListener("keydown", f);'],
    [
      "removeEventListener(",
      'removeEventListener("keydown", f);',
      'win.removeEventListener("keydown", f);',
    ],
    [
      "getSelection(",
      "const sel = getSelection();",
      "const sel = hostDocument(el).getSelection();",
    ],
    ["devicePixelRatio", "const r = devicePixelRatio;", "const r = win.devicePixelRatio;"],
    ["visualViewport", "const v = visualViewport;", "const v = win.visualViewport;"],
    [
      "instanceof KeyboardEvent",
      "if (e instanceof KeyboardEvent) f();",
      'if (typeof (e as KeyboardEvent).key === "string") f();',
    ],
    [
      "globalThis.document",
      "const d = globalThis.document.body;",
      "const d = hostDocument(null).body;",
    ],
    ["globalThis.window", "const w = globalThis.window;", "const w = mainWindow();"],
    ["self.", "self.requestAnimationFrame(f);", "win.requestAnimationFrame(f);"],
    // review G1: the forms the first rules missed
    ["window", "const w = cond ? window : other;", "const w = cond ? win : other;"],
    ["focus(", "focus();", "win.focus();"],
    ["scrollTo(", "scrollTo(0, 0);", "win.scrollTo(0, 0);"],
    ["print(", "print();", "win.print();"],
    ["screen.", "const w = screen.availWidth;", "const w = win.screen.availWidth;"],
    ["instanceof Window", "if (x instanceof Window) f();", "if (isWindow(x)) f();"],
    // review M3: a non-null assertion or a cast in between
    ["document", "const b = document!.body;", "const b = hostDocument(el).body;"],
    ["document", "const b = (document as Document).body;", "const b = (doc as Document).body;"],
    ["window", "const f = (window as any).foo;", "const f = (mainWindow() as any).foo;"],
  ];
  for (const [rule, bad, good] of rules) {
    it(`${rule} is found at its line, and the own-window form is clean`, () => {
      expect(found(src("const x = 1;", "", bad))).toEqual([{ line: 3, text: rule }]);
      expect(found(src("const x = 1;", "", good))).toEqual([]);
    });
  }

  it("finds every hit on a line, with `?.` and spaces too", () => {
    expect(found("if (document.activeElement === document.body) window ?. focus();")).toEqual([
      { line: 1, text: "document." },
      { line: 1, text: "document." },
      { line: 1, text: "window." },
    ]);
  });

  it("the bridge and the test hooks on window are not the main document", () => {
    expect(
      found(src("await window.kinetic.project.open(d);", "window.__kineticSettled = s;")),
    ).toEqual([]);
  });

  it("comments, strings and look-alikes are not hits; template code is", () => {
    const s = src(
      "// window.addEventListener in a comment",
      "/* document.body */",
      'run("window.show.checks");',
      "const k = `window.show.${id}`;",
      "if (typeof window !== 'undefined') trackKeystrokes(mainWindow());",
      "const doc = el.ownerDocument; doc.body.append(x);",
      "const myWindow = 1; myDocument.x = 2; win.requestAnimationFrame(f);",
      "const t = `${document.title}`;", // 8
      "const o = { window: 1, focus: f }; function focus() {} el.focus(); x.print();",
      "type W = { window?: Window }; const s = this.screen.x;",
      "interface S { focus(key: string): void } const o = { focus() {} }; el ?. focus();",
    );
    expect(found(s)).toEqual([{ line: 8, text: "document." }]);
  });

  // a component's prop that happens to be named window (the Scrubber's shown range) is no use of
  // the page's window; the page's window given as a prop's value is
  it("a JSX prop named window is not a hit; the page's window as its value is", () => {
    expect(found(src("<Scrubber", "  window={shown}", '  document="x"', "/>"))).toEqual([]);
    expect(found(src("<Keys", "  target={window}", "/>"))).toEqual([{ line: 2, text: "window" }]);
    expect(found("const w = (doc = document);")).toEqual([{ line: 1, text: "document" }]);
  });

  it("the main-window shell and the window layer are exempt, nothing else", () => {
    const bad = "document.body.append(x);";
    for (const file of MAIN_DOCUMENT_FREE.map((p) => (p.endsWith("/") ? `${p}open.ts` : p)))
      expect(found(bad, file), file).toEqual([]);
    expect(found(bad, "apps/desktop/src/ui/shell/StatusBar.tsx")).toHaveLength(1);
    expect(found(bad, "apps/desktop/src/ui/windowsx/a.ts")).toHaveLength(1);
  });
});

describe("checkMainDocument", () => {
  const entry = (line: string, file = FILE) => ({ file, line, reason: "r" });

  it("an entry covers every hit on its line, once; a hit on an unlisted line is over", () => {
    const files = {
      [FILE]: src("a(document.activeElement === document.body);", "requestAnimationFrame(f);"),
    };
    expect(
      checkMainDocument(files, [entry("a(document.activeElement === document.body);")]),
    ).toEqual({
      over: [`${FILE}:2: requestAnimationFrame( not listed: requestAnimationFrame(f);`],
      stale: [],
      noReason: [],
    });
  });

  it("a line found twice needs two entries; an entry with nothing left to match is stale", () => {
    const files = { [FILE]: src("requestAnimationFrame(f);", "requestAnimationFrame(f);") };
    const one = checkMainDocument(files, [entry("requestAnimationFrame(f);")]);
    expect(one.over).toHaveLength(1);
    const three = checkMainDocument(files, [
      entry("requestAnimationFrame(f);"),
      entry("requestAnimationFrame(f);"),
      entry("requestAnimationFrame(f);"),
    ]);
    expect(three.over).toEqual([]);
    expect(three.stale).toEqual([
      `${FILE}: lists a line it no longer has: requestAnimationFrame(f);`,
    ]);
  });

  it("an entry for a file that is gone is stale, and an entry needs a reason", () => {
    const r = checkMainDocument({}, [
      { file: "apps/desktop/src/ui/gone.ts", line: "x", reason: " " },
    ]);
    expect(r.stale).toHaveLength(1);
    expect(r.noReason).toEqual(["apps/desktop/src/ui/gone.ts: x"]);
  });

  it("matches a line by its trimmed code, comments left out", () => {
    const files = { [FILE]: "    requestAnimationFrame(f); // soon" };
    expect(checkMainDocument(files, [entry("requestAnimationFrame(f);")]).over).toEqual([]);
  });
});

function uiFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return uiFiles(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

function readUi(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const file of uiFiles(UI))
    files[relative(ROOT, file).split("\\").join("/")] = readFileSync(file, "utf8");
  return files;
}

describe("the UI code", () => {
  it("every ui file passes or is listed, and every opt-out still matches a line", () => {
    expect(
      checkMainDocument(readUi(), MAIN_DOCUMENT_OPT_OUTS),
      "use the element's own window: hostWindow/hostDocument (look/kit/host-window.ts), ADR 0016",
    ).toEqual({ over: [], stale: [], noReason: [] });
  });

  it("mutation: a bare document read added to a moved kit file is reported", () => {
    const file = "apps/desktop/src/ui/look/kit/use-anchored.ts";
    const files = readUi();
    const text = files[file] ?? "";
    const broken = text.replace(
      "const s = hostWindow(p).getComputedStyle(p);",
      "const s = getComputedStyle(p);",
    );
    expect(broken).not.toBe(text);
    expect(checkMainDocument({ ...files, [file]: broken }, MAIN_DOCUMENT_OPT_OUTS).over).toEqual([
      expect.stringContaining(`${file}:`),
    ]);
  });

  it("the exempt paths exist", () => {
    for (const p of MAIN_DOCUMENT_FREE)
      expect(statSync(join(ROOT, p)).isFile() || statSync(join(ROOT, p)).isDirectory()).toBe(true);
  });
});

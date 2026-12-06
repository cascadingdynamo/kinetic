/**
 * Every element asks its own window (ADR 0016; helpers in apps/desktop/src/ui/look/kit/host-window.ts).
 * Found in apps/desktop/src/ui, comments and string text left out (a template's `${…}` code is
 * read), each at its line:
 * - a bare `document.` or `window.` (`?.` and spaces too), except `window.kinetic` (the bridge) and
 *   `window.__kinetic…` (the test hooks); `createPortal(…, document.body)` is one of these;
 * - a bare `requestAnimationFrame(`, `cancelAnimationFrame(`, `getComputedStyle(`, `matchMedia(`;
 * - a bare `innerWidth` or `innerHeight`;
 * - `new ResizeObserver(` or `new IntersectionObserver(`: an observer of the main window's realm is
 *   serviced by the main window's frames, so it is made from the node's own window instead,
 *   `new (hostWindow(el).ResizeObserver)(…)`.
 * - `instanceof HTMLElement` (any `HTML…Element`, `SVG…Element`), `Element`, `Node`, `Text` or
 *   `Document`: a node made in another window's document has that window's prototypes, so the
 *   main realm's class says no; tell it by the node (`isHTMLElement`, `isElement`, `isNode`) or
 *   by its own window's class (`x instanceof hostWindow(x).HTMLInputElement`).
 * "Bare" means not a member of something else: `win.requestAnimationFrame(` and `el.ownerDocument`
 * are fine. A read through an alias (`const d = document`, `globalThis.document`) is left to review.
 * The main window's own shell (`main.tsx`, `shell/App.tsx`) and the window layer (`ui/windows/`) are
 * exempt; other lines not yet moved are listed in apps/desktop/test/main-document-opt-outs.ts.
 */
import { maskAllStrings, stripComments } from "./sleep-scan.js";

/** Files and folders (ending `/`) that are the main window's own or the window layer. */
export const MAIN_DOCUMENT_FREE = [
  "apps/desktop/src/ui/main.tsx",
  "apps/desktop/src/ui/shell/App.tsx",
  "apps/desktop/src/ui/windows/",
];

/** One allowed line: its file, its code (trimmed, comments left out) and why. */
export type MainDocumentOptOut = { file: string; line: string; reason: string };

export interface MainDocumentHit {
  /** 1-based. */
  line: number;
  /** The rule (`document.`, `requestAnimationFrame(`, `new ResizeObserver(`, `innerWidth`). */
  text: string;
}

const BARE = "(?<![.\\w$])";
const RULES: { re: RegExp; text: (m: RegExpMatchArray) => string }[] = [
  { re: new RegExp(`${BARE}document\\s*\\??\\.`, "g"), text: () => "document." },
  {
    re: new RegExp(`${BARE}window\\s*\\??\\.(?!\\s*(?:kinetic\\b|__kinetic))`, "g"),
    text: () => "window.",
  },
  {
    re: new RegExp(
      `${BARE}(requestAnimationFrame|cancelAnimationFrame|getComputedStyle|matchMedia)\\s*\\(`,
      "g",
    ),
    text: (m) => `${m[1]}(`,
  },
  { re: new RegExp(`${BARE}(innerWidth|innerHeight)\\b`, "g"), text: (m) => m[1] as string },
  {
    re: /\binstanceof\s+((?:HTML|SVG)\w*Element|Element|Node|Text|Document)\b/g,
    text: (m) => `instanceof ${m[1]}`,
  },
  {
    re: /\bnew\s+(ResizeObserver|IntersectionObserver)\s*\(/g,
    text: (m) => `new ${m[1]}(`,
  },
];

const exempt = (file: string) =>
  MAIN_DOCUMENT_FREE.some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p));

/** The hits in `src` (the file `file`, repo-relative with `/`), in the order they appear. */
export function scanMainDocument(src: string, file: string): MainDocumentHit[] {
  if (exempt(file)) return [];
  const code = maskAllStrings(src);
  const found: { index: number; text: string }[] = [];
  for (const rule of RULES)
    for (const m of code.matchAll(rule.re)) found.push({ index: m.index, text: rule.text(m) });
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  return found
    .sort((a, b) => a.index - b.index)
    .map((f) => ({ line: lineAt(f.index), text: f.text }));
}

/**
 * The hits in `files` not covered by `optOuts`: an entry covers every hit on one line whose code
 * (trimmed, comments left out) is its `line`; a line that appears twice needs two entries. Also
 * the entries left with no line to cover (`stale`: the list only shrinks) and those without a
 * reason.
 */
export function checkMainDocument(
  files: Record<string, string>,
  optOuts: readonly MainDocumentOptOut[],
): { over: string[]; stale: string[]; noReason: string[] } {
  const over: string[] = [];
  const stale: string[] = [];
  const all = new Set([...Object.keys(files), ...optOuts.map((o) => o.file)]);
  for (const file of all) {
    const src = files[file] ?? "";
    const lines = stripComments(src)
      .split("\n")
      .map((l) => l.trim());
    const left = optOuts.filter((o) => o.file === file).map((o) => o.line);
    const seen = new Set<number>();
    for (const hit of scanMainDocument(src, file)) {
      if (seen.has(hit.line)) continue;
      seen.add(hit.line);
      const text = lines[hit.line - 1] ?? "";
      const i = left.indexOf(text);
      if (i >= 0) left.splice(i, 1);
      else over.push(`${file}:${hit.line}: ${hit.text} not listed: ${text}`);
    }
    for (const s of left) stale.push(`${file}: lists a line it no longer has: ${s}`);
  }
  const noReason = optOuts.filter((o) => !o.reason.trim()).map((o) => `${o.file}: ${o.line}`);
  return { over, stale, noReason };
}

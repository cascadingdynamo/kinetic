/**
 * One icon set: every icon is drawn by `look/icons.tsx` and sized by a `size` prop. No other
 * file draws SVG, in any form (JSX, a string, `createElementNS`, `innerHTML`, a CSS data URI), and
 * no CSS outside `look/` restyles `.k-icon`. See docs/guide/look.md ("Icons").
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkOptOuts,
  cssDeclarations,
  finding,
  inKit,
  isUiScript,
  type OptOut,
  rel,
  selectedClasses,
  stripComments,
  UI_DIR,
  uiSources,
} from "./look-scan.js";

/** Opt-outs: `"<path>: <source line>"`: reason. A stale entry fails like a violation. */
const OPT_OUTS: Record<string, OptOut> = {
  "panels/preview/SafeArea.tsx: <svg": "a drawing of the safe area in video pixels, not an icon",
  // biome-ignore lint/complexity/useLiteralKeys: a template, so the key has no backslash escapes
  [`layout/dockview-adapter.ts: '<svg class="k-icon k-icon--sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" ' +`]:
    "dock tabs are plain DOM built by the layout adapter; the drag-and-dock PR rebuilds tabs and must remove this opt-out",
};

const ICONS = join(UI_DIR, "look", "icons.tsx");
const read = (f: string): string => readFileSync(f, "utf8");
const srcFiles = (): string[] => uiSources("script");

/** The source line holding `index`, as a finding. */
function lineOf(file: string, code: string, index: number): [number, string] {
  const n = code.slice(0, index).split("\n").length - 1;
  return [n, finding(file, code.split("\n")[n] ?? "")];
}

/** The plain text of `expr` when it is only string literals joined by `+`, else null. */
function literalValue(expr: string): string | null {
  const parts = expr.trim().split(/(?<=["'`])\s*\+\s*(?=["'`])/);
  let out = "";
  for (const p of parts) {
    const m = /^(["'`])((?:\\.|(?!\1)[^\\])*)\1$/s.exec(p.trim());
    if (!m || (m[1] === "`" && (m[2] as string).includes("${"))) return null;
    out += m[2];
  }
  return out;
}

const SVG_TAG = /<\s*svg/i;

/** Every way a .ts/.tsx file can draw SVG (or smuggle markup in), one finding per line. */
function tsFindings(file: string, text: string): string[] {
  const code = stripComments(text, "ts");
  const hits = new Map<number, string>();
  const add = (index: number): void => {
    const [n, f] = lineOf(file, code, index);
    if (!hits.has(n)) hits.set(n, f);
  };
  const direct: RegExp[] = [
    SVG_TAG, // JSX or markup in a string
    /createElementNS/, // document.createElementNS(".../svg", ...)
    /w3\.org\/2000\/svg/, // the SVG namespace
    /(?<![\w$])["'`]svg["'`]/i, // createElement("svg"), jsx("svg", ...)
    /data:image\/svg|image\/svg\+xml|%3Csvg/i, // a data URI
    /\.svg\b/i, // an .svg file or import
    /dangerouslySetInnerHTML|insertAdjacentHTML|DOMParser|createContextualFragment/,
    /\bk-icon\b/, // the icon class, written by hand
    /["'`]--k-icon[\w-]*["'`]\s*[:,]/, // redefining an icon size token from TS
  ];
  for (const re of direct)
    for (const m of code.matchAll(new RegExp(re.source, `${re.flags}g`))) add(m.index ?? 0);
  // markup assigned from anything but a plain literal (or a const that is one)
  const consts = new Map<string, string>();
  for (const m of code.matchAll(/\bconst\s+([\w$]+)\s*(?::[^=]+)?=\s*([^;]+);/g)) {
    const v = literalValue(m[2] as string);
    if (v !== null) consts.set(m[1] as string, v);
    // '<s' + 'vg' joined (a plain `<svg` literal is already found line by line)
    if (v !== null && SVG_TAG.test(v) && !SVG_TAG.test(m[2] as string)) add(m.index ?? 0);
  }
  for (const m of code.matchAll(/\b(?:inner|outer)HTML\s*=(?!=)\s*([^;\n]+)/g)) {
    const rhs = (m[1] as string).trim();
    if (consts.has(rhs)) continue; // its declaration was checked above
    const v = literalValue(rhs);
    if (v === null || SVG_TAG.test(v)) add(m.index ?? 0);
  }
  return [...hits.entries()].sort((a, b) => a[0] - b[0]).map((h) => h[1]);
}

/** SVG drawn in CSS: a data URI, an .svg url, markup in a value; one finding per line. */
function cssDrawFindings(file: string, css: string): string[] {
  const code = stripComments(css, "css");
  const lines = new Set<number>();
  for (const m of code.matchAll(
    /data:image\/svg|image\/svg\+xml|%3Csvg|<\s*svg|\\0*3c\s*svg|\.svg\b/gi,
  ))
    lines.add(code.slice(0, m.index ?? 0).split("\n").length - 1);
  return [...lines].sort((x, y) => x - y).map((n) => finding(file, code.split("\n")[n] ?? ""));
}

const ICON_CLASS = /^k-icon(--[\w-]+)?$/;
const ICON_CLASS_RULE = /^\.k-icon(--[\w-]+)?$/;
/** Rule preludes that style an icon: `.k-icon`, `.k-icon--*`, an svg element, a class attribute match. */
function restyleFindings(file: string, css: string): string[] {
  const kit = inKit(rel(file));
  const code = stripComments(css, "css");
  const out: string[] = [];
  for (const m of code.matchAll(/([^{};]+)\{/g)) {
    const prelude = (m[1] as string).trim();
    if (prelude.startsWith("@")) continue;
    const cls = selectedClasses(`${prelude} {}`).some((c) => ICON_CLASS.test(c));
    const attr = /\[\s*class\s*[*^$~|]?=\s*["']?[^\]]*k-icon/i.test(prelude);
    const el = /(^|[\s>+~,(])(svg)(?![\w-])/i.test(
      prelude.replace(/\[[^\]]*\]|"[^"]*"|'[^']*'/g, ""),
    );
    // the kit defines the size classes themselves (`.k-icon`, `.k-icon--sm`), nothing else
    if (kit && ICON_CLASS_RULE.test(prelude)) continue;
    if (cls || attr || el) {
      const at = (m.index ?? 0) + (m[0].length - m[0].trimStart().length);
      const n = code.slice(0, at).split("\n").length - 1;
      out.push(finding(file, code.split("\n")[n] ?? prelude));
    }
  }
  return out;
}

/** A local redefinition of `--k-icon*` (outside `look/`, which owns the tokens). */
function tokenFindings(file: string, css: string): string[] {
  if (inKit(rel(file))) return [];
  return cssDeclarations(css)
    .filter((d) => d.prop.startsWith("--k-icon"))
    .map((d) => finding(file, d.line));
}

/** Exported things in icons.tsx that are not icons. */
const NOT_ICONS = new Set(["IconSizeProvider"]);

/**
 * Exported components of icons.tsx (a function or an arrow function in a const, named like an
 * icon or not) that do not take a `size` and hand it to `<Svg size={size}>`.
 */
function sizeFindings(source: string): string[] {
  const code = stripComments(source, "ts");
  const parts = code
    .split(/(?=^export (?:function|const) )/m)
    .filter((p) => p.startsWith("export function ") || p.startsWith("export const "));
  const bad: string[] = [];
  for (const p of parts) {
    const f = /^export function ([A-Z]\w*)\(([^)]*)\)/.exec(p);
    const c = /^export const ([A-Z]\w*)\s*(?::[^=]+)?=\s*(?:\(([^)]*)\)|(\w+))\s*=>/.exec(p);
    const m = f ?? c;
    if (!m || NOT_ICONS.has(m[1] as string)) continue;
    const params = (m[2] ?? m[3] ?? "") as string;
    if (!/\bsize\b/.test(params) || !/<Svg\s+size=\{size\}/.test(p)) bad.push(m[1] as string);
  }
  return bad;
}

/** `<svg` outside the shared wrapper, or not exactly once, in icons.tsx. */
function drawnOnceFindings(source: string): string[] {
  const code = stripComments(source, "ts");
  const n = [...code.matchAll(/<svg\b/g)].length;
  const wrapper = /function Svg\([\s\S]*?\n}\n/.exec(code)?.[0] ?? "";
  return n === 1 && /<svg\b/.test(wrapper) ? [] : [`${n} <svg in icons.tsx`];
}

const none = { unlisted: [], stale: [], noReason: [] };

describe("icon guard", () => {
  it("icons come only from look/icons.tsx", () => {
    const found = [
      ...srcFiles()
        .filter((f) => f !== ICONS)
        .flatMap((f) => tsFindings(f, read(f))),
      ...uiSources("css").flatMap((f) => cssDrawFindings(f, read(f))),
    ];
    expect(checkOptOuts(found, OPT_OUTS)).toEqual(none);
  });

  it("lists the opt-outs (with their reasons)", () => {
    expect(Object.keys(OPT_OUTS)).toHaveLength(2);
    expect(OPT_OUTS["panels/preview/SafeArea.tsx: <svg"]).toMatch(/safe area/);
    const adapter = Object.entries(OPT_OUTS).find(([k]) =>
      k.startsWith("layout/dockview-adapter.ts"),
    );
    expect(adapter?.[1]).toMatch(/must remove this opt-out/);
  });

  it("catches SVG drawn in every form", () => {
    const bad: Record<string, string> = {
      JSX: "const a = <svg viewBox='0 0 1 1' />;",
      "JSX with a space": "const a = < svg />;",
      "upper case": "const a = <SVG />;",
      "a string": "const s = '<svg viewBox=\"0 0 1 1\"></svg>';",
      "a template": "const s = `<svg>$" + "{x}</svg>`;",
      "split literals": "const s = '<s' + 'vg>';\nel.innerHTML = s;",
      "split in the assignment": "el.innerHTML = '<s' + 'vg>';",
      "built from a variable": "el.innerHTML = html;",
      "built from a template": "el.innerHTML = `<b>$" + "{x}</b>`;",
      outerHTML: "el.outerHTML = html;",
      createElementNS: "const e = document.createElementNS(NS, tag);",
      "createElementNS svg": "document.createElementNS('http://www.w3.org/2000/svg', 'path');",
      "the namespace":
        "const NS = 'http://www.w3.org/2000/' + 'svg';\nconst x = 'http://www.w3.org/2000/svg';",
      "createElement svg": "React.createElement('svg', null);",
      "jsx runtime": 'jsx("svg", {});',
      dangerouslySetInnerHTML: "<span dangerouslySetInnerHTML={{ __html: h }} />",
      insertAdjacentHTML: "el.insertAdjacentHTML('beforeend', h);",
      DOMParser: "new DOMParser().parseFromString(h, 'image/svg+xml');",
      "contextual fragment": "range.createContextualFragment(h);",
      "a data URI": "img.src = 'data:image/svg+xml,abc';",
      "an encoded data URI": "const u = '%3Csvg xmlns=';",
      "an svg file": "import mark from './mark.svg';",
      "the icon class by hand": 'const c = "k-icon k-icon--sm";',
      "an icon size token": 'el.style.setProperty("--k-icon", "30px");',
      "an icon size token in a style object": 'const s = { "--k-icon-sm": "30px" };',
    };
    for (const [name, src] of Object.entries(bad))
      expect(tsFindings("/x/ui/a.tsx", src).length, name).toBeGreaterThan(0);
    // a split literal on one line is found even when the markup is only assembled
    expect(tsFindings(join(UI_DIR, "a.tsx"), "const s = '<s' + 'vg>';")).toHaveLength(1);
  });

  it("lets plain markup and unrelated names through", () => {
    const ok = [
      'el.innerHTML = `<span class="k-tab-title"></span>`;',
      "const HTML = '<b>x</b>';\nel.innerHTML = HTML;",
      "const svgSize = 4; // <svg> in a comment",
      "/* <svg /> */ const a = 1;",
      "const c = 'k-iconbtn';",
      "const c = 'k-start-icon';",
      "const SvgThing = 1; const asvg = 2;",
    ];
    for (const src of ok) expect(tsFindings("/x/ui/a.tsx", src), src).toEqual([]);
  });

  it("catches SVG drawn in CSS", () => {
    const bad = [
      "a { mask: url(\"data:image/svg+xml,%3Csvg xmlns='x'%3E%3C/svg%3E\") center / contain; }",
      "a { background: url('data:image/svg+xml;base64,AAAA'); }",
      "a { background: url(\"data:image/svg+xml;utf8,<svg xmlns='x'/>\"); }",
      "a { background: url(mark.svg); }",
      "a { -webkit-mask-image: url( 'x/mark.SVG' ); }",
      "a {\n  mask:\n    url(\"data:image/svg+xml,%3Csvg xmlns='x'%3E\")\n    center;\n}",
      'a { content: url("data:image/svg+xml,\\3Csvg "); }',
    ];
    for (const css of bad) expect(cssDrawFindings("/x/ui/a.css", css), css).not.toEqual([]);
    const ok = ["a { background: url(photo.png); }", "a { color: red; } /* data:image/svg+xml */"];
    for (const css of ok) expect(cssDrawFindings("/x/ui/a.css", css), css).toEqual([]);
  });
});

describe("icon sizes", () => {
  it("are props, not restyles", () => {
    const found = uiSources("css").flatMap((f) => [
      ...restyleFindings(f, read(f)),
      ...tokenFindings(f, read(f)),
    ]);
    expect(found).toEqual([]);
  });

  it("the restyle guard catches every selector form", () => {
    const bad = [
      ".a .k-icon { width: 1px; }",
      ".k-icon { color: red; }",
      ".a > .k-icon--sm { width: 1px; }",
      "svg.k-x { width: 1px; }",
      ".a svg { width: 1px; }",
      ".a:hover svg, .b { width: 1px; }",
      "svg { width: 1px; }",
      ":is(.a, .k-icon) { width: 1px; }",
      ":where(.k-icon) { width: 1px; }",
      '[class*="k-icon"] { width: 1px; }',
      ".a .k-icon--lg { width: 1px; }",
      "[class~='k-icon'] { width: 1px; }",
      ".a .k-icon:not(.b) { width: 1px; }",
      "@media (x) {\n  .a .k-icon { width: 1px; }\n}",
    ];
    for (const css of bad) expect(restyleFindings("/x/ui/a.css", css), css).toHaveLength(1);
    const ok = [
      ".k-iconbtn { width: 1px; }",
      ".k-start-icon { width: 1px; }",
      ".k-safe-svg { width: 1px; }",
      ".a[data-x='svg'] { width: 1px; }",
      "/* .k-icon { } */ .a { color: red; }",
    ];
    for (const css of ok) expect(restyleFindings("/x/ui/a.css", css), css).toEqual([]);
  });

  it("every icon is exported from icons.tsx with a size prop", () => {
    const source = read(ICONS);
    const names = [...source.matchAll(/^export function (\w*(?:Icon|KineticMark))\(/gm)].map(
      (m) => m[1],
    );
    for (const n of ["KineticMark", "PlayIcon", "DockStackIcon", "DockSideIcon", "ChevronDownIcon"])
      expect(names, n).toContain(n);
    expect(sizeFindings(source)).toEqual([]);
  });

  it("icons.tsx draws svg once, in the shared Svg wrapper", () => {
    expect(drawnOnceFindings(read(ICONS))).toEqual([]);
    const wrap = "function Svg() {\n  return <svg />;\n}\n";
    expect(drawnOnceFindings(wrap)).toEqual([]);
    expect(drawnOnceFindings(`${wrap}export function X() { return <svg />; }`)).not.toEqual([]);
    expect(drawnOnceFindings("export function X() { return <svg />; }")).not.toEqual([]);
    expect(drawnOnceFindings(wrap.replace("<svg />", "<g />"))).not.toEqual([]);
  });

  it("an arrow-function or oddly named icon is held to the size rule too", () => {
    expect(sizeFindings("export const AIcon = () => <Svg />;")).toEqual(["AIcon"]);
    expect(sizeFindings("export const Glyph = ({ size }: P) => <Svg />;")).toEqual(["Glyph"]);
    expect(sizeFindings("export function Glyph() { return <Svg />; }")).toEqual(["Glyph"]);
    expect(
      sizeFindings('export function Glyph({ size }: P) { return <Svg size="lg" />; }'),
    ).toEqual(["Glyph"]);
    expect(sizeFindings("export const Glyph = ({ size }: P) => <Svg size={size} />;")).toEqual([]);
    expect(sizeFindings("export const Glyph: F = (p) => <Svg size={p.size} />;")).toEqual([
      "Glyph",
    ]);
  });

  it("the size check fails an icon that ignores size", () => {
    expect(sizeFindings("export function AIcon() { return <Svg />; }")).toEqual(["AIcon"]);
    expect(sizeFindings("export function BIcon({ size }: P) { return <Svg />; }")).toEqual([
      "BIcon",
    ]);
    expect(
      sizeFindings("export function CIcon({ size }: P) { return <Svg size={size} />; }"),
    ).toEqual([]);
  });
});

describe("icon drift traps", () => {
  const kit = join(UI_DIR, "look", "kit.css");

  it("the kit may define the size classes but not restyle an icon inside a component", () => {
    for (const css of [
      ".k-badge .k-icon { width: 1px; }",
      ".k-status-item .k-icon { width: 1px; }",
      ".k-empty-icon .k-icon { width: 1px; }",
      ".k-icon:hover { width: 1px; }",
    ])
      expect(restyleFindings(kit, css), css).toHaveLength(1);
    for (const css of [
      ".k-icon { width: 1px; }",
      ".k-icon--sm { width: 1px; }",
      ".k-icon--accent { color: red; }",
    ])
      expect(restyleFindings(kit, css), css).toEqual([]);
  });

  it("an icon size token is not redefined outside look/", () => {
    for (const css of [
      ".a { --k-icon: 30px; }",
      ".a { --k-icon-sm: 1px; }",
      ".a { --k-icon-lg: 1px; }",
    ])
      expect(tokenFindings("/x/ui/a.css", css), css).toHaveLength(1);
    expect(tokenFindings("/x/ui/a.css", ".a { width: var(--k-icon); }")).toEqual([]);
    expect(tokenFindings(kit, ":root { --k-icon: 16px; }")).toEqual([]);
    const found = uiSources("css").flatMap((f) => tokenFindings(f, read(f)));
    expect(found).toEqual([]);
  });

  it("the scan covers .js and .mts files too", () => {
    for (const n of ["a.ts", "a.tsx", "a.js", "a.jsx", "a.mts", "a.cts", "a.mjs", "a.cjs"])
      expect(isUiScript(n), n).toBe(true);
    for (const n of ["a.css", "a.d.ts", "a.d.mts", "a.json"]) expect(isUiScript(n), n).toBe(false);
  });

  it("the dock tab's CLOSE_SVG draws the same as CloseIcon", () => {
    const adapter = read(join(UI_DIR, "layout", "dockview-adapter.ts"));
    const svg = /const CLOSE_SVG =([\s\S]*?);/.exec(adapter)?.[1] ?? "";
    const html = [...svg.matchAll(/'([^']*)'/g)].map((m) => m[1]).join("");
    const icon = /export function CloseIcon[\s\S]*?\n}\n/.exec(read(ICONS))?.[0] ?? "";
    const d = (t: string): string | undefined => /\bd="([^"]+)"/.exec(t)?.[1];
    expect(d(html)).toBeDefined();
    expect(d(html)).toBe(d(icon));
    const stroke = (t: string): string | undefined => /stroke-?[wW]idth[="]+([\d.]+)/.exec(t)?.[1];
    expect(stroke(html)).toBe(/strokeWidth="([\d.]+)"/.exec(read(ICONS))?.[1]);
  });
});

/**
 * One icon set: every icon is drawn by `look/icons.tsx` and sized by a `size` prop. No other
 * file draws SVG, in any form (JSX, a string, `createElementNS`, `innerHTML`, a CSS data URI), and
 * no CSS outside `look/` restyles `.k-icon`. See docs/guide/look.md ("Icons").
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkOptOuts,
  cssDeclarations,
  decodeJs,
  finding,
  inKit,
  isUiScript,
  joinStrings,
  type OptOut,
  rel,
  selectedClasses,
  stripComments,
  UI_DIR,
  uiSources,
} from "./look-scan.js";

/** Opt-outs: `"<path>: <source line>"`: reason. A stale entry fails like a violation. */
const OPT_OUTS: Record<string, OptOut> = {
  'import-files.ts: case "import.svg":': "the code of a refused SVG file, not an icon",
  'import-files.ts: return t("import.svg.fix");': "the words for a refused SVG file, not an icon",
  'panels/preview/PreviewHandles.tsx: <svg className="k-preview-handles" data-preview-handles="" aria-hidden="true">':
    "Interactive transform geometry projected into the viewport in CSS pixels",
  "safe-zones/ZonePicture.tsx: <svg": "a drawing of the safe area in video pixels, not an icon",
  'safe-zones/ZonePicture.tsx: <svg className="k-safe-key" focusable="false" aria-hidden="true">':
    "a swatch of that drawing's veil or hatch, in the editor's list",
  "look/kit/TimelineClip.tsx: <svg": "an audio clip's waveform, drawn from its sound, not an icon",
  'look/kit/TimelineClip.tsx: <path className="k-tlclip-wave-mid" d={`M0 1H${Math.max(1, cols)}`} />':
    "the waveform's centre line, part of that drawing",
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

/**
 * Pictographic characters that stand in for an icon: geometric shapes (▶ ●), the media controls of
 * misc technical (⏵ ⏸), misc symbols (⚠ ★ ☰), dingbats (✓ ✕), misc symbols and arrows (⬤ ⭐) and
 * emoji. Plain arrows (← →) are not listed: they are how a shortcut reads in a `Kbd`.
 */
const GLYPH =
  /[\u23e9-\u23fa\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff]|\ufe0f|[\u{1f000}-\u{1faff}]/u;
/** A module that is an icon set: `lucide-react`, `react-icons/fa`, `@heroicons/react`, ... */
const ICON_PACKAGE =
  /(?:^|[/@-])(?:icons?|lucide|heroicons|fortawesome|phosphor|iconify|feather|octicons|ionicons|tabler)(?:$|[/.-])/i;

/** Source with JS escapes, HTML entities and split literals read as what they stand for. */
function fold(code: string): string {
  return joinStrings(
    decodeJs(code)
      .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, h: string) =>
        String.fromCodePoint(Number.parseInt(h, 16) || 0xfffd),
      )
      .replace(/&#(\d{1,7});?/g, (_m, d: string) => String.fromCodePoint(Number(d) || 0xfffd)),
  );
}

/** Every module `code` imports, re-exports or requires: [index, specifier]. */
function moduleSpecifiers(code: string): [number, string][] {
  const re =
    /\b(?:import|export)\b[^;"'`]*?\bfrom\s*["'`]([^"'`]+)|\bimport\s*\(?\s*["'`]([^"'`]+)|\brequire\s*\(\s*["'`]([^"'`]+)/g;
  return [...code.matchAll(re)].map((m) => [m.index ?? 0, (m[1] ?? m[2] ?? m[3]) as string]);
}

/** True when the relative `spec`, imported by `file`, is `look/icons.tsx` (any extension or none). */
function isIconsModule(file: string, spec: string): boolean {
  const target = resolve(dirname(file), spec).replace(/\.(?:[mc]?[jt]sx?)$/, "");
  return target === ICONS.replace(/\.tsx$/, "");
}

/** Every way a .ts/.tsx file can draw SVG (or smuggle markup in), one finding per line. */
function tsFindings(file: string, text: string): string[] {
  const code = fold(stripComments(text, "ts"));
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
    // a shape written out: literal path data or points (a drawing from data says `d={...}`)
    // (path data or points as an attribute of a JSX or HTML tag: `<path d="M2 2..." />`; an
    // earlier attribute's `{...}` may hold a `>`, as in `onClick={() => go()}`; in markup held in
    // a string the quote may be escaped, `"<path d=\"M2 2\" />"`)
    /<[A-Za-z][\w.:-]*\s(?:(?:[^<>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*?\s)?(?:d|points)\s*=\s*\{?\s*\\?["'`]/,
    /(?<![\w$-])["']?d["']?\s*:\s*["'`]\s*[Mm]\s*[-.\d]/,
    GLYPH, // a pictographic character in place of an icon
  ];
  for (const re of direct)
    for (const m of code.matchAll(new RegExp(re.source, `${re.flags}g`))) add(m.index ?? 0);
  // an icon package, or an icons module other than look/icons.tsx
  for (const [index, spec] of moduleSpecifiers(code)) {
    if (spec.startsWith(".")) {
      // a module or folder named like an icon set (`./my-icons`, `../icons/play`), not IconButton
      const icony = spec.split("/").some((part) => /(?:^|[-_.])icons?(?:\.[\w]+)?$/i.test(part));
      if (icony && !isIconsModule(file, spec)) add(index);
    } else if (ICON_PACKAGE.test(spec)) add(index);
  }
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
 * Exported components of icons.tsx that do not take a `size` and hand it to `<Svg size={size}>`:
 * a function, an arrow function in a const, one wrapped in `memo` / `forwardRef`, a default export
 * (named, anonymous or of a local name) and a name exported in an `export { ... }` list, named like
 * an icon or not.
 */
function sizeFindings(source: string): string[] {
  const code = stripComments(source, "ts");
  const parts = code
    .split(/(?=^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|const|let|var)\b)/m)
    .filter((p) =>
      /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|const|let|var)\b/.test(p),
    );
  const exported = new Set<string>();
  for (const m of code.matchAll(/^export\s+default\s+([A-Z][\w$]*)\s*;?\s*$/gm))
    exported.add(m[1] as string);
  for (const m of code.matchAll(/^export\s*\{([^}]*)\}/gm))
    for (const n of (m[1] as string).split(","))
      exported.add((/^\s*([\w$]+)/.exec(n)?.[1] ?? "") as string);
  const PARAMS =
    /^(?:export\s+(default\s+)?)?(?:async\s+)?(?:function\s*([\w$]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)|(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:(?:React\s*\.\s*)?(?:memo|forwardRef)\s*(?:<[^>]*>)?\s*\(\s*)*(?:function\s*[\w$]*\s*\(([^)]*)\)|\(([^)]*)\)\s*(?::[^=]+)?=>|([\w$]+)\s*=>)?)/;
  const bad: string[] = [];
  for (const p of parts) {
    const m = PARAMS.exec(p);
    if (!m) continue;
    const name = (m[2] || m[4] || (m[1] ? "default" : "")) as string;
    const isExported = /^export\b/.test(p) || exported.has(name);
    if (!isExported || NOT_ICONS.has(name) || !/^[A-Z]|^default$/.test(name)) continue;
    const params = (m[3] ?? m[5] ?? m[6] ?? m[7] ?? "") as string;
    if (!/\bsize\b/.test(params) || !/<Svg\s+size=\{size\}/.test(p)) bad.push(name);
  }
  return bad;
}

/** Every way to make an svg element: `<svg`, `createElement("svg")`, `jsx("svg")`, `createElementNS`. */
const SVG_MAKER = /<svg\b|(?<![\w$])["'`]svg["'`]|createElementNS/g;

/** An svg made outside the shared wrapper, or not exactly once, in icons.tsx. */
function drawnOnceFindings(source: string): string[] {
  const code = joinStrings(decodeJs(stripComments(source, "ts")));
  const n = [...code.matchAll(SVG_MAKER)].length;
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
    expect(Object.keys(OPT_OUTS)).toEqual([
      'import-files.ts: case "import.svg":',
      'import-files.ts: return t("import.svg.fix");',
      'panels/preview/PreviewHandles.tsx: <svg className="k-preview-handles" data-preview-handles="" aria-hidden="true">',
      "safe-zones/ZonePicture.tsx: <svg",
      'safe-zones/ZonePicture.tsx: <svg className="k-safe-key" focusable="false" aria-hidden="true">',
      "look/kit/TimelineClip.tsx: <svg",
      'look/kit/TimelineClip.tsx: <path className="k-tlclip-wave-mid" d={`M0 1H${Math.max(1, cols)}`} />',
    ]);
    expect(
      OPT_OUTS[
        'panels/preview/PreviewHandles.tsx: <svg className="k-preview-handles" data-preview-handles="" aria-hidden="true">'
      ],
    ).toMatch(/transform geometry/);
    expect(OPT_OUTS["safe-zones/ZonePicture.tsx: <svg"]).toMatch(/safe area/);
    expect(
      OPT_OUTS[
        'safe-zones/ZonePicture.tsx: <svg className="k-safe-key" focusable="false" aria-hidden="true">'
      ],
    ).toMatch(/swatch/);
    expect(OPT_OUTS["look/kit/TimelineClip.tsx: <svg"]).toMatch(/waveform/);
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

  it("catches glyphs, icon packages, written-out shapes and split icon tokens", () => {
    const bad: Record<string, string> = {
      "a play glyph": "<span>\u25b6</span>",
      "a check glyph in a string": 'const ok = "✓ saved";',
      "a warning sign": "<b>⚠</b>",
      "an emoji": 'const s = "🔒";',
      "an escaped glyph": 'const s = "\\u2715";',
      "an entity": 'el.textContent = "&#9654;";',
      "a hex entity": "<i>&#x2716;</i>",
      "a media control": "<span>⏸</span>",
      lucide: 'import { Play } from "lucide-react";',
      "react-icons": 'import { FaPlay } from "react-icons/fa";',
      heroicons: 'import { PlayIcon } from "@heroicons/react/24/solid";',
      "font awesome": 'import { faPlay } from "@fortawesome/free-solid-svg-icons";',
      "a dynamic import": 'const m = await import("@tabler/icons-react");',
      "a require": 'const i = require("feather-icons");',
      "a local icon set": 'import { Play } from "./my-icons.js";',
      "an icons folder": 'import Play from "../icons/play.js";',
      "literal path data": '<path d="M2 2 L14 14" />',
      "literal points": "<polyline points='1,2 3,4' />",
      "path data after an arrow handler": '<path onClick={() => go()} d="M2 2h12" />',
      "path data after a style object": '<path style={{ opacity: a > b ? 1 : 0 }} d="M2 2h12" />',
      "path data in an object": 'const shape = { d: "M2 2h12" };',
      // markup in a string with escaped quotes (#24)
      "escaped path data in a string": 'el.innerHTML = "<path d=\\"M2 2h12\\" />";',
      "escaped points in a string": "el.innerHTML = '<polyline points=\\'1,2 3,4\\' />';",
      "a split icon token": 'el.style.setProperty("--k-" + "icon", "30px");',
      "a split icon token key": 'const s = { ["--k-ic" + "on-sm"]: "1px" };',
    };
    for (const [name, src] of Object.entries(bad))
      expect(tsFindings(join(UI_DIR, "panels", "a.tsx"), src).length, name).toBeGreaterThan(0);
    const ok = [
      'import { PlayIcon } from "../look/icons.js";',
      'import { PlayIcon } from "../look/icons";',
      'import { IconButton } from "../look/kit/IconButton.js";',
      'const keys = { ArrowLeft: "←", ArrowRight: "→" };',
      "<path d={d.veil} />",
      "<polyline points={pts} />",
      'const s = "1920×1080 … done";',
      'const d = "M";',
      'function f(d = "") {\n  return d;\n}',
      "const points = 'a,b';",
      'call({ points: "3" });',
    ];
    for (const src of ok) expect(tsFindings(join(UI_DIR, "panels", "a.tsx"), src), src).toEqual([]);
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
    const names = [...source.matchAll(/^export function (\w*Icon)\(/gm)].map((m) => m[1]);
    for (const n of ["PlayIcon", "ChevronDownIcon"]) expect(names, n).toContain(n);
    expect(sizeFindings(source)).toEqual([]);
  });

  it("icons.tsx draws svg once, in the shared Svg wrapper", () => {
    expect(drawnOnceFindings(read(ICONS))).toEqual([]);
    const wrap = "function Svg() {\n  return <svg />;\n}\n";
    expect(drawnOnceFindings(wrap)).toEqual([]);
    expect(drawnOnceFindings(`${wrap}export function X() { return <svg />; }`)).not.toEqual([]);
    expect(drawnOnceFindings("export function X() { return <svg />; }")).not.toEqual([]);
    expect(drawnOnceFindings(wrap.replace("<svg />", "<g />"))).not.toEqual([]);
    for (const extra of [
      'export function X() { return createElement("svg"); }',
      "export function X() { return jsx('svg', {}); }",
      'export function X() { return document.createElementNS(NS, "path"); }',
      'export function X() { return createElement("s" + "vg"); }',
    ])
      expect(drawnOnceFindings(`${wrap}${extra}`), extra).not.toEqual([]);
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

  it("default exports, memo, forwardRef and export lists are held to the size rule", () => {
    for (const src of [
      "export default function PlayIcon() { return <Svg />; }",
      "export default function () { return <Svg />; }",
      "function AIcon() { return <Svg />; }\nexport default AIcon;",
      "function AIcon() { return <Svg />; }\nexport { AIcon };",
      "const AIcon = () => <Svg />;\nexport { AIcon as Play };",
      "export const AIcon = memo(() => <Svg />);",
      "export const AIcon = React.memo(function A() { return <Svg />; });",
      "export const AIcon = forwardRef((p, ref) => <Svg size={p.size} />);",
      "export const AIcon = memo<P>(() => <Svg />);",
    ])
      expect(sizeFindings(src), src).toHaveLength(1);
    for (const src of [
      "export default function PlayIcon({ size }: P) { return <Svg size={size} />; }",
      "export const AIcon = memo(({ size }: P) => <Svg size={size} />);",
      "export const AIcon = forwardRef<SVGSVGElement, P>(({ size }, ref) => <Svg size={size} />);",
      "export const AIcon = memo<P>(({ size }) => <Svg size={size} />);",
      "function AIcon({ size }: P) { return <Svg size={size} />; }\nexport { AIcon };",
      "function Svg() { return <svg />; }",
    ])
      expect(sizeFindings(src), src).toEqual([]);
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
      ".k-icon--lg { color: red; }",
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
});

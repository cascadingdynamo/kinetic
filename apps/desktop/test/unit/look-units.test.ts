/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * Single-source units: every px, z-index, shadow, radius and font size in the UI comes from
 * look/tokens.css. See docs/guide/look.md ("Guards and opt-outs") for how to add an opt-out.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type CssDeclaration,
  checkOptOuts,
  closeOf,
  cssDeclarations,
  finding,
  hasRawLength,
  inlineSpreads,
  joinStrings,
  localValue,
  type OptOut,
  rel,
  selectedClasses,
  stripComments,
  UI_DIR,
  uiSources,
  withoutVars,
} from "./look-scan.js";

/** Opt-outs: `"<path>: <source line>": "<reason>"`. A stale entry fails like a violation. */
const OPT_OUTS: Record<string, OptOut> = {
  'panels/assets/thumbnails.ts: ctx.font = `${px}px "${family}", ${fallback}`;':
    "a font's sample drawn in a small picture, fitted by measuring its letters",
  "look/kit.css: @container (max-width: 180px) {":
    "container query conditions cannot read custom properties",
  "panels/inspector/inspector.css: @container inspector (max-width: 140px) {":
    "container query conditions cannot read custom properties",
  "panels/history/history.css: @container (max-width: 240px) {":
    "container query conditions cannot read custom properties",
  "panels/assets/assets.css: @container (max-width: 100px) {":
    "container query conditions cannot read custom properties",
  "layout/Overlay.tsx: transform: `translate(${r.x}px, ${r.y}px)`,":
    "measured pixel geometry: the drag overlay's one boxStyle helper places every mark",
  "layout/dockview-adapter.ts: el.style.transform = `translate(${o.left - n.left}px,${o.top - n.top}px) scale(${o.width / n.width},${o.height / n.height})`;":
    "a FLIP animation between measured boxes, not a design value",
  'layout/tab-overflow.ts: own.style.setProperty("--k-tab-cap", `${cap}px`);':
    "measured geometry: a narrow strip's room beside its overflow button, in px",
  "drafts/DraftPicture.tsx: style={{ width: stageW, height: stageH }}":
    "the video size at the picture's zoom, as in the Preview",
  'panels/preview/PreviewPanel.tsx: <div className="k-preview-stage" style={{ width: stageW, height: stageH }}>':
    "the picture's size is computed from the panel and the video size",
  "look/kit/Viewport.tsx: style={{ transform: `translate(${snap(view.offset.x)}px, ${snap(view.offset.y)}px)` }}":
    "the pan offset is measured pointer geometry, snapped to device pixels",
  "look/kit/cue.ts: ring.style.cssText = `left:${x}px;top:${y}px;width:${el.offsetWidth}px;height:${el.offsetHeight}px`;":
    "measured geometry: the cue's ring is placed over the control it was drawn for",
  "look/kit/Menu.tsx: style={style}": {
    reason: "measured geometry: a menu is placed where it fits in the window (its list's room)",
    count: 2,
  },
  "shell/StatusBar.tsx: style={this.lastWidth === undefined ? undefined : { inlineSize: this.lastWidth }}":
    "a crashed status item keeps the measured width it had, so the bar does not shift",
};

const TOKENS = join(UI_DIR, "look", "tokens.css");
const cssFiles = (): string[] => uiSources("css").filter((f) => f !== TOKENS);

/** Declarations that hold a raw px, rem or em length (not 0) outside a var(), fallbacks included. */
function pxFindings(file: string, decls: CssDeclaration[]): string[] {
  return decls.filter((d) => hasRawLength(withoutVars(d.value))).map((d) => finding(file, d.line));
}

/** Declarations whose z-index, shadow, radius or font size is not a single token. */
function tokenFindings(file: string, decls: CssDeclaration[]): string[] {
  const bad = ({ prop, value }: CssDeclaration): boolean => {
    const v = value.trim();
    // z-index and a custom property that holds one (`--dv-menu-z-index`, `--dock-z`)
    if (/(^|-)z-index$|^--(?:[\w-]*-)?z$/.test(prop)) return !/^var\(--k-z-[\w-]+\)$/.test(v);
    if (prop === "box-shadow") return !(v === "none" || /^var\(--k-shadow[\w-]*\)$/.test(v));
    if (/radius$/.test(prop))
      return !(v === "0" || v === "0px" || /^var\(--k-radius[\w-]*\)$/.test(v));
    if (prop === "font-size" || /-font-size$/.test(prop))
      return !(v === "inherit" || /^var\(--k-text-[\w-]+\)$/.test(v));
    return false;
  };
  return decls.filter(bad).map((d) => finding(file, d.line));
}

/**
 * Style properties that take a length (camelCase as in a style object; `fontSize` and `zIndex`
 * too). `lineHeight`, `flex`, `opacity` and the like are unitless in React and are not listed.
 */
const LENGTH_PROPS =
  "left|top|right|bottom|inset\\w*|width|height|minWidth|maxWidth|minHeight|maxHeight|" +
  "inlineSize|blockSize|minInlineSize|maxInlineSize|minBlockSize|maxBlockSize|" +
  "margin\\w*|padding\\w*|gap|rowGap|columnGap|fontSize|zIndex|border\\w*Radius|border\\w*Width|" +
  "outlineWidth|outlineOffset|letterSpacing|wordSpacing|textIndent|flexBasis|scrollMargin\\w*|scrollPadding\\w*";
const LENGTH_NAME = new RegExp(`^(?:${LENGTH_PROPS})$`);
/** A length property, camelCase or kebab-case (`setProperty("min-width", ...)`). */
const isLengthName = (name: string): boolean =>
  LENGTH_NAME.test(name) ||
  LENGTH_NAME.test(name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase()));
/**
 * A length property in an object set to a number or an expression (not a string, not a bare 0,
 * not a type such as `width: number` in an interface or a `type` body).
 */
const NUMERIC_LENGTH = new RegExp(
  `(?<![\\w$.-])["']?(?:${LENGTH_PROPS})["']?\\s*:\\s*(?![\\s"'\`]|0(?![\\w.])|(?:number|string|boolean)\\s*[;,}\\n])`,
  "g",
);
/**
 * The [start, end) spans of every `interface` body and `type` alias in `text`: what is written
 * there is a type (`width: Length`), never a value, whatever the type is called. A declaration
 * starts a statement (after a line start, `;`, `{` or `}`, maybe `export` or `declare`), and is read
 * with string literals blanked, so a type word in a string (`title="interface Foo"`) starts none.
 */
function typeSpans(text: string): [number, number][] {
  const code = text.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (q) =>
    q.replace(/[^\n]/g, " "),
  );
  const start = "(?<=(?:^|[;{}])\\s*(?:export\\s+)?(?:declare\\s+)?)";
  const out: [number, number][] = [];
  for (const m of code.matchAll(new RegExp(`${start}interface\\s+[\\w$]+[^{;]*\\{`, "gm"))) {
    const open = m.index + m[0].length - 1;
    out.push([m.index, closeOf(code, open)]);
  }
  for (const m of code.matchAll(
    new RegExp(`${start}type\\s+[\\w$]+\\s*(?:<[^=;]*>)?\\s*=(?![=>])`, "gm"),
  )) {
    // up to the `;` (or a line end) outside brackets, as localValue reads a const
    let i = m.index + m[0].length;
    while (/\s/.test(code[i] ?? "")) i++;
    while (i < code.length && code[i] !== ";" && code[i] !== "\n")
      i = "{([".includes(code[i] as string) ? closeOf(code, i) : i + 1;
    out.push([m.index, i]);
  }
  return out;
}

/** A string literal that starts with a unit (`n + "px"`, `.concat("rem")`). */
const UNIT_TAIL = /(?:\+|\.concat\((?:[^()]*,)?)\s*(["'`])(?:px|rem|em)(?![\w-])/gi;

/**
 * In .ts/.tsx: a px, rem or em length in a string or template literal (`${n}px` too), a unit added
 * to a number (`n + "px"`), every style expression (`style={...}`, a `style:` prop, a local object
 * it names or spreads) that sets a length property to a number or an expression rather than a
 * string (React turns those into px), and a DOM style write of a length that is not a string
 * literal (`el.style.width = w`, `style["width"] = w`, `setProperty("width", w)`, through an alias
 * of `el.style` too). Findings are the line of the offending part; a literal over several lines is
 * keyed by its first line and its whole text, whitespace collapsed.
 */
function tsLengthFindings(file: string, source: string): string[] {
  // read with local spreads written in place (same lines); report the line as written, and what
  // a spread brings in once, on the object's own line (`spread` is true for a match `m` at `index`
  // that the written line does not hold)
  const written = stripComments(source, "ts");
  const text = inlineSpreads(written);
  const lines = written.split("\n");
  const lineAt = (index: number): string =>
    lines[text.slice(0, index).split("\n").length - 1] ?? "";
  const spread = (index: number, m: string): boolean =>
    !lineAt(index).includes(m.split("\n")[0] as string);
  const strings = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
  const literal = [...text.matchAll(strings)]
    .filter((m) => hasRawLength(m[0].replace(/\$\{[^}]*\}/g, "1")) && !spread(m.index, m[0]))
    .map((m) => {
      if (!m[0].includes("\n")) return finding(file, lineAt(m.index));
      const head = text.slice(text.lastIndexOf("\n", m.index) + 1, m.index);
      return finding(file, `${head.trim()} ${m[0].replace(/\s+/g, " ")}`);
    });
  const tails = [...text.matchAll(UNIT_TAIL)]
    .filter((m) => !spread(m.index, m[0]))
    .map((m) => finding(file, lineAt(m.index)))
    .filter((f) => !literal.includes(f));
  // style expressions: `style={...}` and `style: ...`, a local name resolved to what it holds
  const numeric: string[] = [];
  const types = typeSpans(text);
  for (const m of text.matchAll(/(?<![\w$-])style\s*(?:=\s*\{|:(?!:))/g)) {
    if (spread(m.index, m[0])) continue; // a style key in a spread object: found on its own line
    if (types.some(([a, b]) => m.index > a && m.index < b)) continue; // a type, not a value
    let from = m.index + m[0].length - (m[0].endsWith("{") ? 1 : 0);
    while (/\s/.test(text[from] ?? "")) from++;
    // a value's extent: a braced value whole; otherwise up to the next , } ; or line end outside brackets
    let end = from;
    if (text[from] === "{") end = closeOf(text, from);
    else
      while (end < text.length && !",};\n".includes(text[end] as string))
        end = "{([\"'`".includes(text[end] as string) ? closeOf(text, end) : end + 1;
    const expr = text.slice(from, end);
    const name = /^\{?\s*([A-Za-z_$][\w$]*)\s*\}?$/.exec(expr.trim())?.[1];
    const held = name ? localValue(text, name) : null;
    if (held !== null && /[^\s]/.test(held)) {
      if (new RegExp(NUMERIC_LENGTH.source).test(held))
        numeric.push(finding(file, lineAt(m.index)));
      continue;
    }
    const hits = new Set([...expr.matchAll(NUMERIC_LENGTH)].map((p) => lineAt(from + p.index)));
    for (const l of hits) numeric.push(finding(file, l));
  }
  // DOM writes: el.style.width = w, el.style["min-width"] = w, setProperty("width", w)
  const aliases = [
    ...text.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*[\w$.]*\.style\s*[;\n]/g),
  ].map((m) => (m[1] as string).replace(/\$/g, "\\$"));
  const host = `(?:\\.\\s*style|(?<![\\w$.])(?:${["style", ...aliases].join("|")}))`;
  const dom = new RegExp(
    `${host}\\s*(?:\\.\\s*([\\w$]+)|\\[\\s*["'\`]([\\w-]+)["'\`]\\s*\\])\\s*=(?!=)\\s*|\\bsetProperty\\(\\s*["'\`]([\\w-]+)["'\`]\\s*,\\s*`,
    "g",
  );
  for (const m of text.matchAll(dom)) {
    const prop = (m[1] ?? m[2] ?? m[3]) as string;
    if (!isLengthName(prop)) continue;
    const rhs = text.slice(m.index + m[0].length);
    // a literal (its px, if any, is found above) or null (clears the property, like "")
    if (/^(?:["'`]|null\b)/.test(rhs)) continue;
    numeric.push(finding(file, lineAt(m.index)));
  }
  return [...literal, ...tails, ...numeric];
}

describe("look units", () => {
  it("no raw px outside tokens.css", () => {
    const found = [
      ...cssFiles().flatMap((f) => pxFindings(f, cssDeclarations(readFileSync(f, "utf8")))),
      ...uiSources("script").flatMap((f) => tsLengthFindings(f, readFileSync(f, "utf8"))),
    ];
    const { unlisted, stale } = checkOptOuts(found, OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("z-index, box-shadow, border-radius and font-size come from tokens", () => {
    const found = cssFiles().flatMap((f) =>
      tokenFindings(f, cssDeclarations(readFileSync(f, "utf8"))),
    );
    expect(found).toEqual([]);
  });

  it("lists the opt-outs (with their reasons)", () => {
    // 3 CSS (container queries cannot read custom properties) and 8 measured-geometry sites in TS
    // (the hidden twins' placement went with the twins, Task 10; a narrow strip's tab cap, #93;
    // the kit Viewport's pan offset, M3 Task 11; the cue ring's box, palette Task 10; a menu's
    // placement, a `style` held over several lines since its filter field, read whole since
    // review R8; a floating tip's style is use-anchored.ts's anchoredStyle now, which the scan
    // does not flag)
    expect(Object.keys(OPT_OUTS)).toHaveLength(14);
    expect(OPT_OUTS["panels/history/history.css: @container (max-width: 240px) {"]).toBe(
      "container query conditions cannot read custom properties",
    );
    for (const o of Object.values(OPT_OUTS))
      expect((typeof o === "string" ? o : o.reason).trim()).not.toBe("");
  });

  it("the scanner reads multi-line and one-line declarations", () => {
    expect(cssDeclarations("a{z-index:5;border:1px solid}")).toHaveLength(2);
    const multi = cssDeclarations(
      "a {\n  transition:\n    color 1s,\n    opacity 2s,\n    top 3s;\n}",
    );
    expect(multi).toHaveLength(1);
    expect(multi[0]?.value).toBe("color 1s, opacity 2s, top 3s");
    expect(multi[0]?.line).toBe("transition: color 1s, opacity 2s, top 3s;");
    const at = cssDeclarations("@container (max-width: 460px) {\n  a { top: 0; }\n}");
    expect(at[0]).toMatchObject({ prop: "@container", value: "(max-width: 460px)" });
  });

  it("normalises wrapped var(), case and !important", () => {
    const [wrapped] = cssDeclarations("a { z-index: var(\n    --k-z-tip\n  ); }");
    expect(wrapped?.value).toBe("var(--k-z-tip)");
    expect(tokenFindings("x.css", cssDeclarations("a { z-index: var(\n --k-z-tip\n ); }"))).toEqual(
      [],
    );
    expect(
      tokenFindings("x.css", cssDeclarations("a { Z-INDEX: var(--k-z-tip) !important; }")),
    ).toEqual([]);
    expect(tokenFindings("x.css", cssDeclarations("a { Z-INDEX: 5 !important; }"))).toHaveLength(1);
    expect(tokenFindings("x.css", cssDeclarations("a { --dv-menu-z-index: 5; }"))).toHaveLength(1);
  });

  it("opt-outs cover exactly their count of identical findings", () => {
    const f = "a.css: border: 1px solid red;";
    expect(checkOptOuts([f], { [f]: "r" })).toEqual({ unlisted: [], stale: [], noReason: [] });
    expect(checkOptOuts([f, f], { [f]: "r" }).unlisted).toEqual([f]);
    expect(checkOptOuts([f, f], { [f]: { reason: "r", count: 2 } }).unlisted).toEqual([]);
    expect(checkOptOuts([f], { [f]: { reason: "r", count: 2 } }).stale).toEqual([f]);
    expect(checkOptOuts([], { [f]: "r" }).stale).toEqual([f]);
    expect(checkOptOuts([f], { [f]: " " }).noReason).toEqual([f]);
    const two = "a { transition:\n color 1s; }\n b { transition:\n top 2s; }";
    const lines = cssDeclarations(two).map((d) => d.line);
    expect(new Set(lines).size).toBe(2);
  });

  it('stripComments survives an apostrophe in JSX text and a /"/ regex', () => {
    const jsx = "<p>Don't</p>\n// 12px here\nconst a = 1;";
    expect(stripComments(jsx, "ts")).not.toContain("12px");
    expect(stripComments(jsx, "ts").split("\n")).toHaveLength(3);
    const re = 'const r = /"/;\n// 12px here\nconst b = 2;';
    expect(stripComments(re, "ts")).not.toContain("12px");
    expect(stripComments("const s = `a // b`; // gone", "ts")).toBe("const s = `a // b`;        ");
    expect(stripComments("const u = 'http://x'; // gone", "ts")).not.toContain("gone");
  });

  it("selectedClasses lists each class once, skipping strings and attributes", () => {
    const css =
      '/* .nope */ .a, .b:hover > .c { top: 0 }\n@media (x) { .a.d[data-x=".e"] { top: 0 } }\n.f::before { content: ".g" }';
    expect(selectedClasses(css)).toEqual(["a", "b", "c", "d", "f"]);
  });

  it("findings and opt-out keys use / on every OS", () => {
    expect(rel(join(UI_DIR, "a", "b.css"))).toBe("a/b.css");
    const dir = dirname(fileURLToPath(import.meta.url));
    for (const name of readdirSync(dir).filter((n) => /^look-.*\.test\.ts$/.test(n))) {
      const block =
        /OPT_OUTS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(readFileSync(join(dir, name), "utf8"))?.[1] ?? "";
      expect(block, name).not.toContain("\\");
    }
  });

  it("the guard catches units", () => {
    const one = (css: string): string[] => [
      ...pxFindings("x.css", cssDeclarations(`a{${css}}`)),
      ...tokenFindings("x.css", cssDeclarations(`a{${css}}`)),
    ];
    for (const bad of [
      "border: 1px solid var(--k-line)",
      "z-index: 3",
      "box-shadow: 0 1px 0 var(--k-line)",
      "border-radius: 3px",
      "font-size: 12px",
      "margin: 0 -2px",
      "top: calc(-1px)",
      "width: 10PX",
      "padding: var(--k-space-1, 4px)",
      "padding: var(--a, var(--b, 4px))",
      "width: 2rem",
      "letter-spacing: -0.01em",
      "Z-INDEX: 3",
      "--dv-menu-z-index: 3",
      "--dock-z: 3",
      "--k-z: 3",
    ])
      expect(new Set(one(bad)).size, bad).toBe(1);
    for (const ok of [
      "margin: 0",
      "width: var(--k-icon)",
      "padding: calc(var(--k-space-1) - var(--k-line-w))",
      "padding: var(--k-space-1, var(--k-space-2))",
      "z-index: var(--k-z-tip) !important",
      "line-height: 1.5",
    ])
      expect(one(ok), ok).toEqual([]);
  });

  it("the TS guard catches px templates and numeric style props", () => {
    const f = (src: string): string[] => tsLengthFindings("/x/a.tsx", src);
    expect(f("const a = `${n}px`;")).toHaveLength(1);
    expect(f('const a = "12px";')).toHaveLength(1);
    expect(f("<a style={{ width: 12 }} />")).toHaveLength(1);
    expect(f("<a style={{ zIndex: z }} />")).toHaveLength(1);
    expect(f("<a style={{ width: `${p}%` }} />")).toEqual([]);
    expect(f('<a style={{ width: "var(--k-icon)" }} />')).toEqual([]);
    expect(f("// 12px\nconst a = 1;")).toEqual([]);
  });

  it("the TS guard catches px added, held in a variable, spread or written to el.style", () => {
    const f = (src: string): string[] => tsLengthFindings("/x/a.tsx", src);
    for (const bad of [
      'el.style.width = n + "px";',
      "const w = String(n) + 'px';",
      'const w = `${n}` + "rem";',
      'const w = "".concat(n, "px");',
      "const s = { width: 12 };\n<a style={s} />",
      "const s: CSSProperties = {\n  height: h,\n};\n<a style={s} />",
      "const base = { left: x };\n<a style={{ ...base }} />",
      "<a style={on ? undefined : { inlineSize: w }} />",
      "<a style={\n  pos ? { left: pos.left } : {}\n} />",
      "<a style={{ transform: `${a}`, width: n }} />",
      "<a style={{ a: f({ b }), width: n }} />",
      'React.createElement("a", { style: { top: y } });',
      "el.style.width = w;",
      "el.style.marginTop = String(n);",
      'el.style["min-width"] = w;',
      'el.style.setProperty("width", w);',
      "const s = el.style;\ns.left = x;",
      "const { style } = el;\nstyle.top = y;",
      'createElement("a", { style: {\n  top: y,\n} });',
      "const p = { style: on ? { left: x } : undefined };",
      "type P = { a: 1 };\n<a style={{ width: n }} />",
      // a type word in a string or in JSX text starts no type (PR #101 review)
      '<p title="interface Foo">x</p>\n<a style={{ width: n }} />',
      'const a = "type x =";\n<a style={{ width: n }} />',
      "interface P { a: number }\nconst s = { width: w };\n<a style={s} />",
      // a held value that goes on over several lines (review R8: the menu's placement)
      "const style: CSSProperties | undefined = inline\n  ? undefined\n  : (pos ?? { left: at.x });\n<a style={style} />",
      "const s =\n  pos ?? { top: y };\n<a style={s} />",
      "const s = on &&\n  { width: w };\n<a style={s} />",
    ])
      expect(f(bad).length, bad).toBeGreaterThan(0);
    for (const ok of [
      "<a style={{ lineHeight: 1.5 }} />",
      "<a style={{ width: 0 }} />",
      "<a style={{ flex: 1, opacity: 0.5 }} />",
      '<a style={{ width: "var(--k-icon)" }} />',
      'el.style.width = "";',
      'el.style.transformOrigin = "0 0";',
      'el.style.setProperty("--k-room", shift);',
      "el.style.opacity = x;",
      "const s = { color: c };\n<a style={s} />",
      'const unit = "px-free";',
      "interface P { style: { width: number } }",
      "type P = {\n  style: { width: number; height: number };\n};",
      "type Q = { style?: { minWidth: string, gap: boolean } };",
      // a type, whatever its name, is not a value (#24)
      "interface P { style: { width: Length } }",
      'type P = {\n  style: { width: Length; minHeight: CSSProperties["minHeight"] };\n};',
      "export interface Q extends R {\n  style: { inlineSize: Size<number> };\n}",
      "el.style.width = null;",
      'const p = { style: "a", width: n };',
      "const q = { style: s, width: n };",
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("what a spread brings in is reported once, on the object's own line", () => {
    const lines = (src: string): string[] =>
      tsLengthFindings("/x/a.tsx", src).map((l) => l.replace(/^.*a\.tsx: /, ""));
    expect(lines("const p = { style: { width: w } };\n<div {...p} />")).toEqual([
      "const p = { style: { width: w } };",
    ]);
    expect(lines('const p = { title: "12px" };\n<div {...p} />')).toEqual([
      'const p = { title: "12px" };',
    ]);
    // a spread inside a style expression is read in place and reported where it is used
    expect(lines("const base = { width: w };\n<div style={{ ...base }} />")).toEqual([
      "<div style={{ ...base }} />",
    ]);
  });

  it("a multi-line literal is keyed by its whole text, so two never share a key", () => {
    const f = (src: string): string[] => tsLengthFindings("/x/a.tsx", src);
    const two = f("const a = `\n  top: 1px;\n`;\nconst a = `\n  top: 2px;\n`;");
    expect(two).toHaveLength(2);
    expect(new Set(two).size).toBe(2);
    expect(two[0]?.endsWith("a.tsx: const a = ` top: 1px; `")).toBe(true);
  });
});

describe("joinStrings", () => {
  it("joins literal + literal of one quote kind", () => {
    expect(joinStrings('const c = "k-" + "badge";')).toBe('const c = "k-badge";');
    expect(joinStrings("const c = 'k-' + 'ba' + 'dge';")).toBe("const c = 'k-badge';");
  });

  it("joins across quote kinds, keeping the text a valid literal", () => {
    expect(joinStrings('const c = `bad` + "ge";')).toBe("const c = `badge`;");
    expect(joinStrings('const c = "bad" + `ge`;')).toBe("const c = `badge`;");
    expect(joinStrings('const c = `a${x}` + "b";\nnext();')).toBe("const c = `a${x}b`;\nnext();");
    expect(joinStrings('const c = \'say "hi"\' + "!";')).toBe('const c = "say \\"hi\\"!";');
    expect(joinStrings('const c = "`${a}`" + `x`;')).toBe("const c = `\\`\\${a}\\`x`;");
  });

  it("never reads a literal made of + as a join", () => {
    expect(joinStrings('keys.join("+");')).toBe('keys.join("+");');
    expect(joinStrings('s.split(" + ");')).toBe('s.split(" + ");');
    expect(joinStrings('const a = "+" + "+";')).toBe('const a = "++";');
    expect(joinStrings('const c = "k-ba".concat("dge", t);')).toBe('const c = "k-badge", t);');
    expect(joinStrings('const c = `k-ba`.concat("dge", t);')).toBe("const c = `k-badge`, t);");
  });

  it("leaves a join with a value alone", () => {
    expect(joinStrings('const t = "Open " + name;')).toBe('const t = "Open " + name;');
    expect(joinStrings("const t = a + b;")).toBe("const t = a + b;");
  });
});

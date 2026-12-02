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
  cssDeclarations,
  finding,
  hasRawLength,
  joinStrings,
  type OptOut,
  rel,
  selectedClasses,
  stripComments,
  UI_DIR,
  uiSources,
  withoutVars,
} from "./look-scan.js";

/** Opt-outs: `"<path>: <source line>": "<reason>"`. A stale entry fails like a violation. */
const MEASURED = "measured pixel geometry (a drag box or Dockview element), not a design value";
const OPT_OUTS: Record<string, OptOut> = {
  "panels/preview/preview.css: @container (max-width: 460px) {":
    "container query conditions cannot read custom properties",
  "layout/Overlay.tsx: style={{ transform: `translate(${ghost.x}px, ${ghost.y}px)` }}": MEASURED,
  "layout/Overlay.tsx: style={{ left: scrim.x, top: scrim.y, width: scrim.w, height: scrim.h }}":
    MEASURED,
  "layout/Overlay.tsx: style={{ left: b.x, top: b.y, width: b.w, height: b.h }}": MEASURED,
  "layout/Overlay.tsx: style={{ left: b.x, top: b.y }}": MEASURED,
  "layout/dockview-adapter.ts: left: `${d.left}px`,": MEASURED,
  "layout/dockview-adapter.ts: top: `${d.top}px`,": MEASURED,
  "layout/dockview-adapter.ts: width: `${d.width}px`,": MEASURED,
  "layout/dockview-adapter.ts: height: `${d.height}px`,": MEASURED,
  "layout/dockview-adapter.ts: el.style.transform = `translate(${o.left - n.left}px,${o.top - n.top}px) scale(${o.width / n.width},${o.height / n.height})`;":
    "a FLIP animation between measured boxes, not a design value",
  'panels/preview/PreviewPanel.tsx: <div className="k-preview-stage" style={{ width: stageW, height: stageH }}>':
    "the picture's size is computed from the panel and the video size",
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
    if (/(^|-)z-index$/.test(prop)) return !/^var\(--k-z-[\w-]+\)$/.test(v);
    if (prop === "box-shadow") return !(v === "none" || /^var\(--k-shadow[\w-]*\)$/.test(v));
    if (/radius$/.test(prop))
      return !(v === "0" || v === "0px" || /^var\(--k-radius[\w-]*\)$/.test(v));
    if (prop === "font-size" || /-font-size$/.test(prop))
      return !(v === "inherit" || /^var\(--k-text-[\w-]+\)$/.test(v));
    return false;
  };
  return decls.filter(bad).map((d) => finding(file, d.line));
}

const LENGTH_PROPS =
  "left|top|right|bottom|inset|width|height|minWidth|maxWidth|minHeight|maxHeight|margin\\w*|padding\\w*|gap|fontSize|zIndex|borderRadius|borderWidth|lineHeight|flexBasis";

/**
 * In .ts/.tsx: a px, rem or em length in a string or template literal (`${n}px` too), and every
 * JSX `style={{ ... }}` that sets a length property to a number or an expression rather than a
 * string (React turns those into px). A multi-line template is reported on the line it starts.
 */
function tsLengthFindings(file: string, source: string): string[] {
  const text = stripComments(source, "ts");
  const lines = text.split("\n");
  const lineAt = (index: number): string =>
    lines[text.slice(0, index).split("\n").length - 1] ?? "";
  const strings = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
  const literal = [...text.matchAll(strings)]
    .filter((m) => hasRawLength(m[0].replace(/\$\{[^}]*\}/g, "1")))
    .map((m) => finding(file, lineAt(m.index)));
  const numeric = [...text.matchAll(/style=\{\{([\s\S]*?)\}\}/g)]
    .filter((m) => new RegExp(`\\b(?:${LENGTH_PROPS})\\s*:\\s*(?![\\s"'\`])`).test(m[1] ?? ""))
    .map((m) => finding(file, lineAt(m.index)));
  return [...literal, ...numeric];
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
    // 1 CSS (container queries cannot read custom properties) and 10 measured-geometry sites in TS
    expect(Object.keys(OPT_OUTS)).toHaveLength(11);
    expect(OPT_OUTS["panels/preview/preview.css: @container (max-width: 460px) {"]).toBe(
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

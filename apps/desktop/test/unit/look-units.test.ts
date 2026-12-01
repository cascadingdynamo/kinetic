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
  rel,
  stripComments,
  UI_DIR,
  uiFiles,
} from "./look-scan.js";

/** Opt-outs: `"<path>: <source line>": "<reason>"`. A stale entry fails like a violation. */
const OPT_OUTS: Record<string, string> = {
  "panels/preview/preview.css: @container (max-width: 460px) {":
    "container query conditions cannot read custom properties",
};

const TOKENS = join(UI_DIR, "look", "tokens.css");
const cssFiles = (): string[] => uiFiles(/\.css$/).filter((f) => f !== TOKENS);

/** A value with every `var(...)` (nested too) removed. */
function withoutVars(value: string): string {
  let out = value;
  for (;;) {
    const next = out.replace(/var\([^()]*\)/g, "");
    if (next === out) return out;
    out = next;
  }
}

function rawPx(text: string): boolean {
  return [...text.matchAll(/(?<![\w.-])(\d*\.?\d+)px\b/g)].some((m) => Number(m[1]) !== 0);
}

/** Declarations that hold a raw px (not 0px) outside a var(). */
function pxFindings(file: string, decls: CssDeclaration[]): string[] {
  return decls.filter((d) => rawPx(withoutVars(d.value))).map((d) => finding(file, d.line));
}

/** Declarations whose z-index, shadow, radius or font size is not a single token. */
function tokenFindings(file: string, decls: CssDeclaration[]): string[] {
  const bad = ({ prop, value }: CssDeclaration): boolean => {
    const v = value.trim();
    if (prop === "z-index" || prop === "--dv-overlay-z-index")
      return !/^var\(--k-z-[\w-]+\)$/.test(v);
    if (prop === "box-shadow") return !(v === "none" || /^var\(--k-shadow[\w-]*\)$/.test(v));
    if (/radius$/.test(prop))
      return !(v === "0" || v === "0px" || /^var\(--k-radius[\w-]*\)$/.test(v));
    if (prop === "font-size" || /-font-size$/.test(prop))
      return !(v === "inherit" || /^var\(--k-text-[\w-]+\)$/.test(v));
    return false;
  };
  return decls.filter(bad).map((d) => finding(file, d.line));
}

/** `\d+px` inside a string or template literal in .ts/.tsx. */
function tsPxFindings(file: string, source: string): string[] {
  const text = stripComments(source, "ts");
  const lines = text.split("\n");
  const strings = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
  return [...text.matchAll(strings)]
    .filter((m) => rawPx(m[0]))
    .map((m) => finding(file, lines[text.slice(0, m.index).split("\n").length - 1] ?? ""));
}

describe("look units", () => {
  it("no raw px outside tokens.css", () => {
    const found = [
      ...cssFiles().flatMap((f) => pxFindings(f, cssDeclarations(readFileSync(f, "utf8")))),
      ...uiFiles(/\.tsx?$/).flatMap((f) => tsPxFindings(f, readFileSync(f, "utf8"))),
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
    expect(OPT_OUTS).toEqual({
      "panels/preview/preview.css: @container (max-width: 460px) {":
        "container query conditions cannot read custom properties",
    });
    for (const reason of Object.values(OPT_OUTS)) expect(reason.trim()).not.toBe("");
  });

  it("the scanner reads multi-line and one-line declarations", () => {
    expect(cssDeclarations("a{z-index:5;border:1px solid}")).toHaveLength(2);
    const multi = cssDeclarations(
      "a {\n  transition:\n    color 1s,\n    opacity 2s,\n    top 3s;\n}",
    );
    expect(multi).toHaveLength(1);
    expect(multi[0]?.value).toBe("color 1s, opacity 2s, top 3s");
    const at = cssDeclarations("@container (max-width: 460px) {\n  a { top: 0; }\n}");
    expect(at[0]).toMatchObject({ prop: "@container", value: "(max-width: 460px)" });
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
    ])
      expect(new Set(one(bad)).size, bad).toBe(1);
    for (const ok of [
      "margin: 0",
      "width: var(--k-icon)",
      "padding: calc(var(--k-space-1) - var(--k-line-w))",
    ])
      expect(one(ok), ok).toEqual([]);
  });
});

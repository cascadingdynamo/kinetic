/**
 * Guard: no accent side stripes (a coloured bar down one side of a card, toast or notice). Two
 * forms: a left/right border (`border-left`, `border-inline-start`, ...) and an inset box-shadow
 * that is offset sideways only (`inset 4px 0 0 colour`, also as a token). A top edge
 * (`inset 0 2px 0 colour`, the active tab) and a full ring (`inset 0 0 0 1px`) are not stripes.
 * Also the forms that set one side through a list: a four-value `border-width`, `border-style` or
 * `border-color` whose right and left differ, and a two-value `border-inline-width`/`-style`/
 * `-color` whose start and end differ.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { finding, rel, stripComments, UI_DIR, uiSources } from "./look-scan.js";

const SIDE_BORDER = /(?:^|[\s;{])border-(?:left|right|inline-start|inline-end)(?:-[a-z]+)?\s*:/i;

const SIDE_LIST = /(?:^|[\s;{])border-(width|style|color)\s*:\s*([^;}]*)/i;
const INLINE_LIST = /(?:^|[\s;{])border-inline-(?:width|style|color)\s*:\s*([^;}]*)/i;

/**
 * The exemptions, by the owner's decision of 2026-12-02: the drag overlay's indicators are
 * functional marks, not decorative accent stripes. The slot's 2px edge on the seam marks where
 * the dragged panel opens; the keep's 2px dashed line on a vertical seam marks a drop that
 * changes nothing (and is not accent). Exactly these lines, each only inside its own rule.
 */
export const INDICATORS: Record<string, string> = {
  "layout/layout.css: border-left: var(--k-line-w-strong) solid var(--k-drag-slot-edge);":
    '.k-drag-slot[data-edge="left"]',
  "layout/layout.css: border-right: var(--k-line-w-strong) solid var(--k-drag-slot-edge);":
    '.k-drag-slot[data-edge="right"]',
  "layout/layout.css: border-left-width: var(--k-line-w-strong);": '.k-drag-keep[data-o="v"]',
};

/** Splits on spaces outside parentheses. */
function parts(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of value) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === " " && depth === 0) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

const isZero = (s: string | undefined): boolean =>
  s !== undefined && /^[-+]?0(?:\.0+)?[a-z%]*$/i.test(s);

/** True when a shadow value has a sideways-only inset layer. */
export function sideInsetShadow(value: string): boolean {
  return value.split(/,(?![^(]*\))/).some((layer) => {
    const p = parts(layer.trim().replace(/\s+/g, " "));
    if (!p.includes("inset")) return false;
    const lens = p.filter((t) => t !== "inset" && /^(?:[-+]?[\d.]|var\(|calc\()/.test(t));
    return !isZero(lens[0]) && isZero(lens[1]);
  });
}

export function stripeFindings(file: string, text: string): string[] {
  const out: string[] = [];
  const lines = stripComments(text, "css").split("\n");
  lines.forEach((line) => {
    if (SIDE_BORDER.test(line)) out.push(finding(file, line));
    const list = SIDE_LIST.exec(line);
    if (list) {
      const p = parts((list[2] as string).trim());
      if (p.length === 4 && p[1] !== p[3]) out.push(finding(file, line));
    }
    const inline = INLINE_LIST.exec(line);
    if (inline) {
      const p = parts((inline[1] as string).trim());
      if (p.length === 2 && p[0] !== p[1]) out.push(finding(file, line));
    }
    const m = /(?:box-shadow|--k-shadow[\w-]*)\s*:\s*([^;}]*)/i.exec(line);
    if (m && sideInsetShadow(m[1] as string)) out.push(finding(file, line));
  });
  return out;
}

describe("no accent side stripes", () => {
  it("no stylesheet draws one", () => {
    const found = uiSources("css").flatMap((f) => stripeFindings(f, readFileSync(f, "utf8")));
    expect(found.filter((f) => !(f in INDICATORS))).toEqual([]);
    // the exemption is not stale: each indicator line is still there, once
    expect(found.filter((f) => f in INDICATORS).sort()).toEqual(Object.keys(INDICATORS).sort());
    expect(uiSources("css").map(rel)).toContain("look/kit.css");
  });

  it("the indicator exemption holds exactly the slot's left and right edges and the vertical keep, each inside its own rule", () => {
    expect(Object.keys(INDICATORS)).toHaveLength(3);
    const css = stripComments(readFileSync(join(UI_DIR, "layout", "layout.css"), "utf8"), "css");
    for (const [key, selector] of Object.entries(INDICATORS)) {
      const line = key.replace(/^layout\/layout\.css: /, "");
      const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) =>
        (m[2] as string).split("\n").some((l) => l.trim() === line),
      );
      expect(
        rules.map((m) => (m[1] as string).trim()),
        key,
      ).toEqual([selector]);
    }
  });

  it("the guard catches each form", () => {
    const f = "x.css";
    for (const css of [
      ".a { border-left: 4px solid var(--k-accent); }",
      ".a { border-left-color: var(--k-warn); }",
      ".a { border-inline-start: var(--k-space-1) solid var(--k-bad); }",
      ".a { border-right: 3px solid red; }",
      ".a { box-shadow: inset 4px 0 0 var(--k-accent); }",
      ".a { box-shadow: inset var(--k-space-1) 0 0 0 var(--k-ok); }",
      ".a { box-shadow: var(--k-shadow), inset -3px 0 0 red; }",
      ":root { --k-shadow-side: inset 4px 0 0 var(--k-accent); }",
      ".a { border-width: 0 0 0 2px; }",
      ".a { border-width: var(--k-line-w) 0 var(--k-line-w) var(--k-line-w-strong); }",
      ".a { border-color: transparent transparent transparent var(--k-accent); }",
      ".a { border-style: none none none solid; }",
      ".a { border-inline-width: 2px 0; }",
      ".a { border-inline-color: var(--k-accent) transparent; }",
    ])
      expect(stripeFindings(f, css), css).toHaveLength(1);
  });

  it("the guard leaves edges and rings alone", () => {
    const f = "x.css";
    for (const css of [
      ".a { border-bottom: 1px solid var(--k-line); }",
      ".a { border-top: 1px solid var(--k-line); }",
      ".a { box-shadow: inset 0 var(--k-line-w-strong) 0 var(--k-accent); }",
      ".a { box-shadow: inset 0 0 0 1px var(--k-line); }",
      ".a { box-shadow: var(--k-shadow); }",
      "/* border-left: 4px solid red; */",
      ".a { border-width: 0 var(--k-line-w) var(--k-line-w); }",
      ".a { border-width: 1px 2px 1px 2px; }",
      ".a { border-width: 0 calc(var(--k-line-w-strong) / 2); }",
      ".a { border-inline-width: 2px; }",
    ])
      expect(stripeFindings(f, css), css).toEqual([]);
  });
});

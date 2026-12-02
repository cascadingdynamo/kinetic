/**
 * Guard: no accent side stripes (a coloured bar down one side of a card, toast or notice). Two
 * forms: a left/right border (`border-left`, `border-inline-start`, ...) and an inset box-shadow
 * that is offset sideways only (`inset 4px 0 0 colour`, also as a token). A top edge
 * (`inset 0 2px 0 colour`, the active tab) and a full ring (`inset 0 0 0 1px`) are not stripes.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { finding, rel, stripComments, uiSources } from "./look-scan.js";

const SIDE_BORDER = /(?:^|[\s;{])border-(?:left|right|inline-start|inline-end)(?:-[a-z]+)?\s*:/i;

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
    const m = /(?:box-shadow|--k-shadow[\w-]*)\s*:\s*([^;}]*)/i.exec(line);
    if (m && sideInsetShadow(m[1] as string)) out.push(finding(file, line));
  });
  return out;
}

describe("no accent side stripes", () => {
  it("no stylesheet draws one", () => {
    const found = uiSources("css").flatMap((f) => stripeFindings(f, readFileSync(f, "utf8")));
    expect(found).toEqual([]);
    expect(uiSources("css").map(rel)).toContain("look/kit.css");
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
    ])
      expect(stripeFindings(f, css), css).toEqual([]);
  });
});

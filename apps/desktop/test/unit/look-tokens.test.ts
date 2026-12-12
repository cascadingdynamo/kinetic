/**
 * Single-source colours: every colour in the UI comes from the base tokens in look/tokens.css.
 * No colour literal (hex, rgb/hsl/oklch functions, named colours) anywhere else under src/ui,
 * and in tokens.css only the base block holds literals; everything else is derived.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { finding, stripComments, UI_DIR, uiFiles, uiSources } from "./look-scan.js";

const tokensFile = join(UI_DIR, "look", "tokens.css");

const NAMED = [
  "white",
  "black",
  "red",
  "green",
  "blue",
  "orange",
  "yellow",
  "gray",
  "grey",
  "silver",
  "purple",
  "pink",
  "coral",
  "tomato",
];
const LITERAL = new RegExp(
  [
    "#[0-9a-fA-F]{3,8}\\b",
    "%23[0-9a-fA-F]{3,8}\\b", // url-encoded hex inside data: URIs
    "\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\\(",
    `[:\\s,='"(](?:${NAMED.join("|")})\\b(?![-\\w])`,
  ].join("|"),
  "i",
);

/** Lines with a colour literal; comments are skipped, color-mix's `in oklab` is not a literal. */
function literals(text: string, kind: "css" | "ts" = "ts"): string[] {
  return stripComments(text, kind)
    .split("\n")
    .map((l) => l.replace(/in oklab/g, ""))
    .filter((l) => LITERAL.test(l))
    .map((l) => l.trim());
}

describe("look tokens", () => {
  it("no colour literal outside tokens.css under src/ui", () => {
    const found = [...uiSources("css"), ...uiSources("script"), ...uiFiles(/\.html$/)]
      .filter((f) => f !== tokensFile)
      .flatMap((f) =>
        literals(readFileSync(f, "utf8"), /\.(?:[mc]?[jt]s|[jt]sx)$/.test(f) ? "ts" : "css").map(
          (l) => finding(f, l),
        ),
      );
    expect(found).toEqual([]);
  });

  it("in tokens.css only the base block has colour literals, the accent exactly once", () => {
    const css = readFileSync(tokensFile, "utf8");
    const [base = "", rest = ""] = css.split(/\/\* =====\s*Derived/);
    expect(literals(rest, "css")).toEqual([]);
    const accent = /--k-accent:\s*(#[0-9a-f]{6})/i.exec(base)?.[1];
    expect(accent).toBeDefined();
    const all = css.toLowerCase().split((accent as string).toLowerCase()).length - 1;
    expect(all).toBe(1);
  });

  it("the guard catches literals", () => {
    expect(literals("a { color: #ff6a4d; }")).toHaveLength(1);
    expect(literals("a { background: rgb(1 2 3); }")).toHaveLength(1);
    expect(literals("a { background: white; }")).toHaveLength(1);
    expect(literals(`<path stroke="red" />`)).toHaveLength(1);
    expect(literals("a { color: color-mix(in oklab, var(--k-text) 5%, transparent); }")).toEqual(
      [],
    );
    expect(literals("a { white-space: nowrap; }")).toEqual([]);
  });
});

it("waveforms, group links and key diamonds share the tested clip foreground", () => {
  const css = readFileSync(join(UI_DIR, "look", "kit.css"), "utf8");
  for (const [name, property] of [
    ["group", "color"],
    ["keys", "color"],
    ["wave-mid", "stroke"],
    ["wave-shape", "fill"],
  ]) {
    const rule = css.split(`.k-tlclip-${name} {`)[1]?.split("}")[0];
    expect(rule).toContain(`${property}: var(--k-tlclip-wave)`);
  }
});

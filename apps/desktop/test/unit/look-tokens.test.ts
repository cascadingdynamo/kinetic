/**
 * Single-source colours: every colour in the UI comes from the base tokens in look/tokens.css.
 * No colour literal (hex, rgb/hsl/oklch functions, named colours) anywhere else under src/ui,
 * and in tokens.css only the base block holds literals; everything else is derived.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const uiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "ui");
const tokensFile = join(uiDir, "look", "tokens.css");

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

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(css|tsx?|html)$/.test(n) ? [p] : [];
  });
}

/** Lines with a colour literal; comments are skipped, color-mix's `in oklab` is not a literal. */
function literals(text: string): string[] {
  const noComments = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return noComments
    .split("\n")
    .map((l) => l.replace(/in oklab/g, ""))
    .filter((l) => LITERAL.test(l))
    .map((l) => l.trim());
}

describe("look tokens", () => {
  it("no colour literal outside tokens.css under src/ui", () => {
    const found = files(uiDir)
      .filter((f) => f !== tokensFile)
      .flatMap((f) => literals(readFileSync(f, "utf8")).map((l) => `${relative(uiDir, f)}: ${l}`));
    expect(found).toEqual([]);
  });

  it("in tokens.css only the base block has colour literals, the accent exactly once", () => {
    const css = readFileSync(tokensFile, "utf8");
    const [base = "", rest = ""] = css.split(/\/\* =====\s*Derived/);
    expect(literals(rest)).toEqual([]);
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

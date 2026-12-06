/**
 * The code views' look comes from the design tokens only (plan Task 25A): every value of the
 * theme map and the highlight table is a token (`var(--k-*)`, alone or in `calc()`) or a keyword
 * that is no colour or size of its own, and every token it names exists in look/tokens.css. The
 * look guards read the file too; this check reads the data, so a value built in code can't slip by.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CODE_HIGHLIGHT, CODE_THEME, tagOf } from "../../src/ui/code/view/theme.js";

const TOKENS = readFileSync(join(import.meta.dirname, "../../src/ui/look/tokens.css"), "utf8");
const defined = new Set([...TOKENS.matchAll(/(--k-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));

/** Words that set no colour, size or font of their own. */
const KEYWORDS = new Set(["none", "0", "100%", "inherit", "stable", "absolute", "italic"]);

/** Why `value` isn't from the tokens, or null. */
function notToken(value: string): string | null {
  if (KEYWORDS.has(value)) return null;
  // calc() of tokens, a sign, -1, a border's style, and character widths (not a raw size)
  const rest = value
    .replace(/var\(--k-[a-z0-9-]+\)/g, "")
    .replace(/calc\(|\)|\*|\+|-1|\s|solid|\b\d+ch\b|\b0\b/g, "");
  return rest === "" ? null : `"${value}" has "${rest}" that is no token`;
}

const values = [
  ...Object.values(CODE_THEME).flatMap((s) => Object.values(s)),
  ...CODE_HIGHLIGHT.flatMap((h) => Object.values(h.style)),
];

describe("the code views' look", () => {
  it("uses only tokens", () => {
    expect(values.map(notToken).filter((x) => x !== null)).toEqual([]);
  });

  it("names only tokens that exist", () => {
    const used = values.flatMap((v) =>
      [...v.matchAll(/var\((--k-[a-z0-9-]+)\)/g)].map((m) => m[1]),
    );
    expect(used.filter((t) => !defined.has(t))).toEqual([]);
  });

  it("the syntax colours are the --k-syntax-* tokens (and the code text)", () => {
    for (const h of CODE_HIGHLIGHT)
      expect(h.style.color).toMatch(/^var\(--k-(syntax-[a-z]+|code-text)\)$/);
  });

  it("every highlight names a Lezer tag", () => {
    for (const h of CODE_HIGHLIGHT)
      for (const name of h.tags) expect(() => tagOf(name)).not.toThrow();
  });

  it("the guard itself catches a raw value", () => {
    expect(notToken("#fff")).not.toBeNull();
    expect(notToken("1.5")).not.toBeNull();
    expect(notToken("12px")).not.toBeNull();
    expect(notToken("var(--k-line-w) solid var(--k-line)")).toBeNull();
  });
});

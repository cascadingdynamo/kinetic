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
const KEYWORDS = new Set([
  "none",
  "0",
  "100%",
  "inherit",
  "stable",
  "absolute",
  "italic",
  "transparent",
]);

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

/** A token's colour (sRGB 0..1): a base hex, an alias, or `color-mix(in oklab, A p%, B)`. */
function colourOf(name: string): [number, number, number] {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(TOKENS);
  if (!m) throw new Error(`no token ${name}`);
  const v = (m[1] as string).replace(/\s+/g, " ").trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const n = Number.parseInt(hex[1] as string, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const alias = /^var\((--k-[\w-]+)\)$/.exec(v);
  if (alias) return colourOf(alias[1] as string);
  const mix = /^color-mix\(in oklab, var\((--k-[\w-]+)\) ([\d.]+)%, var\((--k-[\w-]+)\)\)$/.exec(v);
  if (mix) {
    const p = Number(mix[2]) / 100;
    const a = toOklab(colourOf(mix[1] as string));
    const b = toOklab(colourOf(mix[3] as string));
    return fromOklab(
      [0, 1, 2].map((i) => (a[i] as number) * p + (b[i] as number) * (1 - p)) as [
        number,
        number,
        number,
      ],
    );
  }
  throw new Error(`can't read ${name}: ${v}`);
}
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
};
function toOklab([r, g, b]: [number, number, number]): [number, number, number] {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function fromOklab([L, a, b]: [number, number, number]): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}
const luminance = (c: [number, number, number]) =>
  0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe("the code views' colours can be read (WCAG 1.4.3, 25A review M2)", () => {
  const syntax = [...TOKENS.matchAll(/(--k-syntax-[a-z]+)\s*:/g)].map((m) => m[1] as string);

  it("every syntax colour and the code text is at least 4.5:1 on both code surfaces", () => {
    expect(syntax.length).toBeGreaterThanOrEqual(8);
    const low: string[] = [];
    for (const fg of [...syntax, "--k-code-text", "--k-code-gutter"])
      for (const bg of ["--k-code-bg", "--k-code-read-bg"]) {
        const c = contrast(colourOf(fg), colourOf(bg));
        if (c < 4.5) low.push(`${fg} on ${bg}: ${c.toFixed(2)}`);
      }
    expect(low).toEqual([]);
  });

  it("a string or a number is a tint, not a status colour itself", () => {
    for (const [t, tone] of [
      ["--k-syntax-string", "--k-ok"],
      ["--k-syntax-number", "--k-warn"],
    ] as const)
      expect(colourOf(t).map((x) => Math.round(x * 255))).not.toEqual(
        colourOf(tone).map((x) => Math.round(x * 255)),
      );
  });

  it("the colour reader mixes in oklab as the browser does (a 50% mix of black and white)", () => {
    // oklab's middle grey is about #636363
    const L = toOklab([0, 0, 0]).map((x, i) => (x + (toOklab([1, 1, 1])[i] as number)) / 2);
    expect(Math.round((fromOklab(L as [number, number, number])[0] as number) * 255)).toBe(99);
  });
});

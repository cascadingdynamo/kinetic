/**
 * Narrow panels, from the real stylesheets and markup, without a window. An integration test
 * measures the switches at four widths, but only in the fonts of the machine it runs on. The
 * narrow rules are in `ch`, so here the digits' width varies too: Windows' font is narrower than a
 * Mac's, and there an on/off row's switch once stood 18 px left of the headers'.
 *
 * The narrow width is one value (review m5). Container query conditions can't read a token, so
 * the kit's narrow rule (kit.css: a field's name stacks over its box) and the Inspector's own
 * (inspector.css: its rows do the same) each write the width out. They must agree, or a row and
 * the field in it would stack at different panel widths.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FoldHeader } from "../../src/ui/look/kit/FoldHeader.js";
import { SectionSwitch } from "../../src/ui/look/kit/SectionSwitch.js";
import type { Text } from "../../src/ui/look/kit/text.js";
import { ValueRows } from "../../src/ui/panels/inspector/fields.js";
import type { RowContext } from "../../src/ui/panels/inspector/row-context.js";
import {
  all,
  classesOf,
  cut,
  declared,
  type El,
  lineage,
  parseMarkup,
  type Rule,
  rulesOf,
} from "./look-cascade.js";
import { tokensOf, written } from "./look-colour.js";
import { stripComments, UI_DIR } from "./look-scan.js";

const widths = (file: string): string[] =>
  [
    ...stripComments(readFileSync(join(UI_DIR, file), "utf8"), "css").matchAll(
      // in ch: the section header's own narrower rule is in px
      /@container\s*\(\s*max-width:\s*([^)]+?ch)\s*\)/g,
    ),
  ].map((m) => m[1] ?? "");

describe("the narrow width", () => {
  it("the Inspector's rows stack at the kit's narrow width", () => {
    const kit = widths(join("look", "kit.css"));
    expect(kit).toHaveLength(1);
    const inspector = widths(join("panels", "inspector", "inspector.css"));
    expect(inspector.length).toBeGreaterThan(0);
    expect(new Set(inspector)).toEqual(new Set(kit));
  });
});

const css = (...at: string[]) => readFileSync(join(UI_DIR, ...at), "utf8");
const KIT = css("look", "kit.css");
const INSPECTOR = css("panels", "inspector", "inspector.css");
const TOKENS = tokensOf(css("look", "tokens.css"));
const TEXT = 13; // --k-text-md, the panel's own
const BADGE_TEXT = 11; // --k-text-xs, a badge slot's

/** A length in px: `calc()`, `max()`, px, ch and a percentage of `whole`. */
function px(value: string, ch: number, whole = 0): number {
  const words = value.match(/[\d.]+(?:px|ch|%)?|max|calc|[-+*/(),]/g) ?? [];
  const next = () => words.shift() ?? "";
  const atom = (): number => {
    const w = next();
    if (w === "calc") return atom();
    if (w === "max" || w === "(") {
      if (w === "max") next();
      let n = sum();
      while (words[0] === ",") {
        next();
        n = Math.max(n, sum());
      }
      next();
      return n;
    }
    const n = Number.parseFloat(w);
    if (Number.isNaN(n)) throw new Error(`can't read the length ${value}`);
    return w.endsWith("ch") ? n * ch : w.endsWith("%") ? (n * whole) / 100 : n;
  };
  const product = (): number => {
    let n = atom();
    while (words[0] === "*" || words[0] === "/") n = next() === "*" ? n * atom() : n / atom();
    return n;
  };
  const sum = (): number => {
    let n = product();
    while (words[0] === "+" || words[0] === "-") n = next() === "+" ? n + product() : n - product();
    return n;
  };
  return sum();
}

const words = (title: string) => title as Text<"title"> & Text<"tooltip">;
const onOff = h(SectionSwitch, {
  title: words("Clip"),
  tip: words("On"),
  checked: true,
  onChange: () => {},
});
const header = {
  title: words("Clip"),
  open: true,
  onToggle: () => {},
  controls: "b",
  extra: onOff,
};
const ctx = {
  clips: [{ clip: { id: "c", props: {} }, visual: true }],
  frame: 0,
  problems: [],
  lit: () => false,
} as unknown as RowContext;
const def = { kind: "boolean", animatable: false, default: false, words: { title: "On" } };
/** A section with a switch, its on/off value and a modifier's header with its menu button. */
const PANEL = parseMarkup(
  renderToStaticMarkup(
    h(
      "div",
      { className: "k-inspector" },
      h(FoldHeader, { ...header, badges: [null, null] }),
      h(
        "div",
        { className: "k-insp-body" },
        h(ValueRows, { def: def as never, prop: ["props", "on"], ctx }),
        h(FoldHeader, { ...header, level: 2, more: h("i") }),
      ),
    ),
  ),
);
const one = (name: string, from: El = PANEL) => {
  const el = all(from).find((e) => classesOf(e).includes(name));
  if (!el) throw new Error(`no .${name}`);
  return el;
};

/** The stylesheets' rules, read once per set of narrow rules that hold. */
const RULES = new Map<string, Rule[]>();
const given = new Map<Rule[], Map<El, Map<string, string>>>();
const rulesFor = (el: El, rules: Rule[]) => {
  const known = given.get(rules) ?? new Map<El, Map<string, string>>();
  given.set(rules, known);
  const own = known.get(el) ?? declared(el, rules, {});
  known.set(el, own);
  return own;
};

/** Where each switch starts and each header ends in a panel `width` px wide inside its scrollbar,
    in a font whose digits are `em` wide. */
function columns(width: number, em: number) {
  const ch = em * TEXT;
  const within = (max: string) => width <= px(max, ch);
  const band = ["42ch", "31ch"].map(within).join();
  const rules = RULES.get(band) ?? [...rulesOf(KIT, within), ...rulesOf(INSPECTOR, within)];
  RULES.set(band, rules);
  const style = (el: El, prop: string) => {
    const v = rulesFor(el, rules).get(prop);
    const token = (name: string) => {
      for (const at of lineage(el)) {
        const own = rulesFor(at, rules).get(name);
        if (own !== undefined) return own;
      }
      return TOKENS.get(name);
    };
    return v === undefined ? undefined : written(v, token);
  };
  const size = (el: El, prop: string, whole = 0, at = ch) =>
    px(style(el, prop) ?? "0px", at, whole);
  const pad = size(one("k-insp-body"), "padding");
  const inner = width - 2 * pad;

  const row = one("k-insp-row--switch");
  const gap = size(row, "gap");
  const room = Math.min(inner, size(row, "max-width"));
  const tracks = cut(style(row, "grid-template-columns") ?? "", /\s/).map((t) => {
    const [min, max] = /^minmax/.test(t) ? cut(t.slice(7, -1), /,/) : [t, t];
    const least = px(min as string, ch);
    return { least, most: max === "1fr" ? null : px(max as string, ch) };
  });
  let free = room - gap * (tracks.length - 1) - tracks.reduce((n, t) => n + t.least, 0);
  // what is left goes to the name first, up to its widest, then to the 1fr track
  const sizes = tracks.map((t) => {
    const more = t.most === null ? 0 : Math.max(0, Math.min(free, t.most - t.least));
    free -= more;
    return t.least + more;
  });
  const own = style(one("k-toggle", row), "grid-column");
  const nameLine = style(one("k-insp-namecell", row), "grid-column")?.startsWith("1 / -1");
  const track = own && own !== "auto" ? Number.parseInt(own, 10) : nameLine ? 1 : 2;
  const value = pad + sizes.slice(0, track - 1).reduce((n, s) => n + s + gap, 0);

  const head = (fold: El, left: number, whole: number) => {
    const between = size(fold, "gap");
    const anchor = fold.children[0] as El;
    const basis = style(anchor, "flex-basis") ?? cut(style(anchor, "flex") ?? "", /\s/)[2] ?? "";
    const slots = all(fold).filter((e) => classesOf(e).includes("k-badge-slot"));
    const badges =
      slots.reduce((n, s) => n + size(s, "width", 0, em * BADGE_TEXT), 0) +
      Math.max(0, slots.length - 1) * size(one("k-badge-row", fold), "gap");
    const menu = fold.children.some((e) => classesOf(e).includes("k-fold-more"))
      ? px(TOKENS.get("--k-control-h-sm") ?? "", ch)
      : 0;
    const rest =
      px(TOKENS.get("--k-toggle-w") ?? "", ch) +
      badges +
      menu +
      between * (fold.children.length - 1);
    const end = size(fold, "padding-right", whole);
    const title = Math.max(0, Math.min(px(basis, ch), whole - end - rest));
    return { at: left + title + between, end: left + title + rest + end };
  };
  const section = head(one("k-fold"), 0, width);
  const modifier = head(one("k-fold--sub"), pad, inner);
  return {
    switches: [section.at, value, modifier.at],
    ends: [section.end, modifier.end + pad],
  };
}

describe("the Inspector's switches stand in one column", () => {
  // digits as wide as in Segoe UI (0.54 em), Ubuntu, Noto Sans and the Mac's font (0.62 em)
  it.each([0.5, 0.54, 0.564, 0.572, 0.62, 0.65])("in a font whose digits are %f em wide", (em) => {
    const off: string[] = [];
    // 230: a 240 px panel, less its scrollbar
    for (let width = 230; width <= 700; width++) {
      const { switches, ends } = columns(width, em);
      const spread = Math.max(...switches) - Math.min(...switches);
      if (spread > 1) off.push(`${width} px: ${switches.map((x) => x.toFixed(1)).join(", ")}`);
      if (Math.max(...ends) > width + 0.01) off.push(`${width} px: a header leaves the panel`);
    }
    expect(off).toEqual([]);
  });

  it("where the column is", () => {
    expect(columns(640, 0.54).switches).toEqual([120, 120, 120]);
    expect(columns(270, 0.54).switches).toEqual([104, 104, 104]);
  });
});

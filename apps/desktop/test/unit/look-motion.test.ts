/**
 * Motion comes from tokens: CSS durations and easings are `var(--k-dur*)` / `var(--k-ease*)`,
 * every duration token is zero under reduced motion, and TS reads motion through look/motion.ts.
 * Delays that wait for something (not motion) are named constants listed in TIMERS below.
 * See docs/guide/look.md ("Motion").
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseDuration } from "../../src/ui/look/motion.js";
import {
  checkOptOuts,
  cssDeclarations,
  finding,
  inKit,
  type OptOut,
  rel,
  stripComments,
  UI_DIR,
  uiFiles,
  withoutVars,
} from "./look-scan.js";

/** Opt-outs: `"<path>: <source line>": "<reason>"`. A stale entry fails like a violation. */
const OPT_OUTS: Record<string, OptOut> = {};

/** Every `*_MS` constant in src/ui is a timer: what it waits for. None of them is motion. */
const TIMERS: Record<string, string> = {
  HOVER_DELAY_MS: "how long the pointer rests on a control before its tooltip opens",
  COMPASS_DELAY_MS: "how long a dragged panel hovers a panel before its drop compass opens",
  DROP_HOLD_MS: "how long playback holds a dropped frame before it shows a new one",
  TOAST_MS: "how long a toast stays before it dismisses itself",
  AUTOSAVE_MS: "how long after the last edit before the project is saved",
  NOTE_MS: "how long a short note (Copied) stays beside the Output actions",
  DEFAULT_FRAME_TIMEOUT_MS: "how long one frame may draw before the preview worker restarts",
  DEFAULT_STALL_TIMEOUT_MS: "how long the preview worker may make no progress before it fails",
  SLIDE_GRACE_MS: "fallback if transitionend never fires after a panel slide",
};

const TOKENS = join(UI_DIR, "look", "tokens.css");
const read = (f: string): string => readFileSync(f, "utf8");
const srcFiles = (): string[] => uiFiles(/\.tsx?$/).filter((f) => !/\.d\.ts$/.test(f));
const lines = (file: string, text: string): [string, string][] =>
  text.split("\n").map((l) => [finding(file, l), l]);

const MOTION_PROP = /^(transition|animation)(-|$)/;
const TOKEN_VAR = /^--k-(dur(-fast|-snap)?|ease(-in)?)$/;
const TIME = /(?<![\w.-])\d*\.?\d+m?s\b/i;
const EASING =
  /(?<![\w-])(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)(?![\w-])|(?<![\w-])(cubic-bezier|steps|linear)\(/i;

/** Motion declarations whose time or easing is not a `--k-dur*` / `--k-ease*` token. */
function cssFindings(file: string): string[] {
  const out: string[] = [];
  for (const d of cssDeclarations(read(file))) {
    if (!MOTION_PROP.test(d.prop)) continue;
    const vars = [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] as string);
    const rest = withoutVars(d.value);
    if (vars.some((v) => !TOKEN_VAR.test(v)) || TIME.test(rest) || EASING.test(rest))
      out.push(finding(file, d.line));
  }
  return out;
}

/** The text inside the `{ }` that follows `prelude` in `css`. */
function blockAfter(css: string, prelude: string): string {
  const at = css.indexOf(prelude);
  expect(at, `${prelude} not found`).toBeGreaterThan(-1);
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error(`unclosed ${prelude}`);
}

describe("motion guard", () => {
  it("transition and animation durations and easings come from tokens", () => {
    const files = uiFiles(/\.css$/).filter((f) => f !== TOKENS);
    const found = files.flatMap(cssFindings);
    expect(checkOptOuts(found, OPT_OUTS)).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("every duration token is zeroed under reduced motion", () => {
    const css = read(TOKENS);
    const names = (decls: { prop: string; value: string }[]): string[] =>
      decls
        .filter((d) => /^--k-dur/.test(d.prop))
        .map((d) => d.prop)
        .sort();
    const media = "@media (prefers-reduced-motion: reduce)";
    const block = blockAfter(css, media);
    const defined = names(cssDeclarations(css.replace(block, "")));
    const reduced = cssDeclarations(block);
    const zeroed = names(reduced.filter((d) => d.value === "0ms"));
    expect(defined.length).toBeGreaterThan(0);
    expect(zeroed).toEqual(defined);
  });

  it("JS motion goes through look/motion.ts", () => {
    const found: string[] = [];
    for (const f of srcFiles()) {
      if (inKit(rel(f))) continue;
      for (const [key, l] of lines(f, stripComments(read(f), "ts")))
        if (/prefers-reduced-motion|\.animate\(|\.style\.(transition|animation)\b/.test(l))
          found.push(key);
    }
    expect(checkOptOuts(found, OPT_OUTS)).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("timer constants are listed as timers, not motion", () => {
    const seen = new Set<string>();
    const bad: string[] = [];
    for (const f of srcFiles())
      for (const m of stripComments(read(f), "ts").matchAll(
        /\bconst\s+([A-Z][A-Z0-9_]*_MS)\s*(?::\s*number\s*)?=\s*[\d_.]+/g,
      )) {
        const name = m[1] as string;
        seen.add(name);
        if (!(name in TIMERS)) bad.push(`${rel(f)}: ${name}`);
      }
    expect(bad).toEqual([]);
    expect(Object.keys(TIMERS).filter((k) => !seen.has(k))).toEqual([]);
    expect(Object.values(TIMERS).every((r) => r.trim() !== "")).toBe(true);
    expect("SNAP_MS" in TIMERS).toBe(false);
  });

  it("setTimeout delays are named", () => {
    const found: string[] = [];
    for (const f of srcFiles()) {
      const text = stripComments(read(f), "ts");
      for (const m of text.matchAll(/setTimeout\(/g)) {
        // the last top-level argument of the call
        let depth = 1;
        let last = (m.index ?? 0) + m[0].length;
        let i = last;
        for (; i < text.length && depth > 0; i++) {
          const c = text[i];
          if ("([{".includes(c as string)) depth++;
          else if (")]}".includes(c as string)) depth--;
          else if (c === "," && depth === 1) last = i + 1;
        }
        const arg = text.slice(last, i - 1).trim();
        if (/^[\d_.]+$/.test(arg) && Number(arg.replace(/_/g, "")) !== 0)
          found.push(finding(f, text.slice(0, m.index).split("\n").pop() + m[0] + arg));
      }
    }
    expect(checkOptOuts(found, OPT_OUTS)).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("parseDuration reads ms and s", () => {
    expect(parseDuration("120ms")).toBe(120);
    expect(parseDuration("0.2s")).toBe(200);
    expect(parseDuration(" 0ms ")).toBe(0);
    expect(parseDuration("")).toBe(0);
  });
});

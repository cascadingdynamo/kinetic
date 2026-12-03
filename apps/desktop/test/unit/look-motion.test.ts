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
  uiSources,
  withoutVars,
} from "./look-scan.js";

/** Opt-outs: `"<path>: <source line>": "<reason>"`. A stale entry fails like a violation. */
const OPT_OUTS: Record<string, OptOut> = {};

const TOKENS = join(UI_DIR, "look", "tokens.css");

/** Every `*_MS` constant in src/ui is a timer: what it waits for. None of them is motion. */
const TIMERS: Record<string, string> = {
  HOVER_DELAY_MS: "how long the pointer rests on a control before its tooltip opens",
  DROP_HOLD_MS: "how long playback holds a dropped frame before it shows a new one",
  TOAST_MS: "how long a toast stays before it dismisses itself",
  AUTOSAVE_MS: "how long after the last edit before the project is saved",
  NOTE_MS: "how long a short note (Copied) stays beside the Output actions",
  DEFAULT_FRAME_TIMEOUT_MS: "how long one frame may draw before the preview worker restarts",
  DEFAULT_STALL_TIMEOUT_MS: "how long the preview worker may make no progress before it fails",
  SNAP_GRACE_MS: "wait after the ghost's snap-back transition before it is removed",
  ANNOUNCE_GAP_MS: "least time between two screen-reader announcements of a changing text",
  LOAD_WAIT_MS:
    "how long the first render waits for the stored settings before it uses the defaults",
  LANGUAGE_WAIT_MS:
    "how long the first render waits for the language file before it renders in English",
  SLIDE_GRACE_MS: "fallback if transitionend never fires after a panel slide",
  FRESH_WAIT_MS: "how long the Safe Zones menu waits for the library's fresh list before it opens",
};

const read = (f: string): string => readFileSync(f, "utf8");
const srcFiles = (): string[] => uiSources("script");

const MOTION_PROP =
  /^(transition|animation)(-|$)|^--.*(transition|animation|duration|delay|ease|easing)/;
/** The `--k-dur*` and `--k-ease*` tokens tokens.css defines (so a new one needs no edit here). */
const TIME_TOKENS = new Set(
  cssDeclarations(readFileSync(TOKENS, "utf8"))
    .map((d) => d.prop)
    .filter((p) => /^--k-(dur|ease)/.test(p)),
);
const TIME = /(?<![\w.-])(\d*\.?\d+(e[+-]?\d+)?)m?s\b/i;
const EASING =
  /(?<![\w-])(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)(?![\w-])|(?<![\w-])(cubic-bezier|steps|linear)\(/i;

/** Motion declarations whose time or easing is not a `--k-dur*` / `--k-ease*` token. */
function cssFindings(file: string, css: string = read(file)): string[] {
  const out: string[] = [];
  for (const d of cssDeclarations(css)) {
    if (!MOTION_PROP.test(d.prop)) continue;
    const vars = [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] as string);
    const rest = withoutVars(d.value);
    if (vars.some((v) => !TIME_TOKENS.has(v)) || TIME.test(rest) || EASING.test(rest))
      out.push(finding(file, d.line));
  }
  return out;
}

const MOTION_JS: RegExp[] = [
  /prefers-reduced-motion/,
  /(?<![\w$])animate\s*\(/,
  /\.\s*style\s*\.\s*(transition|animation)\w*/,
  /\.\s*style\s*\[\s*["'`](transition|animation)/,
  /\bsetProperty\s*\(\s*["'`](transition|animation)/,
  /\bcssText\b/,
  /(?<![\w$.])["']?(transition|animation)\w*["']?\s*:/,
];

/** Every place `text` writes or asks about motion without going through look/motion.ts. */
function jsMotionFindings(file: string, text: string): string[] {
  const code = stripComments(text, "ts");
  const out: string[] = [];
  for (const re of MOTION_JS)
    for (const m of code.matchAll(new RegExp(re.source, "g")))
      out.push(lineFinding(file, code, m.index ?? 0));
  return out;
}

/** `finding()` for the source line holding `index` of `code` (comment-stripped, same lines). */
function lineFinding(file: string, code: string, index: number): string {
  const n = code.slice(0, index).split("\n").length - 1;
  return finding(file, code.split("\n")[n] ?? "");
}

/** The expression of the delay (last argument) of every setTimeout / setInterval call. */
function delayFindings(file: string, text: string): string[] {
  const code = stripComments(text, "ts");
  const out: string[] = [];
  for (const m of code.matchAll(/\b(setTimeout|setInterval)\s*\(/g)) {
    let depth = 1;
    const starts = [(m.index ?? 0) + m[0].length];
    let i = starts[0] as number;
    for (; i < code.length && depth > 0; i++) {
      const c = code[i] as string;
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) depth--;
      else if (c === "," && depth === 1) starts.push(i + 1);
    }
    const end = i - 1;
    // a trailing comma leaves an empty last argument: drop it
    if (code.slice(starts[starts.length - 1], end).trim() === "") starts.pop();
    if (starts.length < 2) continue; // no delay argument
    const expr = code.slice(starts[starts.length - 1], end).trim();
    if (!delayOk(expr, code)) out.push(lineFinding(file, code, m.index ?? 0));
  }
  return out;
}

/** A delay is `motionMs(token)`, `0`, a listed `*_MS` timer, or an identifier that is none of the raw kind. */
function delayOk(expr: string, code: string): boolean {
  const rest = expr.replace(/motionMs\(\s*["'`]--k-dur[\w-]*["'`]\s*\)/g, "0");
  for (const n of rest.matchAll(/(?<![\w$.])\d[\w.]*/g)) if (Number(n[0]) !== 0) return false;
  for (const id of rest.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)(?![\w$(])/g)) {
    const name = id[1] as string;
    if (name in TIMERS) continue;
    if (/_MS$/.test(name)) return false;
    // a local constant that is a raw number
    const decl = new RegExp(
      `\\b(const|let)\\s+${name.replace(/\$/g, "\\$")}\\s*=\\s*([^;\\n]+)`,
    ).exec(code);
    if (decl && /^[\d\s.e_+*/()-]+$/i.test(decl[2] as string)) return false;
  }
  return true;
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
    const files = uiSources("css").filter((f) => f !== TOKENS);
    const found = files.flatMap((f) => cssFindings(f));
    expect(checkOptOuts(found, OPT_OUTS)).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("the CSS guard catches literal times, exponent times, easings and raw --dv-* values", () => {
    const bad = [
      "a { transition: opacity 200ms var(--k-ease); }",
      "a { transition: opacity 1e3ms var(--k-ease); }",
      "a { animation: x var(--k-dur) ease-in; }",
      "a { transition-duration: 0.2s; }",
      "a { --dv-transition-duration: 200ms; }",
      "a { --dv-ease: cubic-bezier(0, 0, 1, 1); }",
      "a { transition: opacity var(--k-nope) var(--k-ease); }",
    ];
    for (const css of bad) expect(cssFindings("/x/a.css", css), css).toHaveLength(1);
    const ok = [
      "a { transition: opacity var(--k-dur-fast) var(--k-ease-in); }",
      "a { --dv-transition-duration: var(--k-dur); }",
      "a { animation: none; }",
    ];
    for (const css of ok) expect(cssFindings("/x/a.css", css), css).toEqual([]);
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
    const found = srcFiles()
      .filter((f) => !inKit(rel(f)))
      .flatMap((f) => jsMotionFindings(f, read(f)));
    expect(checkOptOuts(found, OPT_OUTS)).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("the JS motion guard catches every way to write motion", () => {
    const bad = [
      'el.style.transition = "none";',
      'el.style.transitionDuration = "0s";',
      "el.style.animationDelay = x;",
      'el.style\n  .transition = "none";',
      'el.style.setProperty("transition", "none");',
      'el.style.setProperty("animation-name", "x");',
      'el.style["transition"] = "none";',
      "el.style.cssText = x;",
      '<div style={{ transition: "none" }} />',
      '<div style={{ "animation": x }} />',
      "el.animate(k, o);",
      "animate(el, k);",
      'matchMedia("(prefers-reduced-motion: reduce)")',
    ];
    for (const src of bad) expect(jsMotionFindings("/x/a.ts", src), src).toHaveLength(1);
    const ok = ["el.style.opacity = x;", "const t = 1; // transition: x", "const animated = 1;"];
    for (const src of ok) expect(jsMotionFindings("/x/a.ts", src), src).toEqual([]);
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

  it("timer delays are motionMs(token) or a listed timer", () => {
    const found = srcFiles().flatMap((f) => delayFindings(f, read(f)));
    expect(checkOptOuts(found, OPT_OUTS)).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("the delay guard rejects raw numbers, arithmetic on them and local numeric constants", () => {
    const bad = [
      "setTimeout(f, 400);",
      "setInterval(f, 500);",
      'setTimeout(f, motionMs("--k-dur-snap") + 10);',
      "setTimeout(f, 1e3);",
      "setTimeout(f, 200 + 10);",
      "setTimeout(f, 0.5 * 1000);",
      "const d = 400;\nsetTimeout(f, d);",
      "setTimeout(f, SOMETHING_MS);",
      "setTimeout(\n  () => g(1, 2),\n  250,\n);",
    ];
    for (const src of bad) expect(delayFindings("/x/a.ts", src), src).toHaveLength(1);
    const ok = [
      "setTimeout(f, 0);",
      "setTimeout(f);",
      "setTimeout(f, TOAST_MS);",
      'setTimeout(f, motionMs("--k-dur") + SLIDE_GRACE_MS);',
      "setTimeout(() => g(1, 2), this.frameTimeoutMs);",
      "const ms = this.stall;\nsetTimeout(f, ms);",
    ];
    for (const src of ok) expect(delayFindings("/x/a.ts", src), src).toEqual([]);
  });

  it("parseDuration reads ms and s", () => {
    expect(parseDuration("120ms")).toBe(120);
    expect(parseDuration("0.2s")).toBe(200);
    expect(parseDuration(" 0ms ")).toBe(0);
    expect(parseDuration("")).toBe(0);
    expect(() => parseDuration("fast")).toThrow();
    expect(() => parseDuration("2")).toThrow();
  });
});

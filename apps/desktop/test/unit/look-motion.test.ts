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
  closeOf,
  cssDeclarations,
  finding,
  inKit,
  localValue,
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
  SHOW_JOB_AFTER_MS: "how long an import runs before the status bar shows it",
  HOLD_MS: "how long Play waits for its sounds before the picture goes on",
  LOST_MS: "how long the heard time stands still before the sound output counts as lost",
  ASSET_HOLD_MS: "how long an asset's own sound waits for its file and the output",
  END_MS: "how often it is looked whether an asset's own sound has ended",
  PUMP_MS: "how often the sound player looks whether the output needs more",
  REOPEN_MS: "how long a new sound output may be silent before it is opened again",
  REST_MS: "how long after the last sound the output is given back",
  SLOW_MS: "how long a sound file may not answer before Live Checks says so",
  MEASURE_MS: "how long an export draws before its time left is told",
  READ_MS: "how long an export's result shows before closing its popover means it was read",
  GATHER_MS: "how long changes to the menus gather before the Mac's menu bar is told",
  APPLIES_TO_BUDGET_MS:
    "how long one Inspector section's appliesTo may run before it counts as slow (three in a row turn it off)",
  HOVER_DELAY_MS: "how long the pointer rests on a control before its tooltip opens",
  TYPEAHEAD_MS: "how far apart letters typed in a menu may come and still build one prefix",
  DROP_HOLD_MS: "how long playback holds a dropped frame before it shows a new one",
  TOAST_MS: "how long a toast stays before it dismisses itself",
  WINDOW_LOAD_MS: "how long an extra window's page may take to load before its open fails",
  CLOSED_CHECK_MS: "how often a loading extra window is checked for having closed",
  SMOKE_SETTINGS_MS: "how long the release smoke check gives Settings' window to open and draw",
  SMOKE_SETTINGS_POLL_MS: "how often the release smoke check looks for Settings drawn",
  MERGE_WINDOW_MS: "how close together repeated changes to one value join one undo step",
  SAVE_PAUSE_MS:
    "the pause in typing after which the code editor saves (plan Task 48, owner answer 2)",
  CODE_MERGE_GAP_MS: "how close together saves of one code file join one undo step",
  CODE_MERGE_SPAN_MS: "how long one undo step of code saves may span at most",
  BUSY_AFTER_MS: "how long an undo's plan runs before the app shows the progress cursor",
  SLICE_MS: "how long an undo's plan runs between the page's turns (input, the cursor)",
  RESIZE_SETTLE_MS:
    "how long the window must stop resizing before Full Screen's check is asked of main again",
  ANSWER_WAIT_MS: "how long closing a project waits for changes still being saved",
  AUTOSAVE_MS: "how long after the last edit before the project is saved",
  NOTE_MS: "how long a short note (Copied) stays beside the Output actions",
  DEFAULT_FRAME_TIMEOUT_MS: "how long one frame may draw before the preview worker restarts",
  DEFAULT_STALL_TIMEOUT_MS: "how long the preview worker may make no progress before it fails",
  SNAP_GRACE_MS: "wait after the ghost's snap-back transition before it is removed",
  ANNOUNCE_GAP_MS: "least time between two screen-reader announcements of a changing text",
  CLEAR_MS:
    "how long a live region stays empty before a repeated text goes back in, so it is said again",
  LOAD_WAIT_MS:
    "how long the first render waits for the stored settings before it uses the defaults",
  LANGUAGE_WAIT_MS:
    "how long the first render waits for the language file before it renders in English",
  SLIDE_GRACE_MS: "fallback if transitionend never fires after a panel slide",
  CUE_GRACE_MS: "fallback if animationend never fires after a cue's ring fades in",
  LOCK_CUE_MS:
    "how long the outline over a refused track's Lock Track stays (still under reduced motion)",
  ROW_FOCUS_WAIT_MS:
    "how long a clip just added may take to show its Text field, which takes the keyboard",
  FRESH_WAIT_MS: "how long the Safe Zones menu waits for the library's fresh list before it opens",
  FIRST_WAIT_MS:
    "how long the Safe Zones menu waits, on its first open, for the first read of the library",
  GRACE_MS:
    "how long after your last change to a clip Live Checks waits to list what it newly finds there",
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
    // smooth scrolling is motion that no duration token reaches
    if (/^scroll-behavior$/.test(d.prop) && !/^auto$/i.test(d.value))
      out.push(finding(file, d.line));
    if (!MOTION_PROP.test(d.prop)) continue;
    const vars = [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] as string);
    const rest = withoutVars(d.value);
    if (vars.some((v) => !TIME_TOKENS.has(v)) || TIME.test(rest) || EASING.test(rest))
      out.push(finding(file, d.line));
  }
  return out;
}

/** A motion property in a style object or on `el.style`, vendor forms included (`WebkitTransition`). */
const MOTION_NAME =
  "(?:(?:webkit|Webkit|moz|Moz|ms|O)(?:Transition|Animation)|transition|animation)";
const MOTION_JS: RegExp[] = [
  /prefers-reduced-motion/,
  /(?<![\w$])animate\s*\(/,
  new RegExp(`\\.\\s*style\\s*\\.\\s*${MOTION_NAME}\\w*`),
  /\.\s*style\s*\[\s*["'`](?:-?(?:webkit|moz|ms|o)-|webkit|Webkit|moz|Moz|ms)?(?:transition|animation|Transition|Animation)/,
  /\bsetProperty\s*\(\s*["'`](?:-(?:webkit|moz|ms|o)-)?(transition|animation)/,
  /\bcssText\b/,
  // a key in a style object: transition:, "animation":, ["transition"]:, WebkitTransition:, "-webkit-transition":
  new RegExp(
    `(?<![\\w$.-])\\[?\\s*["'\`]?(?:-(?:webkit|moz|ms|o)-)?${MOTION_NAME}[\\w-]*["'\`]?\\s*\\]?\\s*:`,
  ),
  // smooth scrolling is motion too (scrollIntoView, scrollTo, scrollBy)
  /\bbehavior\s*:\s*["'`]smooth/,
  // the Web Animations and View Transitions APIs
  /\bnew\s+(?:Animation|KeyframeEffect)\b/,
  /\bstartViewTransition\b/,
];

/**
 * Every place `text` writes or asks about motion without going through look/motion.ts. An alias of
 * an element's style (`const s = el.style`, `const { style } = el`) is read like `el.style`.
 */
function jsMotionFindings(file: string, text: string): string[] {
  const code = stripComments(text, "ts");
  const aliases = [
    ...code.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*[\w$.]*\.style\s*[;\n]/g),
  ].map((m) => (m[1] as string).replace(/\$/g, "\\$"));
  if (/\b(?:const|let|var)\s*\{[^}]*\bstyle\b[^}]*\}\s*=/.test(code)) aliases.push("style");
  const res = [...MOTION_JS];
  if (aliases.length)
    res.push(
      new RegExp(
        `(?<![\\w$.])(?:${aliases.join("|")})\\s*(?:\\.\\s*${MOTION_NAME}|\\[\\s*["'\`][-\\w]*(?:transition|animation|Transition|Animation))`,
      ),
    );
  const out: string[] = [];
  for (const re of res)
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
  // setTimeout(f, delay), setInterval(f, delay), and a sleep helper: sleep(delay), delay(ms), wait(ms)
  for (const m of code.matchAll(/\b(setTimeout|setInterval|sleep|delay|wait)\s*\(/g)) {
    const sleep = !/^set/.test(m[1] as string);
    if (sleep && /\bfunction\s*$|\b(?:async|get|set)\s*$/.test(code.slice(0, m.index))) continue;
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
    // a helper's own definition (`delay(ms: number) {`, `sleep = (ms) =>`) is not a call
    if (sleep && /^\s*(?::[^={]*)?(?:\{|=>)/.test(code.slice(i))) continue;
    // a trailing comma leaves an empty last argument: drop it
    if (code.slice(starts[starts.length - 1], end).trim() === "") starts.pop();
    if (starts.length < (sleep ? 1 : 2)) continue; // no delay argument
    const expr = code.slice(starts[starts.length - 1], end).trim();
    // delay() and wait() are common names: read them only when the argument looks like a time
    // (a number, a `*_MS` or `*Ms` name, motionMs, a name that says it is one such as `pause`);
    // sleep() is always a pause
    const timeLike =
      /\d|_MS\b|[a-z]Ms\b|\bms\b|motionMs/.test(expr) ||
      [...expr.matchAll(/[A-Za-z_$][\w$]*/g)].some((n) => namesTime(n[0]));
    if (/^(?:delay|wait)$/.test(m[1] as string) && !timeLike) continue;
    if (!delayOk(expr, code)) out.push(lineFinding(file, code, m.index ?? 0));
  }
  return out;
}

/** Words that make a name read as a time (`pause`, `holdFor`, `LINGER`), not a count or a flag. */
const TIME_WORDS = new Set([
  "pause",
  "delay",
  "wait",
  "hold",
  "linger",
  "grace",
  "timeout",
  "interval",
  "duration",
  "debounce",
  "throttle",
  "dwell",
]);
/** Does this name, split at camelCase humps and underscores, hold a time word? */
const namesTime = (name: string): boolean =>
  name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_$]+/)
    .some((w) => TIME_WORDS.has(w));

/** The local names `code` imports (default, named, aliased and namespace imports). */
function importedNames(code: string): Set<string> {
  const out = new Set<string>();
  for (const m of code.matchAll(/\bimport\s+(?:type\s+)?([^;]*?)\s+from\s*["']/g)) {
    const spec = (m[1] as string).replace(/\btype\s+/g, "");
    for (const n of spec.replace(/\{([^}]*)\}/, ",$1,").split(",")) {
      const name = /(?:\bas\s+)?([\w$]+)\s*$/.exec(n.trim())?.[1];
      if (name) out.add(name);
    }
  }
  return out;
}

/**
 * A delay is `motionMs(token)`, `0`, a listed `*_MS` timer, or a local name whose own value is one
 * of these (followed through `const`s). A raw number, an unlisted `*_MS` and a name imported from
 * another file (where its value cannot be read) fail.
 */
function delayOk(expr: string, code: string, seen: Set<string> = new Set()): boolean {
  const rest = expr.replace(/motionMs\(\s*["'`]--k-dur[\w-]*["'`]\s*\)/g, "0");
  for (const n of rest.matchAll(/(?<![\w$.])\d[\w.]*/g)) if (Number(n[0]) !== 0) return false;
  const imported = importedNames(code);
  for (const id of rest.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)(?![\w$(])/g)) {
    const name = id[1] as string;
    if (name in TIMERS) continue;
    if (/_MS$/.test(name) || imported.has(name)) return false;
    // a local constant: its value is held to the same rule
    if (seen.has(name)) continue;
    seen.add(name);
    const value = localValue(code, name);
    if (value !== null && !delayOk(value, code, seen)) return false;
  }
  return true;
}

/**
 * The text inside every `@media` block whose condition is `prefers-reduced-motion: reduce` (any
 * spacing, comments stripped), joined, and the stylesheet without those blocks: a token zeroed in
 * a second block counts, a commented-out block does not.
 */
function reducedBlocks(rawCss: string): { inside: string; outside: string } {
  const css = stripComments(rawCss, "css");
  const inside: string[] = [];
  let outside = "";
  let from = 0;
  for (const m of css.matchAll(/@media\s*([^{]*)\{/g)) {
    if (!/prefers-reduced-motion\s*:\s*reduce/i.test(m[1] as string)) continue;
    const at = m.index ?? 0;
    const open = at + m[0].length - 1;
    const close = closeOf(css, open);
    inside.push(css.slice(open + 1, close - 1));
    outside += css.slice(from, at);
    from = close;
  }
  return { inside: inside.join("\n"), outside: outside + css.slice(from) };
}

/** The `--k-dur*` tokens defined outside the reduce blocks, and those the blocks set to `0ms`. */
function durationTokens(css: string): { defined: string[]; zeroed: string[] } {
  const { inside, outside } = reducedBlocks(css);
  const names = (decls: { prop: string; value: string }[]): string[] =>
    [...new Set(decls.filter((d) => /^--k-dur/.test(d.prop)).map((d) => d.prop))].sort();
  return {
    defined: names(cssDeclarations(outside)),
    zeroed: names(cssDeclarations(inside).filter((d) => d.value === "0ms")),
  };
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
    const { defined, zeroed } = durationTokens(read(TOKENS));
    expect(defined.length).toBeGreaterThan(0);
    expect(zeroed).toEqual(defined);
  });

  it("the reduced-motion check reads every reduce block, and no commented one", () => {
    const two =
      ":root { --k-dur: 1ms; --k-dur-fast: 1ms; }\n@media (prefers-reduced-motion: reduce) { :root { --k-dur: 0ms; } }\n@media (prefers-reduced-motion:reduce) { :root { --k-dur-fast: 0ms; } }";
    expect(durationTokens(two).zeroed).toEqual(["--k-dur", "--k-dur-fast"]);
    const commented =
      ":root { --k-dur: 1ms; }\n/* @media (prefers-reduced-motion: reduce) { :root { --k-dur: 0ms; } } */";
    expect(durationTokens(commented)).toEqual({ defined: ["--k-dur"], zeroed: [] });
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

  it("the JS motion guard catches quoted keys, aliases, vendor forms and the motion APIs", () => {
    const bad = [
      '<div style={{ ["transition"]: "none" }} />',
      "const s = { 'transition-duration': x };",
      '<div style={{ WebkitTransition: "none" }} />',
      'const s = { "-webkit-animation": x };',
      'el.style.webkitTransition = "none";',
      'el.style["webkitAnimation"] = x;',
      'el.style.setProperty("-webkit-transition", "none");',
      'const s = el.style;\ns.transition = "none";',
      "const st = this.root.style;\nst.animationName = x;",
      'const { style } = el;\nstyle.transition = "none";',
      'el.scrollIntoView({ behavior: "smooth" });',
      "window.scrollTo({ top: 0, behavior: 'smooth' });",
      "const a = new Animation(effect);",
      "const k = new KeyframeEffect(el, frames, opts);",
      "document.startViewTransition(() => go());",
    ];
    for (const src of bad) expect(jsMotionFindings("/x/a.ts", src), src).toHaveLength(1);
    const ok = [
      'el.scrollIntoView({ block: "nearest" });',
      'el.scrollIntoView({ behavior: "auto" });',
      "const style = 1;",
      "const s = el.style;\ns.opacity = x;",
      "const transitionEnd = 1;",
      "type Transition = { a: 1 };",
    ];
    for (const src of ok) expect(jsMotionFindings("/x/a.ts", src), src).toEqual([]);
  });

  it("the CSS guard catches smooth scrolling", () => {
    expect(cssFindings("/x/a.css", "a { scroll-behavior: smooth; }")).toHaveLength(1);
    expect(cssFindings("/x/a.css", "a { scroll-behavior: auto; }")).toEqual([]);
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

  it("the delay guard follows local names, rejects imported delays and reads sleep helpers", () => {
    const bad = [
      'import { DELAY } from "./timing.js";\nsetTimeout(f, DELAY);',
      'import timing from "./timing.js";\nsetTimeout(f, timing.hold);',
      'import * as T from "./timing.js";\nsetTimeout(f, T.HOLD);',
      'import { HOLD as h } from "./timing.js";\nsetInterval(f, h);',
      "const base = 300;\nconst d = base + 10;\nsetTimeout(f, d);",
      "const d = SOMETHING_MS;\nsetTimeout(f, d);",
      "await sleep(400);",
      "await delay(250);",
      "await wait(1e3);",
      "await this.sleep(400);",
      // a numeric local named like a time, given to delay() or wait() (#24)
      "const pause = 400;\nawait delay(pause);",
      "const hold = 250;\nconst linger = hold;\nawait wait(linger);",
    ];
    for (const src of bad) expect(delayFindings("/x/a.ts", src), src).toHaveLength(1);
    const ok = [
      'import { TOAST_MS } from "./toasts.js";\nsetTimeout(f, TOAST_MS);',
      'const wait = motionMs("--k-dur-snap") + SNAP_GRACE_MS;\nsetTimeout(f, wait);',
      "const ms = this.stallTimeoutMs;\nsetTimeout(f, ms);",
      "function sleep(ms: number) {\n  return new Promise((r) => setTimeout(r, ms));\n}",
      "async delay(ms: number): Promise<void> {}",
      "await sleep(TOAST_MS);",
      "store().pause();",
      // delay() and wait() are common names: only a time-looking argument is read
      "const p = load();\nawait wait(p);",
      "const ready = 2;\nawait delay(ready);",
      "const n = 3;\nwait(n);",
      "const threshold = 3;\nawait wait(threshold);",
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

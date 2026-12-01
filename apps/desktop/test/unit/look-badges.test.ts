// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures are source text that holds template literals
/**
 * Badges and status colours come from the kit. Outside `look/` (the kit, its CSS and the tokens):
 *  - no CSS declaration (nor `@property`) reads or defines a status tone token (`--k-ok`,
 *    `--k-warn`, `--k-bad` and their `-fill`): fallbacks, color-mix, aliases, shorthands,
 *    `!important` and CSS escapes (`--k-\62 ad`) are all read;
 *  - no CSS rule selects a kit badge or status item (`.k-badge*`, `[data-badge]`,
 *    `[class*="badge"]`, `:is()`, `:where()`, escapes), so nothing re-colours or reshapes one;
 *  - no TS builds a badge by hand: no string that names one, no `data-badge`, no tone token in a
 *    style or in a class, with the name put together by `+`, template parts, `.concat()`,
 *    `[..].join()` or JS escapes (`\x62`, `\u0062`).
 * Known limits (not detected): a name built from a variable or a computed import
 * (`import("../look/kit/" + n)`), and files that are not `.css`, `.ts` or `.tsx` under `src/ui`
 * (`index.html` styles, `.js`, `.mts`). The way to show a count or a state is `BadgeGroup` /
 * `Badge` (docs/guide/look.md).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkOptOuts,
  cssDeclarations,
  finding,
  inKit,
  type OptOut,
  rel,
  stripComments,
  uiFiles,
} from "./look-scan.js";

/**
 * Opt-outs: `"<path>: <source line>": "<reason>"`. Each is a status colour that is not a kit
 * badge yet. A stale entry fails like a violation, so each goes when its code does.
 */
const OPT_OUTS: Record<string, OptOut> = {
  "panels/checks.css: color: var(--k-bad);":
    "Live Checks row severity word; moves to a kit Badge in the kit-only task",
  "panels/checks.css: color: var(--k-warn);":
    "Live Checks row severity word; moves to a kit Badge in the kit-only task",
  "panels/panel-error.css: color: var(--k-bad);":
    "panel crash icon; moves to a kit EmptyState tone in the kit-only task",
  "panels/preview/preview.css: color: var(--k-bad);":
    "preview frame error text; moves to a kit Notice in the kit-only task",
  "panels/preview/preview.css: color: var(--k-warn);":
    "dropping-frames text; moves to a kit Notice in the kit-only task",
  "output/output.css: color: var(--k-warn);":
    "Output warning level; moves to a kit Badge in the kit-only task",
  "output/output.css: color: var(--k-bad);":
    "Output error level; moves to a kit Badge in the kit-only task",
};

const TONE = /--k-(?:ok|warn|bad)\b/i;
/** What only the kit may name: a badge, a status item, the visually hidden class. */
const KIT_NAME = /badge|k-status-item|visually-hidden/i;

/** Every rule prelude (selector list), comments stripped; at-rules excluded. */
function selectors(css: string): string[] {
  const out: string[] = [];
  for (const m of stripComments(css, "css").matchAll(/([^{};]+)\{/g)) {
    const s = (m[1] as string).trim();
    if (!s.startsWith("@")) out.push(s.replace(/\s+/g, " "));
  }
  return out;
}

/** CSS escapes read as the characters they stand for (`\62 ad` is `bad`, `\-` is `-`). */
export function decodeCss(css: string): string {
  return css.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (_m, hex?: string, ch?: string) =>
    hex ? String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff) || 0xfffd) : (ch ?? ""),
  );
}

/** CSS findings in `css` (a file outside the kit). */
export function cssFindings(file: string, rawCss: string): string[] {
  const css = decodeCss(rawCss);
  const found: string[] = [];
  for (const d of cssDeclarations(css)) {
    // `@property --k-bad` is an at-rule whose value names the token
    if (d.prop.startsWith("@") && d.prop !== "@property") continue;
    if (TONE.test(d.prop) || TONE.test(d.value)) found.push(finding(file, d.line));
  }
  for (const s of selectors(css)) if (KIT_NAME.test(s)) found.push(finding(file, s));
  return found;
}

/**
 * Join `"a" + "b"` and `` `a${"b"}` `` into one literal, so a name split over pieces is read whole.
 * (Only literal pieces: a name built from a variable is out of reach of a text scan.)
 */
function joinStrings(text: string): string {
  const lit = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.)*`/.source;
  const joined = new RegExp(
    `\\[\\s*((?:${lit})(?:\\s*,\\s*(?:${lit}))*)\\s*,?\\s*\\]\\s*\\.join\\(\\s*(?:(["'\`])(.*?)\\2)?\\s*\\)`,
    "g",
  );
  const concat = new RegExp(
    `(${lit})\\s*\\.concat\\(\\s*((?:${lit})(?:\\s*,\\s*(?:${lit}))*)\\s*,?\\s*\\)`,
    "g",
  );
  let out = text;
  // "a".concat("b", "c").concat("d"): all-literal calls fold into one literal, chains too
  // (before the rules below, which would split a call's arguments)
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(concat, (_m, head: string, args: string) => {
      const tail = [...args.matchAll(new RegExp(lit, "g"))].map((m) => m[0].slice(1, -1));
      return JSON.stringify(head.slice(1, -1) + tail.join(""));
    });
  }
  for (;;) {
    const next = out
      // ["k-", "ba", "dge"].join("") and .join("-"): one literal
      .replace(joined, (_m, items: string, _q: string, sep?: string) => {
        const parts = [...items.matchAll(new RegExp(lit, "g"))].map((m) => m[0].slice(1, -1));
        return JSON.stringify(parts.join(sep ?? ","));
      })
      // "a".concat("b", t): the literals side by side join
      .replace(/(["'`])\s*\.concat\(\s*(["'`])/g, "")
      .replace(/(["'`])\s*\+\s*\1/g, "")
      .replace(/(["'`])\s*\+\s*(["'`])/g, "")
      .replace(/\$\{\s*(["'])([^"'`$]*)\1\s*\}/g, "$2")
      .replace(/(["'`]),\s*(["'`])\s*\]\s*\.join\(\s*(["'`])\s*\3\s*\)/g, "$1$2]");
    if (next === out) return out;
    out = next;
  }
}

/** JS escapes read as the characters they stand for: `\x62`, `\u0062`, `\u{62}`. */
export function decodeJs(src: string): string {
  return src.replace(
    /\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\})/gi,
    (_m, a?: string, b?: string, c?: string) =>
      String.fromCodePoint(Number.parseInt((a ?? b ?? c) as string, 16)),
  );
}

/** The lines of TS/TSX source that build a badge by hand or use a tone token. */
export function tsFindings(file: string, src: string): string[] {
  const text = joinStrings(
    decodeJs(stripComments(src, "ts"))
      // imports and re-exports name the kit's files: their paths are not a use
      .replace(/^\s*(?:import|export)\b[^;]*?\bfrom\s*["'][^"']*["'];?/gm, (m) =>
        m.replace(/[^\n]/g, " "),
      )
      .replace(/\bimport\s*\(\s*["'][^"']*["']\s*\)/g, (m) => m.replace(/[^\n]/g, " ")),
  );
  const found: string[] = [];
  const strings = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
  text.split("\n").forEach((line) => {
    const named = [...line.matchAll(strings)].some((m) =>
      KIT_NAME.test(m[0].replace(/\$\{[^}]*\}/g, "")),
    );
    const attr = /\bdata-badge|\bdataset\s*(?:\.\s*badge|\[)|\.\s*badge\b/i.test(line);
    const tone =
      TONE.test(line) || /--k-\$\{/.test(line) || /--k-["'`]\s*(?:\+|\.concat)/.test(line);
    if (named || attr || tone) found.push(finding(file, line));
  });
  return found;
}

const read = (f: string): string => readFileSync(f, "utf8");
const outsideKit = (ext: RegExp): string[] =>
  uiFiles(ext).filter((f) => !inKit(rel(f)) && !/\.d\.ts$/.test(f));

describe("look badges", () => {
  it("badges and status colours only come from the kit", () => {
    const found = [
      ...outsideKit(/\.css$/).flatMap((f) => cssFindings(f, read(f))),
      ...outsideKit(/\.tsx?$/).flatMap((f) => tsFindings(f, read(f))),
    ];
    const { unlisted, stale, noReason } = checkOptOuts(found, OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the CSS guard catches the ways around it", () => {
    const f = (css: string): string[] => cssFindings("x.css", css);
    for (const bad of [
      "a { color: var(--k-bad); }",
      "a { color: VAR( --K-BAD ) !important; }",
      "a { color: var(\n    --k-warn\n  ); }",
      "a { color: var(--k-warn, red); }",
      "a { color: var(--nope, var(--k-ok)); }",
      "a { border: 1px solid var(--k-bad); }",
      "a { background: var(--k-bad-fill); }",
      "a { background: color-mix(in oklab, var(--k-bad) 20%, transparent); }",
      "a { --alert: var(--k-bad); color: var(--alert); }",
      "a { box-shadow: 0 0 0 var(--k-warn); }",
      "a { --k-bad: orchid; }",
      ":root { --k-ok: orchid; }",
      "a { outline-color: var(--k-warn); }",
      "a{color:var(--k-\\62 ad)}",
      ".k-b\\61 dge { color: orchid; }",
      '[class*="ba\\64ge"] { color: orchid; }',
      ".k-status-it\\65m { color: orchid; }",
      ".k-visually-h\\69 dden { position: static; }",
      "a { color: var(--k-\\62\\61 d); }",
      "@property --k-bad { syntax: '<color>'; inherits: true; initial-value: orchid; }",
      "@property --k-\\77 arn { syntax: '<color>'; inherits: true; initial-value: orchid; }",
      ".k-badge { color: orchid; }",
      ".k-badge--bad { color: orchid; }",
      ".k-badge-slot { width: 9ch; }",
      ".row .k-badge { opacity: 0.5; }",
      "[data-badge] { color: orchid; }",
      '[data-badge="error"] { color: orchid; }',
      '[class*="badge"] { color: orchid; }',
      "[class^=k-badge] { color: orchid; }",
      ".a:is(.k-badge) { color: orchid; }",
      ":where(.k-badge-count) { font-size: 20px; }",
      ".k-status-item { color: orchid; }",
      ".k-status-item--bad { color: orchid; }",
      ".k-visually-hidden { position: static; }",
      "@media (min-width: 1px) { .k-badge { color: orchid; } }",
    ])
      expect(f(bad), bad).not.toEqual([]);
    for (const ok of [
      "a { color: var(--k-text); }",
      "a { color: var(--k-accent); }",
      ".k-checks-summary { padding: var(--k-space-2); }",
      "a { color: var(--k-okay); }",
      "/* var(--k-bad) in a comment */ a { top: 0; }",
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("the TS guard catches the ways around it", () => {
    const f = (src: string): string[] => tsFindings("x.tsx", src);
    for (const bad of [
      '<span className="k-badge k-badge--bad">1</span>',
      "<span className={`k-badge k-badge--${tone}`}>1</span>",
      '<span className={cx("k-badge", on && "k-badge--bad")} />',
      '<span data-badge="error">2</span>',
      "<span data-badge={name}>2</span>",
      'el.classList.add("k-badge");',
      'el.querySelector(".k-badge")',
      'const c = "k-" + "badge";',
      'const c = "k-" + "bad" + "ge";',
      "const c = `k-${'badge'}`;",
      'const c = ["k", "badge"].join("-");',
      'el.className = "k-status-item";',
      '<button className="k-status-item" />',
      '<span className="k-visually-hidden">x</span>',
      'const el = document.querySelector("[data-badge]");',
      "const n = el.dataset.badge;",
      'const n = el.dataset["badge"];',
      '<span style={{ color: "var(--k-bad)" }} />',
      "<span style={{ color: `var(--k-${tone})` }} />",
      'el.style.setProperty("color", "var(--k-warn)");',
      'const v = "var(--k-" + "ok)";',
      'const t = "--k-" + tone;',
      "const t = `var(--k-warn-fill)`;",
      "const t = `x ${n} k-badge`;",
      'el.setAttribute("class", "k-badge");',
      'const BADGE = "Badge";',
      'const c = ["k-ba", "dge"].join("");',
      'const c = ["k-", "ba", "dge"].join("");',
      "const c = ['k', 'ba', 'dge'].join('');",
      'const c = ["k-", "badge"].join("");',
      'const c = "k-bad".concat("ge");',
      'const c = "k-".concat("badge", " x");',
      'const c = "k-".concat("ba", "dge");',
      'const c = "k-".concat("ba").concat("dge");',
      'const c = "k".concat("-", "ba").concat("d", "ge");',
      'const c = "k-".concat("badge", x).concat(y);',
      "const c = `k-`.concat(`ba`, `dge`);",
      'const v = "var(--k-".concat(t, ")");',
      'const c = "k-\\x62adge";',
      'const c = "k-\\u0062adge";',
      'const c = "k-\\u{62}adge";',
      'const t = "--k-\\x62ad";',
    ])
      expect(f(bad), bad).not.toEqual([]);
    for (const ok of [
      'import { Badge } from "../look/kit/Badge.js";',
      'import { BadgeGroup } from "../look/kit/BadgeGroup.js";',
      'export { badgeCount } from "../look/kit/Badge.js";',
      'const m = await import("../look/kit/Badge.js");',
      '<Badge name="error" tone="bad" icon={<CloseIcon />} count={n} />',
      "<BadgeGroup label={words} badges={[]} />",
      "const n = badgeCount(5);",
      "const w = `${badgeCount(n)} new errors`;",
      "// a badge in a comment\nconst a = 1;",
      '<span className="k-checks-summary" />',
      'const c = "k-ok-ish";',
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("opt-outs stay explained", () => {
    for (const [key, o] of Object.entries(OPT_OUTS)) {
      expect(key, key).toMatch(/^[\w./-]+: \S/); // "<path with />: <source line>"
      expect((typeof o === "string" ? o : o.reason).trim(), key).not.toBe("");
    }
  });
});

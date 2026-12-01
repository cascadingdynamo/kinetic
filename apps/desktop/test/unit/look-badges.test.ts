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
  decodeCss,
  decodeJs,
  finding,
  inKit,
  joinStrings,
  type OptOut,
  rel,
  selectors,
  stripComments,
  uiFiles,
} from "./look-scan.js";

/**
 * Opt-outs: `"<path>: <source line>": "<reason>"`. None today: every status colour is a kit badge
 * or a kit notice. A stale entry fails like a violation, so each goes when its code does.
 */
const OPT_OUTS: Record<string, OptOut> = {};

const TONE = /--k-(?:ok|warn|bad)\b/i;
/** What only the kit may name: a badge, a status item, the visually hidden class. */
const KIT_NAME = /badge|k-status-item|visually-hidden/i;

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

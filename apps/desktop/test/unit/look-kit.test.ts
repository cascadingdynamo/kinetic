/**
 * Notices and live regions come from the kit. Outside `look/` (the kit, its CSS and the tokens):
 *  - no live region: no `role` of `status`, `alert`, `log`, `timer` or `marquee`, no `aria-live`
 *    (any case, `ariaLive`), no `<output>` (it is a live region by itself). Read in JSX
 *    (`role="alert"`, `role={a ? "alert" : "x"}`), in object props and assignments
 *    (`{ role: "alert" }`, `el.role = ...`, `el["role"] = ...`), in `setAttribute("role", ...)`,
 *    in HTML held in a string (`"<p role=alert>"`), with the words put together by `+`, template
 *    parts, `.concat()`, `[..].join()`, JS escapes (`\x61lert`) or HTML entities (`&#97;lert`);
 *  - no CSS declaration reads or defines a status tone token (`--k-ok`, `--k-warn`, `--k-bad` and
 *    their `-fill`), and no CSS rule styles a notice or a live region (`.k-notice*`,
 *    `[role=alert]`, `[aria-live]`; CSS escapes read).
 * Known limits (not detected): a role or class name held in a variable or built from one
 * (`const r = x + "ert"; <p role={r}>`), and files that are not scripts or `.css` under `src/ui`
 * (the HTML page). The way to say a status is `Notice`, `Announce` or `ToastStack`
 * (docs/guide/look.md).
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

const ROLES = "status|alert|log|timer|marquee";
const ROLE_TOKEN = new RegExp(`^(?:${ROLES})$`, "i");

/**
 * The source with its comment-only lines blanked and everything else kept raw. `stripComments`
 * cannot tell JSX text from code: `see http://x.com <b role="alert">` would lose the tag after
 * `//`. A line that holds code is scanned whole, a trailing comment included (a role named in
 * one is a finding too: the safe side), a line that is only comment is skipped.
 */
function codeLines(src: string): string {
  const stripped = stripComments(src, "ts").split("\n");
  return src
    .split("\n")
    .map((l, i) => ((stripped[i] ?? "").trim() === "" ? "" : l))
    .join("\n");
}

/** Source text with escapes, entities and split names read as the characters they stand for. */
function fold(src: string): string {
  return joinStrings(
    decodeJs(codeLines(src))
      .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, h: string) =>
        String.fromCodePoint(Number.parseInt(h, 16) || 0xfffd),
      )
      .replace(/&#(\d{1,7});?/g, (_m, d: string) => String.fromCodePoint(Number(d) || 0xfffd)),
  );
}

const lineAt = (text: string, index: number): string =>
  text.split("\n")[text.slice(0, index).split("\n").length - 1] ?? "";

/** Does this JS expression (after `role=` / `role:`) hand over a live role? */
function setsLiveRole(after: string): boolean {
  let e = after.replace(/\\/g, "").replace(/^[\s{(]+/, "");
  const first = /^(["'`])(.*?)\1/s.exec(e);
  if (first) return (first[2] as string).split(/\s+/).some((t) => ROLE_TOKEN.test(t));
  e = e.slice(0, e.search(/[;},)]|$/));
  return [...e.matchAll(/(["'`])(.*?)\1/gs)].some((m) =>
    (m[2] as string).split(/\s+/).some((t) => ROLE_TOKEN.test(t)),
  );
}

/** The lines of script source that make a live region. */
export function tsFindings(file: string, src: string): string[] {
  const text = fold(src);
  const roleLines = new Set<string>();
  // role = ..., role: ..., "role", ..., ["role"] = ...  (not a comparison)
  const key = /(?:(?<![\w-])role\b|["'`]role["'`])\s*\]?\s*(?:[:,]|=(?!=))/gi;
  for (const m of text.matchAll(key))
    if (setsLiveRole(text.slice(m.index + m[0].length, m.index + m[0].length + 200)))
      roleLines.add(lineAt(text, m.index));
  // a tag with the role in a string of HTML: "<p role=alert>", "<p role=\"alert\">"
  const html = new RegExp(
    `<[a-z][\\w-]*\\b[^<>]*?(?<![\\w-])role\\s*=\\s*\\\\?["']?\\s*(?:${ROLES})\\b`,
    "gi",
  );
  for (const m of text.matchAll(html)) roleLines.add(lineAt(text, m.index));
  const liveLines = new Set<string>();
  for (const m of text.matchAll(/aria-live|arialive/gi)) liveLines.add(lineAt(text, m.index));
  const outputLines = new Set<string>();
  for (const m of text.matchAll(/<output\b|createElement\(\s*["'`]output["'`]/g))
    outputLines.add(lineAt(text, m.index));
  // a notice built by hand: its class name
  const noticeLines = new Set<string>();
  for (const m of text.matchAll(/\bk-notice/gi)) noticeLines.add(lineAt(text, m.index));
  // a polite Notice must be always mounted: one that comes and goes is `urgent` or `live={false}`
  const politeLines = new Set<string>();
  for (const m of text.matchAll(/<Notice\b(?:[^>{]|\{[^}]*\})*>/g))
    if (!/\burgent\b|\blive=\{false\}/.test(m[0])) politeLines.add(lineAt(text, m.index));
  return [...roleLines, ...liveLines, ...outputLines, ...noticeLines, ...politeLines].map((l) =>
    finding(file, l),
  );
}

const TONE = /--k-(?:ok|warn|bad)\b/i;
/** A rule that styles a notice or a live region. */
const NOTICE_SELECTOR = new RegExp(
  `\\.k-notice|\\[\\s*role\\s*(?:[~|^$*]?=\\s*["']?[^\\]]*?(?:${ROLES})|[\\^$*]=)|\\[\\s*aria-live`,
  "i",
);

/** The CSS findings in `rawCss` (a file outside the kit). */
export function cssFindings(file: string, rawCss: string): string[] {
  const css = decodeCss(rawCss);
  const found: string[] = [];
  for (const d of cssDeclarations(css)) {
    if (d.prop.startsWith("@") && d.prop !== "@property") continue;
    if (TONE.test(d.prop) || TONE.test(d.value)) found.push(finding(file, d.line));
  }
  for (const s of selectors(css)) if (NOTICE_SELECTOR.test(s)) found.push(finding(file, s));
  return found;
}

const read = (f: string): string => readFileSync(f, "utf8");
const outsideKit = (ext: RegExp): string[] =>
  uiFiles(ext).filter((f) => !inKit(rel(f)) && !/\.d\.ts$/.test(f));
const SCRIPT = /\.(?:[mc]?[jt]s|[jt]sx)$/;

/** Opt-outs: `"<path>: <source line>": "<reason>"`. None today. */
const LIVE_OPT_OUTS: Record<string, OptOut> = {
  'output/OutputPanel.tsx: <Notice tone="info" as="span" className="k-output-note">':
    "the Output note is a polite region that is always on the page; its text comes and goes",
};
const TONE_OPT_OUTS: Record<string, OptOut> = {};

describe("live regions", () => {
  it("no live region or status role outside the kit", () => {
    const found = outsideKit(SCRIPT).flatMap((f) => tsFindings(f, read(f)));
    const { unlisted, stale, noReason } = checkOptOuts(found, LIVE_OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the guards catch their samples", () => {
    expect(tsFindings("x.tsx", '<p role="alert">x</p>')).toHaveLength(1);
    expect(tsFindings("x.tsx", '<div aria-live="polite">x</div>')).toHaveLength(1);
    expect(cssFindings("x.css", "a { color: var(--k-warn); }")).toHaveLength(1);
  });

  it("the live region guard catches the ways around it", () => {
    const f = (src: string): string[] => tsFindings("x.tsx", src);
    for (const bad of [
      '<p role="status">x</p>',
      "<p role='alert'>x</p>",
      '<p role="log">x</p>',
      '<p role="timer">x</p>',
      '<p role="marquee">x</p>',
      '<p role="ALERT">x</p>',
      '<p role="  alert ">x</p>',
      '<p role="alert dialog">x</p>',
      '<p role={"alert"}>x</p>',
      "<p role={`status`}>x</p>",
      '<p role={urgent ? "alert" : "status"}>x</p>',
      '<p role={urgent ? "dialog" : "alert"}>x</p>',
      '<p\n  role={\n    urgent\n      ? "dialog"\n      : "alert"\n  }\n>x</p>',
      '<Foo role="status" />',
      'const p = { role: "alert" };',
      'const p = { "role": "alert", id: "x" };',
      "const p = { role: 'status' };",
      'Object.assign(el, { role: "alert" });',
      'el.role = "alert";',
      'el["role"] = "status";',
      'el.setAttribute("role", "alert");',
      "el.setAttribute('role', 'status');",
      "el.setAttribute(`role`, `log`);",
      'el.setAttribute("ROLE", "alert");',
      'el.setAttribute("role", urgent ? "alert" : "status");',
      'el.setAttribute("ro" + "le", "alert");',
      'el.setAttribute("role", "al" + "ert");',
      'el.setAttribute("role", "al".concat("ert"));',
      'el.setAttribute("role", ["al", "ert"].join(""));',
      'el.setAttribute("role", ["a", "l", "e", "r", "t"].join(""));',
      'el.setAttribute("role", `al${"ert"}`);',
      'el.setAttribute("role", "\\x61lert");',
      'el.setAttribute("role", "\\u0061lert");',
      'el.setAttribute("role", "\\u{61}lert");',
      'el.setAttribute("\\x72ole", "status");',
      'const r = <p role={"al" + "ert"} />;',
      '<p role="al\\u0065rt">x</p>',
      'el.innerHTML = "<p role=alert>x</p>";',
      'el.innerHTML = "<p role=\\"alert\\">x</p>";',
      'el.innerHTML = \'<p class="a" role="status">x</p>\';',
      'el.innerHTML = "<p role=\\"&#97;lert\\">x</p>";',
      'el.innerHTML = "<p role=\\"&#x61;lert\\">x</p>";',
      '<div aria-live="polite" />',
      '<div aria-live="assertive" />',
      '<div aria-live="off" />',
      "<div aria-live={polite ? 'polite' : 'off'} />",
      '<div ARIA-LIVE="polite" />',
      'el.setAttribute("aria-live", "polite");',
      'el.setAttribute("aria-" + "live", "polite");',
      'el.setAttribute(["aria", "live"].join("-"), "polite");',
      'el.setAttribute("aria-".concat("live"), "polite");',
      'el.setAttribute("aria-\\x6cive", "polite");',
      'el.setAttribute("aria-\\u006cive", "polite");',
      'el.setAttribute(`aria-${"live"}`, "polite");',
      'el.ariaLive = "polite";',
      'const p = { "aria-live": "polite" };',
      "const p = { ariaLive: 'polite' };",
      "<output>3</output>",
      '<output name="x" />',
      'document.createElement("output");',
      'React.createElement("output", null, "x");',
      '<p>see http://x.com <b role="alert">x</b></p>',
      '<p>a // b <b aria-live="polite" /></p>',
      '<p>/* x */ <b role="status" /></p>',
      '<a href="https://x.com">x</a> <b role="alert">x</b>',
      '<p className="k-notice k-notice--bad">x</p>',
      'const c = "k-" + "notice";',
      'el.classList.add("k-n\\x6ftice");',
      '<Notice tone="bad">x</Notice>',
      '<Notice\n  tone="bad"\n  icon={<AlertIcon />}\n>\n  x\n</Notice>',
    ])
      expect(f(bad), bad).not.toEqual([]);
    for (const ok of [
      '<div role="menu" />',
      '<div role="menuitem" />',
      '<canvas role="img" aria-label="alert box" />',
      '<p role="presentation" title="status" />',
      '<p role="dialog" aria-label="log" />',
      '<div role="alertdialog" />',
      '<div role="tooltip" />',
      'const p = { role: "option", title: "alert" };',
      'const p = { status: "alert", log: "x" };',
      '<span data-status="size" />',
      'el.setAttribute("aria-label", "alert");',
      'el.setAttribute("data-status", "alert");',
      'if (el.getAttribute("role") === "alert") x();',
      'if (props.role === "status") x();',
      'const role = "tab";',
      "const userRole = status;",
      'const ariaLabel = "live";',
      '<Notice tone="bad" urgent>x</Notice>',
      "<Announce urgent>{text}</Announce>",
      '<Notice tone="bad" urgent>x</Notice>',
      '<Notice tone="bad" live={false} icon={<AlertIcon />}>x</Notice>',
      "<Output />",
      '<Output name="x" />',
      '<p data-role="alert" />',
      'const p = { "data-role": "alert" };',
      'import { Notice } from "../look/kit/Notice.js";',
      "// see http://x.com\nconst a = 1;",
      '// <p role="alert"> in a comment\nconst a = 1;',
      "/* aria-live in a comment */\nconst a = 1;",
      '/**\n * role="alert" here\n */\nconst a = 1;',
      "const out = outputPanel();",
      'const s = "the output of a run";',
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("opt-outs stay explained", () => {
    for (const [key, o] of Object.entries(LIVE_OPT_OUTS)) {
      expect(key, key).toMatch(/^[\w./-]+: \S/);
      expect((typeof o === "string" ? o : o.reason).trim(), key).not.toBe("");
    }
  });
});

describe("status tones", () => {
  it("status tones only in the kit", () => {
    const found = outsideKit(/\.css$/).flatMap((f) => cssFindings(f, read(f)));
    const { unlisted, stale, noReason } = checkOptOuts(found, TONE_OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the tone guard catches the ways around it", () => {
    const f = (css: string): string[] => cssFindings("x.css", css);
    for (const bad of [
      "a { color: var(--k-bad); }",
      "a { color: var(--k-warn); }",
      "a { color: var(--k-ok); }",
      "a { color: VAR( --K-WARN ) !important; }",
      "a { color: var(\n    --k-bad\n  ); }",
      "a { color: var(--nope, var(--k-ok)); }",
      "a { background: var(--k-bad-fill); }",
      "a { border: 1px solid var(--k-warn); }",
      "a { background: color-mix(in oklab, var(--k-bad) 20%, transparent); }",
      "a { --alert: var(--k-bad); color: var(--alert); }",
      "a { --k-bad: orchid; }",
      "a{color:var(--k-\\62 ad)}",
      "a { color: var(--k-w\\61 rn); }",
      "@property --k-ok { syntax: '<color>'; inherits: true; initial-value: orchid; }",
      ".k-notice { color: orchid; }",
      ".k-notice--bad { color: orchid; }",
      ".row .k-notice { opacity: 0.5; }",
      ".k-n\\6f tice { color: orchid; }",
      "[role=alert] { color: orchid; }",
      '[role="alert"] { color: orchid; }',
      "[role='status'] { color: orchid; }",
      '[role~="alert"] { color: orchid; }',
      '[role="al\\65 rt"] { color: orchid; }',
      "[role=\\73 tatus] { color: orchid; }",
      '[ROLE="log"] { color: orchid; }',
      '[role*="ert"] { color: orchid; }',
      '[role^="al"] { color: orchid; }',
      "[aria-live] { color: orchid; }",
      '[aria-live="polite"] { color: orchid; }',
      '[aria-\\6c ive="polite"] { color: orchid; }',
      "p:is([role=alert]) { color: orchid; }",
      "@media (min-width: 1px) { [role=alert] { color: orchid; } }",
    ])
      expect(f(bad), bad).not.toEqual([]);
    for (const ok of [
      "a { color: var(--k-text); }",
      "a { color: var(--k-dim); }",
      "a { color: var(--k-okay); }",
      "[role=menu] { color: var(--k-text); }",
      '[role="menuitem"] { color: var(--k-text); }',
      '[role="tooltip"] { top: 0; }',
      "[data-status=size] { top: 0; }",
      "/* var(--k-bad) and [role=alert] in a comment */ a { top: 0; }",
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("opt-outs stay explained", () => {
    for (const [key, o] of Object.entries(TONE_OPT_OUTS)) {
      expect(key, key).toMatch(/^[\w./-]+: \S/);
      expect((typeof o === "string" ? o : o.reason).trim(), key).not.toBe("");
    }
  });
});

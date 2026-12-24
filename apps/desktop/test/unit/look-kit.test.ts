/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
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
 * (`const r = x + "ert"; <p role={r}>`), and files outside `uiSources()` (the HTML page). The
 * way to say a status is `Notice`, `Announce` or `ToastStack` (docs/guide/look.md).
 *
 * Controls come from the kit too (the "interactive elements" and "kit classes in markup" guards
 * below): outside `look/`, no raw `<button>`, `<input>`, `<select>`, `<textarea>`, `<dialog>`,
 * `createElement` of one, `contentEditable`, widget `role`, or focusable-and-clickable plain
 * element; and no string holds a class the kit writes in its markup (`kitClasses()`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkOptOuts,
  classTokens,
  closeOf,
  cssDeclarations,
  decodeCss,
  decodeJs,
  finding,
  inKit,
  inlineSpreads,
  joinStrings,
  kitClasses,
  localNames,
  localValue,
  type OptOut,
  rel,
  selectedClasses,
  selectors,
  stripComments,
  UI_DIR,
  uiSources,
} from "./look-scan.js";

const ROLES = "status|alert|log|timer|marquee";
/** The functions that make an element: `createElement` and the JSX runtime's `jsx`, `jsxs`, `jsxDEV`. */
const CREATORS = "createElement(?:NS)?|_?jsxs?|_?jsxDEV";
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

/**
 * The line of `text` at the line number `index` has in `spread`, where `spread` is
 * `inlineSpreads(text)` (same lines, a spread of a local object written in its place). The guards
 * read component tags in `spread` but report the line as written, so a value that comes from a
 * spread is reported once: on the object's own line by the plain scans, and where it is spread
 * only when the tag reads differently because of it.
 */
const writtenLine = (text: string, spread: string, index: number): string =>
  text.split("\n")[spread.slice(0, index).split("\n").length - 1] ?? "";

/** `names` as a regex alternation (a `$` in a name is escaped). */
const alternation = (names: string[]): string =>
  names.map((n) => n.replace(/\$/g, "\\$")).join("|");

/** Does this JS expression (after `role=` / `role:`) hand over a live role? */
function setsLiveRole(after: string, token: RegExp = ROLE_TOKEN): boolean {
  let e = after.replace(/\\/g, "").replace(/^[\s{(]+/, "");
  const first = /^(["'`])(.*?)\1/s.exec(e);
  if (first) return (first[2] as string).split(/\s+/).some((t) => token.test(t));
  e = e.slice(0, e.search(/[;},)]|$/));
  return [...e.matchAll(/(["'`])(.*?)\1/gs)].some((m) =>
    (m[2] as string).split(/\s+/).some((t) => token.test(t)),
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
  // (an aliased import, `import { Notice as N }`, is the same component)
  const politeLines = new Set<string>();
  const notice = alternation(localNames(text, "Notice"));
  const tags = inlineSpreads(text);
  const polite = (props: string): boolean =>
    !/\burgent(?!\s*(?:=\s*\{\s*false\s*\}|:\s*false\b))\b|\blive\s*(?:=\s*\{\s*false\s*\}|:\s*false\b)/.test(
      props,
    );
  for (const m of tags.matchAll(new RegExp(`<(?:${notice})\\b(?:[^>{]|\\{[^}]*\\})*>`, "g")))
    if (polite(m[0])) politeLines.add(writtenLine(text, tags, m.index));
  // createElement(Notice, { tone: "bad" }) and jsx(Notice, ...)
  for (const m of text.matchAll(
    new RegExp(`(?<![\\w$])(?:${CREATORS})\\(\\s*(?:${notice})\\s*(?:,|\\))`, "g"),
  )) {
    const open = text.indexOf("(", m.index);
    if (polite(text.slice(open, closeOf(text, open)))) politeLines.add(lineAt(text, m.index));
  }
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
const outsideKit = (kind: "script" | "css"): string[] =>
  uiSources(kind).filter((f) => !inKit(rel(f)));

/** Opt-outs: `"<path>: <source line>": "<reason>"`. */
const LIVE_OPT_OUTS: Record<string, OptOut> = {
  'output/OutputPanel.tsx: <Notice tone="info" as="span" className="k-output-note" text={note} />':
    "the Output note is a polite region that is always on the page; its text comes and goes",
};
const TONE_OPT_OUTS: Record<string, OptOut> = {};

describe("live regions", () => {
  it("no live region or status role outside the kit", () => {
    const found = outsideKit("script").flatMap((f) => tsFindings(f, read(f)));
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
      '<Notice tone="bad" urgent={false}>x</Notice>',
      '<Notice tone="bad" urgent = { false }>x</Notice>',
      // an aliased or default-imported Notice, or one made without JSX
      'import { Notice as N } from "../look/kit/Notice.js";\n<N tone="bad">x</N>',
      'import Note from "../look/kit/Notice.js";\n<Note tone="warn">x</Note>',
      'const Say = Notice;\n<Say tone="info">x</Say>',
      'createElement(Notice, { tone: "bad" }, "x");',
      'jsx(Notice, { tone: "bad", urgent: false });',
      // a live role in a spread object
      'const p = { role: "alert" };\n<div {...p} />',
      // an alias with a $ in its name
      'import { Notice as $N } from "../look/kit/Notice.js";\n<$N tone="bad">x</$N>',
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
      '<Notice tone="bad" urgent={true}>x</Notice>',
      '<Notice tone="bad" live={false} icon={<AlertIcon />}>x</Notice>',
      "<Output />",
      '<Output name="x" />',
      '<p data-role="alert" />',
      'const p = { "data-role": "alert" };',
      'import { Notice } from "../look/kit/Notice.js";',
      'import { Notice as N } from "../look/kit/Notice.js";\n<N tone="bad" urgent>x</N>',
      'createElement(Notice, { tone: "bad", urgent: true }, "x");',
      'jsx(Notice, { tone: "bad", live: false });',
      "<NoticeBoard />",
      // a spread that makes the Notice urgent or silent (seen only once the spread is read in place)
      'const p = { urgent: true };\n<Notice {...p} tone="bad">x</Notice>',
      'const p = { live: false };\n<Notice {...p} tone="info">x</Notice>',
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
    const found = outsideKit("css").flatMap((f) => cssFindings(f, read(f)));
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
      "a { color: var(\n    --k-warn\n  ); }",
      "a { color: var(--k-warn, red); }",
      "a { border: 1px solid var(--k-bad); }",
      "a { box-shadow: 0 0 0 var(--k-warn); }",
      ":root { --k-ok: orchid; }",
      "a { outline-color: var(--k-warn); }",
      "a { color: var(--k-\\62\\61 d); }",
      "@property --k-bad { syntax: '<color>'; inherits: true; initial-value: orchid; }",
      "@property --k-\\77 arn { syntax: '<color>'; inherits: true; initial-value: orchid; }",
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

// ---------------------------------------------------------------------------------------------
// Interactive elements and kit classes

const WIDGET_ROLES =
  "button|checkbox|switch|slider|menu|menuitem|menuitemcheckbox|menuitemradio|menubar|tab|tablist|" +
  "listbox|option|combobox|dialog|alertdialog|radio|radiogroup|spinbutton|textbox|searchbox|link|" +
  "treeitem|scrollbar";
const WIDGET_TOKEN = new RegExp(`^(?:${WIDGET_ROLES})$`, "i");
const RAW_TAGS =
  "button|input|select|textarea|dialog|details|summary|form|iframe|fieldset|legend|label|option|" +
  "optgroup|datalist|progress|meter|menu";
/** A handler that makes a plain element a control. (Pointer-move and drag handlers are not.) */
const CONTROL_HANDLER =
  /\bon(?:Click|DoubleClick|DblClick|AuxClick|KeyDown|KeyUp|KeyPress|Press|PointerDown|PointerUp|MouseDown|MouseUp|TouchStart|TouchEnd)(?:Capture)?\b/i;
/** Handlers that make a plain element act on a press, with or without focus (keys need a tabIndex too). */
const PRESS_HANDLER =
  /\bon(?:Click|DoubleClick|DblClick|AuxClick|PointerDown|PointerUp|MouseDown|MouseUp|TouchStart|TouchEnd)(?:Capture)?\b/i;
const PRESS_EVENTS =
  "click|dblclick|auxclick|keydown|keyup|keypress|pointerdown|pointerup|mousedown|mouseup|touchstart|touchend";
/** A DOM press listener: by name, through a variable event name, or as an `on*` property. */
const DOM_PRESS_EVENT = new RegExp(
  `addEventListener\\(\\s*(?:["'\`](?:${PRESS_EVENTS})["'\`]|[^"'\`\\s)])|\\.on(?:${PRESS_EVENTS})\\s*=(?!=)|setAttribute\\(\\s*["'\`]on(?:${PRESS_EVENTS})["'\`]`,
  "i",
);

/**
 * `<tag ...>` openers of lowercase (HTML) tags, or of every tag (components too) with `all`:
 * [index, text]. Braces and quotes are balanced.
 */
function openingTags(text: string, all = false): [number, string][] {
  const out: [number, string][] = [];
  const re = all
    ? /<([A-Za-z][\w$-]*(?:\.[\w$-]+)*)(?=[\s/>])/g
    : /<([a-z][\w-]*(?:\.[\w-]+)*)(?=[\s/>])/g;
  for (const m of text.matchAll(re)) {
    let depth = 0;
    let quote = "";
    let i = m.index + m[0].length;
    for (; i < text.length; i++) {
      const c = text[i] as string;
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth <= 0) break;
    }
    out.push([m.index, text.slice(m.index, i + 1)]);
  }
  return out;
}

/** The `{` whose block holds `index` (the nearest unclosed bracket, if it is a brace), or -1. */
function enclosingBrace(text: string, index: number): number {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const c = text[i] as string;
    if (")]}".includes(c)) depth++;
    else if ("([{".includes(c)) {
      if (depth === 0) return c === "{" ? i : -1;
      depth--;
    }
  }
  return -1;
}

/**
 * Is the `{` at `open` an object literal? Not when it holds a JSX prop's value (`tabIndex={x}`),
 * a destructuring pattern (`const { a } = p`, `({ a } = p)`) or a parameter (`function f({ a }: P)`,
 * `({ a }) =>`).
 */
function isObjectLiteral(text: string, open: number): boolean {
  const before = text.slice(Math.max(0, open - 40), open);
  const close = closeOf(text, open);
  const after = text.slice(close, close + 80);
  if (/[\w$]=$/.test(before)) return false;
  if (/\b(?:const|let|var)\s*$/.test(before)) return false;
  if (/^\s*=(?![=>])/.test(after)) return false;
  if (/[(,]\s*$/.test(before) && /^\s*:/.test(after)) return false;
  // a parameter, with more parameters after it (`({ a }, ref) =>`, forwardRef's render function)
  if (
    /[(,]\s*$/.test(before) &&
    /^\s*(?:=[^,)]*)?(?:,[^()]*)?\)\s*(?::[^={;]*)?(?:=>|\{)/.test(after)
  )
    return false;
  return true;
}

/** A component's name (`RowButton`, `Kit.RowButton`), not a tag string or a lowercase variable. */
const isComponentName = (name: string): boolean => /^[A-Z]/.test(name.split(".").pop() ?? "");

/**
 * The local `const|let|var` whose value holds `index` (`const p = { ... }`, a prop getter
 * `const rowProps = (i) => ({ ... })`, `const p = useMemo(() => ({ ... }), [])`): its name and the
 * span of the whole declaration, or null.
 */
function holderOf(
  text: string,
  index: number,
): { name: string; start: number; end: number } | null {
  let found: { name: string; start: number; end: number } | null = null;
  for (const m of text.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=(?![=>])/g,
  )) {
    if (m.index >= index) break;
    let i = m.index + m[0].length;
    while (i < text.length && text[i] !== ";" && text[i] !== "\n")
      i = "{([\"'`".includes(text[i] as string) ? closeOf(text, i) : i + 1;
    if (index < i) found = { name: m[1] as string, start: m.index, end: i };
  }
  return found;
}

/**
 * Is the object literal at `open` (a tabIndex and a handler) made for a kit component? Yes when
 * it is the props of `createElement(Component, { ... })`, or when it is held by a local (an object,
 * a prop getter, a memo) that is not exported and whose every other mention is a spread into a
 * component or the props of one (`<RowButton {...p} />`, `<RowButton {...rowProps(i)} />`,
 * `createElement(RowButton, p)`). Any other mention (`const q = p`, `{ ...p }`, `return p`,
 * `render(p)`, `Object.assign(el, p)`) or none at all makes it a finding: the safe side. A
 * component is a capitalised name that does not hold a tag string (`const Div = "div"` is not one).
 */
function forKitComponent(text: string, open: number, creators: string): boolean {
  const isComponent = (d: string): boolean => {
    if (!/^[\w$.]+$/.test(d) || !isComponentName(d)) return false;
    const held = d.includes(".") ? null : localValue(text, d);
    return !(held && /^["'`]/.test(held));
  };
  const call = new RegExp(`(?<![\\w$])(?:${creators})\\(\\s*([^,()]*?)\\s*,\\s*$`).exec(
    text.slice(Math.max(0, open - 200), open),
  );
  if (call) return isComponent(call[1] as string);
  const holder = holderOf(text, open);
  if (!holder) return false;
  if (/\bexport\s+(?:default\s+)?$/.test(text.slice(Math.max(0, holder.start - 30), holder.start)))
    return false;
  const { name } = holder;
  const n = name.replace(/\$/g, "\\$");
  // where the name may stand: spread into a component's tag, or a component's props
  const ok = new Set<number>();
  for (const [index, tag] of openingTags(text, true)) {
    if (!isComponent(/^<([\w$.-]+)/.exec(tag)?.[1] ?? "")) continue;
    for (const m of tag.matchAll(new RegExp(`\\.\\.\\.\\s*${n}(?![\\w$])`, "g")))
      ok.add(index + m.index + m[0].length - name.length);
  }
  for (const m of text.matchAll(
    new RegExp(
      `(?<![\\w$])(?:${creators})\\(\\s*([^,()]*?)\\s*,\\s*(?:\\{\\s*\\.\\.\\.\\s*)?${n}(?![\\w$])`,
      "g",
    ),
  ))
    if (isComponent(m[1] as string)) ok.add(m.index + m[0].length - name.length);
  // every mention but a property of something else (`a.p`); a spread (`...p`) counts
  const uses = [...text.matchAll(new RegExp(`(?<![\\w$])(?<![^.]\\.)${n}(?![\\w$])`, "g"))]
    .map((m) => m.index)
    .filter((i) => i < holder.start || i >= holder.end);
  return uses.length > 0 && uses.every((i) => ok.has(i));
}

/** The lines of script source that make an interactive element by hand. One finding per line. */
export function interactiveFindings(file: string, src: string): string[] {
  const text = fold(src);
  const lines = new Set<number>();
  // component and element tags are read with local spreads written in place (same lines)
  const tags = inlineSpreads(text);
  const add = (index: number, from: string = text): void => {
    lines.add(from.slice(0, index).split("\n").length - 1);
  };
  // <button>, <input type=...>, ... in JSX or in a string of HTML (not the kit's <Button>)
  // (also as the last part of a dotted name: <motion.button>, <styled.input>)
  for (const m of text.matchAll(new RegExp(`<(?:[a-z][\\w-]*\\.)*(${RAW_TAGS})(?![\\w-])`, "gi")))
    if (!/^[A-Z][a-z]+$/.test(m[1] as string)) add(m.index);
  // createElement("button"), createElementNS(ns, "input"), React.createElement('select'),
  // jsx("button", ...), _jsxs("input"), and any local alias of one (`import { createElement as h }`)
  const creators = elementCreators(text);
  for (const m of text.matchAll(
    new RegExp(
      `(?<![\\w$])(?:${creators})\\(\\s*(?:(?:"[^"]*"|'[^']*'|\`[^\`]*\`|\\w+)\\s*,\\s*)?["'\`]\\s*(?:${RAW_TAGS})\\s*["'\`]`,
      "gi",
    ),
  ))
    add(m.index);
  // contentEditable, contenteditable="true", el.contentEditable = ..., designMode
  for (const m of text.matchAll(/(?<!is)content-?editable|designMode/gi)) add(m.index);
  // a widget role: role="button", role={x ? "tab" : "y"}, { role: "menu" }, setAttribute("role", ..)
  const key = /(?:(?<![\w-])role\b|["'`]role["'`])\s*\]?\s*(?:[:,]|=(?!=))/gi;
  for (const m of text.matchAll(key))
    if (setsLiveRole(text.slice(m.index + m[0].length, m.index + m[0].length + 200), WIDGET_TOKEN))
      add(m.index);
  // ... or a role in a string of HTML: "<p role=button>"
  const html = new RegExp(
    `<[a-z][\\w-]*\\b[^<>]*?(?<![\\w-])role\\s*=\\s*\\\\?["']?\\s*(?:${WIDGET_ROLES})\\b`,
    "gi",
  );
  for (const m of text.matchAll(html)) add(m.index + m[0].toLowerCase().lastIndexOf("role"));
  // <a href>, <video controls>, <audio controls>: a link or a player is a control
  for (const m of text.matchAll(/<(a|video|audio)\b[^<>]*?(?<![\w-])(href|controls)\b/g))
    if ((m[1] === "a") === (m[2] === "href")) add(m.index);
  // JSX openers: a plain element made focusable and clickable, or pressable at all
  // (<div tabIndex={0} onClick=...>, <div onPointerDown=...>); an element with a widget role is
  // reported above already
  for (const [index, tag] of openingTags(tags)) {
    const name = /^<(?:[a-z][\w-]*\.)*([a-z][\w-]*)/.exec(tag)?.[1] ?? "";
    if (new RegExp(`^(?:${RAW_TAGS})$`).test(name)) continue;
    if (name === "a" && /(?<![\w-])href\b/.test(tag)) add(index, tags);
    if (
      /(?<![\w-])role\s*=/i.test(tag) &&
      setsLiveRole(tag.slice(tag.search(/role\s*=/i) + 5), WIDGET_TOKEN)
    )
      continue;
    const focusable =
      /(?<![\w-])tabIndex\b(?!\s*[=:]\s*\{?\s*-1\b)/i.test(tag) && CONTROL_HANDLER.test(tag);
    if (focusable || PRESS_HANDLER.test(tag)) add(index, tags);
  }
  // React.createElement("div", { tabIndex: 0, onClick: go }) and the like (shorthand too:
  // { tabIndex, onClick }): a tabIndex and a handler that are keys of one object literal. A
  // parameter list, a destructuring pattern or a JSX prop forwarded by name is not one.
  const handlerKey = new RegExp(`(?<=[{,]\\s*)${CONTROL_HANDLER.source}\\s*[:,}]`, "i");
  for (const m of text.matchAll(
    /(?<=[{,]\s*)tabIndex\s*(?::(?!\s*-1\b)(?!\s*(?:number|string)\b)|(?=\s*[,}]))/g,
  )) {
    const open = enclosingBrace(text, m.index);
    if (open === -1 || !isObjectLiteral(text, open)) continue;
    if (!handlerKey.test(text.slice(open, closeOf(text, open)))) continue;
    if (!forKitComponent(text, open, creators)) add(m.index);
  }
  // el.tabIndex = 0 (or setAttribute("tabindex")) in a file that also listens for clicks or keys
  if (DOM_PRESS_EVENT.test(text))
    for (const m of text.matchAll(
      /\.tabIndex\s*=(?!=)(?!\s*-1\b)|setAttribute\(\s*["'`]tabindex["'`](?!\s*,\s*["'`]?-1\b)/gi,
    ))
      add(m.index);
  const all = text.split("\n");
  return [...lines].sort((a, b) => a - b).map((n) => finding(file, all[n] ?? ""));
}

/**
 * The lines that write a kit class name (`k-btn`, `k-iconbtn--sm`, ...) as a string. A name in
 * the source as written is reported on its own line (so the opt-out key is the line you see); one
 * that only exists once pieces are joined (`"k-" + "btn"`) is reported on the joined line.
 */
export function kitClassFindings(file: string, src: string, kit: Set<string>): string[] {
  return classLineFindings(
    file,
    src,
    (name) => kit.has(name) || kit.has(name.split("--")[0] as string),
  );
}

/**
 * The lines that write a `k-*` class name `flagged` picks, as `kitClassFindings` reads them: a
 * name as written on its own line, one that exists only once pieces are joined on the joined line.
 */
function classLineFindings(file: string, src: string, isKit: (name: string) => boolean): string[] {
  const TOKEN = /(?<![\w-])k-[a-z0-9][\w-]*/gi;
  const count = new Map<string, number>();
  const found: string[] = [];
  for (const line of decodeJs(codeLines(src)).split("\n")) {
    let hit = false;
    for (const m of line.matchAll(TOKEN)) {
      const name = m[0].toLowerCase();
      if (!isKit(name)) continue;
      count.set(name, (count.get(name) ?? 0) + 1);
      hit = true;
    }
    if (hit) found.push(finding(file, line));
  }
  for (const line of fold(src).split("\n")) {
    let hit = false;
    for (const m of line.matchAll(TOKEN)) {
      const name = m[0].toLowerCase();
      if (!isKit(name)) continue;
      const n = count.get(name) ?? 0;
      if (n > 0) count.set(name, n - 1);
      else hit = true;
    }
    if (hit) found.push(finding(file, line));
  }
  return found;
}

/**
 * Element types a stylesheet outside the kit may not name: every tag the kit writes in its markup
 * (`kitTags()`, so a tag the kit starts to render is covered at once) and this list of what the kit
 * is made of or may soon be. A rule that names one reaches into a kit component
 * (`.k-output-row button`, `.k-panel-error h2`), whatever class it hangs on. A panel may style its
 * own markup by an element type the kit never renders (`canvas`, `video`, `pre`, `dd`).
 */
const KIT_TAGS = new Set([
  "button",
  "input",
  "select",
  "textarea",
  "option",
  "label",
  "fieldset",
  "legend",
  "svg",
  "path",
  "kbd",
  "dialog",
  "summary",
  "details",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "section",
  "header",
  "footer",
  "nav",
  "span",
  "div",
  "ul",
  "ol",
  "li",
  "a",
  "figure",
  "figcaption",
  "strong",
  "img",
  "code",
  "table",
  "form",
  "menu",
]);

let kitTagSet: Set<string> | undefined;

/** Every lowercase tag written in the kit's markup (`look/kit/**`, `look/icons.tsx`). */
function kitTags(): Set<string> {
  const out = new Set<string>();
  for (const f of uiSources("script").filter((f) => /^look\/(?:kit\/|icons\.tsx$)/.test(rel(f))))
    for (const m of stripComments(read(f), "ts").matchAll(/<([a-z][a-z0-9]*)(?=[\s/>])/g))
      out.add(m[1] as string);
  return out;
}

/** The element types a selector names (`button.k-x`, `.k-row > svg`), attribute values and pseudo-classes aside. */
function selectorTags(sel: string): string[] {
  const bare = sel
    .replace(/"[^"]*"|'[^']*'/g, "")
    .replace(
      /::?(?:nth-[\w-]+|lang|dir|part|highlight|state|view-transition-[\w-]+)\([^)]*\)/gi,
      " ",
    )
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/::?[\w-]+/g, " ")
    .replace(/[.#][-\w]+/g, " ");
  return [...bare.matchAll(/(?<![\w-])([a-z][a-z0-9]*)(?![\w-])/gi)].map((m) =>
    (m[1] as string).toLowerCase(),
  );
}

/**
 * The CSS rules outside the kit that reach into the kit: a selector that names a kit class
 * (`.k-iconbtn`, `[class*="k-btn"]`), a piece of one (`[class*="iconbtn"]`, `[class^=k-ic]`), or
 * anything a kit component renders without a class of the caller's own: an element type
 * (`.k-output-row button`, `.k-panel-error h2`, `span`), the universal selector (`.k-x *`) or a bare
 * attribute selector (`[type=checkbox]`). Style your own markup through your own class.
 */
export function kitClassCssFindings(file: string, rawCss: string, kit: Set<string>): string[] {
  kitTagSet ??= kitTags();
  const isKit = (name: string): boolean => kit.has(name) || kit.has(name.split("--")[0] as string);
  const found: string[] = [];
  for (const sel of selectors(decodeCss(rawCss))) {
    const bare = sel.replace(/"[^"]*"|'[^']*'/g, (q) => ` ${q} `);
    const named = [...bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].some((m) =>
      isKit((m[1] as string).toLowerCase()),
    );
    // [class*=x], [class^="x"], [class~=x], [class$=x], [class=x], [class|=x]: x is a kit class or
    // part of one (an empty or one-letter value matches everything and is read as a piece too)
    const inAttr = [
      ...sel.matchAll(
        /\[\s*class\s*([*^$~|]?)=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*[is]?\s*\]/gi,
      ),
    ].some((m) => {
      const v = ((m[2] ?? m[3] ?? m[4]) as string).toLowerCase();
      return [...kit].some((k) => k.includes(v) || (v.length > 0 && v.includes(k)));
    });
    const tags = selectorTags(sel).some((t) => KIT_TAGS.has(t) || kitTagSet?.has(t));
    const noClass = sel.replace(/"[^"]*"|'[^']*'/g, "");
    // *, and [attr] with nothing of the caller's own before it
    const bareStar = /(?<![\w\]-])\*/.test(noClass.replace(/\[[^\]]*\]/g, " "));
    const bareAttr = /(?:^|[\s>+~,(&])\[/.test(noClass);
    if (named || inAttr || tags || bareStar || bareAttr) found.push(finding(file, sel));
  }
  return found;
}

/** The classes an extension's stylesheet selects that are not in its own namespace `k-<name>`. */
export function extensionCssFindings(name: string, css: string): string[] {
  const own = `k-${name}`;
  return selectedClasses(css).filter((c) => c !== own && !c.startsWith(`${own}-`));
}

/** Opt-outs: `"<path>: <source line>": "<reason>"`. */
const INTERACTIVE_OPT_OUTS: Record<string, OptOut> = {
  "panels/timeline/TimelinePanel.tsx: <div":
    "the Timeline's scrolling body: a double-click on its empty lanes opens the Add menu at the pointer, as a right-click does; the keyboard's ways are A and Shift+F10",
  "shell/BlockedScrim.tsx: <div":
    "a pointer-only layer over a window blocked by a question elsewhere: its press brings the question forward; no role, as the window behind it is inert and the keyboard is in the question",
  "shell/MenuBar.tsx: <button":
    "the menu bar is one composite widget (roving arrow keys, click-to-close timing); becomes a kit MenuBar if a second menu bar appears",
  'palette/Palette.tsx: <div id={listId} role="listbox" aria-label={t("palette.list")} className="k-palette-list">':
    "the command palette is one combobox widget; becomes a kit ListBox if a second list needs it",
};
const KIT_CLASS_OPT_OUTS: Record<string, OptOut> = {};

/**
 * Which stylesheet selects each class outside the kit (its owner; "each class is styled by one
 * stylesheet" keeps it one), by the class as written and by its base (`k-x--y` is `k-x`'s).
 */
function classOwners(): Map<string, string> {
  const owners = new Map<string, string>();
  for (const f of outsideKit("css"))
    for (const c of selectedClasses(read(f))) owners.set(c, rel(f));
  return owners;
}

/** The stylesheets a script imports, as paths under `ui/`. */
export function importedStylesheets(file: string, src: string): Set<string> {
  const out = new Set<string>();
  const dir = file.split("/").slice(0, -1);
  for (const m of stripComments(src, "ts").matchAll(
    /\bimport\s*(?:[^"';]*?\bfrom\s*)?["']([^"']+\.css)["']/g,
  )) {
    const parts = [...dir];
    for (const p of (m[1] as string).split("/")) {
      if (p === "..") parts.pop();
      else if (p !== ".") parts.push(p);
    }
    out.add(parts.join("/"));
  }
  return out;
}

/**
 * #258 (after #204): the lines of `file` (a path under `ui/`) that write a class whose owner
 * stylesheet (`owners`) is neither in the script's own folder nor one it imports. A class lives
 * with its owner: a script that writes another folder's class borrows a look that can change
 * under it.
 */
export function foreignClassFindings(
  file: string,
  src: string,
  owners: Map<string, string>,
): string[] {
  const folder = file.split("/").slice(0, -1).join("/");
  const imported = importedStylesheets(file, src);
  return classLineFindings(join(UI_DIR, file), src, (name) => {
    const owner = owners.get(name) ?? owners.get(name.split("--")[0] as string);
    if (owner === undefined) return false;
    return owner.split("/").slice(0, -1).join("/") !== folder && !imported.has(owner);
  });
}

/** Opt-outs: a class that is truly another folder's contract. Reason required; stale ones fail. */
const FOREIGN_CLASS_OPT_OUTS: Record<string, OptOut> = {};

const KIT_CSS_OPT_OUTS: Record<string, OptOut> = {
  "layout/layout.css: body.k-dragging, body.k-dragging *":
    "a drag locks the cursor and text selection over the whole window, whatever is under the pointer",
  'shell/shell.css: .k-app[aria-busy="true"], .k-app[aria-busy="true"] *':
    "an undo still planning (historyBusy) shows the progress cursor over the whole window, whatever is under the pointer, as a drag locks it",
  "shell/shell.css: .k-status-slot > *":
    "a slot hosts any extension's status component and keeps it flush with the bar's height",
  "output/output.css: .k-output-row > .k-tip-anchor":
    "places the chevron's tooltip anchor in the row (top-aligned, negative margin); becomes a placement prop on IconButton when a second row needs it",
};

const NAME_OPT_OUTS: Record<string, OptOut> = {
  'drafts/DraftPicture.tsx: aria-label={t("drafts.picture")}':
    "names the region that holds the picture, its switch and its ruler",
  'drafts/DraftPicture.tsx: aria-label={t("drafts.picture.of", { version: nameOf(version) })}':
    "names the drawn picture; no kit part draws a canvas",
  'code/view/index.ts: EditorView.contentAttributes.of({ "aria-label": f.label }),':
    "CodeMirror owns the editable element and accepts its file name as a content attribute",
  "code/view/markers.ts: number.title = this.title;":
    "CodeMirror creates this non-interactive gutter marker for a line diagnostic",
  'code-editor/CodeEditorView.tsx: {...(shown ? { "aria-labelledby": fileTabId(panel, String(shown.id)) } : {})}':
    "the tab panel takes its name from the chosen FileTabs tab",
  "commands/ShortcutList.tsx: <section key={g.category} aria-labelledby={`${headId}-${g.category}`}>":
    "a shortcuts category takes its name from its heading",
  'panels/assets/AssetsPanel.tsx: aria-label={t("panel.assets.title")}':
    "names the box around the list, which has the keyboard once the row that had it is gone",
  'layout/api.ts: el.setAttribute("aria-label", def.title);':
    "the dock's focusable panel host takes its name from the panel registry",
  'layout/dockview-adapter.ts: dv.setAttribute("aria-label", n);':
    "Dockview owns the tab element and the adapter includes the kit badge words in its name",
  'output/OutputPanel.tsx: aria-label={t("output.log")}': "names the scrollable log region",
  'palette/Palette.tsx: <div id={listId} role="listbox" aria-label={t("palette.list")} className="k-palette-list">':
    "the palette owns the results list of its combobox",
  "palette/Palette.tsx: aria-labelledby={headId(from)}":
    "names each result group after its heading",
  "panels/Checks.tsx: aria-describedby={narrowed ? describedBy : undefined}":
    "the filter adds its active state to the kit button via a VisuallyHidden description",
  'panels/Checks.tsx: <ul className="k-checks-list" aria-label={t("checks.list")}>':
    "names the project check list",
  'panels/Checks.tsx: aria-label={t("checks.group", { group: userText(g.title) })}':
    "names a clip check list",
  "panels/assets/AssetsPanel.tsx: aria-describedby={unusedOnly ? describedBy : undefined}":
    "Sort and Filter adds its active state to the kit button via a VisuallyHidden description",
  'panels/assets/AssetsPanel.tsx: aria-label={t("assets.list")}': "names the Assets tree",
  'panels/history/HistoryPanel.tsx: <div className="k-history-bar" role="toolbar" aria-label={t("history.toolbar")}>':
    "names the History toolbar",
  'panels/history/HistoryPanel.tsx: <ul className="k-history-list" role="tree" aria-label={t("history.list")}>':
    "names the History tree",
  'panels/inspector/InspectorPanel.tsx: <div className="k-insp-empty" role="img" aria-label={t("inspector.empty")}>':
    "alternative text for the empty Inspector illustration",
  "panels/inspector/key-cell.tsx: aria-label={name}":
    "the property names a group of keyframe controls",
  'panels/preview/PreviewPanel.tsx: aria-label={t("preview.canvas")}':
    "alternative text for the Preview canvas",
  "panels/timeline/TimelinePanel.tsx: aria-label={userText(lane.name)}":
    "the track name identifies its control group",
  'panels/timeline/TimelinePanel.tsx: aria-describedby={silenced !== "" ? describedBy : undefined}':
    "the track group explains why this track is silent",
  "settings/SettingsView.tsx: aria-labelledby={`${paneId}-group-${s.id}`}":
    "a search result group takes its section heading",
  "settings/SettingsView.tsx: aria-labelledby={":
    "the settings pane takes the selected section tab's name",
  'settings/SettingsView.tsx: aria-label={searching ? t("settings.search.results") : undefined}':
    "the results pane has no selected section tab",
  'shell/App.tsx: <nav className="k-menubar-slot" aria-label={t("app.menuBar")}>':
    "names the menu navigation landmark",
  'shell/PlaybackStatus.tsx: aria-label={t("status.size.aria", { size: text })}':
    "alternative text for the video size indicator",
  'shell/ReportViewer.tsx: <section className="k-report-pre" aria-label={label} tabIndex={0}>':
    "names a scrollable report region",
  'shell/StartScreen.tsx: <section className="k-start-recent" aria-labelledby="k-start-recent-title">':
    "the recent projects region takes its heading",
  "drafts/DraftReviewDialog.tsx: aria-labelledby={chosen ? sectionTabId(panel, rowOf(chosen)) : undefined}":
    "the draft's changes take its selected tab's name",
  'drafts/DraftReviewDialog.tsx: aria-label={chosen ? undefined : t("drafts.changes")}':
    "the pane has no selected tab once its draft is gone",
  'drafts/DraftReviewDialog.tsx: <ul className="k-drafts-list" aria-label={t("drafts.changes")}>':
    "names the list of a draft's changes",
  "snapshots/SnapshotsDialog.tsx: aria-labelledby={name ? sectionTabId(panel, name) : undefined}":
    "the snapshot pane takes its selected tab's name",
  'snapshots/SnapshotsDialog.tsx: aria-label={t("snapshots.preview")}':
    "alternative text for the snapshot preview",
  "windows/mount.ts: child.title = title();": {
    count: 2,
    reason: "the window document's title at mount and on update",
  },
};

function elementCreators(text: string): string {
  return [
    CREATORS,
    alternation(
      ["createElement", "createElementNS", "jsx", "jsxs", "jsxDEV"].flatMap((n) =>
        localNames(text, n).slice(1),
      ),
    ),
  ]
    .filter(Boolean)
    .join("|");
}

/** Kit titles like Dialog's heading are content. A native title can silently become a description. */
function nameFindings(file: string, src: string): string[] {
  const text = fold(src);
  const found: string[] = [];
  const writes = [
    /(?<![\w[-])aria-?(?:label|description|(?:labelledby|describedby)(?:elements)?)["'`]?\s*\]?\s*(?:=(?!=)|:)/gi,
    /(?:\.title|\[\s*["'`]title["'`]\s*\])\s*=(?!=)/gi,
    /\bsetAttribute(?:NS\([^,]*,|\()\s*["'`](?:title|aria-(?:label(?:ledby)?|describedby|description))["'`]\s*,/gi,
  ];
  for (const write of writes)
    for (const m of text.matchAll(write)) found.push(lineAt(text, m.index));

  const buttons = ["Button", "IconButton"].flatMap((name) => localNames(text, name));
  const titleProp = /[{,]\s*["'`]?title["'`]?\s*[:,}]/i;
  const tags = inlineSpreads(text);
  for (const [index, tag] of openingTags(tags, true)) {
    const name = /^<([\w$.-]+)/.exec(tag)?.[1]?.split(".").pop() ?? "";
    if (isComponentName(name) && !buttons.includes(name)) continue;
    if (
      /\s+title\s*=/i.test(tag) ||
      [...tag.matchAll(/\.\.\.\s*\{[^}]*\}/g)].some(([spread]) => titleProp.test(spread))
    )
      found.push(writtenLine(text, tags, index));
  }
  const calls = new RegExp(
    `\\b(?:${elementCreators(text)})\\(\\s*(?:["'\`][\\w-]+["'\`]|(?:[\\w$]+\\.)*(?:${alternation(buttons)}))\\s*,\\s*`,
    "g",
  );
  for (const m of text.matchAll(calls)) {
    const start = m.index + m[0].length;
    const id = /^[\w$]+/.exec(text.slice(start))?.[0];
    const props = id ? localValue(text, id) : text.slice(start, closeOf(text, start));
    if (props && titleProp.test(props)) found.push(lineAt(text, m.index));
  }
  return found.map((line) => finding(file, line));
}

describe("accessible names and descriptions", () => {
  it("routes names, descriptions and native titles through the kit", () => {
    const found = outsideKit("script").flatMap((f) => nameFindings(f, read(f)));
    expect(checkOptOuts(found, NAME_OPT_OUTS)).toEqual({ unlisted: [], stale: [], noReason: [] });
  });

  it("finds direct attributes, spreads and DOM writes without flagging reads or component titles", () => {
    for (const bad of [
      "<IconButton aria-label={label} />",
      '<div aria-describedby="t" />',
      '<div aria-description="t" />',
      '<div aria-labelledby="t" />',
      '<span title="Play" />',
      '<Button title="Play" />',
      '<Kit.IconButton title="Play" />',
      'import { Button as Action } from "./Button"; <Action title="Play" />',
      'import { createElement as h } from "react"; h("span", { title: text })',
      'el.setAttributeNS(null, "aria-label", x)',
      'el.setAttribute("aria-desc" + "ribedby", x)',
      "el.ariaLabelledByElements = [name]",
      'const p = { title: name }; createElement("span", p)',
      'const p = { "aria-label": name }; <div {...p}/>',
      "const p = { title: name }; <div {...p}/>",
      "const p = { title }; <Button {...p}/>",
      'createElement("span", { title: text })',
      'createElement("span", { title })',
      "createElement(Kit.Button, { title })",
      'el.setAttribute("aria-" + "label", x)',
      'el.setAttribute("title", x)',
      "el.ariaLabel = x",
      'el["ariaDescription"] = x',
      "el.title = x",
    ])
      expect.soft(nameFindings("x.tsx", bad), bad).toHaveLength(1);
    for (const ok of [
      "<Tooltip title={label}><span>{label}</span></Tooltip>",
      "<Dialog title={name} />",
      'el.getAttribute("aria-label")',
      'el.hasAttribute("aria-describedby")',
      "const p = { title: name }; <Dialog {...p}/>",
      '<div data-title="Play" />',
      'createElement("span", { "data-title": text })',
      "const p = { name: title }; <div {...p}/>",
      'createElement("span", {}, createElement(Dialog, {title: name}))',
      "const title = button.title === x",
      'el.querySelector("[aria-label=Play]")',
    ])
      expect.soft(nameFindings("x.tsx", ok), ok).toEqual([]);
  });
});

describe("interactive elements", () => {
  it("no raw interactive element outside the kit", () => {
    const found = outsideKit("script").flatMap((f) => interactiveFindings(f, read(f)));
    const { unlisted, stale, noReason } = checkOptOuts(found, INTERACTIVE_OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the guard catches the ways around it", () => {
    const f = (src: string): string[] => interactiveFindings("x.tsx", src);
    for (const bad of [
      "<button>x</button>",
      '<button type="button" onClick={go}>x</button>',
      "<BUTTON>x</BUTTON>",
      "<bUtton>x</bUtton>",
      '<input type="checkbox" />',
      "<input type='range' min={0} />",
      '<input\n  type="radio"\n/>',
      "<INPUT type=text />",
      '<input type={"che" + "ckbox"} />',
      "<select><option>a</option></select>",
      "<textarea />",
      "<dialog open>x</dialog>",
      "<details><summary>x</summary></details>",
      'el.innerHTML = "<button>x</button>";',
      "el.innerHTML = '<input type=range>';",
      'el.insertAdjacentHTML("beforeend", `<select></select>`);',
      'const b = document.createElement("button");',
      "const b = document.createElement('input');",
      "const b = document.createElement(`select`);",
      'const b = document.createElement("BUTTON");',
      'const b = document.createElement( "textarea" );',
      'const b = React.createElement("button", null, "x");',
      'const b = createElement("dialog");',
      'const b = document.createElementNS("http://www.w3.org/1999/xhtml", "button");',
      'const b = document.createElement("but" + "ton");',
      'const b = document.createElement("but".concat("ton"));',
      'const b = document.createElement(["but", "ton"].join(""));',
      'const b = document.createElement(`but${"ton"}`);',
      'const b = document.createElement("\\x62utton");',
      'const b = document.createElement("\\u0062utton");',
      "<div contentEditable />",
      '<div contentEditable="true" />',
      '<div contenteditable="plaintext-only" />',
      "<div contentEditable={true} />",
      "el.contentEditable = 'true';",
      'el.setAttribute("contenteditable", "true");',
      'el.setAttribute("content" + "Editable", "true");',
      'document.designMode = "on";',
      '<div role="button" />',
      "<div role='checkbox' />",
      '<div role="switch" />',
      '<div role="slider" />',
      '<div role="menu" />',
      '<div role="menuitem" />',
      '<div role="menubar" />',
      '<div role="tab" />',
      '<div role="tablist" />',
      '<div role="listbox" />',
      '<div role="option" />',
      '<div role="combobox" />',
      '<div role="dialog" />',
      '<div role="BUTTON" />',
      '<div role="  button " />',
      '<div role="presentation button" />',
      '<div role={"button"} />',
      "<div role={`tab`} />",
      '<div role={on ? "button" : undefined} />',
      '<div role="but" + "ton" />',
      '<div role={"but" + "ton"} />',
      '<div role="\\u0062utton" />',
      '<div role="but\\x74on" />',
      'const p = { role: "button" };',
      'const p = { "role": "tab" };',
      'const role = "tab";',
      "el.isContentEditable = true; el.contentEditable = 'true';",
      'Object.assign(el, { role: "button" });',
      'el.role = "button";',
      'el["role"] = "button";',
      'el.setAttribute("role", "button");',
      "el.setAttribute('role', 'slider');",
      'el.setAttribute("ROLE", "tab");',
      'el.setAttribute("ro" + "le", "button");',
      'el.setAttribute("role", "but" + "ton");',
      'el.setAttribute("role", ["but", "ton"].join(""));',
      'el.setAttribute("role", `but${"ton"}`);',
      'el.setAttribute("role", "\\x62utton");',
      'el.setAttribute("role", on ? "button" : "x");',
      'el.innerHTML = "<p role=button>x</p>";',
      'el.innerHTML = "<p role=\\"tab\\">x</p>";',
      'el.innerHTML = \'<p class="a" role="menuitem">x</p>\';',
      'el.innerHTML = "<p role=\\"&#98;utton\\">x</p>";',
      "<div tabIndex={0} onClick={go} />",
      "<div tabIndex={-1} onClick={go}>x</div>",
      "<span\n  tabIndex={0}\n  onClick={() => go()}\n/>",
      "<li tabIndex={0} onKeyDown={go}>x</li>",
      "<div onClick={go} tabIndex={0}>x</div>",
      '<div tabindex="0" onClick={go} />',
      '<div className="a>b" tabIndex={0} onClick={() => a > b} />',
      '<p>see http://x.com <b role="button">x</b></p>',
      "<div tabIndex={0} onClickCapture={go} />",
      "<div tabIndex={0} onKeyDownCapture={go} />",
      "<div tabIndex={0} onPointerUp={go} />",
      "<div tabIndex={0} onMouseUp={go} />",
      "<div tabIndex={0} onTouchEnd={go} />",
      "<div tabIndex={0} onPointerDown={go} />",
      "<div onClick={go} />",
      "<div onPointerDown={go} />",
      "<div onPointerUp={go} />",
      "<div onMouseDown={go} />",
      "<div onMouseUp={go} />",
      "<div onTouchEnd={go} />",
      "<div onClickCapture={go} />",
      "<span onPointerDownCapture={go} />",
      '<a href="https://example.com">x</a>',
      '<a className="x" href={url} onClick={go}>x</a>',
      '<a className={a > b ? "x" : "y"} href="#">x</a>',
      "el.innerHTML = '<a href=\"x\">y</a>';",
      "<form onSubmit={go} />",
      "<FORM />",
      "<iframe src={x} />",
      "<video controls src={x} />",
      "<audio controls />",
      'el.innerHTML = "<video controls></video>";',
      'el.tabIndex = 0;\nel.addEventListener("click", go);',
      'el.setAttribute("tabindex", "0");\nel.addEventListener("keydown", go);',
      "el.tabIndex = 0; el.addEventListener(`mousedown`, go);",
      'React.createElement("div", { tabIndex: 0, onClick: go });',
      'React.createElement("div", { onKeyDown: go, tabIndex: 0 });',
      'createElement("div", { tabIndex: 0, onClickCapture: go });',
      // G1: shorthand properties
      'React.createElement("div", { tabIndex: 0, onClick });',
      'createElement("div", { tabIndex, onKeyDown });',
      // G2: lowercase HTML handlers in a string
      "el.innerHTML = '<div tabindex=0 onclick=\"go()\">x</div>';",
      "el.innerHTML = '<span onmousedown=\"go()\">x</span>';",
      // G3: the JSX runtime and aliased creators
      'jsx("button", {});',
      '_jsx("input", { type: "range" });',
      '_jsxs("select", { children: x });',
      'import { createElement as h } from "react";\nh("button");',
      'const make = React.createElement;\nmake("textarea");',
      'import { createElement as $h } from "react";\n$h("button");',
      // G4: a property handler, or a listener through a variable event name
      'el.onclick = go;\nel.setAttribute("tabindex", "0");',
      "el.tabIndex = 0;\nel.addEventListener(evt, go);",
      'el.setAttribute("onclick", "go()");\nel.tabIndex = 0;',
      // G5: dotted tags
      "<motion.div onClick={go} />",
      "<styled.span tabIndex={0} onKeyDown={go} />",
      "<motion.button>x</motion.button>",
      // G6: props spread from a local object
      "const p = { onClick: go };\n<div {...p} />",
      "const p = {\n  tabIndex: 0,\n  onKeyDown: go,\n};\n<li {...p}>x</li>",
      'const r = { role: "button" };\n<div {...r} />',
      // a prop getter or a memo whose object reaches a plain element (#24)
      "const rowProps = (i: number) => ({ tabIndex: 0, onClick: () => go(i) });\n<div {...rowProps(1)} />",
      "const p = useMemo(() => ({ tabIndex: 0, onKeyDown }), []);\n<li {...p}>x</li>",
      "const p = useMemo(() => ({ tabIndex: 0, onKeyDown }), []);\n<RowButton {...p} />\n<li {...p}>x</li>",
      // an object whose destination cannot be seen stays a finding (the safe side)
      "export const rowProps = () => ({ tabIndex: 0, onClick: go });",
      "createElement(as, { tabIndex: 0, onClick: go });",
      // a holder that also goes anywhere but a component is a finding (PR #101 review)
      "const p = { tabIndex: 0, onClick: go };\n<RowButton {...p} />\nconst q = p;\n<div {...q} />",
      "const p = { tabIndex: 0, onClick: go };\n<RowButton {...p} />\nconst q = { ...p };\n<div {...q} />",
      "export const p = { tabIndex: 0, onClick: go };\n<RowButton {...p} />\n",
      "const p = { tabIndex: 0, onClick: go };\n<RowButton {...p} />\nfunction g() {\n  return p;\n}",
      "const p = { tabIndex: 0, onClick: go };\n<RowButton {...p} />\nrender(p);",
      "const p = { tabIndex: 0, onClick: go };\n<RowButton {...p} />\nObject.assign(el, p);",
      // a "component" name that holds a tag string is a plain element
      'const Div = "div";\ncreateElement(Div, { tabIndex: 0, onClick: go });',
      // G8: raw tags the kit has a primitive for, or that make a control
      "<fieldset><legend>x</legend></fieldset>",
      "<label>x</label>",
      "<datalist id='a'><option value='x' /></datalist>",
      "<optgroup label='a' />",
      "<progress value={1} />",
      "<meter value={1} />",
      "<menu><li>x</li></menu>",
    ])
      expect(f(bad), bad).not.toEqual([]);
    for (const ok of [
      "<Button>x</Button>",
      "<IconButton icon={x} label={y} />",
      "<Checkbox label={x} checked onChange={f} />",
      "<Slider label={x} />",
      "<Select label={x} />",
      "<TextField label={x} />",
      "<Dialog open>x</Dialog>",
      "<RowButton onClick={f}>x</RowButton>",
      "<Input />",
      "<Menu at={a} items={b} />",
      "<div className={x} />",
      '<div role="presentation" />',
      '<div role="img" aria-label="x" />',
      '<div role="tooltip" />',
      '<div role="group" />',
      '<div role="separator" />',
      'if (el.getAttribute("role") === "button") x();',
      "if (props.role === 'tab') x();",
      'el.setAttribute("aria-label", "button");',
      'el.setAttribute("data-role", "button");',
      '<div data-role="button" />',
      "<div tabIndex={0} />",
      "<div tabIndex={0} onFocus={go} />",
      "<div onPointerEnter={go} onPointerLeave={go} />",
      "<div onKeyDown={go} />",
      "<Foo onPointerDown={go} onClick={go} />",
      "<video src={x} />",
      "<audio />",
      "<a>no link</a>",
      'el.tabIndex = 0;\nel.addEventListener("focus", go);',
      // a -1 tabIndex is focus by script only, not a control
      'el.tabIndex = -1;\nel.addEventListener("click", go);',
      'el.setAttribute("tabindex", "-1");\nel.addEventListener("click", go);',
      'React.createElement("div", { tabIndex: -1, onKeyDown: go });',
      "<div tabIndex={-1} onKeyDown={go} />",
      'el.addEventListener("click", go);',
      'const t = React.createElement("div", { tabIndex: 0 });',
      "if (el.isContentEditable) x();",
      "const el = t as { isContentEditable?: boolean };",
      "<div onPointerMove={go} />",
      'const t = document.createElement("div");',
      "const t = createElement(TabMenu, { at });",
      "const t = createElement(def.component, def.props ?? {});",
      'const s = "the button and the input";',
      "const s = 'a < button and b > input';",
      "const a = 1 <button_count;",
      "// <button> in a comment\nconst a = 1;",
      '/* role="button" */\nconst a = 1;',
      '/**\n * <input type="checkbox" />\n */\nconst a = 1;',
      "<Fieldset legend={x}>y</Fieldset>",
      "<Label />",
      "<Menu at={a} items={b} />",
      "jsx(Button, { onClick: go });",
      'const p = { title: "x" };\n<div {...p} />',
      "<div {...rest} />",
      "<motion.div animate={x} />",
      "el.onclick = go;\nel.tabIndex = -1;",
      'createElement("div", { tabIndex: -1, onClick });',
      // forwarding props is not making a control: parameters, destructuring, a kit component's props
      "function Row({ tabIndex, onClick }: P) {\n  return null;\n}",
      "const { tabIndex, onClick, ...rest } = props;",
      "<RowButton tabIndex={tabIndex} onClick={onClick} />",
      "const Row = ({ tabIndex, onKeyDown }) => null;",
      "const Row = forwardRef<HTMLDivElement, P>(({ tabIndex, onClick }, ref) => null);",
      "interface P {\n  tabIndex: number;\n  onClick: () => void;\n}",
      // an object made for a kit component, however it gets there (#24)
      "createElement(RowButton, { tabIndex: 0, onClick: go });",
      "React.createElement(Kit.RowButton, { tabIndex, onKeyDown });",
      "const rowProps = (i: number) => ({\n  tabIndex: i === at ? 0 : -1,\n  onClick: () => go(i),\n});\n<RowButton {...rowProps(i)} />",
      "const p = useMemo(() => ({ tabIndex: 0, onKeyDown }), [onKeyDown]);\n<RowButton {...p}>x</RowButton>",
      "const p = { tabIndex: 0, onClick: go };\n<RowButton {...p} />",
      "const p = { tabIndex: 0, onClick: go };\ncreateElement(RowButton, p);",
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("a spread of a local object is reported once, not again where it is spread", () => {
    const lines = (found: string[]): string[] => found.map((f) => f.replace(/^.*x\.tsx: /, ""));
    const role = 'const p = { role: "button" };\n<div {...p} />';
    expect(lines(interactiveFindings("x.tsx", role))).toEqual(['const p = { role: "button" };']);
    const press = "const p = { onClick: go };\n<div {...p} />";
    expect(lines(interactiveFindings("x.tsx", press))).toEqual(["<div {...p} />"]);
    const live = 'const p = { role: "alert" };\n<div {...p} />';
    expect(lines(tsFindings("x.tsx", live))).toEqual(['const p = { role: "alert" };']);
    const cls = 'const p = { className: "k-kbd" };\n<span {...p} />';
    expect(lines(kitClassFindings("x.tsx", cls, new Set(["k-kbd"])))).toEqual([
      'const p = { className: "k-kbd" };',
    ]);
  });

  it("the opt-outs are counted: one more identical line fails", () => {
    const twice = checkOptOuts(["a.tsx: <button", "a.tsx: <button"], {
      "a.tsx: <button": "a reason",
    });
    expect(twice.unlisted).toEqual(["a.tsx: <button"]);
    const src = "<button>a</button>\n<button>a</button>\n";
    expect(interactiveFindings("a.tsx", src)).toHaveLength(2);
  });

  it("lists the opt-outs (with their reasons)", () => {
    expect(Object.keys(INTERACTIVE_OPT_OUTS).sort()).toEqual(
      [
        'palette/Palette.tsx: <div id={listId} role="listbox" aria-label={t("palette.list")} className="k-palette-list">',
        "panels/timeline/TimelinePanel.tsx: <div",
        "shell/BlockedScrim.tsx: <div",
        "shell/MenuBar.tsx: <button",
      ].sort(),
    );
    for (const [key, o] of Object.entries(INTERACTIVE_OPT_OUTS)) {
      expect(key, key).toMatch(/^[\w./-]+: \S/);
      expect((typeof o === "string" ? o : o.reason).trim(), key).not.toBe("");
    }
  });
});

describe("kit classes in markup", () => {
  it("kitClasses reads the kit's markup, not its stylesheet", () => {
    const kit = kitClasses();
    for (const c of [
      "k-btn",
      "k-iconbtn",
      "k-status-item",
      "k-field",
      "k-field-label",
      "k-kbd",
      "k-icon",
    ])
      expect(kit.has(c), c).toBe(true);
    // new primitives
    for (const c of ["k-rowbtn", "k-checkbox", "k-slider", "k-fieldset"])
      expect(kit.has(c), c).toBe(true);
    // app classes are not kit classes
    for (const c of ["k-palette-list", "k-start-recent-item", "k-check-row", "k-transport"])
      expect(kit.has(c), c).toBe(false);
  });

  it("kit class names are used only by the kit", () => {
    const kit = kitClasses();
    const found = outsideKit("script").flatMap((f) => kitClassFindings(f, read(f), kit));
    const { unlisted, stale, noReason } = checkOptOuts(found, KIT_CLASS_OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the guard catches the ways around it", () => {
    const kit = new Set(["k-btn", "k-iconbtn", "k-kbd", "k-icon"]);
    const f = (src: string): string[] => kitClassFindings("x.tsx", src, kit);
    for (const bad of [
      '<span className="k-kbd">x</span>',
      '<span className="a k-kbd b">x</span>',
      "<span className='k-kbd' />",
      "<span className={`k-kbd`} />",
      '<span className={on ? "k-kbd" : "x"} />',
      '<span className="K-KBD" />',
      '<span className="k-btn--primary" />',
      '<span className="k-iconbtn--sm" />',
      '<span className={"k-" + "kbd"} />',
      '<span className={"k-k" + "bd"} />',
      '<span className={["k", "kbd"].join("-")} />',
      '<span className={"k-".concat("kbd")} />',
      '<span className={`k-${"kbd"}`} />',
      '<span className="k-\\x6bbd" />',
      '<span className="\\u006b-kbd" />',
      'el.classList.add("k-kbd");',
      'el.className = "k-kbd";',
      'el.setAttribute("class", "k-kbd");',
      "el.innerHTML = '<span class=\"k-icon k-icon--sm\"></span>';",
      'const s = `<span class="k-kbd">`;',
      'document.querySelector(".k-kbd");',
      'cx("k-kbd", extra);',
    ])
      expect(f(bad), bad).not.toEqual([]);
    for (const ok of [
      '<span className="k-palette-kbd" />',
      '<span className="k-kbd-x" />',
      '<span className="k-check-row" />',
      '<span data-k-kbd="1" />',
      '<span style={{ color: "var(--k-kbd)" }} />',
      '<span className="kbd" />',
      '<span className="my-k-kbd" />',
      "// k-kbd in a comment\nconst a = 1;",
      '/* "k-kbd" */\nconst a = 1;',
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("no stylesheet outside the kit selects a kit class", () => {
    const kit = kitClasses();
    const found = outsideKit("css").flatMap((f) => kitClassCssFindings(f, read(f), kit));
    const { unlisted, stale, noReason } = checkOptOuts(found, KIT_CSS_OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the CSS guard catches the ways around it", () => {
    const kit = new Set(["k-iconbtn", "k-tip-anchor", "k-icon"]);
    const f = (css: string): string[] => kitClassCssFindings("x.css", css, kit);
    for (const bad of [
      ".k-iconbtn { width: 1px; }",
      ".k-iconbtn--sm { width: 1px; }",
      ".row .k-iconbtn:hover { top: 0; }",
      ".row > .k-tip-anchor { top: 0; }",
      "a, .k-iconbtn { top: 0; }",
      "button.k-iconbtn[aria-pressed] { top: 0; }",
      ".K-ICONBTN { top: 0; }",
      ".k-ic\\6f nbtn { top: 0; }",
      ":is(.row, .k-iconbtn) { top: 0; }",
      "@media (min-width: 1px) { .k-iconbtn { top: 0; } }",
      '[class*="k-iconbtn"] { top: 0; }',
      "[class~=k-iconbtn] { top: 0; }",
      "[class^='k-tip-anchor'] { top: 0; }",
      // a piece of a kit class
      '[class*="iconbtn"] { top: 0; }',
      "[class^=k-ic] { top: 0; }",
      '[class$="btn" i] { top: 0; }',
      '[class*=""] { top: 0; }',
      // an element a kit control is made of
      ".k-output-row button { top: 0; }",
      ".k-output-row > svg { top: 0; }",
      "button.k-row { top: 0; }",
      "input[type=text] { top: 0; }",
      ".row label:hover { top: 0; }",
      "a, select { top: 0; }",
      // anything else a kit component is made of, and the selectors that reach all of it
      ".k-panel-error h2 { top: 0; }",
      ".k-x > span { top: 0; }",
      ".k-x section { top: 0; }",
      ".k-x > div { top: 0; }",
      ".k-x p { top: 0; }",
      ".k-x * { top: 0; }",
      ".k-x > * { top: 0; }",
      "body.k-dragging, body.k-dragging * { top: 0; }",
      "[type=checkbox] { top: 0; }",
      '[role="button"] { top: 0; }',
      ".k-x [data-k] { top: 0; }",
      '[class*="output"] { top: 0; }',
      "[data-k-iconbtn] { top: 0; }",
      '[class*=" k-b"] { top: 0; }',
      '[class*="  k-iconbtn "] { top: 0; }',
      '[class~=" "] { top: 0; }',
      // T8: any element type, not only a fixed list
      ".k-x details { top: 0; }",
      ".k-x ol { top: 0; }",
      ".k-x strong { top: 0; }",
      ".k-x img { top: 0; }",
      ".k-x code { top: 0; }",
      ".k-x table { top: 0; }",
      ".k-x form { top: 0; }",
      ".k-x menu { top: 0; }",
      ".k-x hr { top: 0; }",
      ".k-x > circle { top: 0; }",
      ".k-x:not(span) { top: 0; }",
    ])
      expect(f(bad), bad).not.toEqual([]);
    for (const ok of [
      ".k-output-row { top: 0; }",
      ".k-iconbtn-like { top: 0; }",
      ".k-output-row dd, .k-output-row dt { top: 0; }",
      '.k-row[data-kind="button"]:hover { top: 0; }',
      '.k-row[class*="k-output"] { top: 0; }',
      '.k-row[data-kind="button"] { top: 0; }',
      ".k-row:not(.k-on) { top: 0; }",
      "/* .k-iconbtn */ .k-x { top: 0; }",
      "body.k-dragging .k-x { top: 0; }",
      ".k-x:nth-child(odd) { top: 0; }",
      ".k-x:nth-of-type(2n + 1) { top: 0; }",
      // pseudo arguments are names, not element types
      ".k-x::part(button) { top: 0; }",
      ".k-x::highlight(span) { top: 0; }",
      ".k-x:state(label) { top: 0; }",
      "::view-transition-old(header) { top: 0; }",
      // an element type the kit never renders: a panel's own canvas, video or pre
      ".k-x canvas { top: 0; }",
      ".k-x > video { top: 0; }",
      ".k-x pre, .k-x em { top: 0; }",
      ".k-x { content: '.k-iconbtn'; }",
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("the element types the kit renders are read from its markup", () => {
    const tags = kitTags();
    for (const t of ["button", "span", "path", "label", "option", "hr", "circle"])
      expect(tags.has(t), t).toBe(true);
    for (const t of ["canvas", "video", "pre", "dd"]) expect(tags.has(t), t).toBe(false);
  });

  it("a script writes only classes its own folder's stylesheets, or one it imports, select (#258)", () => {
    const owners = classOwners();
    const found = outsideKit("script").flatMap((f) =>
      foreignClassFindings(rel(f), read(f), owners),
    );
    const { unlisted, stale, noReason } = checkOptOuts(found, FOREIGN_CLASS_OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the stylesheet-owner guard reads folders, imports and modifiers", () => {
    const owners = new Map([
      ["k-panel", "layout/layout.css"],
      ["k-out", "output/output.css"],
    ]);
    const f = (file: string, src: string) => foreignClassFindings(file, src, owners);
    expect(f("panels/A.tsx", '<div className="k-panel" />')).toEqual([
      'panels/A.tsx: <div className="k-panel" />',
    ]);
    expect(f("panels/A.tsx", 'const c = "k-panel--wide";')).toHaveLength(1);
    expect(f("panels/A.tsx", 'const c = "k-pa" + "nel";')).toHaveLength(1);
    // its own folder, a stylesheet it imports, a class nobody styles, a look-alike
    expect(f("layout/B.tsx", '<div className="k-panel" />')).toEqual([]);
    expect(
      f("panels/A.tsx", 'import "../layout/layout.css";\n<div className="k-panel" />'),
    ).toEqual([]);
    expect(f("panels/A.tsx", '<div className="k-mine k-panelish" />')).toEqual([]);
    expect(f("output/deep/C.tsx", '<i className="k-out" />')).toHaveLength(1);
  });

  it("each class is styled by one stylesheet", () => {
    const owners = new Map<string, string[]>();
    for (const f of outsideKit("css"))
      for (const c of selectedClasses(read(f))) owners.set(c, [...(owners.get(c) ?? []), rel(f)]);
    const shared = [...owners]
      .filter(([, files]) => files.length > 1)
      .map(([c, f]) => `${c}: ${f}`);
    expect(shared).toEqual([]);
  });

  it("an extension styles only its own namespace", () => {
    const found = outsideKit("css").flatMap((f) => {
      const m = /^extensions\/([^/]+)\//.exec(rel(f));
      return m ? extensionCssFindings(m[1] as string, read(f)).map((c) => `${rel(f)}: .${c}`) : [];
    });
    expect(found).toEqual([]);
    expect(
      extensionCssFindings("check-count", ".k-check-count { } .k-check-count-n:hover { }"),
    ).toEqual([]);
    expect(
      extensionCssFindings("check-count", ".k-check-counter { } .k-badge .k-check-count { }"),
    ).toEqual(["k-check-counter", "k-badge"]);
    expect(extensionCssFindings("a", '.k-a [class*="k-b"], .k-b-c { }')).toEqual(["k-b-c"]);
  });

  it("a second identical line is a second finding", () => {
    const kit = new Set(["k-kbd"]);
    expect(
      kitClassFindings("a.tsx", '<b className="k-kbd" />\n<b className="k-kbd" />\n', kit),
    ).toHaveLength(2);
    expect(kitClassFindings("a.tsx", '<b className="k-kbd k-kbd" />\n', kit)).toHaveLength(1);
  });

  it("opt-outs stay explained (there are none: dock tabs are built from kit parts)", () => {
    expect(Object.keys(KIT_CLASS_OPT_OUTS)).toEqual([]);
    for (const [key, o] of Object.entries(KIT_CLASS_OPT_OUTS)) {
      expect(key, key).toMatch(/^[\w./-]+: \S/);
      expect((typeof o === "string" ? o : o.reason).trim(), key).not.toBe("");
    }
  });
});

// ---------------------------------------------------------------------------------------------
// A kit component's `className` is for placement only

/** Properties that place a component; anything else restyles it. */
const PLACEMENT =
  /^(?:margin(?:-[\w-]+)?|inset(?:-[\w-]+)?|top|right|bottom|left|position|grid(?:-[\w-]+)?|flex(?:-[\w-]+)?|order|align-self|justify-self|place-self|translate|min-width)$/;

/**
 * The `k-*` classes passed as `className` to a component (`<Name className=...>`) in `src`. Every
 * component counts, not only kit imports: a local wrapper (`MenuButton` in Transport.tsx) hands its
 * `className` on to a kit component.
 */
/**
 * Every component opening tag (`<Name ...>`, braces and quotes balanced) in folded source, with
 * `top`: the same text with whatever is nested inside a prop's braces blanked, so an attribute
 * found in `top` belongs to this tag (not to JSX passed in a prop, `footer={<div className=...>}`).
 */
function componentTags(text: string): { tag: string; top: string; index: number }[] {
  const out: { tag: string; top: string; index: number }[] = [];
  for (const m of text.matchAll(/<[A-Z][\w.]*(?=[\s/>])/g)) {
    let depth = 0;
    let quote = "";
    let i = m.index + m[0].length;
    for (; i < text.length; i++) {
      const c = text[i] as string;
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth <= 0) break;
    }
    const tag = text.slice(m.index, i);
    let d = 0;
    const top = [...tag]
      .map((ch) => {
        if (ch === "{") d++;
        const kept = d === 0 || (d === 1 && ch === "{") ? ch : " ";
        if (ch === "}") d--;
        return kept;
      })
      .join("");
    out.push({ tag, top, index: m.index });
  }
  return out;
}

/**
 * The values a component tag gives the prop `name`: as an attribute (`name="x"`, `name={x}`) or
 * as a key of a spread object literal (`{...{ name: x }}`, which is how `fold` writes a spread of
 * a local object). A value that is only a local name (`{cls}`) is replaced by what that name holds.
 * Each value is source text: `"k-a"`, `{on ? "k-a" : "k-b"}`, `<AlertIcon />`.
 */
function propValues(text: string, tag: string, top: string, name: string): string[] {
  const out: string[] = [];
  const valueAt = (from: number): string => {
    const rest = tag.slice(from);
    if (/^[{(]/.test(rest)) return rest.slice(0, closeOf(rest, 0));
    if (/^["'`]/.test(rest)) return /^(["'`])(?:\\.|(?!\1)[^\\])*\1/.exec(rest)?.[0] ?? "";
    // an object value: up to the next , or } at this depth
    let i = 0;
    while (i < rest.length && !",}".includes(rest[i] as string))
      i = "{([\"'`".includes(rest[i] as string) ? closeOf(rest, i) || i + 1 : i + 1;
    return rest.slice(0, i);
  };
  const attr = new RegExp(`(?<![\\w-])${name}\\s*=\\s*`).exec(top);
  if (attr) out.push(valueAt(attr.index + attr[0].length));
  for (const m of tag.matchAll(/\{\s*\.\.\.\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const body = tag.slice(open, closeOf(tag, open));
    for (const k of body.matchAll(new RegExp(`(?<=[{,]\\s*)["']?${name}["']?\\s*:\\s*`, "g")))
      out.push(valueAt(open + k.index + k[0].length));
  }
  return out.map((v) => {
    const id = /^\{?\s*([A-Za-z_$][\w$]*)\s*\}?$/.exec(v.trim())?.[1];
    const held = id && !/^(?:true|false|null|undefined)$/.test(id) ? localValue(text, id) : null;
    return held ?? v;
  });
}

export function kitCallerClasses(src: string): string[] {
  const out = new Set<string>();
  const text = inlineSpreads(fold(src));
  for (const { tag, top } of componentTags(text))
    for (const v of propValues(text, tag, top, "className"))
      for (const s of v.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g))
        for (const t of classTokens(s[1] ?? s[2] ?? s[3] ?? "")) out.add(t);
  return [...out];
}

/** `file: .class` for each class of `callers` that a rule of `rawCss` restyles beyond placement. */
export function restyleFindings(file: string, rawCss: string, callers: Set<string>): string[] {
  const text = stripComments(decodeCss(rawCss), "css");
  const out = new Set<string>();
  for (const m of text.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const props = cssDeclarations(`a{${m[2]}}`).map((d) => d.prop);
    if (props.every((p) => PLACEMENT.test(p))) continue;
    for (const sel of (m[1] as string).split(",")) {
      const flat = sel.replace(/\[[^\]]*\]|\([^()]*\)/g, "").trim();
      const subject = flat.split(/\s*[\s>+~]\s*/).pop() ?? "";
      for (const c of subject.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
        const name = (c[1] as string).toLowerCase();
        if (callers.has(name)) out.add(`${rel(file)}: .${name}`);
      }
    }
  }
  return [...out];
}

/**
 * Opt-outs: `"<path>: .<class>": "<reason>"`. A stale entry fails, so each goes when its rule
 * does. (`k-kit-rowbtn` is the showcase's RowButton caller; the showcase is in `look/`.)
 */
const RESTYLE_OPT_OUTS: Record<string, OptOut> = {
  "panels/checks.css: .k-check-row":
    "RowButton has no look of its own by design: the caller lays out the row it wraps",
  "shell/shell.css: .k-start-recent-item":
    "RowButton has no look of its own by design: the caller lays out the row it wraps",
  "panels/assets/assets.css: .k-assets-cells":
    "RowButton has no look of its own by design: the caller lays out the row it wraps",
  "panels/checks.css: .k-check-row--press":
    "RowButton has no look of its own by design: the caller lays out the row it wraps",
  "panels/history/history.css: .k-history-cells":
    "RowButton has no look of its own by design: the caller lays out the row it wraps",
  "shell/shell.css: .k-start-notice":
    "an overlay Notice under the start actions: its width is the space it is placed in, so nothing shifts",
};

describe("a kit component's className places it, never restyles it", () => {
  it("callers' classes set only placement properties", () => {
    const callers = new Set(outsideKit("script").flatMap((f) => kitCallerClasses(read(f))));
    expect(callers.size).toBeGreaterThan(3);
    const found = outsideKit("css").flatMap((f) => restyleFindings(f, read(f), callers));
    const { unlisted, stale, noReason } = checkOptOuts(found, RESTYLE_OPT_OUTS);
    expect(unlisted).toEqual([]);
    expect(stale).toEqual([]);
    expect(noReason).toEqual([]);
  });

  it("the guard catches the ways around it", () => {
    const imp = 'import { IconButton as IB, Button } from "../look/kit/IconButton.js";\n';
    expect(kitCallerClasses(`${imp}<IB className="k-zoom-btn" text="Fit" label="Zoom" />`)).toEqual(
      ["k-zoom-btn"],
    );
    expect(
      kitCallerClasses(
        `${imp}<Button\n  variant="ghost"\n  className={on ? "k-a" : \`k-b\`}\n>x</Button>`,
      ),
    ).toEqual(["k-a", "k-b"]);
    expect(kitCallerClasses(`${imp}<Button className={"k-" + "c"}>x</Button>`)).toEqual(["k-c"]);
    expect(kitCallerClasses('<MenuButton label="Zoom" className="k-a">x</MenuButton>')).toEqual([
      "k-a",
    ]);
    expect(
      kitCallerClasses(`${imp}<Button footer={<div className="k-a" />} className="k-b">x</Button>`),
    ).toEqual(["k-b"]);
    expect(kitCallerClasses(`${imp}<div className="k-a" />`)).toEqual([]);
    // through a spread or a local name
    expect(kitCallerClasses(`const p = { className: "k-s" };\n<Button {...p}>x</Button>`)).toEqual([
      "k-s",
    ]);
    expect(kitCallerClasses(`<Button {...{ className: "k-t" }}>x</Button>`)).toEqual(["k-t"]);
    expect(kitCallerClasses(`const cls = "k-v";\n<Button className={cls}>x</Button>`)).toEqual([
      "k-v",
    ]);
    expect(
      kitCallerClasses(`const cls = on ? "k-w" : "k-x";\n<Button className={cls}>x</Button>`),
    ).toEqual(["k-w", "k-x"]);
    const c = new Set(["k-zoom-btn"]);
    const f = (css: string) => restyleFindings("x.css", css, c);
    for (const bad of [
      ".k-zoom-btn { width: auto; }",
      ".k-zoom-btn { margin: 0; font-family: var(--k-font-mono); }",
      ".row > .k-zoom-btn:hover { color: var(--k-text); }",
      ".a, .k-zoom-btn { padding: 0; }",
      "@media (min-width: 1px) { .k-zoom-btn { font-size: var(--k-text-sm); } }",
      ".k-zoom-b\\74 n { width: auto; }",
    ])
      expect(
        f(bad).map((x) => x.replace(/^.*: /, "")),
        bad,
      ).toEqual([".k-zoom-btn"]);
    for (const ok of [
      ".k-zoom-btn { margin-left: auto; grid-column: 2; align-self: start; }",
      ".k-zoom-btn { position: absolute; inset: 0; min-width: var(--k-space-6); }",
      ".k-zoom-btn .k-icon { color: red; }",
      ".k-zoom-btn:not(.k-zoom-btn) span { width: 0; }",
      ".k-other { width: auto; }",
    ])
      expect(f(ok), ok).toEqual([]);
  });

  it("opt-outs stay explained", () => {
    for (const [key, o] of Object.entries(RESTYLE_OPT_OUTS)) {
      expect(key, key).toMatch(/^[\w./-]+: \.\S/);
      expect((typeof o === "string" ? o : o.reason).trim(), key).not.toBe("");
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The error tone has one shape

/**
 * The lines where a component in the error tone (`tone="bad"`) is given the warning triangle. An
 * error is an octagon (`ErrorIcon`) everywhere, so the shape says "error" without colour (WCAG 1.4.1).
 */
export function errorShapeFindings(file: string, src: string): string[] {
  const written = fold(src);
  const text = inlineSpreads(written);
  const found: string[] = [];
  for (const { tag, top, index } of componentTags(text)) {
    const bad = propValues(text, tag, top, "tone").some((v) =>
      /^(?:["'`]bad["'`]|\{\s*["'`]bad["'`]\s*\})$/.test(v.trim()),
    );
    const triangle = propValues(text, tag, top, "icon").some((v) =>
      /^\{?\s*\(?\s*<AlertIcon\b/.test(v.trim()),
    );
    if (bad && triangle) found.push(finding(file, writtenLine(written, text, index)));
  }
  return found;
}

describe("the error tone has one shape", () => {
  it("no error-toned component shows the warning triangle", () => {
    const found = outsideKit("script").flatMap((f) => errorShapeFindings(f, read(f)));
    expect(found).toEqual([]);
  });

  it("the guard catches its samples", () => {
    const f = (src: string): string[] => errorShapeFindings("x.tsx", src);
    for (const bad of [
      '<Badge name="output" tone="bad" icon={<AlertIcon />} count={n} />',
      '<Notice tone="bad" icon={<AlertIcon />} live={false}>x</Notice>',
      '<EmptyState\n  icon={<AlertIcon />}\n  title={t}\n  tone="bad"\n/>',
      "<Notice tone={'bad'} icon={ <AlertIcon size=\"sm\" /> }>x</Notice>",
      // through a spread or a local name
      'const p = { tone: "bad", icon: <AlertIcon /> };\n<Notice {...p}>x</Notice>',
      'const t = "bad";\n<Notice tone={t} icon={<AlertIcon />}>x</Notice>',
      'const p = { tone: "bad" };\n<Notice {...p} icon={<AlertIcon />}>x</Notice>',
    ])
      expect(f(bad), bad).toHaveLength(1);
    for (const ok of [
      '<Badge name="error" tone="bad" icon={<ErrorIcon />} count={n} />',
      '<Badge name="warning" tone="warn" icon={<AlertIcon />} count={n} />',
      '<EmptyState icon={<AlertIcon />} title="All checks pass" />',
      '<Dialog tone="bad" footer={<Badge tone="warn" icon={<AlertIcon />} />} />',
    ])
      expect(f(ok), ok).toEqual([]);
  });
});

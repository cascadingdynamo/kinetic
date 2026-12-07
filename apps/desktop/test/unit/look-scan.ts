/**
 * Shared scanner for the look guards (look-tokens, look-units and the later motion, icon,
 * kit-only, notice and namespacing guards). It reads the UI sources under `src/ui` as text; it
 * has no test of its own, `look-units.test.ts` covers it. To add a guard: call `uiFiles(...)`,
 * strip comments, collect findings in the shared format (`finding(file, line)`), then pass them
 * and the guard's own `OPT_OUTS` to `checkOptOuts` and expect all three lists to be empty.
 *
 * Opt-out keys are `"<rel path with />: <trimmed source line>"`, built by `finding`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of `apps/desktop/src/ui`. */
export const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "ui");

/** A px size token as tokens.css sets it (the one place its value lives), for tests that need the
    number: `tokenPx("--k-dock-edge-hit")`. Throws when the token is not a plain px value. */
export function tokenPx(name: string): number {
  const css = readFileSync(join(UI_DIR, "look", "tokens.css"), "utf8");
  const m = new RegExp(`${name}:\\s*([\\d.]+)px\\s*;`).exec(css);
  if (!m) throw new Error(`${name} is not a px token in tokens.css`);
  return Number(m[1]);
}

/** Every file under UI_DIR whose name matches `ext` (e.g. `/\.css$/`), sorted, absolute paths. */
export function uiFiles(ext: RegExp, dir: string = UI_DIR): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? uiFiles(ext, p) : ext.test(n) ? [p] : [];
    });
}

/**
 * The UI sources every guard scans: "script" is every `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`,
 * `.mts` and `.cts` file (type declarations aside), "css" every `.css` file. One list for all
 * guards, so a file type no guard reads cannot slip past one of them.
 */
export function uiSources(kind: "script" | "css"): string[] {
  return kind === "css" ? uiFiles(/\.css$/) : uiFiles(/./).filter(isUiScript);
}

/** True for a script file name `uiSources("script")` reads (a type declaration is not one). */
export function isUiScript(name: string): boolean {
  return /\.(?:[mc]?[jt]s|[jt]sx)$/.test(name) && !/\.d\.[mc]?ts$/.test(name);
}

/** Path relative to UI_DIR, always with `/` (so findings and opt-out keys match on every OS). */
export function rel(file: string): string {
  return relative(UI_DIR, file).split(sep).join("/");
}

/** True for the look system itself (`look/**`: tokens, kit, kit.css, icons, motion, showcase). */
export function inKit(relPath: string): boolean {
  return relPath.startsWith("look/");
}

/** The finding format used by every guard and as the key of an opt-out. */
export function finding(file: string, line: string): string {
  return `${rel(file)}: ${line.trim()}`;
}

/**
 * Blank out comments, keeping every newline (so line numbers stay) and string contents.
 * "css": `/* *\/` only. "ts": `/* *\/` and `//` (not inside strings, template literals or URLs).
 */
export function stripComments(text: string, kind: "css" | "ts"): string {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    const n = text[i + 1];
    if (quote) {
      out += c;
      if (c === "\\" && kind === "ts") {
        out += n ?? "";
        i++;
      } else if (c === quote) quote = "";
      else if (c === "\n" && quote !== "`") quote = ""; // only template literals span lines
      continue;
    }
    if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
    } else if (kind === "ts" && c === "/" && n === "/") {
      let stop = text.indexOf("\n", i);
      if (stop === -1) stop = text.length;
      out += " ".repeat(stop - i);
      i = stop - 1;
    } else {
      if (c === '"' || c === "'" || (kind === "ts" && c === "`")) quote = c;
      out += c;
    }
  }
  return out;
}

/** Collapse whitespace; none just inside parentheses or around commas (a wrapped `var(` reads the same). */
export function normalizeCss(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s*!important\s*$/i, "")
    .trim();
}

export interface CssDeclaration {
  /** Property name, lower-case (`z-index`, `--dv-x`), or the at-rule for a prelude. */
  prop: string;
  /** The value, normalised (`normalizeCss`, `!important` dropped), or the at-rule prelude. */
  value: string;
  /**
   * What `finding()` prints. A one-line declaration: its source line. A declaration over several
   * lines: its full normalised text `prop: value;` (so two different ones never share a key).
   */
  line: string;
}

/**
 * One entry per declaration (multi-line values joined, one-line rules split) and one per at-rule
 * prelude (`{ prop: "@container", value: "(max-width: 460px)" }`; its `line` is the whole source
 * line, so an opt-out key reads `file: @container (max-width: 460px) {`). Selectors are skipped.
 * Parentheses and strings are respected, so `;` inside `url(data:...)` does not split.
 */
export function cssDeclarations(css: string): CssDeclaration[] {
  const text = stripComments(css, "css");
  const lines = text.split("\n");
  const out: CssDeclaration[] = [];
  let start = 0; // start of the current statement
  let depth = 0;
  let quote = "";
  const lineOf = (index: number): string =>
    lines[text.slice(0, index).split("\n").length - 1] ?? "";
  const firstChar = (from: number, to: number): number => {
    let i = from;
    while (i < to && /\s/.test(text[i] as string)) i++;
    return i;
  };
  const flush = (end: number, block: boolean): void => {
    const at = firstChar(start, end);
    const stmt = text.slice(at, end).trim();
    start = end + 1;
    if (!stmt) return;
    if (block) {
      const m = /^(@[\w-]+)\s*([\s\S]*)$/.exec(stmt);
      if (m)
        out.push({
          prop: (m[1] as string).toLowerCase(),
          value: normalizeCss(m[2] as string),
          line: lineOf(at),
        });
      return;
    }
    const colon = stmt.indexOf(":");
    if (colon === -1) return;
    const prop = stmt.slice(0, colon).trim();
    const value = normalizeCss(stmt.slice(colon + 1));
    const important = /!important\s*$/i.test(stmt) ? " !important" : "";
    out.push({
      prop: prop.startsWith("--") ? prop : prop.toLowerCase(),
      value,
      line: stmt.includes("\n") ? `${prop}: ${value}${important};` : lineOf(at),
    });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && c === "{") flush(i, true);
    else if (depth === 0 && (c === ";" || c === "}")) flush(i, false);
  }
  return out;
}

/** An opt-out: the reason, or the reason and how many identical findings it covers (default 1). */
export type OptOut = string | { reason: string; count: number };

const reasonOf = (o: OptOut): string => (typeof o === "string" ? o : o.reason);
const countOf = (o: OptOut): number => (typeof o === "string" ? 1 : o.count);

/**
 * Compare a guard's findings with its opt-outs. An opt-out covers exactly `count` (default 1)
 * identical findings: `unlisted` has every finding beyond that (so one more identical violation
 * fails), `stale` has opt-outs that match fewer findings than they claim, `noReason` those with an
 * empty reason. All three must be `[]`.
 */
export function checkOptOuts(
  found: string[],
  optOuts: Record<string, OptOut>,
): { unlisted: string[]; stale: string[]; noReason: string[] } {
  const seen = new Map<string, number>();
  const unlisted: string[] = [];
  for (const f of found) {
    const n = (seen.get(f) ?? 0) + 1;
    seen.set(f, n);
    const entry = optOuts[f];
    if (entry === undefined || n > countOf(entry)) unlisted.push(f);
  }
  const keys = Object.keys(optOuts);
  return {
    unlisted,
    stale: keys.filter((k) => (seen.get(k) ?? 0) < countOf(optOuts[k] as OptOut)),
    noReason: keys.filter((k) => !reasonOf(optOuts[k] as OptOut).trim()),
  };
}

/** A value with each `var(--x)` removed and each `var(--x, fallback)` replaced by its fallback. */
export function withoutVars(value: string): string {
  let out = value;
  for (;;) {
    const next = out.replace(
      /var\(\s*[^(),]*(?:,([^()]*))?\)/gi,
      (_m, fallback?: string) => fallback ?? "",
    );
    if (next === out) return out;
    out = next;
  }
}

/** True for a non-zero px, rem or em length in `text` (negative and upper-case included). */
export function hasRawLength(text: string): boolean {
  return [...text.matchAll(/(?<![\w.])(\d*\.?\d+)(?:px|rem|em)\b/gi)].some(
    (m) => Number(m[1]) !== 0,
  );
}

/** CSS escapes read as the characters they stand for (`\62 ad` is `bad`, `\-` is `-`). */
export function decodeCss(css: string): string {
  return css.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (_m, hex?: string, ch?: string) =>
    hex ? String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff) || 0xfffd) : (ch ?? ""),
  );
}

/**
 * Join `"a" + "b"` and `` `a${"b"}` `` into one literal, so a name split over pieces is read whole.
 * (Only literal pieces: a name built from a variable is out of reach of a text scan.)
 */
export function joinStrings(text: string): string {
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
      .replace(/\$\{\s*(["'])([^"'`$]*)\1\s*\}/g, "$2")
      .replace(/(["'`]),\s*(["'`])\s*\]\s*\.join\(\s*(["'`])\s*\3\s*\)/g, "$1$2]");
    const merged = mergeLiterals(next);
    if (merged === out) return out;
    out = merged;
  }
}

/** A string or template literal, or a run of anything else (one quote alone when unmatched). */
const PIECE = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|[^"'`]+|["'`]/g;
const isLiteral = (piece: string): boolean =>
  piece.length >= 2 && /^["'`]$/.test(piece[0] as string) && piece.endsWith(piece[0] as string);

/** A literal's contents, re-escaped for a literal quoted with `quote`. */
function requote(literal: string, quote: string): string {
  const from = literal[0];
  const body = literal.slice(1, -1);
  if (from === quote) return body;
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string;
    if (c === "\\") {
      out += c + (body[i + 1] ?? "");
      i++;
    } else if (c === quote || (quote === "`" && c === "$" && body[i + 1] === "{")) out += `\\${c}`;
    else out += c;
  }
  return out;
}

/** Two literals as one: a template if either is one, else a double-quoted string. */
function mergeTwo(a: string, b: string): string {
  const q = a[0] === "`" || b[0] === "`" ? "`" : a[0] === b[0] ? (a[0] as string) : '"';
  return q + requote(a, q) + requote(b, q) + q;
}

/**
 * One pass, literal by literal: `"a" + "b"` and `"a".concat("b", t)` (the literals side by side)
 * join, whatever their quote kinds. A match never starts inside a literal, so `.join("+")` stays.
 */
function mergeLiterals(text: string): string {
  const pieces = text.match(PIECE) ?? [];
  let out = "";
  for (let i = 0; i < pieces.length; i++) {
    let piece = pieces[i] as string;
    if (isLiteral(piece))
      while (
        i + 2 < pieces.length &&
        /^\s*(?:\+|\.concat\()\s*$/.test(pieces[i + 1] as string) &&
        isLiteral(pieces[i + 2] as string)
      ) {
        piece = mergeTwo(piece, pieces[i + 2] as string);
        i += 2;
      }
    out += piece;
  }
  return out;
}

/** JS escapes read as the characters they stand for: `\x62`, `\u0062`, `\u{62}`. */
export function decodeJs(src: string): string {
  return src.replace(
    /\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\})/gi,
    (_m, a?: string, b?: string, c?: string) =>
      String.fromCodePoint(Number.parseInt((a ?? b ?? c) as string, 16)),
  );
}

/**
 * The index just past the bracket that closes the one at `open` (`{`, `(` or `[`), strings and
 * template literals skipped, or just past the closing quote when `open` is a quote; `text.length`
 * when it never closes.
 */
export function closeOf(text: string, open: number): number {
  const q = text[open] as string;
  if (q === '"' || q === "'" || q === "`") {
    // a string: just past its closing quote
    for (let i = open + 1; i < text.length; i++) {
      if (text[i] === "\\") i++;
      else if (text[i] === q) return i + 1;
    }
    return text.length;
  }
  let depth = 0;
  let quote = "";
  for (let i = open; i < text.length; i++) {
    const c = text[i] as string;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if ("{([".includes(c)) depth++;
    else if ("})]".includes(c) && --depth === 0) return i + 1;
  }
  return text.length;
}

/** Does the expression from `start` go on past the line end at `i`: the line ends in an
    operator, or the next one starts with one (`? a`, `: b`, `?? c`, `|| d`, `.e`)? A value held
    over several lines is read whole, so it hides nothing (review R8). */
function goesOn(text: string, start: number, i: number): boolean {
  const before = text.slice(start, i).trimEnd();
  if (before === "" || /(?:[=?:(,+\-*/|&]|\?\?)$/.test(before)) return true;
  return /^\s*(?:\?|:|\|\||&&|\.(?!\.)|\+|-(?!-))/.test(text.slice(i + 1));
}

/**
 * The expression a local `const|let|var name = ...` holds (up to the `;`, or the line end outside
 * brackets where the expression does not go on: `goesOn`), or null. The first declaration wins (a text scan has no scopes).
 */
export function localValue(text: string, name: string): string | null {
  const re = new RegExp(
    `\\b(?:const|let|var)\\s+${name.replace(/\$/g, "\\$")}\\s*(?::[^=;\\n]+)?=(?!=)\\s*`,
  );
  const m = re.exec(text);
  if (!m) return null;
  let i = m.index + m[0].length;
  const start = i;
  while (i < text.length && text[i] !== ";" && (text[i] !== "\n" || goesOn(text, start, i))) {
    if ("{([\"'`".includes(text[i] as string)) {
      if ("\"'`".includes(text[i] as string)) {
        const q = text[i] as string;
        i++;
        while (i < text.length && text[i] !== q) i += text[i] === "\\" ? 2 : 1;
        i++;
      } else i = closeOf(text, i);
    } else i++;
  }
  return text.slice(start, i).trim();
}

/**
 * `name` and every local alias of it: `import { name as x }`, `import x from ".../name"` (a default
 * import of a module file called `name`), `const x = name` and `const { name: x } = ...`.
 */
export function localNames(text: string, name: string): string[] {
  const out = new Set([name]);
  for (const m of text.matchAll(
    /\bimport\s*(?:type\s+)?(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["']/g,
  )) {
    if (m[1] && new RegExp(`(?:^|/)${name}(?:\\.[\\w]+)?$`).test(m[3] as string)) out.add(m[1]);
    for (const s of (m[2] ?? "").split(",")) {
      const a = /^\s*(?:type\s+)?([\w$]+)\s+as\s+([\w$]+)\s*$/.exec(s);
      if (a && a[1] === name) out.add(a[2] as string);
    }
  }
  for (const m of text.matchAll(
    /\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:[\w$]+\s*\.\s*)?([\w$]+)\s*[;\n]/g,
  ))
    if (m[2] === name) out.add(m[1] as string);
  for (const m of text.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=/g))
    for (const s of (m[1] as string).split(",")) {
      const a = /^\s*([\w$]+)\s*:\s*([\w$]+)\s*$/.exec(s);
      if (a && a[1] === name) out.add(a[2] as string);
    }
  return [...out];
}

/**
 * Every `...name` spread (JSX `{...name}` or an object's `...name`) whose `name` is a local
 * object literal (`const name = { ... }`) with the literal written in its place, on one line (so
 * line numbers stay): `<div {...p}>` with `const p = { onClick: go }` reads
 * `<div {...{ onClick: go }}>`. A spread of anything else (a parameter, a call) stays as it is.
 */
export function inlineSpreads(text: string): string {
  return text.replace(/\.\.\.\s*([A-Za-z_$][\w$]*)(?![\w$.([])/g, (m, name: string) => {
    const v = localValue(text, name);
    return v?.startsWith("{") ? `...${v.replace(/\s*\n\s*/g, " ")}` : m;
  });
}

/** Every rule prelude (selector list), comments stripped; at-rules excluded. */
export function selectors(css: string): string[] {
  const out: string[] = [];
  for (const m of stripComments(css, "css").matchAll(/([^{};]+)\{/g)) {
    const s = (m[1] as string).trim();
    if (!s.startsWith("@")) out.push(s.replace(/\s+/g, " "));
  }
  return out;
}

/**
 * Every class a stylesheet selects (attribute values and strings aside), lower-case, CSS escapes
 * read (`.k-\69 con` is `k-icon`), in source order, once each.
 */
export function selectedClasses(rawCss: string): string[] {
  const out = new Set<string>();
  for (const sel of selectors(decodeCss(rawCss))) {
    const bare = sel.replace(/"[^"]*"|'[^']*'|\[[^\]]*\]/g, " ");
    for (const m of bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g))
      out.add((m[1] as string).toLowerCase());
  }
  return [...out];
}

/** `k-*` class names in script source: whole words, so `data-k-x` and `--k-x` are not read as one. */
export function classTokens(src: string): string[] {
  return [...src.matchAll(/(?<![\w-])k-[a-z0-9][\w-]*/gi)].map((m) => m[0].toLowerCase());
}

/**
 * Every `k-*` class the kit writes in its markup: the string and template literals of every
 * script under `look/kit/` (any depth, the same walk as the showcase check) and `look/icons.tsx`,
 * comments stripped, split names joined. A name built from a template (`` `k-iconbtn--${size}` ``)
 * counts as its base (`k-iconbtn`), and a modifier counts too (`k-btn--primary`). Read from the
 * markup, not from `kit.css`, so a stylesheet rule cannot vouch for itself.
 */
export function kitClasses(): Set<string> {
  const out = new Set<string>();
  const files = uiSources("script").filter((f) => {
    const r = rel(f);
    return r === "look/icons.tsx" || r.startsWith("look/kit/");
  });
  for (const f of files) {
    const text = joinStrings(decodeJs(stripComments(readFileSync(f, "utf8"), "ts")));
    for (const t of classTokens(text)) {
      const name = t.replace(/-+$/, "");
      out.add(name);
      out.add(name.split("--")[0] as string);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Text: the literal-text guard (strings-literals.test.ts) and the key-usage check
// (strings-usage.test.ts). docs/guide/strings.md, "The literal-text guard".
// ---------------------------------------------------------------------------------------------

/** A piece of text the scanners found: the source line it starts on, and the text itself. */
export interface TextHit {
  line: string;
  text: string;
  /**
   * Where `textLiterals` found it: a JSX attribute, an object key's value (a registry entry may
   * hold a key there), or a call's argument, an assignment or a pushed part.
   */
  where?: "attr" | "key" | "call";
}

/** The strings-key shape (plan Global Constraints): dotted, lower-case first letter. */
export const KEY_SHAPE = /^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+)+$/;

/** A literal's own words: every `${…}` part and escape (`\n`) removed. */
export function literalWords(text: string): string {
  return text.replace(/\$\{[^}]*\}/g, " ").replace(/\\./g, " ");
}

/** True when a literal shows words: it holds a letter and is not a strings key. */
export function hasText(text: string): boolean {
  return /\p{L}/u.test(literalWords(text)) && !KEY_SHAPE.test(text);
}

/** Script source as every text scanner reads it: comments blanked, escapes read, pieces joined. */
function prepare(src: string): string {
  return joinStrings(decodeJs(stripComments(src, "ts")));
}

/** The whole line that holds `index`. */
function lineAt(text: string, index: number): string {
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end === -1 ? text.length : end);
}

const STRING_LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

/** Index just past the quoted literal that starts at `i` (`"`, `'` or a template). */
function skipLiteral(text: string, i: number): number {
  const q = text[i];
  let j = i + 1;
  while (j < text.length) {
    const c = text[j];
    if (c === "\\") j += 2;
    else if (c === q) return j + 1;
    else if (q === "`" && c === "$" && text[j + 1] === "{") j = skipBalanced(text, j + 2, "}");
    else if (q !== "`" && c === "\n") return j;
    else j++;
  }
  return text.length;
}

const CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Index just past the `close` that ends the JS expression starting at `i` (strings skipped). */
function skipBalanced(text: string, i: number, close: string): number {
  let j = i;
  while (j < text.length) {
    const c = text[j] as string;
    if (c === '"' || c === "'" || c === "`") j = skipLiteral(text, j);
    else if (c in CLOSE) j = skipBalanced(text, j + 1, CLOSE[c] as string);
    else if (c === close) return j + 1;
    else j++;
  }
  return text.length;
}

/** The previous non-space character before `i`, or "" at the start. */
function prevChar(text: string, i: number): string {
  let j = i - 1;
  while (j >= 0 && /\s/.test(text[j] as string)) j--;
  return j < 0 ? "" : (text[j] as string);
}

/**
 * Whether the `<` at `i` starts a JSX element: a letter or `>` follows, and what comes before is
 * not a value (so `useState<string>(…)` and `a < b` are not elements).
 */
function startsJsx(text: string, i: number): boolean {
  if (!/[A-Za-z>]/.test(text[i + 1] ?? "")) return false;
  // a generic arrow function: <T,>(a: T) => a, <T extends X>(…)
  if (/^<[A-Za-z_$][\w$]*\s*(?:,|extends\b)/.test(text.slice(i, i + 80))) return false;
  const before = prevChar(text, i);
  if (before === "" || "(,=?:[{};&|>!".includes(before)) return true;
  return /\b(?:return|yield|default)\s*$/.test(text.slice(Math.max(0, i - 12), i));
}

interface JsxScan {
  /** Text between tags, and literals that are children (`{"Save"}`, `{a ? "On" : "Off"}`). */
  texts: { index: number; text: string }[];
  /** Attributes with a value: the name and where the value is (quotes or braces excluded). */
  attrs: { name: string; start: number; end: number }[];
  /** `text` from `a` to `b` with every JSX element inside that range blanked (newlines kept). */
  own: (a: number, b: number) => string;
}

/** Literals of an expression that are its value: whole, or a branch of `?:`, `??`, `||`, `&&`. */
function valueLiterals(expr: string, offset: number): { index: number; text: string }[] {
  const out: { index: number; text: string }[] = [];
  for (const m of expr.matchAll(STRING_LITERAL)) {
    const at = m.index ?? 0;
    const before = expr.slice(0, at).trimEnd();
    const after = expr.slice(at + m[0].length).trimStart();
    // a value starts the expression, follows ?, :, ??, || or &&, or opens a group (not a call)
    const opensValue =
      before === "" ||
      /(?:\?|:|\?\?|\|\||&&|\+)$/.test(before) ||
      /(?:^|[^\w$)\]\s])\s*\($/.test(before);
    const closesValue = after === "" || /^(?::|\)|\?\?|\|\||\+)/.test(after);
    if (opensValue && closesValue) out.push({ index: offset + at, text: m[0].slice(1, -1) });
  }
  return out;
}

/** Walks TSX: JS, JSX elements, attributes and children, recording texts and attributes. */
function scanJsx(text: string): JsxScan {
  const n = text.length;
  /** Elements met in JS code (an expression): their literals are their own, not the expression's. */
  const nested: [number, number][] = [];
  /** Child expressions (`{…}` between tags), read once the walk is done. */
  const pending: [number, number][] = [];
  const own = (a: number, b: number): string => {
    let out = text.slice(a, b);
    for (const [x, y] of nested)
      if (x >= a && y <= b)
        out =
          out.slice(0, x - a) + out.slice(x - a, y - a).replace(/[^\n]/g, " ") + out.slice(y - a);
    return out;
  };
  const scan: JsxScan = { texts: [], attrs: [], own };

  const js = (from: number, close: string): number => {
    let i = from;
    while (i < n) {
      const c = text[i] as string;
      if (c === '"' || c === "'" || c === "`") i = skipLiteral(text, i);
      else if (c in CLOSE) i = js(i + 1, CLOSE[c] as string);
      else if (close !== "" && c === close) return i + 1;
      else if (c === "<" && startsJsx(text, i)) {
        const end = element(i);
        nested.push([i, end]);
        i = end;
      } else i++;
    }
    return n;
  };

  const children = (from: number): number => {
    let i = from;
    while (i < n) {
      const start = i;
      while (i < n && text[i] !== "<" && text[i] !== "{") i++;
      const run = text.slice(start, i);
      if (run.trim() !== "") {
        const lead = run.length - run.trimStart().length;
        scan.texts.push({ index: start + lead, text: run.trim().replace(/\s+/g, " ") });
      }
      if (i >= n) return n;
      if (text[i] === "{") {
        const end = js(i + 1, "}");
        pending.push([i + 1, end - 1]);
        i = end;
      } else if (text[i + 1] === "/") {
        const end = text.indexOf(">", i);
        return end === -1 ? n : end + 1;
      } else if (startsJsxChild(i)) i = element(i);
      else i++;
    }
    return n;
  };

  const startsJsxChild = (i: number): boolean => /[A-Za-z>]/.test(text[i + 1] ?? "");

  const element = (from: number): number => {
    let i = from + 1;
    if (text[i] === ">") return children(i + 1);
    const name = /^[A-Za-z_$][\w$.:-]*/.exec(text.slice(i))?.[0] ?? "";
    i += name.length;
    while (i < n) {
      while (i < n && /\s/.test(text[i] as string)) i++;
      if (text.startsWith("/>", i)) return i + 2;
      if (text[i] === ">") return children(i + 1);
      if (text[i] === "{") {
        i = js(i + 1, "}");
        continue;
      }
      const attr = /^[\w$:-]+/.exec(text.slice(i))?.[0];
      if (!attr) {
        i++;
        continue;
      }
      i += attr.length;
      while (i < n && /\s/.test(text[i] as string)) i++;
      if (text[i] !== "=") continue;
      i++;
      while (i < n && /\s/.test(text[i] as string)) i++;
      const c = text[i];
      if (c === '"' || c === "'") {
        const end = skipLiteral(text, i);
        scan.attrs.push({ name: attr, start: i, end });
        i = end;
      } else if (c === "{") {
        const end = js(i + 1, "}");
        scan.attrs.push({ name: attr, start: i + 1, end: end - 1 });
        i = end;
      } else if (c === "<") i = element(i);
    }
    return n;
  };

  js(0, "");
  // a child expression is read with its nested elements blanked: those report their own text
  for (const [a, b] of pending) scan.texts.push(...valueLiterals(own(a, b), a));
  return scan;
}

/** HTML entities (`&times;`, `&#8230;`) are symbols, not words. */
const ENTITY = /&(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g;

/**
 * Text a TSX file shows between JSX tags (a run split over lines is one text), and string or
 * template literals that are JSX children (`{"Save"}`, `` {`Saved ${n}`} ``, and the branches of
 * `{on ? "On" : "Off"}`). Only runs that hold a letter (entities aside) are returned.
 */
export function jsxTexts(src: string): TextHit[] {
  const text = prepare(src);
  return scanJsx(text)
    .texts.filter((t) => /\p{L}/u.test(literalWords(t.text).replace(ENTITY, "")))
    .map((t) => ({ line: lineAt(text, t.index), text: t.text }));
}

/** JSX attributes whose value is shown text. */
export const TEXT_PROPS = [
  "title",
  "aria-label",
  "ariaLabel",
  "aria-valuetext",
  "ariaValueText",
  "aria-description",
  "ariaDescription",
  "aria-roledescription",
  "ariaRoleDescription",
  "aria-placeholder",
  "ariaPlaceholder",
  "placeholder",
  "label",
  "hint",
  "tooltip",
  "alt",
  "legend",
  "heading",
  "children",
  "text",
  "content",
  "valueText",
];
/**
 * Object keys whose value is shown text: the props above except `alt` and `content` (as keys they
 * are a key map and CSS), and these.
 */
export const TEXT_KEYS = [
  "description",
  "message",
  "what",
  "fix",
  "disabledReason",
  // a `confirm({ title, body, action })` question's words
  "body",
  "action",
  // a template's starting name (`apps/desktop/src/shared/templates/`): a strings key
  "defaultName",
];
const OBJECT_TEXT_KEYS = [
  ...TEXT_PROPS.filter((p) => p !== "alt" && p !== "content"),
  ...TEXT_KEYS,
];
/** Calls whose arguments are shown text (`window.confirm(`, `deps.notify(` too). */
export const TEXT_CALLS = ["toast", "notice", "confirm", "alert", "fail", "notify", "setError"];
/** Arrays whose pushed parts are shown text (`parts.push("project.json reloaded")`). */
export const TEXT_ARRAYS = ["parts"];
/** A `t(` call just before a literal: the literal is a key, read by keyCalls. */
const KEY_ARG = /(?<![\w$])t\s*(?:<[^<>()]*>\s*)?(?:\?\.\s*)?\(\s*$/;

/** An open list of string literal type arguments just before a literal: `Text<`, `Text<"tooltip" | `. */
const TYPE_ARG = /(?<![\w$])[A-Z][\w$]*<\s*(?:"[^"\\]*"\s*\|\s*)*$/;

/** Literals in a value (an attribute's, an object key's or an argument's) except comparisons. */
function literalsIn(
  text: string,
  where: NonNullable<TextHit["where"]>,
  start: number,
  end: number,
  value: string = text.slice(start, end),
): TextHit[] {
  const out: TextHit[] = [];
  for (const m of value.matchAll(STRING_LITERAL)) {
    const at = m.index ?? 0;
    const before = value.slice(0, at).trimEnd();
    const after = value.slice(at + m[0].length).trimStart();
    if (/[!=]==?$/.test(before) || /^[!=]==?/.test(after)) continue;
    if (KEY_ARG.test(value.slice(0, at))) continue;
    // a type argument (`label: Text<"label">`, a kit prop's slot) names a slot: no text
    if (TYPE_ARG.test(value.slice(0, at))) continue;
    out.push({ line: lineAt(text, start + at), text: m[0].slice(1, -1), where });
  }
  return out;
}

/**
 * `text` with every `console.*(…)` and `appendOutput(…)` call blanked: debug output and Output log
 * lines, English by design (owner decision 3), never app text.
 */
function withoutConsole(text: string): string {
  let out = text;
  for (const m of text.matchAll(/(?<![\w$.])(?:console\s*\.\s*\w+|appendOutput)\s*\(/g)) {
    const start = m.index ?? 0;
    const end = skipBalanced(text, start + m[0].length, ")");
    out = out.slice(0, start) + out.slice(start, end).replace(/[^\n]/g, " ") + out.slice(end);
  }
  return out;
}

/** End of a value that starts at `i`: the first `,` `;` or closing bracket at depth 0. */
function valueEnd(text: string, i: number): number {
  let j = i;
  while (j < text.length) {
    const c = text[j] as string;
    if (c === '"' || c === "'" || c === "`") j = skipLiteral(text, j);
    else if (c in CLOSE) j = skipBalanced(text, j + 1, CLOSE[c] as string);
    else if (",;)]}".includes(c)) return j;
    else j++;
  }
  return text.length;
}

/**
 * Every string or template literal given as shown text, with where it was found:
 * - "attr": the value of a TEXT_PROPS attribute (`title="Open"`, `aria-label={"Close"}`,
 *   `title={"Open " + name}`, `valueText={(v) => \`${v} percent\`}`);
 * - "key": the value of an OBJECT_TEXT_KEYS key (`label: "Interface size"`, `"label": …`);
 * - "call": the first argument of a TEXT_CALLS call (`toast(`, `.toast(`, `confirm(`…), a value
 *   assigned to `textContent`, `innerText` or `document.title`, and a part pushed to `parts`.
 * Key-shaped literals are returned too (the usage check reads those as keys). Not returned: a
 * literal compared with `===`, a `t("…")` argument (keyCalls reads it), and anything inside a
 * `console.*(…)` or `appendOutput(…)` call.
 */
export function textLiterals(src: string): TextHit[] {
  const text = withoutConsole(prepare(src));
  const out: TextHit[] = [];
  const jsx = scanJsx(text);
  for (const a of jsx.attrs)
    if (TEXT_PROPS.includes(a.name))
      out.push(...literalsIn(text, "attr", a.start, a.end, jsx.own(a.start, a.end)));
  const keys = OBJECT_TEXT_KEYS.map((k) => k.replace(/-/g, "\\-")).join("|");
  for (const m of text.matchAll(new RegExp(`(?<![\\w$.-])(["']?)(?:${keys})\\1\\s*:(?!:)`, "g"))) {
    const start = (m.index ?? 0) + m[0].length;
    out.push(...literalsIn(text, "key", start, valueEnd(text, start)));
  }
  for (const m of text.matchAll(new RegExp(`(?<![\\w$])(?:${TEXT_CALLS.join("|")})\\s*\\(`, "g"))) {
    const start = (m.index ?? 0) + m[0].length;
    // an object argument (`confirm({ title: …, variant: "danger" })`): its keys are the rule
    if (/^\s*\{/.test(text.slice(start, start + 40))) continue;
    out.push(...literalsIn(text, "call", start, valueEnd(text, start)));
  }
  const pushed = new RegExp(`(?<![\\w$])(?:${TEXT_ARRAYS.join("|")})\\s*\\.\\s*push\\s*\\(`, "g");
  for (const m of text.matchAll(pushed)) {
    const start = (m.index ?? 0) + m[0].length;
    out.push(...literalsIn(text, "call", start, skipBalanced(text, start, ")") - 1));
  }
  const assigned = /(?:\.\s*(?:textContent|innerText)|(?<![\w$.])document\s*\.\s*title)\s*=(?!=)/g;
  for (const m of text.matchAll(assigned)) {
    const start = (m.index ?? 0) + m[0].length;
    out.push(...literalsIn(text, "call", start, valueEnd(text, start)));
  }
  return out;
}

/** Literal text in CSS: a `content` declaration whose quoted value holds a letter. */
export function cssTexts(css: string): TextHit[] {
  return cssDeclarations(css)
    .filter((d) => d.prop === "content" && /["'][^"']*\p{L}/u.test(d.value))
    .map((d) => ({ line: d.line, text: d.value }));
}

/**
 * Every `t(` call (`api.t(` too): its key when the first argument is one plain string literal,
 * else null (a computed key: `t(key)`, `` t(`a.${b}`) ``). A declaration whose first parameter
 * has a type (`t(key: string): ApiText;`) is not a call.
 */
export function keyCalls(src: string): { line: string; key: string | null }[] {
  const text = prepare(src);
  const out: { line: string; key: string | null }[] = [];
  for (const m of text.matchAll(/(?<![\w$])t\s*(?:<[^<>()]*>\s*)?(?:\?\.\s*)?\(/g)) {
    const start = (m.index ?? 0) + m[0].length;
    // `t("a.b" as StringKey)` names its key: the cast changes nothing
    const arg = text
      .slice(start, valueEnd(text, start))
      .trim()
      .replace(/\s+as\s+[\w$.]+$/, "");
    // a declaration (`t(key: string, …): ApiText;` in the API file) is no call
    if (/^[\w$]+\??\s*:/.test(arg)) continue;
    const lit = /^(["'`])((?:(?!\1)[^\\])*)\1$/.exec(arg);
    const key =
      lit && !(lit[1] === "`" && (lit[2] as string).includes("${")) ? (lit[2] as string) : null;
    out.push({ line: lineAt(text, m.index ?? 0), key });
  }
  return out;
}

/**
 * Code that builds or re-cases text instead of using one message. Scripts: `.join(` with a
 * non-empty literal separator, calls to `plural(`, `pluralize(` or `count(`, a choice on 1
 * (`n === 1 ? "" : "s"`, `n === 1 ? "clip" : "clips"`, `n > 1 ? …`), words glued with " · " in a
 * literal (`` `${name} · Kinetic` ``), `.toUpperCase(`, `.toLowerCase(` and their locale forms,
 * and a `textTransform` style. CSS: a `text-transform` other than `none`. The scan cannot tell
 * text from, say, a cache key: those are opt-outs with their reason.
 */
export function textBuilders(
  src: string,
  kind: "ts" | "css" = "ts",
): { line: string; what: string }[] {
  if (kind === "css")
    return cssDeclarations(src)
      .filter((d) => d.prop === "text-transform" && d.value.toLowerCase() !== "none")
      .map((d) => ({ line: d.line, what: `text-transform: ${d.value}` }));
  const text = prepare(src);
  const out: { index: number; what: string }[] = [];
  const add = (re: RegExp, what: (m: RegExpMatchArray) => string): void => {
    for (const m of text.matchAll(re)) out.push({ index: m.index ?? 0, what: what(m) });
  };
  add(
    /\.\s*join\(\s*(["'`])((?:(?!\1)[^\\\n]|\\.)+)\1\s*\)/g,
    (m) => `join(${m[1]}${m[2]}${m[1]})`,
  );
  add(/(?<![\w$.])(plural|pluralize|count)\s*\(/g, (m) => `${m[1]}(`);
  const lit = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/.source;
  add(
    new RegExp(`(?:[!=]==?|[<>]=?)\\s*1\\s*\\?\\s*(?:${lit})\\s*:\\s*(?:${lit})`, "g"),
    () => "a choice on 1",
  );
  add(new RegExp(lit, "g"), (m) =>
    /\p{L}/u.test(literalWords(m[0])) && / · /.test(m[0]) ? "glue" : "",
  );
  add(/\.\s*(to(?:Locale)?(?:Upper|Lower)Case)\s*\(/g, (m) => `${m[1]}(`);
  add(/\btextTransform\s*(?::|=(?!=))\s*(?!["'`]none["'`])\S/g, () => "textTransform");
  return out
    .filter((o) => o.what !== "")
    .sort((a, b) => a.index - b.index)
    .map((o) => ({ line: lineAt(text, o.index), what: o.what }));
}

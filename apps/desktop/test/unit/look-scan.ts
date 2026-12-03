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

/**
 * The expression a local `const|let|var name = ...` holds (up to the `;`, or the line end outside
 * brackets), or null. The first declaration wins (a text scan has no scopes).
 */
export function localValue(text: string, name: string): string | null {
  const re = new RegExp(
    `\\b(?:const|let|var)\\s+${name.replace(/\$/g, "\\$")}\\s*(?::[^=;\\n]+)?=(?!=)\\s*`,
  );
  const m = re.exec(text);
  if (!m) return null;
  let i = m.index + m[0].length;
  const start = i;
  while (i < text.length && text[i] !== ";" && text[i] !== "\n") {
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

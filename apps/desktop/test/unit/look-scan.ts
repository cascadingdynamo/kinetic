/**
 * Shared scanner for the look guards (look-tokens, look-units and the later motion, icon,
 * kit-only, notice and namespacing guards). It reads the UI sources under `src/ui` as text; it
 * has no test of its own, `look-units.test.ts` covers it. To add a guard: call `uiFiles(...)`,
 * strip comments, collect findings in the shared format (`finding(file, line)`), then pass them
 * and the guard's own `OPT_OUTS` to `checkOptOuts` and expect all three lists to be empty.
 *
 * Opt-out keys are `"<rel path with />: <trimmed source line>"`, built by `finding`.
 */
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of `apps/desktop/src/ui`. */
export const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "ui");

/** Every file under UI_DIR whose name matches `ext` (e.g. `/\.css$/`), sorted, absolute paths. */
export function uiFiles(ext: RegExp, dir: string = UI_DIR): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? uiFiles(ext, p) : ext.test(n) ? [p] : [];
    });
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

export interface CssDeclaration {
  /** Property name (`z-index`, `--dv-x`), or the at-rule (`@media`, `@container`) for a prelude. */
  prop: string;
  /** The value with whitespace collapsed (multi-line values joined), or the at-rule prelude. */
  value: string;
  /** The source line the declaration starts on (untrimmed; `finding()` trims). */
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
          prop: m[1] as string,
          value: (m[2] as string).replace(/\s+/g, " "),
          line: lineOf(at),
        });
      return;
    }
    const colon = stmt.indexOf(":");
    if (colon === -1) return;
    out.push({
      prop: stmt.slice(0, colon).trim(),
      value: stmt
        .slice(colon + 1)
        .replace(/\s+/g, " ")
        .trim(),
      line: lineOf(at),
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

/** Every class name used in the rule selectors (without the dot), in source order, once each. */
export function classSelectors(css: string): string[] {
  const text = stripComments(css, "css");
  const names = new Set<string>();
  const re = /([^{};]+)\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const prelude = (m[1] as string).trim();
    if (prelude.startsWith("@")) continue;
    const bare = prelude.replace(/"[^"]*"|'[^']*'|\[[^\]]*\]/g, "");
    for (const c of bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) names.add(c[1] as string);
  }
  return [...names];
}

/**
 * Compare a guard's findings with its opt-outs. `unlisted`: findings with no opt-out (violations).
 * `stale`: opt-outs matching no finding. `noReason`: opt-outs with an empty reason. All three must
 * be `[]`.
 */
export function checkOptOuts(
  found: string[],
  optOuts: Record<string, string>,
): { unlisted: string[]; stale: string[]; noReason: string[] } {
  const keys = Object.keys(optOuts);
  return {
    unlisted: found.filter((f) => !keys.includes(f)),
    stale: keys.filter((k) => !found.includes(k)),
    noReason: keys.filter((k) => !(optOuts[k] ?? "").trim()),
  };
}

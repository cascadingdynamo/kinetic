/**
 * Finds unit tests that time themselves against the wall clock, for the guard in
 * no-timing-budgets.test.ts (issue #160). Such a test passes on an idle machine and fails
 * whenever the machine is busy (other worktrees' checks, a CI neighbour), so its failures say
 * nothing about the code. What to do instead:
 * - a complexity claim ("linear time", "no quadratic") counts operations: a counter, a spy, a
 *   Proxy that counts reads, or the work at n against the work at 4n;
 * - a real latency budget is measured against a calibration loop run in the same process
 *   (apps/desktop/test/unit/helpers/relative-time.ts), so it follows the machine's speed;
 * - a wait for files uses fake time (`fakeTimeIo`) or `whenSettled`, not a real timeout.
 *
 * The scan works on the source with comments removed and string contents masked, so a fixture
 * string or in-page code is not seen. It reports, at the line where each starts:
 * 1. an `expect(<x>)` followed by `.toBeLessThan(`, `.toBeGreaterThan(` or their `OrEqual`
 *    forms, where `<x>` reads the clock;
 * 2. a relational comparison (`<`, `<=`, `>`, `>=`, spaced as the formatter writes it) one of
 *    whose operands reads the clock
 *    (`Date.now() < deadline`, `nowMs() - start >= LIMIT`).
 * An expression reads the clock when it calls `Date.now()`, `performance.now()` or
 * `process.hrtime` (`.bigint()` too), a function of the file's own that returns one of those
 * (`const nowMs = () => …`), or names a value assigned from one (`const t0 = …`, `all: …`,
 * found to a fixed point, by name only, whatever its scope).
 *
 * A comparison that must stay (a lower bound on a delay the code itself makes, a bound that only
 * catches a hang, a ratio against a calibration loop) is marked `// timing-budget: <reason>`
 * on its line or the line before.
 */
import { maskStrings, matchClose } from "./sleep-scan.js";

const CLOCK = /\b(?:Date|performance)\s*\.\s*now\s*\(|\bprocess\s*\.\s*hrtime\b/;
const MARK = /\/\/\s*timing-budget:\s*\S.{2,}/;
const COMPARE = /^\s*\.\s*toBe(?:LessThan|GreaterThan)(?:OrEqual)?\s*\(/;

/** Unit and contract tests, their helpers, and the scripts' tests: what `npm test` runs. */
export function isTimedFile(file: string): boolean {
  if (!/\.(ts|tsx|mts|mjs)$/.test(file)) return false;
  return (
    /^apps\/desktop\/test\/(unit|contract|helpers)\//.test(file) ||
    /^packages\/[^/]+\/test\//.test(file) ||
    /^scripts\/(?:[^/]+\/)*test\//.test(file)
  );
}

/** A function literal: its body runs later, so it reads the clock only when called. */
const FUNCTION_START = /^\s*(?:async\s+)?(?:function\b|\([^()]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>)/;
/** An arrow with no parameters and an expression body: `() => performance.now()`. */
const GETTER = /^\s*\(\s*\)\s*(?::[^=]+)?=>\s*(?!\{)/;

export interface ClockNames {
  /** Values taken from the clock: `const t0 = performance.now()`, `all: performance.now() - t0`. */
  values: Set<string>;
  /** Functions without parameters that return a clock reading: `const nowMs = () => …`. */
  fns: Set<string>;
}

const word = (n: string) => `(?<![\\w$.])${n.replace(/[$]/g, "\\$")}`;

/** Whether `text` reads the clock: a clock call, a clock function's call or a clock value. */
function readsClock(text: string, names: ClockNames): boolean {
  return (
    CLOCK.test(text) ||
    [...names.fns].some((n) => new RegExp(`${word(n)}\\s*\\(`).test(text)) ||
    [...names.values].some((n) => new RegExp(`${word(n)}(?![\\w$]|\\s*\\()`).test(text))
  );
}

/** The file's names that read the clock, found to a fixed point by name (scopes are ignored). */
function clockNames(masked: string): ClockNames {
  const names: ClockNames = { values: new Set(), fns: new Set() };
  const values: { name: string; rhs: string }[] = [];
  const fns: { name: string; body: string }[] = [];
  const add = (name: string, rhs: string) => {
    const getter = GETTER.exec(rhs);
    if (getter) fns.push({ name, body: rhs.slice(getter[0].length) });
    else if (!FUNCTION_START.test(rhs)) values.push({ name, rhs });
  };
  for (const m of masked.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]*)?=(?![=>])/g,
  ))
    add(m[1] as string, rhsOf(masked, (m.index ?? 0) + m[0].length));
  // a member of an object literal: after `{` or `,`, not a parameter's type
  for (const m of masked.matchAll(/(?<=[{,]\s*)([A-Za-z_$][\w$]*)\s*:(?![:])/g)) {
    if (
      masked
        .slice(0, m.index ?? 0)
        .trimEnd()
        .endsWith("(")
    )
      continue;
    add(m[1] as string, rhsOf(masked, (m.index ?? 0) + m[0].length));
  }
  for (const m of masked.matchAll(
    /\bfunction\s+([\w$]+)\s*\(\s*\)[^{;]*\{\s*return\b([^;{}]*);?\s*\}/g,
  ))
    fns.push({ name: m[1] as string, body: m[2] as string });
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of fns)
      if (!names.fns.has(f.name) && readsClock(f.body, { values: new Set(), fns: names.fns })) {
        names.fns.add(f.name);
        grew = true;
      }
    for (const v of values)
      if (!names.values.has(v.name) && readsClock(v.rhs, names)) {
        names.values.add(v.name);
        grew = true;
      }
  }
  // a name declared from something else and later set from the clock (`let t = 0; t = now()`)
  for (const m of masked.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=(?![=>])/g))
    if (
      readsClock(rhsOf(masked, (m.index ?? 0) + m[0].length), { values: new Set(), fns: names.fns })
    )
      names.values.add(m[1] as string);
  return names;
}

/** The right-hand side starting at `from`: up to a `,` `;` or unmatched close at its depth. */
function rhsOf(s: string, from: number): string {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return s.slice(from, i);
      depth--;
    } else if ((c === "," || c === ";") && depth === 0) return s.slice(from, i);
    else if (c === "\n" && depth === 0 && !/[=+\-*/(,&|?:]\s*$/.test(s.slice(from, i)))
      return s.slice(from, i);
  }
  return s.slice(from);
}

/** An operand's text: from `at` outwards (`dir` -1 or 1) to an expression boundary. */
function operand(s: string, at: number, dir: -1 | 1): [number, number] {
  let depth = 0;
  let i = at;
  for (; dir < 0 ? i >= 0 : i < s.length; i += dir) {
    const c = s[i] as string;
    const opens = dir > 0 ? "([" : ")]";
    const closes = dir > 0 ? ")]" : "([";
    if (opens.includes(c)) depth++;
    else if (closes.includes(c)) {
      if (depth === 0) break;
      depth--;
    } else if (c === "{" || c === "}") {
      // a block or an object: never part of a compared operand
      if (depth === 0) break;
    } else if (depth === 0) {
      if (",;?:<>\n".includes(c)) break;
      if ((c === "&" || c === "|") && s[i + dir] === c) break;
      if (c === "=" && s[i - 1] !== "=" && s[i + 1] !== "=" && s[i - 1] !== "!") break;
    }
  }
  return dir < 0 ? [i + 1, at + 1] : [at, i];
}

function lineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return starts;
}

function lineAt(starts: number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** The 1-based lines of unmarked wall-clock comparisons in `src`, in order, each once. */
export function scanTimingBudgets(src: string): number[] {
  const masked = maskStrings(src);
  const names = clockNames(masked);
  const reads = (text: string) => readsClock(text, names);
  const at: number[] = [];

  for (const m of masked.matchAll(/(?<![\w$.])expect\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(masked, open);
    if (close < 0) continue;
    if (COMPARE.test(masked.slice(close + 1)) && reads(masked.slice(open + 1, close)))
      at.push(m.index ?? 0);
  }

  // `<`, `<=`, `>`, `>=` with a space on each side, as the formatter writes a comparison; a
  // type's angle brackets (`Map<K, V>`, `f<T>(`) and `=>` have none
  for (const m of masked.matchAll(/(?<=\s)(<=?|>=?)(?=\s)/g)) {
    const i = m.index ?? 0;
    const left = operand(masked, i - 1, -1);
    const right = operand(masked, i + m[0].length, 1);
    if (reads(masked.slice(...left)) || reads(masked.slice(...right))) at.push(left[0]);
  }

  const starts = lineStarts(src);
  const lines = src.split("\n");
  const out = new Set<number>();
  for (const i of at) {
    // the line of the first code at or after the operand's start
    let j = i;
    while (j < masked.length && /\s/.test(masked[j] as string)) j++;
    const n = lineAt(starts, j);
    if ([lines[n - 1], lines[n - 2]].some((l) => MARK.test(l ?? ""))) continue;
    out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/** `file:line: code` for each unmarked wall-clock comparison in `files`. */
export function checkTimingBudgets(files: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [file, src] of Object.entries(files)) {
    if (!isTimedFile(file)) continue;
    const lines = src.split("\n");
    for (const n of scanTimingBudgets(src))
      out.push(`${file}:${n}: ${(lines[n - 1] ?? "").trim()}`);
  }
  return out;
}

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
 * The scan works on the source with comments removed and the text of every string masked,
 * template literals' too (their `${…}` code stays), so a fixture string or in-page code is not
 * seen. It reports, at the line where each starts:
 * 1. an `expect(<x>)` followed by `.toBeLessThan(`, `.toBeGreaterThan(` or their `OrEqual`
 *    forms, where `<x>` reads the clock;
 * 2. a relational comparison (`<`, `<=`, `>`, `>=`, spaced as the formatter writes it) one of
 *    whose operands reads the clock (`Date.now() < deadline`, `nowMs() - start >= LIMIT`).
 *
 * The clocks are `Date.now()`, `new Date().getTime()` (or `.valueOf()`), `performance.now()`
 * and `process.hrtime` (`.bigint()` too). An expression reads one when it calls it, through an
 * alias of its object (`const clock = performance; clock.now()`) or of the function itself
 * (`const { now } = performance`, `const now = Date.now`); when it calls a function of the
 * file's own whose returned value reads one, whatever its parameters (`const nowMs = () => …`,
 * `function timeIt(f) { const t = performance.now(); f(); return performance.now() - t; }`);
 * or when it names a value set from one (`const t0 = …`, `t0 = …`, an object member `all: …`).
 * Found to a fixed point. What a value or a return is set from leaves out the bodies of the
 * callbacks in it (`new Promise((res) => { … Date.now() … })` is a promise, not a time) and the
 * arguments of method calls on other objects (`d.page(left())`: what a method returns for a
 * time it was given is not a time; calls on `Math` and the clocks stay).
 *
 * Not reported: a comparison whose every clock is faked where it runs. A `vi.useFakeTimers(…)`
 * call covers the innermost `describe`/`it`/`test` block around it (the whole file when it is
 * outside all of them, as in a top-level `beforeEach`), and fakes the clocks its options name:
 * all three with no `toFake` or `toNotFake`, those listed in `toFake` ("Date", "performance",
 * "hrtime"), or all but those in `toNotFake`. Options it can't read, and `shouldAdvanceTime`
 * (fake time that follows real time), fake nothing. Fake time
 * moves only when the test moves it, so load can't fail the comparison.
 *
 * Limits (each errs towards passing a test it should report):
 * - names, not scopes: a name set from the clock anywhere in the file counts everywhere in it,
 *   and a parameter shadows it only inside the function that has it; names do not cross files;
 * - an object member set from the clock counts by its name alone, so it is seen when read as a
 *   plain name (`const { all } = run()`), not as `r.all` (a member read later);
 * - `vi.useRealTimers()` is not followed: a block that turns fake time off again stays exempt;
 * - the timeouts of `expect.poll`, `vi.waitFor` and a test's own timeout are not budgets this
 *   scan reads (vitest ends them by name; no-default-waits.test.ts covers the integration ones).
 *
 * A comparison that must stay (a lower bound on a delay the code itself makes, a bound that only
 * catches a hang, a ratio against a calibration loop) is marked `// timing-budget: <reason>`
 * on its line or the line before.
 */
import { maskAllStrings, matchClose, stripComments } from "./sleep-scan.js";

type Kind = "Date" | "performance" | "hrtime";
const KINDS: readonly Kind[] = ["Date", "performance", "hrtime"];
const MARK = /\/\/\s*timing-budget:\s*\S.{2,}/;
const COMPARE = /^\s*\.\s*toBe(?:LessThan|GreaterThan)(?:OrEqual)?\s*\(/;
const NEW_DATE = /\bnew\s+Date\s*\(\s*\)\s*\.\s*(?:getTime|valueOf)\s*\(/;
const HRTIME = /\bprocess\s*\.\s*hrtime\b/;

/**
 * Unit, contract and integration tests, their helpers, and the scripts' tests (#121: an
 * integration test's wall-clock bound fails on a busy machine as a unit test's does).
 */
export function isTimedFile(file: string): boolean {
  if (!/\.(ts|tsx|mts|mjs)$/.test(file)) return false;
  return (
    /^apps\/desktop\/test\/(unit|contract|helpers|integration)\//.test(file) ||
    /^packages\/[^/]+\/test\//.test(file) ||
    /^scripts\/(?:[^/]+\/)*test\//.test(file)
  );
}

/** A function literal: its parameters and its body (a block or an expression). */
const FUNCTION_LITERAL =
  /^\s*(?:async\s+)?(?:function\s*[\w$]*\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)[^{]*|\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*(?::[^=]+)?=>|([\w$]+)\s*=>)\s*/;

/** The file's names that read a clock, with the clocks each reads. */
interface Clocks {
  /** `performance` and `Date`, and the names that alias them. */
  objects: Map<string, Kind>;
  /** Functions whose call reads a clock: aliases of `now`/`hrtime`, and the file's own. */
  fns: Map<string, Set<Kind>>;
  /** Values set from a clock. */
  values: Map<string, Set<Kind>>;
}

const word = (n: string) => `(?<![\\w$.])${n.replace(/[$]/g, "\\$")}`;
const regexCache = new Map<string, RegExp>();
const re = (src: string) => {
  let r = regexCache.get(src);
  if (!r) {
    r = new RegExp(src);
    regexCache.set(src, r);
  }
  return r;
};

/** The clocks `text` reads (empty: none). `shadowed` names are parameters that hide values. */
function kindsOf(text: string, c: Clocks, shadowed: ReadonlySet<string> = new Set()): Set<Kind> {
  const out = new Set<Kind>();
  for (const [obj, kind] of c.objects)
    if (re(`${word(obj)}\\s*\\.\\s*now\\s*\\(`).test(text)) out.add(kind);
  if (NEW_DATE.test(text)) out.add("Date");
  if (HRTIME.test(text)) out.add("hrtime");
  // a call, or `.bigint()` on an alias of `process.hrtime`
  for (const [n, kinds] of c.fns)
    if (!shadowed.has(n) && re(`${word(n)}\\s*(?:\\.\\s*bigint\\s*)?\\(`).test(text))
      for (const k of kinds) out.add(k);
  for (const [n, kinds] of c.values)
    if (!shadowed.has(n) && re(`${word(n)}(?![\\w$]|\\s*\\()`).test(text))
      for (const k of kinds) out.add(k);
  return out;
}

/** The identifiers a parameter list declares (`a`, `{ b, c: d }`, `e = 1`, `...f`). */
function paramNames(params: string): Set<string> {
  const names = new Set<string>();
  for (const m of params.matchAll(
    /(?<![\w$.:])([A-Za-z_$][\w$]*)\s*(?=[,)=}\]]|$|\?|:(?!\s*[A-Za-z_$][\w$]*\s*[,}]))/g,
  ))
    names.add(m[1] as string);
  return names;
}

interface Fn {
  name: string;
  params: Set<string>;
  /** The expressions it returns: an arrow's expression body, or each `return <expr>`. */
  returns: string[];
}

/** A function literal at the start of `rhs` (as a `Fn` without its name), or undefined. */
function functionAt(s: string, from: number): Omit<Fn, "name"> | undefined {
  const rhs = s.slice(from, from + 2000);
  const m = FUNCTION_LITERAL.exec(rhs);
  if (!m) return undefined;
  const params = paramNames(m[1] ?? m[2] ?? m[3] ?? "");
  const at = from + m[0].length;
  if (s[at] === "{") return { params, returns: returnsIn(s, at, matchClose(s, at)) };
  if (!m[0].includes("=>")) return undefined;
  return { params, returns: [rhsOf(s, at)] };
}

/**
 * `expr` with the bodies of the function literals in it blanked: a clock read inside a callback
 * (`new Promise((res) => { … res({ ms: Date.now() - t }) })`) is not the expression's value.
 */
function withoutBodies(expr: string): string {
  let out = expr;
  for (const m of expr.matchAll(/=>\s*\{|\bfunction\b[^{;]*\{/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(out, open);
    if (close < 0) continue;
    out =
      out.slice(0, open + 1) + out.slice(open + 1, close).replace(/[^\n]/g, " ") + out.slice(close);
  }
  return out;
}

/**
 * `expr` with the arguments of method calls on other objects blanked (`d.page(left())`): what a
 * method returns for a time it was given is not a time. Calls on the clocks and on `Math` stay.
 */
function withoutMethodArgs(expr: string): string {
  let out = expr;
  for (const m of expr.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.\s*[A-Za-z_$][\w$]*\s*\(/g)) {
    if (/^(?:Math|performance|Date|process)$/.test(m[1] as string)) continue;
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(out, open);
    if (close < 0) continue;
    out =
      out.slice(0, open + 1) + out.slice(open + 1, close).replace(/[^\n]/g, " ") + out.slice(close);
  }
  return out;
}

/** What a value or a return is set from, as far as the clock goes (see the two above). */
const valueText = (expr: string) => withoutMethodArgs(withoutBodies(expr));

/** The `return <expr>` expressions between `open` and `close`. */
function returnsIn(s: string, open: number, close: number): string[] {
  const out: string[] = [];
  const body = s.slice(open, close < 0 ? s.length : close);
  for (const m of body.matchAll(/\breturn\b/g))
    out.push(valueText(rhsOf(s, open + (m.index ?? 0) + 6)));
  return out;
}

const DECLARE = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]*)?=(?![=>])/g;
const DESTRUCTURE = /\b(?:const|let|var)\s*\{([^{}]*)\}\s*(?::[^=;]*)?=\s*([\w$]+)\s*(?=[;\n])/g;
const MEMBER = /(?<=[{,]\s*)([A-Za-z_$][\w$]*)\s*:(?![:])/g;
const REASSIGN = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*=(?![=>])/g;
const FUNCTION_DECL = /\bfunction\s*\*?\s*([\w$]+)\s*(?:<[^>]*>)?\s*\(/g;

function clocksOf(masked: string): Clocks {
  const c: Clocks = {
    objects: new Map([
      ["performance", "performance"],
      ["Date", "Date"],
    ]),
    fns: new Map(),
    values: new Map(),
  };
  const values: { name: string; rhs: string }[] = [];
  const fns: Fn[] = [];
  /** `name = rhs`: an object alias, a clock function alias, a function, or a value. */
  const assigned: { name: string; rhs: string }[] = [];
  const add = (name: string, at: number) => {
    const fn = functionAt(masked, at);
    if (fn) fns.push({ name, ...fn });
    else {
      const rhs = valueText(rhsOf(masked, at));
      assigned.push({ name, rhs });
      values.push({ name, rhs });
    }
  };
  for (const m of masked.matchAll(DECLARE)) add(m[1] as string, (m.index ?? 0) + m[0].length);
  for (const m of masked.matchAll(MEMBER)) {
    const before = masked.slice(0, m.index ?? 0).trimEnd();
    if (before.endsWith("(")) continue; // a parameter's type, not an object literal
    add(m[1] as string, (m.index ?? 0) + m[0].length);
  }
  for (const m of masked.matchAll(FUNCTION_DECL)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(masked, open);
    if (close < 0) continue;
    let brace = close + 1;
    while (brace < masked.length && masked[brace] !== "{" && masked[brace] !== ";") brace++;
    if (masked[brace] !== "{") continue;
    fns.push({
      name: m[1] as string,
      params: paramNames(masked.slice(open + 1, close)),
      returns: returnsIn(masked, brace, matchClose(masked, brace)),
    });
  }
  const reassigned: { name: string; at: number }[] = [];
  for (const m of masked.matchAll(REASSIGN)) {
    const at = (m.index ?? 0) + m[0].length;
    const before = masked.slice(Math.max(0, (m.index ?? 0) - 12), m.index ?? 0);
    if (/\b(?:const|let|var)\s+$/.test(before)) continue; // a declaration, seen above
    const fn = functionAt(masked, at);
    if (fn)
      fns.push({ name: m[1] as string, ...fn }); // `now = () => …` (a default parameter)
    else reassigned.push({ name: m[1] as string, at });
  }
  const destructured = [...masked.matchAll(DESTRUCTURE)].map((m) => ({
    members: m[1] as string,
    source: m[2] as string,
  }));

  const merge = (map: Map<string, Set<Kind>>, name: string, kinds: Set<Kind>) => {
    const had = map.get(name);
    const size = had?.size ?? -1;
    const next = new Set([...(had ?? []), ...kinds]);
    map.set(name, next);
    return next.size !== size;
  };
  const clockFnAlias = (rhs: string): Kind | undefined => {
    for (const [obj, kind] of c.objects)
      if (re(`^\\s*${word(obj)}\\s*\\.\\s*now\\b(?!\\s*\\()`).test(rhs)) return kind;
    if (/^\s*process\s*\.\s*hrtime\b(?:\s*\.\s*bigint\b)?(?!\s*\()/.test(rhs)) return "hrtime";
    return undefined;
  };
  for (let grew = true; grew; ) {
    grew = false;
    for (const a of assigned) {
      const obj = c.objects.get(a.rhs.trim());
      if (obj && !c.objects.has(a.name)) {
        c.objects.set(a.name, obj);
        grew = true;
      }
      const fnKind = clockFnAlias(a.rhs);
      if (fnKind && merge(c.fns, a.name, new Set([fnKind]))) grew = true;
    }
    for (const d of destructured) {
      const kind = c.objects.get(d.source);
      for (const part of d.members.split(",")) {
        const [key, local] = part.split(":").map((x) => x.trim());
        if (!key) continue;
        const member = key.replace(/\s*=.*$/, "");
        const name = (local ?? member).replace(/\s*=.*$/, "");
        if (kind && member === "now" && merge(c.fns, name, new Set([kind]))) grew = true;
        if (
          d.source === "process" &&
          member === "hrtime" &&
          merge(c.fns, name, new Set(["hrtime"]))
        )
          grew = true;
      }
    }
    for (const f of fns) {
      const kinds = new Set<Kind>();
      for (const r of f.returns) for (const k of kindsOf(r, c, f.params)) kinds.add(k);
      if (kinds.size > 0 && merge(c.fns, f.name, kinds)) grew = true;
    }
    for (const v of values) {
      if (clockFnAlias(v.rhs) || c.objects.has(v.rhs.trim())) continue;
      const kinds = kindsOf(v.rhs, c);
      if (kinds.size > 0 && merge(c.values, v.name, kinds)) grew = true;
    }
    for (const r of reassigned) {
      const kinds = kindsOf(rhsOf(masked, r.at), c);
      if (kinds.size > 0 && merge(c.values, r.name, kinds)) grew = true;
    }
  }
  return c;
}

/** `[start, end]` of each `describe(`/`it(`/`test(` block (for `it.skipIf(x)(…)`, the second call). */
function blocks(masked: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of masked.matchAll(/(?<![\w$.])(?:describe|it|test)(?:\s*\.\s*[\w$]+)*\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    let end = matchClose(masked, open);
    if (end < 0) continue;
    let next = end + 1;
    while (/\s/.test(masked[next] ?? "")) next++;
    if (masked[next] === "(") end = matchClose(masked, next);
    if (end > 0) out.push([m.index ?? 0, end]);
  }
  return out;
}

/** The clocks a `vi.useFakeTimers(<args>)` call fakes (see the header); `code` keeps strings. */
function fakedBy(args: string): Set<Kind> {
  const listed = (key: string) => {
    const m = new RegExp(`\\b${key}\\s*:\\s*\\[([^\\]]*)\\]`).exec(args);
    if (!m) return undefined;
    return new Set(KINDS.filter((k) => new RegExp(`["'\`]${k}["'\`]`).test(m[1] as string)));
  };
  if (args.trim() === "") return new Set(KINDS);
  // fake time that follows real time feels the load like real time
  if (/\bshouldAdvanceTime\s*:\s*true\b/.test(args)) return new Set();
  const toFake = listed("toFake");
  if (toFake) return toFake;
  const toNotFake = listed("toNotFake");
  if (toNotFake) return new Set(KINDS.filter((k) => !toNotFake.has(k)));
  // an object without either key fakes everything; anything else can't be read
  return /^\s*\{[\s\S]*\}\s*$/.test(args) && !/\.\.\./.test(args) ? new Set(KINDS) : new Set();
}

/** For each index, the clocks faked there: a function of the block it sits in. */
function fakeClocks(masked: string, code: string): (at: number) => Set<Kind> {
  const spans = blocks(masked);
  const inner = (i: number) =>
    spans.filter(([a, b]) => a < i && i < b).sort((x, y) => y[0] - x[0])[0];
  const calls: { span: [number, number] | undefined; kinds: Set<Kind> }[] = [];
  for (const m of masked.matchAll(/\bvi\s*\.\s*useFakeTimers\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(masked, open);
    if (close < 0) continue;
    calls.push({ span: inner(m.index ?? 0), kinds: fakedBy(code.slice(open + 1, close)) });
  }
  return (at) => {
    const out = new Set<Kind>();
    for (const call of calls)
      if (!call.span || (call.span[0] < at && at < call.span[1]))
        for (const k of call.kinds) out.add(k);
    return out;
  };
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
  const masked = maskAllStrings(src);
  const clocks = clocksOf(masked);
  const faked = fakeClocks(masked, stripComments(src));
  const at: number[] = [];
  /** Whether a comparison at `i` of `texts` reads a clock that is real there. */
  const real = (i: number, ...texts: string[]) => {
    const kinds = new Set(texts.flatMap((t) => [...kindsOf(t, clocks)]));
    const fake = faked(i);
    return [...kinds].some((k) => !fake.has(k));
  };

  for (const m of masked.matchAll(/(?<![\w$.])expect\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matchClose(masked, open);
    if (close < 0) continue;
    if (COMPARE.test(masked.slice(close + 1)) && real(open, masked.slice(open + 1, close)))
      at.push(m.index ?? 0);
  }

  // `<`, `<=`, `>`, `>=` with a space on each side, as the formatter writes a comparison; a
  // type's angle brackets (`Map<K, V>`, `f<T>(`) and `=>` have none
  for (const m of masked.matchAll(/(?<=\s)(<=?|>=?)(?=\s)/g)) {
    const i = m.index ?? 0;
    const left = operand(masked, i - 1, -1);
    const right = operand(masked, i + m[0].length, 1);
    if (real(i, masked.slice(...left), masked.slice(...right))) at.push(left[0]);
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
/** Each source's scan, by its text: the guard's tests check the whole repo several times over
    with one file changed, and a full scan takes seconds (on a busy machine past the unit tests'
    time limit). The scan is pure, so a text scanned once needs no second scan. */
const scanned = new Map<string, number[]>();

export function checkTimingBudgets(files: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [file, src] of Object.entries(files)) {
    if (!isTimedFile(file)) continue;
    const lines = src.split("\n");
    let found = scanned.get(src);
    if (!found) {
      found = scanTimingBudgets(src);
      scanned.set(src, found);
    }
    for (const n of found) out.push(`${file}:${n}: ${(lines[n - 1] ?? "").trim()}`);
  }
  return out;
}

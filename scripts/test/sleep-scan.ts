/**
 * Finds sleeps in test sources, for the no-sleep guard (no-test-sleeps.test.ts).
 *
 * A sleep is a wait for time rather than for an effect. The scan reads the whole source with
 * comments removed (string and template contents are kept, so in-page code sent to `ui()` is
 * checked too), so a call split over lines counts like a one-line one. A sleep is reported at
 * the line of its first token. What counts:
 *
 * 1. **Every timer is a sleep**: each call of `setTimeout(` or `setInterval(` (bare, or as a member:
 *    `window.`, `globalThis.`, a timers/promises namespace), and each `scheduler.wait(`.
 *    The one exemption is a timer that clearly does work: its first argument is a plain
 *    `reject`, or a function literal (arrow or `function`) whose body does work. A body does
 *    *no* work when it is empty, or when one of its top-level statements is a call of a plain
 *    name other than `reject` (after a leading `return`/`void`/`await`), whatever that call's
 *    arguments or the statements beside it, and the body neither throws, calls `reject(`, nor
 *    branches (`if`, `for`, `while`, `do`, `switch`). So `r`, `r.bind(null)`, `() => r(0)`,
 *    `() => r(Date.now())`, `() => { console.log("x"); r(); }` and `function () { r(); }` are
 *    sleeps. `() => reject(new Error("late"))`, `() => child.kill()`, `() => { throw … }`, a
 *    busy loop and `() => { if (ready()) … }` are work. A timer whose callback only rejects
 *    (`reject`, or `reject(…)` calls alone) is still a sleep when that rejection is swallowed:
 *    its `new Promise(…)` is followed by, or assigned to a name that later gets, a
 *    `.catch(() => {})` that does nothing.
 * 2. **A reference to the `timers` or `timers/promises` module** (import, `require`, `import()`)
 *    is itself a sleep, whatever is then done with it. A name imported from it (`setTimeout as
 *    pause`) is a sleep helper, so its calls count too.
 * 3. **Sleep helpers.** The innermost function declaration that contains a sleep is a helper:
 *    `function name(…) {…}`, or `const|let|var name = <arrow or function>`, found by statement
 *    over any number of lines. Every call of a helper is one more sleep. That includes a helper
 *    that only calls another helper. The names `sleep` and `delay` are helpers wherever they come
 *    from. Helpers cross files ({@link scanTree}). A name imported from another scanned file (`import
 *    { nap as rest }`) that is a helper there is a helper here. So are `ns.nap(…)` through a
 *    namespace import, and `app.nap(…)` (a method of that name) once the file imports anything
 *    from the helper's file, since the harness hands its helpers out on an object.
 *
 * Not sleeps: comments, fake timers (`vi.advanceTimersByTime`) and `clearTimeout`.
 *
 * **`// wait-loop`.** A timer sleep whose first or last line ends in this comment (after code) is a polling
 * interval, not a sleep, only if the innermost loop around it (`for`, `while`, `do`) exits on
 * polled state:
 * - its condition reads state: it holds a call or an `await`, other than `Date.now()` or
 *   `performance.now()`;
 * - or its body has an `if (cond)` that `return`s, `break`s or `throw`s, where `cond` reads state
 *   that way or names a variable the body assigns from a call or an `await`.
 * A marked timer that fails this is still a sleep, and the marker is reported as bad, as is a
 * marker on a line with no timer sleep. A loop that only counts or watches the clock is a sleep.
 * Verified polls are listed by line like sleeps (WAIT_LOOPS), so a new one is a reviewed change.
 */

export type SleepOptOut = { reason: string; lines: string[] };
export type Found = { line: number; text: string };
export type FileScan = {
  /** Sleeps, in source order (a line with two is listed twice). */
  sleeps: Found[];
  /** Verified `// wait-loop` polls. */
  loops: Found[];
  /** Markers that do not sit on a timer in a polling loop; `text` says why. */
  badMarkers: Found[];
  /** Names of the sleep helpers declared in this file. */
  helpers: Set<string>;
};

const WAIT_LOOP = "// wait-loop";
const BUILTIN_NAMES = ["sleep", "delay"];
const ID = "[A-Za-z_$][\\w$]*";
const TIMER = /(?<![\w$])(?:setTimeout|setInterval)\s*\(/g;
const SCHEDULER_WAIT = /(?<![\w$])scheduler\s*\.\s*wait\s*\(/g;
const TIMERS_MODULE = /(["'])(?:node:)?timers(?:\/promises)?\1/g;
/** The start of a function value: `async (…) =>`, `x =>`, `(…): T =>`, `function (…)`. */
const FN_START = new RegExp(
  `^\\s*(?:async\\s+)?(?:function\\b|(?:\\((?:[^()]|\\([^()]*\\))*\\)|${ID})\\s*(?::[^=;{]*?)?=>)`,
);
const CLOCK = /\b(?:Date|performance)\s*\.\s*now\s*\(\s*\)/g;

/** Characters after which a `/` starts a regex literal (not a division). */
const BEFORE_REGEX = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const REGEX_KEYWORDS = /\b(?:return|typeof|case|do|else|in|of|void|await|yield)$/;

/**
 * Blanks out comments (keeping every newline and the length, so positions and line numbers
 * stay), leaving code, strings, template literals (with nested `${…}` code) and regex literals.
 * With `mask`, the contents of quoted strings and regex literals are blanked too (templates are
 * kept: they hold in-page code), for bracket matching that quotes cannot throw off.
 */
function blank(src: string, mask: boolean): string {
  let out = "";
  const stack: { kind: "code" | "tpl"; depth: number }[] = [{ kind: "code", depth: 0 }];
  let i = 0;
  const top = () => stack[stack.length - 1] as { kind: "code" | "tpl"; depth: number };
  const keepOrMask = (s: string) =>
    mask
      ? (s[0] ?? "") + s.slice(1, -1).replace(/[^\n]/g, " ") + (s.length > 1 ? s.at(-1) : "")
      : s;
  const lastSignificant = () => {
    for (let j = out.length - 1; j >= 0; j--) {
      const c = out[j] as string;
      if (!/\s/.test(c)) return { c, before: out.slice(Math.max(0, j - 10), j + 1) };
    }
    return null;
  };
  while (i < src.length) {
    const ch = src[i] as string;
    const next = src[i + 1];
    const t = top();
    if (t.kind === "tpl") {
      if (ch === "\\") {
        out += src.slice(i, i + 2);
        i += 2;
      } else if (ch === "`") {
        out += ch;
        stack.pop();
        i++;
      } else if (ch === "$" && next === "{") {
        out += "${";
        stack.push({ kind: "code", depth: 0 });
        i += 2;
      } else {
        out += ch;
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i++;
      }
    } else if (ch === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== ch && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      out += keepOrMask(src.slice(i, j + 1));
      i = j + 1;
    } else if (ch === "`") {
      out += ch;
      stack.push({ kind: "tpl", depth: 0 });
      i++;
    } else if (ch === "/") {
      const prev = lastSignificant();
      const isRegex = prev === null || BEFORE_REGEX.has(prev.c) || REGEX_KEYWORDS.test(prev.before);
      if (!isRegex) {
        out += ch;
        i++;
        continue;
      }
      let j = i + 1;
      let inClass = false;
      while (j < src.length && src[j] !== "\n") {
        const c = src[j];
        if (c === "\\") j++;
        else if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
        j++;
      }
      out += keepOrMask(src.slice(i, j + 1));
      i = j + 1;
    } else if (ch === "{") {
      t.depth++;
      out += ch;
      i++;
    } else if (ch === "}") {
      if (t.depth === 0 && stack.length > 1)
        stack.pop(); // end of a template's ${…}
      else t.depth--;
      out += ch;
      i++;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

/** Blanks out comments, keeping positions (see {@link blank}). */
export const stripComments = (src: string) => blank(src, false);

const OPEN: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const CLOSE = new Set([")", "]", "}"]);

/** Skips a quoted string starting at `i` (same line only); returns the index after it. */
function skipQuote(s: string, i: number): number {
  const q = s[i];
  let j = i + 1;
  while (j < s.length && s[j] !== q && s[j] !== "\n") j += s[j] === "\\" ? 2 : 1;
  return j + 1;
}

/** The index of the bracket closing the one at `open`, or -1. Quoted strings are skipped. */
function matchClose(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "'" || c === '"') {
      i = skipQuote(s, i) - 1;
    } else if (OPEN[c]) depth++;
    else if (CLOSE.has(c)) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Where the statement starting at `from` ends: a `;` at its own depth, or its block's close. */
function statementEnd(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "'" || c === '"') i = skipQuote(s, i) - 1;
    else if (OPEN[c]) depth++;
    else if (CLOSE.has(c)) {
      if (depth === 0) return i;
      depth--;
    } else if (c === ";" && depth === 0) return i;
  }
  return s.length;
}

/** Splits `s` at top-level occurrences of any character in `seps`. */
function splitTop(s: string, seps: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "'" || c === '"') i = skipQuote(s, i) - 1;
    else if (OPEN[c]) depth++;
    else if (CLOSE.has(c)) depth--;
    else if (depth === 0 && seps.includes(c)) {
      parts.push(s.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(s.slice(from));
  return parts;
}

/** Words that may open a statement with `word (` but are not calls. */
const NOT_CALLS = new Set(["function", "typeof", "delete", "yield", "catch", "super"]);
/** A body that throws, rejects or branches does work, whatever else it calls. */
const BRANCHES = /\b(?:throw|if|for|while|do|switch)\b|\breject\s*\(/;
const LEAD = /^(?:(?:return|void|await)\s+)+/;

/** Whether a statement is a top-level call of a plain name other than `reject`: `r(…)`, `r?.(…)`. */
function isPlainCall(stmt: string): boolean {
  const m = new RegExp(`^(${ID})\\s*(?:\\?\\.\\s*)?\\(`).exec(stmt.trim().replace(LEAD, ""));
  return m !== null && m[1] !== "reject" && !NOT_CALLS.has(m[1] as string);
}

/** A function literal's body (block contents or expression), or null if `a` is not one. */
function fnBody(a: string): string | null {
  const fn = FN_START.exec(a);
  if (!fn) return null;
  if (/\bfunction\b/.test(fn[0])) {
    const open = a.indexOf("{", fn[0].length);
    return open < 0 ? "" : a.slice(open + 1, matchClose(a, open));
  }
  const body = a.slice(fn[0].length).trim();
  return body.startsWith("{") ? body.slice(1, matchClose(body, 0)) : body;
}

const statements = (body: string) => splitTop(body, ";\n").filter((st) => st.trim() !== "");

/**
 * Whether a timer's first argument (source text, string contents masked) is a callback that
 * does work. A plain `reject` does. A function literal does unless one of its top-level
 * statements is a call of a plain name (a resolver, whatever its arguments or neighbours) and
 * the body neither throws, rejects nor branches. An empty body does no work.
 */
function doesWork(arg: string): boolean {
  const a = arg.trim();
  if (a === "reject") return true;
  const body = fnBody(a);
  if (body === null) return false; // a resolver, `r.bind(…)`, a number (timers/promises): a sleep
  const parts = statements(body);
  if (parts.length === 0) return false;
  if (BRANCHES.test(body)) return true;
  return !parts.some(isPlainCall);
}

/** Whether a timer's callback only rejects: `reject`, or a body of `reject(…)` calls alone. */
function onlyRejects(arg: string): boolean {
  const a = arg.trim();
  if (a === "reject") return true;
  const parts = statements(fnBody(a) ?? "");
  return parts.length > 0 && parts.every((st) => /^reject\s*\(/.test(st.trim().replace(LEAD, "")));
}

/** Whether `arg` (a `.catch(…)` argument) is a handler that does nothing. */
function swallows(arg: string): boolean {
  const body = fnBody(arg.trim());
  return body !== null && /^(?:|undefined|null|void 0|\{\s*\})$/.test(body.trim());
}

/**
 * Whether the rejection of the promise whose executor holds the timer at `p` is swallowed:
 * the `new Promise(…)` is followed by `.catch(() => {})`, or is assigned to a name that later
 * gets one. A timer that rejects into a swallowed promise is only a wait.
 */
function swallowedAt(m: string, p: number): boolean {
  let open = -1;
  let close = -1;
  for (const np of m.slice(0, p).matchAll(/\bnew\s+Promise\s*\(/g)) {
    const o = (np.index ?? 0) + np[0].length - 1;
    const c = matchClose(m, o);
    if (c > p) [open, close] = [np.index ?? 0, c];
  }
  if (close < 0) return false;
  const caught = (from: number, re: RegExp) => {
    const c = re.exec(m.slice(from));
    if (!c) return false;
    const o = from + (c.index ?? 0) + c[0].length - 1;
    const end = matchClose(m, o);
    return end > 0 && swallows(m.slice(o + 1, end));
  };
  if (caught(close + 1, /^[\s)\]]*\.\s*catch\s*\(/)) return true;
  const named = new RegExp(`\\b(?:const|let|var)\\s+(${ID})\\s*(?::[^=;]*)?=\\s*$`).exec(
    m.slice(0, open),
  );
  return (
    named !== null &&
    caught(close + 1, new RegExp(`(?<![\\w$.])${named[1]}\\s*\\.\\s*catch\\s*\\(`))
  );
}

/** A function declaration: its name and the span of its whole text. */
type Decl = { name: string; start: number; end: number };

function declarations(m: string): Decl[] {
  const out: Decl[] = [];
  const fnDecl = new RegExp(`\\bfunction\\s*\\*?\\s*(${ID})\\s*\\(`, "g");
  for (const d of m.matchAll(fnDecl)) {
    const params = (d.index ?? 0) + d[0].length - 1;
    const close = matchClose(m, params);
    const open = close < 0 ? -1 : m.indexOf("{", close);
    const end = open < 0 ? -1 : matchClose(m, open);
    if (end > 0) out.push({ name: d[1] as string, start: d.index ?? 0, end });
  }
  const varDecl = new RegExp(`\\b(?:const|let|var)\\s+(${ID})\\s*(?::[^;]*?)?=(?![=>])`, "g");
  for (const d of m.matchAll(varDecl)) {
    const at = (d.index ?? 0) + d[0].length;
    const fn = FN_START.exec(m.slice(at));
    if (!fn) continue;
    let end: number;
    if (/\bfunction\b/.test(fn[0])) {
      const open = m.indexOf("{", at + fn[0].length);
      end = open < 0 ? -1 : matchClose(m, open);
    } else {
      const bodyAt = at + fn[0].length + (/^\s*/.exec(m.slice(at + fn[0].length))?.[0].length ?? 0);
      end = m[bodyAt] === "{" ? matchClose(m, bodyAt) : statementEnd(m, bodyAt);
    }
    if (end > 0) out.push({ name: d[1] as string, start: d.index ?? 0, end });
  }
  return out;
}

function innermost(decls: Decl[], p: number): Decl | undefined {
  let best: Decl | undefined;
  for (const d of decls) {
    if (d.start <= p && p <= d.end && (!best || d.start > best.start)) best = d;
  }
  return best;
}

/** Does `cond` read state: a call or an await, other than the clock? */
const readsState = (cond: string) => {
  const c = cond.replace(CLOCK, "0");
  return /\bawait\b/.test(c) || new RegExp(`(?:${ID}|\\))\\s*\\(`).test(c);
};

/** The innermost loop around `p` in `m`, with its condition and body text. */
function loopAround(m: string, p: number): { cond: string; body: string } | undefined {
  let best: { start: number; cond: string; body: string; bodyStart: number } | undefined;
  for (const l of m.matchAll(/\b(for|while|do)\b\s*(\(|\{)/g)) {
    const kw = l[1] as string;
    const start = l.index ?? 0;
    const brk = start + l[0].length - 1;
    let cond = "";
    let bodyStart: number;
    if (kw === "do") {
      if (l[2] !== "{") continue;
      bodyStart = brk;
    } else {
      if (l[2] !== "(") continue;
      const close = matchClose(m, brk);
      if (close < 0) continue;
      const header = m.slice(brk + 1, close);
      cond = kw === "for" ? (splitTop(header, ";")[1] ?? header) : header;
      bodyStart = close + 1 + (/^\s*/.exec(m.slice(close + 1))?.[0].length ?? 0);
      if (m[bodyStart] === ";") continue; // a do-while's tail
    }
    const bodyEnd = m[bodyStart] === "{" ? matchClose(m, bodyStart) : statementEnd(m, bodyStart);
    if (bodyEnd < 0 || p < bodyStart || p > bodyEnd) continue;
    if (kw === "do") {
      const tail = /^\s*while\s*\(/.exec(m.slice(bodyEnd + 1));
      if (tail) {
        const o = bodyEnd + 1 + tail[0].length - 1;
        cond = m.slice(o + 1, matchClose(m, o));
      }
    }
    if (!best || start > best.start)
      best = { start, cond, body: m.slice(bodyStart, bodyEnd + 1), bodyStart };
  }
  return best && { cond: best.cond, body: best.body };
}

/** Why a marked timer (call spanning [from, to] in `m`) is not a polling interval, or null. */
function notAPoll(m: string, from: number, to: number): string | null {
  const loop = loopAround(m, from);
  if (!loop) return "not in a loop";
  if (readsState(loop.cond)) return null;
  // the body, without the marked timer itself
  const bodyStart = m.indexOf(loop.body);
  const body =
    m.slice(bodyStart, from) +
    " ".repeat(to - from + 1) +
    m.slice(to + 1, bodyStart + loop.body.length);
  const assignedFromState = new Set<string>();
  for (const a of body.matchAll(new RegExp(`\\b(${ID})\\s*(?::[^=;]*)?=(?![=>])([^;]*)`, "g"))) {
    if (readsState(a[2] ?? "")) assignedFromState.add(a[1] as string);
  }
  for (const f of body.matchAll(/\bif\s*\(/g)) {
    const open = (f.index ?? 0) + f[0].length - 1;
    const close = matchClose(body, open);
    if (close < 0) continue;
    const cond = body.slice(open + 1, close);
    const rest = body.slice(close + 1).trimStart();
    const then = rest.startsWith("{")
      ? rest.slice(0, matchClose(rest, 0) + 1)
      : rest.slice(0, statementEnd(rest, 0));
    if (!/\b(?:return|break|throw)\b/.test(then)) continue;
    const names = cond.replace(CLOCK, "0").match(new RegExp(ID, "g")) ?? [];
    if (readsState(cond) || names.some((n) => assignedFromState.has(n))) return null;
  }
  return "in a loop that does not exit on polled state";
}

type Imports = {
  /** local name -> [resolved file, imported name] */
  named: Map<string, [string, string]>;
  /** files imported in any way (their helpers' methods count: `app.nap()`) */
  files: Set<string>;
};

function resolveImport(from: string, spec: string, known: Set<string>): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const parts = from.split("/").slice(0, -1);
  for (const seg of spec.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  const base = parts.join("/").replace(/\.(?:js|ts)$/, "");
  return [`${base}.ts`, `${base}/index.ts`].find((f) => known.has(f));
}

function importsOf(file: string, stripped: string, known: Set<string>): Imports {
  const named = new Map<string, [string, string]>();
  const files = new Set<string>();
  const re = /\bimport\s+(?:type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/g;
  for (const m of stripped.matchAll(re)) {
    const target = resolveImport(file, m[2] as string, known);
    if (!target) continue;
    files.add(target);
    const braces = /\{([^}]*)\}/.exec(m[1] as string);
    for (const part of braces?.[1]?.split(",") ?? []) {
      const p = part.trim().replace(/^type\s+/, "");
      const r = new RegExp(`^(${ID})(?:\\s+as\\s+(${ID}))?$`).exec(p);
      if (r) named.set(r[2] ?? (r[1] as string), [target, r[1] as string]);
    }
  }
  return { named, files };
}

function lineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return starts;
}

function lineAt(starts: number[], p: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= p) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function scanFile(source: string, bare: Set<string>, methods: Set<string>): FileScan {
  const stripped = stripComments(source);
  const m = blank(source, true);
  const starts = lineStarts(source);
  const rawLines = source.split("\n");
  const strippedLines = stripped.split("\n");
  const lineOf = (p: number) => lineAt(starts, p);
  const textOf = (line: number) => (strippedLines[line - 1] ?? "").trim();
  // a trailing `// wait-loop` comment on a line with code (not a mention in a doc comment or string)
  const isMarked = (line: number) => {
    const raw = rawLines[line - 1] ?? "";
    const code = strippedLines[line - 1] ?? "";
    const at = raw.lastIndexOf(WAIT_LOOP);
    return at >= 0 && code.slice(at).trim() === "" && code.slice(0, at).trim() !== "";
  };

  const sleepsAt: number[] = [];
  const loops: Found[] = [];
  const badMarkers: Found[] = [];
  const usedMarks = new Set<number>();

  const timer = (p: number, open: number) => {
    // string contents masked, unless the timer itself sits in a quoted string (in-page code)
    const text = m[open] === "(" ? m : stripped;
    const close = matchClose(text, open);
    const first = splitTop(close < 0 ? "" : text.slice(open + 1, close), ",")[0] ?? "";
    if (doesWork(first) && !(onlyRejects(first) && swallowedAt(m, p))) return;
    const lines = [lineOf(p), lineOf(close < 0 ? p : close)];
    const mark = lines.find(isMarked);
    if (mark !== undefined) {
      usedMarks.add(mark);
      const why = notAPoll(m, p, close < 0 ? p : close);
      if (why === null) {
        loops.push({ line: lineOf(p), text: textOf(lineOf(p)) });
        return;
      }
      badMarkers.push({ line: mark, text: `// wait-loop on a sleep ${why}` });
    }
    sleepsAt.push(p);
  };
  for (const t of stripped.matchAll(TIMER)) timer(t.index ?? 0, (t.index ?? 0) + t[0].length - 1);
  for (const t of stripped.matchAll(SCHEDULER_WAIT)) {
    const p = t.index ?? 0;
    const mark = isMarked(lineOf(p)) ? lineOf(p) : undefined;
    if (mark !== undefined) {
      usedMarks.add(mark);
      badMarkers.push({
        line: mark,
        text: "// wait-loop on scheduler.wait (poll with setTimeout)",
      });
    }
    sleepsAt.push(p);
  }
  // the timers modules: the reference is a sleep, and renamed timer imports are helpers
  const names = new Set([...BUILTIN_NAMES, ...bare]);
  for (const t of stripped.matchAll(TIMERS_MODULE)) {
    sleepsAt.push(t.index ?? 0);
    const stmtStart = Math.max(
      stripped.lastIndexOf(";", t.index),
      stripped.lastIndexOf("\n\n", t.index),
      0,
    );
    const stmt = stripped.slice(stmtStart, t.index);
    for (const r of stmt.matchAll(
      new RegExp(`\\b(?:setTimeout|setInterval)\\s+as\\s+(${ID})`, "g"),
    ))
      names.add(r[1] as string);
  }

  const timerSleeps = [...sleepsAt];
  const decls = declarations(m);
  const helpers = new Set<string>();
  let calls: number[] = [];
  // to a fixpoint: a helper's call inside another declaration makes that one a helper too
  for (;;) {
    const all = [...names, ...helpers];
    calls = [];
    const declStarts = new Set(decls.map((d) => d.start));
    const bareCall = new RegExp(`(?<![\\w$.])(?:${all.join("|")})\\s*\\(`, "g");
    for (const c of stripped.matchAll(bareCall)) {
      const at = c.index ?? 0;
      if (/\bfunction\s*\*?\s*$/.test(stripped.slice(Math.max(0, at - 20), at))) continue;
      if (declStarts.has(at)) continue;
      calls.push(at);
    }
    if (methods.size > 0) {
      const memberCall = new RegExp(`(?<=\\.\\s*)(?:${[...methods].join("|")})\\s*\\(`, "g");
      for (const c of stripped.matchAll(memberCall)) calls.push(c.index ?? 0);
    }
    const before = helpers.size;
    for (const p of [...timerSleeps, ...calls]) {
      const d = innermost(decls, p);
      if (d) helpers.add(d.name);
    }
    if (helpers.size === before) break;
  }

  const sleeps = [...timerSleeps, ...calls]
    .sort((a, b) => a - b)
    .map((p) => ({ line: lineOf(p), text: textOf(lineOf(p)) }));
  rawLines.forEach((_, i) => {
    if (isMarked(i + 1) && !usedMarks.has(i + 1))
      badMarkers.push({ line: i + 1, text: "// wait-loop marks no sleep" });
  });
  badMarkers.sort((a, b) => a.line - b.line);
  return { sleeps, loops, badMarkers, helpers };
}

/**
 * Scans a set of files together (keyed by repo-relative path with `/`), so a sleep helper
 * imported from another of them counts at its calls.
 */
export function scanTree(files: Record<string, string>): Record<string, FileScan> {
  const known = new Set(Object.keys(files));
  const imports = Object.fromEntries(
    Object.entries(files).map(([f, s]) => [f, importsOf(f, stripComments(s), known)]),
  );
  let helpers = new Map<string, Set<string>>();
  let result: Record<string, FileScan> = {};
  for (let round = 0; round <= known.size; round++) {
    result = {};
    const next = new Map<string, Set<string>>();
    for (const [f, s] of Object.entries(files)) {
      const im = imports[f] as Imports;
      const bare = new Set<string>();
      for (const [local, [from, name]] of im.named)
        if (helpers.get(from)?.has(name)) bare.add(local);
      const methods = new Set<string>();
      for (const from of im.files) for (const h of helpers.get(from) ?? []) methods.add(h);
      const scan = scanFile(s, bare, methods);
      result[f] = scan;
      next.set(f, scan.helpers);
    }
    const same = [...next].every(([f, h]) => h.size === (helpers.get(f)?.size ?? 0));
    helpers = next;
    if (same) break;
  }
  return result;
}

/** The 1-based line numbers of every sleep in `source` alone (a line with two is listed twice). */
export function findSleeps(source: string): number[] {
  return (scanTree({ "file.ts": source })["file.ts"] as FileScan).sleeps.map((s) => s.line);
}

/** Matches found items to listed lines (as a multiset): what is unlisted, and what is stale. */
function compare(found: Found[], listed: string[]): { unlisted: Found[]; stale: string[] } {
  const left = [...listed];
  const unlisted: Found[] = [];
  for (const f of found) {
    const i = left.indexOf(f.text);
    if (i >= 0) left.splice(i, 1);
    else unlisted.push(f);
  }
  return { unlisted, stale: left };
}

/**
 * Compares each file's sleeps and verified polls with the lists, line by line (the trimmed code
 * of the line, comments removed). `over`: a sleep or poll not listed; `stale`: a listed line the
 * file no longer has (the lists only shrink); `noReason`: an entry without a reason;
 * `badMarkers`: a `// wait-loop` that is not on a timer in a polling loop.
 */
export function checkSleeps(
  files: Record<string, string>,
  optOuts: Record<string, SleepOptOut>,
  waitLoops: Record<string, SleepOptOut>,
): { over: string[]; stale: string[]; noReason: string[]; badMarkers: string[] } {
  const scans = scanTree(files);
  const over: string[] = [];
  const stale: string[] = [];
  const badMarkers: string[] = [];
  const empty: FileScan = { sleeps: [], loops: [], badMarkers: [], helpers: new Set() };
  const all = new Set([...Object.keys(files), ...Object.keys(optOuts), ...Object.keys(waitLoops)]);
  for (const file of all) {
    const scan = scans[file] ?? empty;
    for (const [kind, found, list] of [
      ["sleep", scan.sleeps, optOuts[file]],
      ["wait-loop", scan.loops, waitLoops[file]],
    ] as const) {
      const r = compare(found, list?.lines ?? []);
      for (const u of r.unlisted) over.push(`${file}:${u.line}: ${kind} not listed: ${u.text}`);
      for (const s of r.stale) stale.push(`${file}: lists a ${kind} it no longer has: ${s}`);
    }
    for (const b of scan.badMarkers) badMarkers.push(`${file}:${b.line}: ${b.text}`);
  }
  const noReason = [
    ...Object.entries(optOuts)
      .filter(([, o]) => !o.reason.trim())
      .map(([f]) => f),
    ...Object.entries(waitLoops)
      .filter(([, o]) => !o.reason.trim())
      .map(([f]) => `${f} (wait-loop)`),
  ];
  return { over, stale, noReason, badMarkers };
}

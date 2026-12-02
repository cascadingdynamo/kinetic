/**
 * Finds sleeps in test sources, for the no-sleep guard (no-test-sleeps.test.ts).
 *
 * A sleep is a wait for time rather than for an effect. What counts, after comments are removed
 * (string and template contents are kept, so in-page code sent to `ui()` is checked too):
 * - `setTimeout(r, …)`: a timer whose callback is a bare name (a promise's resolver);
 * - `setTimeout(() => r(), …)`: a timer whose callback only calls a name with no arguments;
 * - a call to `sleep(…)` or `delay(…)`, and to any helper declared on a line with one of the
 *   timers above (`const wait = (ms) => new Promise((r) => setTimeout(r, ms))`), whatever its name.
 *   The declaration counts too (it is a timer line), each call once more.
 *
 * Not sleeps: a timer that does work (`setTimeout(() => child.kill(), 8000)`, a deadline that
 * rejects), fake timers (`vi.advanceTimersByTime`), and a polling interval inside a condition
 * loop, when its line carries the marker comment `// wait-loop`.
 */

export type SleepOptOut = { count: number; reason: string };

const WAIT_LOOP = "// wait-loop";
const BUILTIN_NAMES = ["sleep", "delay"];
/** A timer whose callback is a bare name, or a no-argument call of a bare name. */
const TIMER =
  /\bsetTimeout\(\s*(?:[A-Za-z_$][\w$]*\s*,|\(\s*\)\s*=>\s*[A-Za-z_$][\w$]*\(\s*\)\s*,)/g;
const DECLARED = /(?:\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=|\bfunction\s+([A-Za-z_$][\w$]*))/;

/** Characters after which a `/` starts a regex literal (not a division). */
const BEFORE_REGEX = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const REGEX_KEYWORDS = /\b(?:return|typeof|case|do|else|in|of|void|await|yield)$/;

/**
 * Blanks out comments (keeping every newline, so line numbers stay), leaving code, strings,
 * template literals (with nested `${…}` code) and regex literals as they are.
 */
export function stripComments(src: string): string {
  let out = "";
  // Stack of what we are inside: "code" (with brace depth for a template's ${…}) or "tpl".
  const stack: { kind: "code" | "tpl"; depth: number }[] = [{ kind: "code", depth: 0 }];
  let i = 0;
  const top = () => stack[stack.length - 1] as { kind: "code" | "tpl"; depth: number };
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
    // code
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
      out += src.slice(i, j + 1);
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
      out += src.slice(i, j + 1);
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

/** The 1-based line numbers of every sleep in `source` (a line with two is listed twice). */
export function findSleeps(source: string): number[] {
  const raw = source.split("\n");
  const lines = stripComments(source).split("\n");
  const names = new Set(BUILTIN_NAMES);
  const timerLines = new Map<number, number>();
  lines.forEach((line, i) => {
    if (raw[i]?.includes(WAIT_LOOP)) return;
    const n = line.match(TIMER)?.length ?? 0;
    if (n === 0) return;
    timerLines.set(i, n);
    const d = line.match(DECLARED);
    const name = d?.[1] ?? d?.[2];
    if (name) names.add(name);
  });
  const call = new RegExp(`(?<![\\w$.])(?:${[...names].join("|")})\\s*\\(`, "g");
  const found: number[] = [];
  lines.forEach((line, i) => {
    if (raw[i]?.includes(WAIT_LOOP)) return;
    let n = timerLines.get(i) ?? 0;
    // a call to a sleep helper (not its own declaration: `function pause(` is not a call)
    const calls = [...line.matchAll(call)].filter(
      (m) => !/\bfunction\s+$/.test(line.slice(0, m.index)),
    ).length;
    n += calls;
    for (let k = 0; k < n; k++) found.push(i + 1);
  });
  return found;
}

/**
 * Compares each file's sleeps with its opt-out: `over` has files with more than allowed,
 * `stale` opt-outs that allow more than the file has (the list only shrinks), `noReason`
 * opt-outs without a reason.
 */
export function checkSleeps(
  files: Record<string, string>,
  optOuts: Record<string, SleepOptOut>,
): { over: string[]; stale: string[]; noReason: string[] } {
  const over: string[] = [];
  const stale: string[] = [];
  const counts = new Map<string, number>();
  for (const [file, src] of Object.entries(files)) {
    const lines = findSleeps(src);
    counts.set(file, lines.length);
    const allowed = optOuts[file]?.count ?? 0;
    if (lines.length > allowed) {
      const s = lines.length === 1 ? "" : "s";
      over.push(
        `${file}: ${lines.length} sleep${s} (line${s} ${lines.join(", ")}), ${allowed} allowed`,
      );
    }
  }
  for (const [file, o] of Object.entries(optOuts)) {
    const has = counts.get(file) ?? 0;
    if (o.count > has) stale.push(`${file}: lists ${o.count}, has ${has} (lower the count)`);
  }
  const noReason = Object.entries(optOuts)
    .filter(([, o]) => !o.reason.trim())
    .map(([f]) => f);
  return { over, stale, noReason };
}

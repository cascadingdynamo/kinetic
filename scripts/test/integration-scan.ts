/** Integration regressions from #335. Use the same masking and balanced brackets as
 * the other test scans. Findings name the first line of a registration or promise. */
import { maskAllStrings, maskStrings, matchClose, stripComments } from "./sleep-scan.js";
import type { DefaultWait } from "./wait-bounds.js";

const lineOf = (s: string, at: number) => s.slice(0, at).split("\n").length;

/** Static titles on it/test, including modifiers and curried skipIf/runIf/each.
 * Computed names (loop variables, interpolated templates) need runtime values. */
export function duplicateTests(source: string): DefaultWait[] {
  const code = maskAllStrings(source);
  const seen = new Map<string, number>();
  const found: DefaultWait[] = [];
  for (const m of code.matchAll(/(?<![\w$.])(?:it|test)\b(?:\s*\.\s*\w+)*\s*\(/g)) {
    let open = m.index + m[0].length - 1;
    if (/\.\s*(?:skipIf|runIf|each|for)\s*\($/.test(m[0])) {
      const end = matchClose(code, open);
      const next = /^\s*\(/.exec(code.slice(end + 1));
      if (!next) continue;
      open = end + next[0].length;
    }
    const title = /^\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1\s*,/.exec(source.slice(open + 1));
    if (!title || (title[1] === "`" && /\$\{/.test(title[2] ?? ""))) continue;
    const name = title[2] as string;
    const line = lineOf(source, m.index);
    const first = seen.get(name);
    if (first) found.push({ line, problem: `duplicate test (first at line ${first}): ${name}` });
    else seen.set(name, line);
  }
  return found;
}

/** Look inside the JS the harness sends to a page. A Promise that requeues a
 * named frame callback must give up. Plain frame barriers just schedule the
 * resolver; observers sampled by a separate harness wait don't block ui(). */
export function unboundedFrames(source: string): DefaultWait[] {
  if (!source.includes("requestAnimationFrame")) return [];
  const code = stripComments(source);
  const found: DefaultWait[] = [];
  for (const m of code.matchAll(/\bnew\s+Promise\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const end = matchClose(code, open);
    if (end < 0) continue;
    const body = maskStrings(code.slice(open + 1, end));
    const resolver = /^\s*\(?\s*(\w+)/.exec(body)?.[1];
    // Both requestAnimationFrame(poll) and requestAnimationFrame(() => poll()).
    const frames = body.matchAll(
      /\brequestAnimationFrame\s*\(\s*(?:(?:\([^)]*\)|\w+)\s*=>\s*(?:\{\s*(?:return\s+)?)?)?([\w$]+)\s*[()]/g,
    );
    if (![...frames].some((f) => f[1] !== resolver && f[1] !== "requestAnimationFrame")) continue;
    // Time compared to a deadline, elapsed time compared to a harness bound,
    // or an explicit frame counter that advances toward its limit.
    if (
      /\b(?:performance|Date)\.now\(\)\s*(?:-\s*\w+\s*)?[<>]/.test(body) ||
      /[<>]=?\s*\$\{\w+_WAIT_MS\}/.test(body) ||
      /(?:\+\+|--)\s*\w+\s*[<>]/.test(body) ||
      /\b(\w+)(?:\+\+|--)\s*;\s*if\s*\(\s*\1\s*[<>]/.test(body)
    )
      continue;
    found.push({
      line: lineOf(source, m.index),
      problem: "page frame poll has no deadline or frame limit",
    });
  }
  return found;
}

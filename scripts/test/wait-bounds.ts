/**
 * Finds vitest polls in integration tests that run on vitest's own 1 s default, for the guard in
 * no-default-waits.test.ts (issue #26).
 *
 * `vi.waitFor`, `vi.waitUntil` and `expect.poll` give up after 1000 ms unless told otherwise. On
 * a loaded machine an Electron page can take longer than that to answer one eval, so such a wait
 * fails with the load, not with the app. Every one of them must pass `{ timeout: NAME }` (or, for
 * `vi.waitFor`, a bare `NAME`), where NAME is one of the harness's named wait bounds (the `*_WAIT_MS` constants exported by
 * app-harness.ts, each documented with why it is that long). A number written at the call is not
 * accepted: it says how long, not why. Or use the harness's own waits (`app.waitFor`,
 * `app.expectChange`, `app.settle`), which are bounded by those same constants.
 *
 * A poll reached another way is refused too, since its bound can't be followed: destructured
 * (`const { waitFor } = vi`), through an alias (`import { vi as v }`) or a computed name
 * (`vi['waitFor']`); so are options with a spread or a second `timeout`, which may undo the bound.
 *
 * The scan reads the source with comments removed and string contents masked, so a call split
 * over lines counts like a one-line one; a finding is reported at the line of the call.
 */
import { maskStrings, matchClose, splitTop } from "./sleep-scan.js";

/** One poll without a named bound: its 1-based line and what is wrong with it. */
export type DefaultWait = { line: number; problem: string };

const POLL = /\b(vi\s*\.\s*(?:waitFor|waitUntil)|expect\s*\.\s*poll)\b/g;
const DESTRUCTURE = /\{([^{}]*)\}\s*=\s*(vi|expect)\b/g;
const ALIAS = /\bvi\s+as\s+([\w$]+)/g;
const BRACKET = /\b(vi|expect)\s*\[/g;

/** The names `export const NAME_WAIT_MS =` in the harness source: the bounds a poll may use. */
export function waitBounds(harnessSource: string): Set<string> {
  return new Set(
    [...harnessSource.matchAll(/export const (\w+_WAIT_MS)\s*=/g)].map((m) => m[1] ?? ""),
  );
}

/** Every vitest poll in `source` that is not bounded by one of `bounds`. */
export function findDefaultWaits(source: string, bounds: Set<string>): DefaultWait[] {
  const s = maskStrings(source);
  const lineOf = (i: number) => s.slice(0, i).split("\n").length;
  const out: DefaultWait[] = [];
  // other ways to reach a poll, under a name or spelling the scan below does not follow
  for (const m of s.matchAll(DESTRUCTURE)) {
    if (/\b(?:waitFor|waitUntil|poll)\b/.test(m[1] ?? ""))
      out.push({
        line: lineOf(m.index ?? 0),
        problem: `a poll destructured from ${m[2]} (its bound can't be checked)`,
      });
  }
  for (const m of s.matchAll(ALIAS))
    out.push({
      line: lineOf(m.index ?? 0),
      problem: `vi imported as ${m[1]} (its polls can't be checked)`,
    });
  for (const m of s.matchAll(BRACKET))
    out.push({
      line: lineOf(m.index ?? 0),
      problem: `${m[1]}[...] (a poll reached by a computed name can't be checked)`,
    });
  for (const m of s.matchAll(POLL)) {
    const at = m.index ?? 0;
    const name = (m[1] ?? "").replace(/\s+/g, "");
    const rest = s.slice(at + m[0].length);
    const open = rest.search(/\S/);
    if (rest[open] !== "(") {
      out.push({
        line: lineOf(at),
        problem: `${name} passed on uncalled (its bound can't be checked)`,
      });
      continue;
    }
    const start = at + m[0].length + open;
    const close = matchClose(s, start);
    if (close < 0) {
      out.push({ line: lineOf(at), problem: `${name}( is never closed` });
      continue;
    }
    const args = splitTop(s.slice(start + 1, close), ",").filter((a) => a.trim() !== "");
    const opts = args[1]?.trim();
    if (!opts) {
      out.push({ line: lineOf(at), problem: `${name} on vitest's 1 s default timeout` });
      continue;
    }
    // vi.waitFor also takes the timeout itself as its second argument
    if (bounds.has(opts)) continue;
    if (!opts.startsWith("{") || matchClose(opts, 0) !== opts.length - 1) {
      out.push({
        line: lineOf(at),
        problem: `${name}'s options are not an object literal (its bound can't be checked)`,
      });
      continue;
    }
    const props = splitTop(opts.slice(1, -1), ",").map((p) => p.trim());
    if (props.some((p) => p.startsWith("..."))) {
      out.push({
        line: lineOf(at),
        problem: `${name}'s options spread another object (it may set the timeout)`,
      });
      continue;
    }
    if (props.filter((p) => /^timeout\b/.test(p)).length > 1) {
      out.push({ line: lineOf(at), problem: `${name}'s options name timeout twice` });
      continue;
    }
    const timeout = props.find((p) => /^timeout\b/.test(p));
    const value = timeout?.match(/^timeout\s*:\s*([\w$]+)$/)?.[1];
    if (!timeout) {
      out.push({ line: lineOf(at), problem: `${name} on vitest's 1 s default timeout` });
    } else if (!value || !bounds.has(value)) {
      out.push({
        line: lineOf(at),
        problem: `${name} timeout is not a named wait bound (${[...bounds].join(", ")}): ${timeout}`,
      });
    }
  }
  return out;
}

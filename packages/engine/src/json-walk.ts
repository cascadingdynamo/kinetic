/**
 * Walks over parsed JSON values, one module for every place that copies or measures one: they
 * never go through JSON text (#264) and never recurse, so a value nested however deep can't
 * overflow the stack (#263).
 */

import { pathText, type Sentence, say } from "./quote.js";

type Obj = Record<string, unknown>;

/** Sets an own member, even one named `__proto__`, as JSON.parse does. */
function put(o: Obj | unknown[], k: string | number, v: unknown): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

/**
 * A structural copy of a parsed JSON value: every array and object new, everything else as it
 * is. Unlike a copy through JSON text it keeps -0 (JSON writes it as 0) and an own `__proto__`
 * member (assignment would set the prototype instead), so the copy is the very value the file
 * held. Objects come out plain (Object's prototype); key order is kept. A loop, not recursion.
 */
export function copyJson<T>(v: T): T {
  if (typeof v !== "object" || v === null) return v;
  const root: Obj | unknown[] = Array.isArray(v) ? [] : {};
  const stack: [unknown, Obj | unknown[]][] = [[v, root]];
  while (stack.length > 0) {
    const [from, to] = stack.pop() as [unknown, Obj | unknown[]];
    const entries: [string | number, unknown][] = Array.isArray(from)
      ? from.map((x, i) => [i, x])
      : Object.entries(from as Obj);
    for (const [k, x] of entries) {
      if (typeof x !== "object" || x === null) {
        put(to, k, x);
        continue;
      }
      const made: Obj | unknown[] = Array.isArray(x) ? [] : {};
      put(to, k, made);
      stack.push([x, made]);
    }
  }
  return root as T;
}

/**
 * How deep user-supplied JSON may nest (#263). A walk that recurses once per level (a printer,
 * a canonical form, structured cloning across IPC, which fails between 2000 and 5000 levels)
 * would overflow the stack on a hand-written value nested thousands of levels deep. So every
 * place where such a value enters (a project file, an operation's payload, a settings file or
 * write, a batch file, a page message) refuses one deeper than this with a plain reason, and the
 * walks after it stay well inside the stack. No real project nests anywhere near this deep.
 */
export const MAX_JSON_DEPTH = 1000;

/**
 * How deep a value passed along may nest (an operation's payload, a batch, a value checked as
 * plain JSON): a few levels more than `MAX_JSON_DEPTH`, since a restore step wraps a value the
 * file held (`{ assets: [{ asset: … }] }`) and a batch wraps its payloads in a list.
 */
export const MAX_PAYLOAD_DEPTH = MAX_JSON_DEPTH + 16;

/**
 * The path to the first place in `v` nested deeper than `max` levels (object members and array
 * items each count one level; `v` itself is level 0), or null. Iterative, so it never overflows
 * however deep `v` goes, and it stops at the first place too deep. An object reached twice (a
 * shared one, in a value built in memory) is walked again only from a deeper level; one that
 * contains itself counts as too deep.
 */
export function tooDeepAt(v: unknown, max: number = MAX_JSON_DEPTH): (string | number)[] | null {
  interface Frame {
    v: unknown;
    depth: number;
    key: string | number;
    up: Frame | null;
  }
  const seen = new WeakMap<object, number>();
  const stack: Frame[] = [{ v, depth: 0, key: "", up: null }];
  while (stack.length > 0) {
    const f = stack.pop() as Frame;
    if (typeof f.v !== "object" || f.v === null) continue;
    if (f.depth >= max) {
      const path: (string | number)[] = [];
      for (let at: Frame | null = f; at?.up; at = at.up) path.push(at.key);
      return path.reverse();
    }
    const was = seen.get(f.v);
    if (was !== undefined && was <= f.depth) continue;
    seen.set(f.v, f.depth);
    if (Array.isArray(f.v)) {
      for (let i = f.v.length - 1; i >= 0; i--)
        stack.push({ v: f.v[i], depth: f.depth + 1, key: i, up: f });
    } else {
      for (const [k, x] of Object.entries(f.v))
        stack.push({ v: x, depth: f.depth + 1, key: k, up: f });
    }
  }
  return null;
}

/**
 * The plain reason `v` is refused for nesting too deep (`what` names it: "project.json", "The
 * value of acme.view.zoom"), with where, or null.
 */
export function tooDeepProblem(
  v: unknown,
  what: Sentence,
  max: number = MAX_JSON_DEPTH,
): Sentence | null {
  const at = tooDeepAt(v, max);
  if (at === null) return null;
  // the first few steps say where it starts; the rest would only repeat
  const where =
    at.length > 0 ? say` (at ${pathText(at.slice(0, 6))}${at.length > 6 ? ".…" : ""})` : "";
  return say`${what} is nested too deep (over ${max} levels)${where}`;
}

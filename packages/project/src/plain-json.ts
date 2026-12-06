import { MAX_PAYLOAD_DEPTH } from "@kinetic/engine";

/**
 * True when `v` comes back from JSON unchanged (`JSON.parse(JSON.stringify(v))` deep-equal): null,
 * booleans, strings, finite numbers other than -0 (JSON writes it as 0), arrays without holes, and
 * objects whose prototype is Object's (or null) with string keys only, all the way down, no
 * cycles, nested at most `MAX_PAYLOAD_DEPTH` levels (#263: deeper would overflow the walks after
 * it). Everything else is refused: undefined, NaN, Infinity, BigInt, functions, symbols, Date,
 * Map, class instances. Main checks every settings and state write with it (`checkPlainJson`),
 * and the page checks before it sends (`setValue`), so the two never disagree. It lives here so
 * the app and the project share one rule.
 */
export function isPlainJson(v: unknown): boolean {
  return plain(v, false);
}

/**
 * `isPlainJson`, but -0 counts (#264): what Kinetic can write to project.json and read back
 * exactly, since the text writer prints -0 as written. The project operations and the minimal
 * JSON edit check with it; settings and state (written as JSON, where -0 becomes 0) keep
 * `isPlainJson`.
 */
export function isWritableJson(v: unknown): boolean {
  return plain(v, true);
}

/**
 * The walk behind both: a loop, not recursion, so it never overflows however deep `v` goes. An
 * object found plain is remembered, so a shared one is checked once and a value built from
 * shared references takes linear time. `zero`: -0 counts.
 */
function plain(v: unknown, zero: boolean): boolean {
  /** Objects found plain. */
  const ok = new WeakSet<object>();
  /** The objects above the one being checked: met again, it is a cycle (JSON.stringify throws). */
  const above = new Set<object>();
  const stack: { v: unknown; depth: number; done?: true }[] = [{ v, depth: 0 }];
  while (stack.length > 0) {
    const f = stack.pop() as { v: unknown; depth: number; done?: true };
    const x = f.v;
    if (f.done) {
      // every member was plain (any other answer returned already)
      above.delete(x as object);
      ok.add(x as object);
      continue;
    }
    if (x === null || typeof x === "string" || typeof x === "boolean") continue;
    if (typeof x === "number") {
      if (!Number.isFinite(x) || (!zero && Object.is(x, -0))) return false;
      continue;
    }
    if (typeof x !== "object") return false;
    if (ok.has(x)) continue;
    if (above.has(x) || f.depth >= MAX_PAYLOAD_DEPTH) return false;
    if (Object.getOwnPropertySymbols(x).length > 0) return false;
    let members: unknown[];
    if (Array.isArray(x)) {
      if (Object.keys(x).length !== x.length) return false;
      for (let i = 0; i < x.length; i++) if (!(i in x)) return false;
      members = x;
    } else {
      const proto = Object.getPrototypeOf(x);
      if (proto !== Object.prototype && proto !== null) return false;
      members = Object.values(x);
    }
    above.add(x);
    stack.push({ v: x, depth: f.depth, done: true });
    for (let i = members.length - 1; i >= 0; i--) stack.push({ v: members[i], depth: f.depth + 1 });
  }
  return true;
}

/**
 * Whether `v` holds a number JSON can't write (NaN, Infinity: `1e400` in a file reads as
 * Infinity), anywhere inside. Members left undefined don't count (they are not written). An undo
 * holding one can't be written back however exactly it gives the document back. A loop, not
 * recursion.
 */
export function holdsUnwritableNumber(v: unknown): boolean {
  const stack: unknown[] = [v];
  const seen = new WeakSet<object>();
  while (stack.length > 0) {
    const x = stack.pop();
    if (typeof x === "number") {
      if (!Number.isFinite(x)) return true;
      continue;
    }
    if (typeof x !== "object" || x === null || seen.has(x)) continue;
    seen.add(x);
    for (const m of Object.values(x)) stack.push(m);
  }
  return false;
}

/**
 * True when `v` comes back from JSON unchanged (`JSON.parse(JSON.stringify(v))` deep-equal): null,
 * booleans, strings, finite numbers other than -0 (JSON writes it as 0), arrays without holes, and
 * objects whose prototype is Object's (or null) with string keys only, all the way down, no
 * cycles. Everything else is refused: undefined, NaN, Infinity, BigInt, functions, symbols, Date,
 * Map, class instances. Main checks every settings and state write with it (`checkPlainJson`),
 * and the page checks before it sends (`setValue`), so the two never disagree; `setProjectPref`
 * and the minimal JSON edit use it too. It lives here so the app and the project share one rule.
 */
export function isPlainJson(v: unknown): boolean {
  return plain(v, new Set(), new WeakSet(), false);
}

/**
 * `isPlainJson`, but -0 counts (#264): what Kinetic can write to project.json and read back
 * exactly, since the text writer prints -0 as written. The project operations and the minimal
 * JSON edit check with it; settings and state (written as JSON, where -0 becomes 0) keep
 * `isPlainJson`.
 */
export function isWritableJson(v: unknown): boolean {
  return plain(v, new Set(), new WeakSet(), true);
}

/**
 * `path` holds the objects above `v` (a cycle); `ok` the objects already found plain, so a shared
 * object is checked once and a value built from shared references takes linear time.
 */
function plain(v: unknown, path: Set<object>, ok: WeakSet<object>, zero: boolean): boolean {
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v) && (zero || !Object.is(v, -0));
  if (typeof v !== "object") return false;
  if (ok.has(v)) return true;
  // a cycle: JSON.stringify throws on it
  if (path.has(v)) return false;
  path.add(v);
  try {
    let good: boolean;
    if (Array.isArray(v)) {
      good = true;
      for (let i = 0; i < v.length && good; i++)
        if (!(i in v) || !plain(v[i], path, ok, zero)) good = false;
      good &&= Object.keys(v).length === v.length && Object.getOwnPropertySymbols(v).length === 0;
    } else {
      const proto = Object.getPrototypeOf(v);
      good =
        (proto === Object.prototype || proto === null) &&
        Object.getOwnPropertySymbols(v).length === 0 &&
        Object.values(v).every((x) => plain(x, path, ok, zero));
    }
    if (good) ok.add(v);
    return good;
  } finally {
    path.delete(v);
  }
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

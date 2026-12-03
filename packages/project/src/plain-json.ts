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
  return plain(v, new Set(), new WeakSet());
}

/**
 * `path` holds the objects above `v` (a cycle); `ok` the objects already found plain, so a shared
 * object is checked once and a value built from shared references takes linear time.
 */
function plain(v: unknown, path: Set<object>, ok: WeakSet<object>): boolean {
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v) && !Object.is(v, -0);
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
        if (!(i in v) || !plain(v[i], path, ok)) good = false;
      good &&= Object.keys(v).length === v.length && Object.getOwnPropertySymbols(v).length === 0;
    } else {
      const proto = Object.getPrototypeOf(v);
      good =
        (proto === Object.prototype || proto === null) &&
        Object.getOwnPropertySymbols(v).length === 0 &&
        Object.values(v).every((x) => plain(x, path, ok));
    }
    if (good) ok.add(v);
    return good;
  } finally {
    path.delete(v);
  }
}

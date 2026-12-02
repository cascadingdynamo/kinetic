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
  return plain(v, new Set());
}

function plain(v: unknown, path: Set<object>): boolean {
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v) && !Object.is(v, -0);
  if (typeof v !== "object") return false;
  // a cycle: JSON.stringify throws on it
  if (path.has(v)) return false;
  path.add(v);
  try {
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) if (!(i in v) || !plain(v[i], path)) return false;
      return Object.keys(v).length === v.length && Object.getOwnPropertySymbols(v).length === 0;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return false;
    if (Object.getOwnPropertySymbols(v).length > 0) return false;
    return Object.values(v).every((x) => plain(x, path));
  } finally {
    path.delete(v);
  }
}

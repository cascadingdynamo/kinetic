/**
 * Validation results kept for one `applyOperation` call (and a batch's calls): the forward check
 * and the undo check look at some of the same documents (the result of the change is the undo's
 * "before"), and documents are never changed in place, so a document is validated once per call.
 * The cache is dropped when the outermost call ends: a caller may change its objects after.
 */
let cache: WeakMap<object, Map<string, unknown>> | null = null;

/** Runs `run` with a cache for its checks (the outermost call makes it, nested ones share it). */
export function withCheckCache<T>(run: () => T): T {
  if (cache) return run();
  cache = new WeakMap();
  try {
    return run();
  } finally {
    cache = null;
  }
}

/** `compute()` for `doc` and `key`, once per call; without a cache, every time. */
export function cachedCheck<T>(doc: object, key: string, compute: () => T): T {
  if (!cache) return compute();
  let byKey = cache.get(doc);
  if (!byKey) {
    byKey = new Map();
    cache.set(doc, byKey);
  }
  if (byKey.has(key)) return byKey.get(key) as T;
  const v = compute();
  byKey.set(key, v);
  return v;
}

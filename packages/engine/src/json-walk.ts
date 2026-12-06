/**
 * Walks over parsed JSON values that never go through JSON text (#264), and never recurse, so a
 * value nested however deep can't overflow the stack.
 */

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

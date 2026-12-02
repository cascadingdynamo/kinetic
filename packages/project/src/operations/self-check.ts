/**
 * Equality of parsed JSON values, without recursion: a project.json may nest deeper than the
 * stack allows (`JSON.parse` takes it), and a check that overflows would refuse a good edit with
 * the wrong reason.
 */

type Obj = Record<string, unknown>;

function same(a: unknown, b: unknown, ordered: boolean): boolean {
  const stack: [unknown, unknown][] = [[a, b]];
  while (stack.length > 0) {
    const [x, y] = stack.pop() as [unknown, unknown];
    if (Object.is(x, y)) continue;
    if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false;
    if (Array.isArray(x) !== Array.isArray(y)) return false;
    const kx = Object.keys(x);
    const ky = Object.keys(y);
    if (kx.length !== ky.length) return false;
    for (let i = 0; i < kx.length; i++) {
      const k = kx[i] as string;
      if (ordered ? ky[i] !== k : !Object.hasOwn(y, k)) return false;
      stack.push([(x as Obj)[k], (y as Obj)[k]]);
    }
  }
  return true;
}

/** Same values; key order doesn't count. Used to find what an operation changed. */
export function sameJson(a: unknown, b: unknown): boolean {
  return same(a, b, false);
}

/**
 * Same values **and** the same key order in every object: the self-check after an edit, so a
 * member moved or put in the wrong place is caught, not only a wrong value.
 */
export function sameDocument(a: unknown, b: unknown): boolean {
  return same(a, b, true);
}

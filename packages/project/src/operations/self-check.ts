/**
 * Equality of parsed JSON values, without recursion: a project.json may nest deeper than the
 * stack allows (`JSON.parse` takes it), and a check that overflows would refuse a good edit with
 * the wrong reason.
 */

type Obj = Record<string, unknown>;

/**
 * Same values **and** the same key order in every object. The diff uses it to find what changed
 * (an object the file holds in another order counts as changed, so it is rewritten in the new
 * order), and the self-check after an edit uses it, so a member moved or put in the wrong place
 * is caught, not only a wrong value.
 */
export function sameDocument(a: unknown, b: unknown): boolean {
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
      if (ky[i] !== k) return false;
      stack.push([(x as Obj)[k], (y as Obj)[k]]);
    }
  }
  return true;
}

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
  return firstDifference(a, b) === null;
}

/**
 * The path to the first place where `a` and `b` differ (a value, a member missing on one side, or
 * a member in another place in its object, at that object), or null when they are the same, as
 * `sameDocument` judges. Without recursion.
 */
export function firstDifference(a: unknown, b: unknown): (string | number)[] | null {
  interface Frame {
    x: unknown;
    y: unknown;
    key: string | number;
    up: Frame | null;
  }
  const pathOf = (f: Frame): (string | number)[] => {
    const path: (string | number)[] = [];
    for (let at: Frame | null = f; at?.up; at = at.up) path.push(at.key);
    return path.reverse();
  };
  const stack: Frame[] = [{ x: a, y: b, key: "", up: null }];
  while (stack.length > 0) {
    const f = stack.pop() as Frame;
    const { x, y } = f;
    if (Object.is(x, y)) continue;
    if (typeof x !== "object" || typeof y !== "object" || x === null || y === null)
      return pathOf(f);
    if (Array.isArray(x) !== Array.isArray(y)) return pathOf(f);
    const kx = Object.keys(x);
    const ky = Object.keys(y);
    if (kx.length !== ky.length) return pathOf(f);
    // pushed last to first, so the first member is compared first
    for (let i = kx.length - 1; i >= 0; i--) {
      const k = kx[i] as string;
      if (ky[i] !== k) return pathOf(f);
      stack.push({ x: (x as Obj)[k], y: (y as Obj)[k], key: Array.isArray(x) ? i : k, up: f });
    }
  }
  return null;
}

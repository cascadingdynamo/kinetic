/**
 * `o` frozen all the way down, and returned. For tests whose code relies on its input never
 * being changed in place (the Timeline's `updateTimeline` reuses boxes by object identity; the
 * safe zones' core is pure): a change in place then throws in strict mode, where it would
 * otherwise go unseen.
 */
export function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

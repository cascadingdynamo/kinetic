/**
 * A value built from shared references (#78): `levels` of `width` copies of one shared child, as
 * IPC's structured clone delivers such a value (the sharing kept). A few hundred bytes over IPC;
 * width^levels leaves once written out. Each list counts the members read from it, so a test
 * proves a walk measured the value instead of expanding it by counting, not by timing: a walk
 * that expands it reads width^levels members, one that measures it a few per level.
 */
export function countedShared(levels: number, width = 2): { value: unknown; reads: () => number } {
  let reads = 0;
  let v: unknown = 0;
  for (let i = 0; i < levels; i++)
    v = new Proxy(Array(width).fill(v), {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
  return { value: v, reads: () => reads };
}

/** The levels a test uses: 2^25 leaves, so a walk that writes it out fails the count within a
    second; far more on demand. */
export const SHARED_LEVELS = process.env.KINETIC_FUZZ === "large" ? 60 : 25;

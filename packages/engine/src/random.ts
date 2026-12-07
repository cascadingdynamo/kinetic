/**
 * Deterministic [0,1) random: FNV-1a hash of `${clipSeed}:${seed}` seeds mulberry32. `clipSeed`
 * is the clip's `seed`, else its id (ADR 0014).
 */
export function seededRandom(clipSeed: string, seed: number): number {
  const s = `${clipSeed}:${seed}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const a = (h + 0x6d2b79f5) >>> 0;
  let t = Math.imul(a ^ (a >>> 15), a | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

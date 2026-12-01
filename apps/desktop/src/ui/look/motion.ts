/**
 * Motion in TS. CSS owns every duration and easing (tokens.css); TS only reads them here, so a
 * timer that waits for an animation always matches it, and reduced motion (tokens set to 0)
 * needs no second code path. This is the only place that asks about `prefers-reduced-motion`.
 */

/** The duration tokens of tokens.css. */
export type MotionToken = "--k-dur" | "--k-dur-fast" | "--k-dur-snap";

/** A CSS time in milliseconds: `"120ms"` is 120, `"0.2s"` is 200, `""` or `"0ms"` is 0. */
export function parseDuration(value: string): number {
  const m = /^\s*(-?\d*\.?\d+)\s*(ms|s)\s*$/i.exec(value);
  if (!m) return 0;
  return Math.round(Number(m[1]) * (m[2]?.toLowerCase() === "s" ? 1000 : 1));
}

/** A duration token in milliseconds; 0 under reduced motion because the tokens are 0 there. */
export function motionMs(token: MotionToken): number {
  return parseDuration(getComputedStyle(document.documentElement).getPropertyValue(token));
}

/** True when the user asked for reduced motion. */
export function reducedMotion(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

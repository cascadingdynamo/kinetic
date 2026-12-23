/**
 * Which samples of the mix are played, counted from where playback was anchored, at 1×: pure
 * numbers, in step with the frames of `nextFrame` (panels/preview/clock.ts).
 */
import { SOUND_RATE, sampleAtFrame } from "@kinetic/engine";

/** Playback from `frame` on, inside the frames `lo` to `hi` (both played). */
export interface Played {
  frame: number;
  lo: number;
  hi: number;
  loop: boolean;
  fps: number;
}

/** `length` samples of the mix from sample `start`. */
export interface Part {
  start: number;
  length: number;
}

/** How many samples are played before the end: the last frame's too. A loop has none. */
export const playedLength = (p: Played): number =>
  p.loop
    ? Number.POSITIVE_INFINITY
    : Math.max(0, sampleAtFrame(p.hi + 1, p.fps) - sampleAtFrame(p.frame, p.fps));

/**
 * What of the mix is played in `length` samples from position `from` (0: the anchor's frame; -1:
 * the sample of the mix before it). A loop's rounds are counted from the unwrapped frame, so they
 * never drift: one a sample longer than the loop holds its last sample (ADR 0020).
 */
export function partsAt(p: Played, from: number, length: number): Part[] {
  let at = sampleAtFrame(p.frame, p.fps) + from;
  if (!p.loop) return [{ start: at, length }];
  const n = p.hi - p.lo + 1;
  const begins = (round: number) => sampleAtFrame(p.lo + round * n, p.fps);
  const [first, last] = [begins(0), begins(1) - 1];
  let round = Math.max(0, Math.floor(((at * p.fps) / SOUND_RATE - p.lo) / n) - 1);
  while (begins(round + 1) <= at) round++;
  const parts: Part[] = [];
  for (let left = length; left > 0; round++) {
    const here = Math.min(left, begins(round + 1) - at);
    const start = first + at - begins(round);
    const own = Math.min(here, last + 1 - start);
    if (own > 0) parts.push({ start, length: own });
    if (own < here) parts.push({ start: last, length: 1 });
    at += here;
    left -= here;
  }
  return parts;
}

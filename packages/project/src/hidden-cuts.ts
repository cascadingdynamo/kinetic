/**
 * Cuts hidden inside one long clip (#497): frames where several of its values jump at once. A shot
 * in such a clip can't be moved, made longer or tried in a second version, so validation suggests
 * a clip per shot, in one line per clip. Never a warning: the video is fine as it is.
 *
 * A title's values jump too. What tells a cut: each of its values jumps once and not again for the
 * length of a shot, it moves in the shot before or after (a beat or a step only holds), and it
 * doesn't come back to the value it held before (a pulse does). That misses cuts between still shots and very
 * short ones: better than a false alarm.
 */
import { eachKeyframed } from "./keyframe-ids.js";
import type { VisualClip } from "./schema.js";

/** Shorter clips are left alone: there is little to take apart. */
const LONG_SECONDS = 10;
/** A shot lasts this long. Values that jump again sooner flash, glitch, step or follow a beat. */
const SHOT_SECONDS = 3;
/** How many values jump together at a cut. */
const SEVERAL = 3;
/** A jump is at least this part of all the value's keys span: less is a step of a slow change. */
const LARGE = 0.25;

interface Key {
  frame: number;
  value: unknown;
  easing?: string;
}
const isKey = (k: unknown): k is Key =>
  typeof k === "object" && k !== null && typeof (k as Key).frame === "number";

const same = (a: Key, b: Key) => JSON.stringify(a.value) === JSON.stringify(b.value);

/** The frames of the clip's content where one value is cut: it jumps after a `hold` key or between
    two keys a frame apart, as told above. `shot`: the frames a shot lasts at least. */
function cutsOf(keys: readonly Key[], shot: number): number[] {
  const numbers = keys.map((k) => k.value).filter((v) => typeof v === "number");
  const span = Math.max(...numbers) - Math.min(...numbers);
  /** From `keys[i - 1]` to `keys[i]`: the value holds, jumps at the second, or moves there. */
  const step = (i: number) => {
    const [a, b] = [keys[i - 1], keys[i]];
    if (!a || !b || same(a, b)) return "holds";
    return a.easing === "hold" || b.frame - a.frame === 1 ? "jumps" : "moves";
  };
  const jumps = keys.flatMap((_, i) => (step(i) === "jumps" ? [i] : []));
  return jumps.flatMap((i, n) => {
    const [a, b] = [keys[i - 1] as Key, keys[i] as Key];
    const frameOf = (jump: number | undefined, none: number) =>
      jump === undefined ? none : (keys[jump] as Key).frame;
    const alone =
      b.frame - frameOf(jumps[n - 1], -Infinity) >= shot &&
      frameOf(jumps[n + 1], Infinity) - b.frame >= shot;
    const large =
      typeof a.value !== "number" ||
      typeof b.value !== "number" ||
      Math.abs(b.value - a.value) >= span * LARGE;
    const moves = step(i - 1) === "moves" || step(i + 1) === "moves";
    // after a move, going back to its end is the next shot making the same one
    const comesBack =
      step(i - 1) === "holds" && keys.slice(i, jumps[n + 1]).some((k) => same(k, a));
    return alone && large && moves && !comesBack ? [b.frame] : [];
  });
}

/** The project's frames at which `clip` cuts, when it is long and does so more than once; else none. */
export function hiddenCuts(clip: VisualClip, fps: number): number[] {
  if (clip.duration < LONG_SECONDS * fps) return [];
  const shot = SHOT_SECONDS * fps;
  const counts = new Map<number, number>();
  eachKeyframed({ ...clip }, (keyframes) => {
    for (const frame of cutsOf(keyframes.filter(isKey), shot))
      counts.set(frame, (counts.get(frame) ?? 0) + 1);
  });
  const offset = clip.offset ?? 0;
  const cuts = [...counts]
    .filter(([f, count]) => count >= SEVERAL && f > offset && f < offset + clip.duration)
    .map(([f]) => clip.from + f - offset)
    .sort((a, b) => a - b);
  return cuts.length > 1 ? cuts : [];
}

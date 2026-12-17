/**
 * Cuts hidden inside one long clip (#497): frames where several of its values jump at once. A shot
 * in such a clip can't be moved, made longer or tried in a second version, so validation suggests
 * a clip per shot, in one line per clip. Never a warning: the video is fine as it is.
 */
import { eachKeyframed } from "./keyframe-ids.js";
import type { VisualClip } from "./schema.js";

/** Shorter clips are left alone: there is little to take apart. */
const LONG_SECONDS = 10;
/** A shot lasts this long. Values that jump again sooner are stepped animation, not cuts. */
const SHOT_SECONDS = 1;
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

/** The frames of the clip's content where one value jumps: after a `hold` key, or between two keys
    a frame apart. */
function jumpsOf(keys: readonly Key[]): number[] {
  const numbers = keys.map((k) => k.value).filter((v) => typeof v === "number");
  const span = Math.max(...numbers) - Math.min(...numbers);
  return keys.slice(1).flatMap((b, i) => {
    const a = keys[i] as Key;
    if (a.easing !== "hold" && b.frame - a.frame !== 1) return [];
    const large =
      typeof a.value === "number" && typeof b.value === "number"
        ? a.value !== b.value && Math.abs(b.value - a.value) >= span * LARGE
        : JSON.stringify(a.value) !== JSON.stringify(b.value);
    return large ? [b.frame] : [];
  });
}

/** The project's frames at which `clip` cuts, when it is long and does so more than once; else none. */
export function hiddenCuts(clip: VisualClip, fps: number): number[] {
  if (clip.duration < LONG_SECONDS * fps) return [];
  const jumping = new Map<number, number>();
  eachKeyframed({ ...clip }, (keyframes) => {
    for (const frame of jumpsOf(keyframes.filter(isKey)))
      jumping.set(frame, (jumping.get(frame) ?? 0) + 1);
  });
  const offset = clip.offset ?? 0;
  let last = offset;
  const cuts: number[] = [];
  for (const [frame, count] of [...jumping].sort((a, b) => a[0] - b[0])) {
    if (count < SEVERAL || frame <= offset || frame >= offset + clip.duration) continue;
    if (frame - last >= SHOT_SECONDS * fps) cuts.push(clip.from + frame - offset);
    last = frame;
  }
  return cuts.length > 1 ? cuts : [];
}

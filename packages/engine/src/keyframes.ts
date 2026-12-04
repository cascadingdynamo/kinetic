import { lerpColor } from "./color.js";
import { type Easing, ease } from "./easing.js";

/**
 * `easing` applies to the segment leaving this keyframe; default "linear". `id` names the keyframe
 * for edits and selection: required in a format v2 file (the project package checks it), optional
 * here so v1-shaped data still resolves.
 */
export interface Keyframe<T> {
  id?: string;
  frame: number;
  value: T;
  easing?: Easing;
}

export type Animatable<T> = T | { keyframes: Keyframe<T>[] };

export function isKeyframed<T>(v: Animatable<T>): v is { keyframes: Keyframe<T>[] } {
  return (
    typeof v === "object" &&
    v !== null &&
    "keyframes" in v &&
    Array.isArray((v as { keyframes: unknown }).keyframes)
  );
}

/**
 * Resolve an animatable at a frame. Assumes keyframes are validated (ascending,
 * unique frames). Before the first / after the last keyframe the edge value holds.
 * "int" rounds the interpolated number half up via Math.floor(x + 0.5)
 * (15.5 -> 16, -15.5 -> -15). "discrete" ignores easing and holds the previous value.
 */
export function resolveAnimatable<T>(
  v: Animatable<T>,
  frame: number,
  kind: "number" | "int" | "color" | "discrete",
): T {
  if (!isKeyframed(v)) return v;
  const kfs = v.keyframes;
  const first = kfs[0];
  const last = kfs[kfs.length - 1];
  if (!first || !last) throw new Error("resolveAnimatable: empty keyframes");
  if (frame <= first.frame) return first.value;
  if (frame >= last.frame) return last.value;

  let i = 0;
  while (i + 1 < kfs.length && (kfs[i + 1] as Keyframe<T>).frame <= frame) i++;
  const a = kfs[i] as Keyframe<T>;
  const b = kfs[i + 1] as Keyframe<T>;
  if (kind === "discrete") return a.value;

  const t = ease(a.easing ?? "linear", (frame - a.frame) / (b.frame - a.frame));
  if (kind === "color") return lerpColor(a.value as string, b.value as string, t) as T;
  const n = (a.value as number) + ((b.value as number) - (a.value as number)) * t;
  return (kind === "int" ? Math.floor(n + 0.5) : n) as T;
}

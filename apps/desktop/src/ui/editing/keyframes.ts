/**
 * How the page reads a clip's value and its keys (M3 Task 33), one place for every editor of
 * values: the Inspector's keyframe control, the Timeline's diamonds (Task 34) and the Preview's
 * handles (Task 35). Pure, over project.json's data as the store holds it (unvalidated: members
 * are read with care). Keys are in project frames, as the engine resolves them.
 */
import { type Easing, easingSchema, parseColor } from "@kinetic/engine";
import type { KeyframeMark, KeyframeShape } from "../look/icons.js";

/** How a value is drawn between keys (the prop kind's interpolation). */
export type ValueInterp = "number" | "int" | "color" | "discrete";

type Rec = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** A numeric modifier id may equal its position, so only a failed lookup means missing. */
function resolvePath(clip: Rec, path: readonly string[]): string[] | undefined {
  if (path[0] !== "modifiers") return [...path];
  if (!Array.isArray(clip.modifiers) || path[1] === undefined) return undefined;
  const i = clip.modifiers.findIndex((m) => isRecord(m) && m.id === path[1]);
  return i < 0 ? undefined : ["modifiers", String(i), ...path.slice(2)];
}

/**
 * A value path as project.json holds it: a modifier's values are named by its id
 * (`["modifiers", id, "props", name]`, as the value operations take them), but they sit in a
 * list, and findings name them by place. An id the clip doesn't have is left as it is.
 */
export function indexPath(clip: Rec, path: readonly string[]): string[] {
  return resolvePath(clip, path) ?? [...path];
}

/** The value at a value path (`["props", name]`, `["transform", key]`,
    `["modifiers", id, "props", name]`) as the clip stores it; undefined when it sets none. */
export function valueIn(clip: Rec, path: readonly string[]): unknown {
  const resolved = resolvePath(clip, path);
  if (!resolved) return undefined;
  let v: unknown = clip;
  for (const k of resolved) {
    if (Array.isArray(v)) v = v[Number(k)];
    else if (isRecord(v)) v = v[k];
    else return undefined;
  }
  return v;
}

/** One key as stored. */
export interface StoredKey {
  id: string;
  frame: number;
  value: unknown;
  easing?: Easing;
}

/** A keyframed value's keys in frame order; none for a static value. */
export function keysOf(raw: unknown): StoredKey[] {
  if (!isRecord(raw) || !Array.isArray(raw.keyframes)) return [];
  return raw.keyframes
    .filter((k): k is StoredKey => isRecord(k) && typeof k.frame === "number")
    .sort((a, b) => a.frame - b.frame);
}

/** The engine assumes validated, strictly ordered keys. Never interpolate a partial list:
    leave the original data intact for Live Checks and the operation's refusal. */
export function isAnimated(raw: unknown, kind?: ValueInterp): boolean {
  if (!isRecord(raw) || !Array.isArray(raw.keyframes) || !raw.keyframes.length) return false;
  let previous = -Infinity;
  for (const key of raw.keyframes) {
    if (
      !isRecord(key) ||
      typeof key.frame !== "number" ||
      !Number.isSafeInteger(key.frame) ||
      key.frame <= previous ||
      !("value" in key)
    )
      return false;
    if (key.easing !== undefined && !easingSchema.safeParse(key.easing).success) return false;
    if (kind === "color" && (typeof key.value !== "string" || !parseColor(key.value))) return false;
    if ((kind === "number" || kind === "int") && !Number.isFinite(key.value)) return false;
    previous = key.frame;
  }
  return true;
}

/** The key at `frame`, if there is one. */
export const keyAt = (raw: unknown, frame: number): StoredKey | undefined =>
  keysOf(raw).find((k) => k.frame === frame);

/** A key's diamond: how the value moves on from it (look pick A: easing shapes everywhere). A
    discrete value (a choice, an asset) always holds, so its keys are hold squares (#2). */
export function keyShape(easing: unknown, discrete: boolean): KeyframeShape {
  if (discrete || easing === "hold") return "hold";
  if (easing === undefined || easing === null || easing === "linear") return "linear";
  if (typeof easing === "string") return "eased";
  return "custom";
}

/** What the keyframe control shows for one value over the selected clips. */
export interface KeyControl {
  /** off: no clip animates it; on-key: every clip has a key at the playhead; else between. */
  state: KeyframeMark;
  /** The key under the playhead's shape, else the key before it's (the first key's, before
      any). */
  shape: KeyframeShape;
  animated: boolean;
  /** The nearest key frames before and after the playhead, over every clip. */
  prev?: number;
  next?: number;
}

/** The arrows and keyboard commands visit only whole frames inside the video.
    Scan instead of spreading a project's keys into Math.min/max (argument limit). */
export function keyNeighbours(
  keys: readonly StoredKey[],
  frame: number,
  length: number,
): Pick<KeyControl, "prev" | "next"> {
  const result: Pick<KeyControl, "prev" | "next"> = {};
  for (const { frame: f } of keys) {
    if (!Number.isSafeInteger(f) || f < 0 || f >= length) continue;
    if (f < frame && (result.prev === undefined || f > result.prev)) result.prev = f;
    if (f > frame && (result.next === undefined || f < result.next)) result.next = f;
  }
  return result;
}

/** The control for one value: `raws` is each selected clip's stored value at the same path. */
export function keyControl(
  raws: readonly unknown[],
  frame: number,
  interp: ValueInterp,
  length = Infinity,
): KeyControl {
  const discrete = interp === "discrete";
  const animated = raws.filter((r) => isAnimated(r, interp));
  if (animated.length === 0)
    return { state: "off", shape: keyShape(undefined, discrete), animated: false };
  const onKey =
    animated.length === raws.length && animated.every((r) => keyAt(r, frame) !== undefined);
  const all = animated.flatMap(keysOf).sort((a, b) => a.frame - b.frame);
  const under = all.find((k) => k.frame === frame);
  const before = all.filter((k) => k.frame < frame).at(-1);
  const shown = under ?? before ?? all[0];
  return {
    state: onKey ? "on-key" : "between",
    shape: keyShape(shown?.easing, discrete),
    animated: true,
    ...keyNeighbours(all, frame, length),
  };
}

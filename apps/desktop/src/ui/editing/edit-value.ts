/**
 * The one "animated value" path (M3 Task 33): which operation an edit of a clip's value is. Every
 * editor of values asks here (the Inspector's fields, the Preview's handles in Task 35, the
 * Timeline in Task 34), so the rule lives once (owner answer 8, design §7):
 *
 * - a static value: `setProp`;
 * - an animated value with a key at the frame: `setKeyframe` on that key (its easing kept);
 * - an animated value with no key at the frame: `setKeyframe` adding one there.
 *
 * The keyframe control's toggle and Stop Animating build their batches here too. Each function
 * gives one clip's calls, or one batch for several clips: the caller writes them as one entry.
 * A scrub reads its calls once, at its start (`gestureEdit`), so a scrub of an animated value at a
 * frame with no key adds one key, not one per move.
 */
import { resolveAnimatable } from "@kinetic/engine";
import type { OperationCall } from "@kinetic/project";
import { isAnimated, keyAt, keysOf, valueIn } from "./keyframes.js";

/** A clip as project.json holds it (unvalidated). */
export type EditedClip = Readonly<Record<string, unknown>> & { readonly id: string };

/** How a value is drawn between keys (the prop kind's interpolation). */
export type ValueInterp = "number" | "int" | "color" | "discrete";

export interface ValueEdit {
  clip: EditedClip;
  /** `["props", name]`, `["transform", key]` or `["modifiers", id, "props", name]`. */
  path: readonly string[];
  value: unknown;
  /** The playhead, in project frames. */
  frame: number;
}

/** The calls that give the clip's value `value` at `frame`. */
export function editValue({ clip, path, value, frame }: ValueEdit): OperationCall[] {
  const raw = valueIn(clip, path);
  const p = [...path];
  if (!isAnimated(raw)) return [{ type: "setProp", payload: { clip: clip.id, path: p, value } }];
  const key = keyAt(raw, frame);
  return [
    {
      type: "setKeyframe",
      payload: { clip: clip.id, path: p, ...(key ? { key: key.id } : {}), frame, value },
    },
  ];
}

/**
 * The keyframe diamond's click on several clips, one batch, always toward "every clip has a key
 * at the playhead": with none animated, each becomes animated with a key there; with some, each
 * clip without a key there gets one (a static clip through `setAnimated`, an animated one with
 * the value it draws there); with every clip keyed there, each loses that key, and a value whose
 * only key that was goes back to static, holding it.
 */
export function keyToggleCalls(
  clips: readonly EditedClip[],
  path: readonly string[],
  frame: number,
  interp: ValueInterp,
): OperationCall[] {
  const p = [...path];
  const raws = clips.map((c) => valueIn(c, path));
  const everyKeyed = raws.every((r) => keyAt(r, frame) !== undefined);
  if (everyKeyed)
    return clips.map((c, i) => {
      const raw = raws[i];
      const key = keyAt(raw, frame) as { id: string };
      return keysOf(raw).length === 1
        ? { type: "setAnimated", payload: { clip: c.id, path: p, animated: false, frame } }
        : { type: "removeKeyframe", payload: { clip: c.id, path: p, key: key.id } };
    });
  return clips.flatMap((c, i): OperationCall[] => {
    const raw = raws[i];
    if (!isAnimated(raw))
      return [{ type: "setAnimated", payload: { clip: c.id, path: p, animated: true, frame } }];
    if (keyAt(raw, frame)) return [];
    const value = resolveAnimatable(raw as never, frame, interp);
    return [{ type: "setKeyframe", payload: { clip: c.id, path: p, frame, value } }];
  });
}

/** Stop Animating: each animated clip's value goes back to static, holding what it draws at the
    playhead; one batch (none when no clip animates it). */
export function stopAnimatingCalls(
  clips: readonly EditedClip[],
  path: readonly string[],
  frame: number,
): OperationCall[] {
  return clips
    .filter((c) => isAnimated(valueIn(c, path)))
    .map((c) => ({
      type: "setAnimated",
      payload: { clip: c.id, path: [...path], animated: false, frame },
    }));
}

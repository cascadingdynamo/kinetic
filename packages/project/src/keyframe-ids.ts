/**
 * The one walk over a clip's keyframed values (`eachKeyframed`) and their ids, the ids' shared by validation (`validate.ts`) and the operations'
 * id rule (`clipRulesProblem` in `operations/clips.ts`), so the targeted check after an edit and
 * the whole-document check count exactly the same ids: a duplicate one refuses alike.
 *
 * Where keys live: a visual clip's transform (its known keys only), its props, and each
 * modifier's props. A value is keyframed when it is an object with a `keyframes` list
 * (`isKeyframed`); each item of that list that is an object (not null) counts, whatever the other
 * items are. Audio clips hold no keys.
 */
import { isKeyframed, TRANSFORM_KEYS } from "@kinetic/engine";

type Obj = Record<string, unknown>;
export type KeyframeIdPath = (string | number)[];

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Calls `fn` with every keyframed value of a visual clip and its path inside the clip: transform,
    props, modifiers. */
export function eachKeyframed(
  clip: Obj,
  fn: (keyframes: unknown[], path: KeyframeIdPath) => void,
): void {
  const visit = (value: unknown, path: KeyframeIdPath) => {
    if (isKeyframed(value as never)) fn((value as { keyframes: unknown[] }).keyframes, path);
  };
  if (isObj(clip.transform))
    for (const [key, value] of Object.entries(clip.transform))
      if ((TRANSFORM_KEYS as readonly string[]).includes(key)) visit(value, ["transform", key]);
  if (isObj(clip.props))
    for (const [key, value] of Object.entries(clip.props)) visit(value, ["props", key]);
  if (Array.isArray(clip.modifiers))
    clip.modifiers.forEach((m, i) => {
      if (!isObj(m) || !isObj(m.props)) return;
      for (const [key, value] of Object.entries(m.props))
        visit(value, ["modifiers", i, "props", key]);
    });
}

/**
 * Calls `fn` with the id of every keyframe of a visual clip (undefined when a key has none), and
 * its path inside the clip, in the order validation reports them: transform, props, modifiers.
 */
export function eachKeyframeId(clip: Obj, fn: (id: unknown, path: KeyframeIdPath) => void): void {
  eachKeyframed(clip, (keyframes, path) => {
    keyframes.forEach((kf, i) => {
      if (typeof kf !== "object" || kf === null) return;
      fn((kf as { id?: unknown }).id, [...path, "keyframes", i, "id"]);
    });
  });
}

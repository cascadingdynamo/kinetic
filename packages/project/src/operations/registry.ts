import { addClip } from "./add-clip.js";
import { moveClip } from "./move-clip.js";
import { removeClip } from "./remove-clip.js";
import { removeKeyframe } from "./remove-keyframe.js";
import { replaceClips } from "./replace-clips.js";
import { restoreValue } from "./restore-value.js";
import { setAnimated } from "./set-animated.js";
import { setKeyframe } from "./set-keyframe.js";
import { setProjectPref } from "./set-project-pref.js";
import { setProp } from "./set-prop.js";
import { splitClip } from "./split-clip.js";
import { trimClip } from "./trim-clip.js";
import type { Operation } from "./types.js";

/** Every kind of edit, by type. The built-in ones are here from the start. */
const operations = new Map<string, Operation<unknown>>(
  [
    setProjectPref,
    addClip,
    removeClip,
    moveClip,
    trimClip,
    splitClip,
    replaceClips,
    setProp,
    setKeyframe,
    removeKeyframe,
    setAnimated,
    restoreValue,
  ].map((op) => [op.type, op as Operation<unknown>]),
);

/** Adds a kind of edit. Throws if its type is taken. */
export function registerOperation<P>(op: Operation<P>): void {
  if (operations.has(op.type)) throw new Error(`An operation "${op.type}" is already registered`);
  operations.set(op.type, op as Operation<unknown>);
}

export function getOperation(type: string): Operation<unknown> | undefined {
  return operations.get(type);
}

/** Every registered type, internal ones included. */
export function operationTypes(): string[] {
  return [...operations.keys()];
}

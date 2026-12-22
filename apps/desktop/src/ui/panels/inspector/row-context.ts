/** What every Inspector row reads (`fields.tsx`, `key-cell.tsx`), in a file of its own so the
    rows and their keyframe control share it without importing each other. */
import type { Problem } from "@kinetic/project";
import { keysOf, valueIn } from "../../editing/keyframes.js";
import type { FieldPath, SelectedClip } from "./inspector-model.js";

/** Whether one of the chosen `keyframes` is a key of the value at a path, on any of `clips`. */
export function litBy(clips: readonly SelectedClip[], keyframes: readonly string[]) {
  const chosen = new Set(keyframes);
  return (path: FieldPath): boolean =>
    chosen.size > 0 &&
    clips.some((c) => keysOf(valueIn(c.clip, path)).some((k) => chosen.has(k.id)));
}

/** An asset to choose: `path` tells it from another with the same file name, else it is absent. */
export interface RowAsset {
  id: string;
  type: string;
  name: string;
  path?: string | undefined;
}

/** What every row reads: the selected clips, the playhead and the project's findings. */
export interface RowContext {
  clips: readonly SelectedClip[];
  frame: number;
  length: number;
  problems: readonly Problem[];
  /** The project's assets, for an asset value's list. */
  assets: readonly RowAsset[];
  /** The playhead now, read when an edit is made (`frame` follows it only while a value is
      animated, so still clips don't redraw in playback). */
  playhead(): number;
  /** A row took the focus: its value becomes the selection's focused value (the keyframe
      commands' value, #52). */
  focus(path: FieldPath): void;
  /** Whether a chosen keyframe is one of this value's (its name is lit). */
  lit(path: FieldPath): boolean;
}

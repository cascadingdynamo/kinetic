/** What every Inspector row reads (`fields.tsx`, `key-cell.tsx`), in a file of its own so the
    rows and their keyframe control share it without importing each other. */
import type { Problem } from "@kinetic/project";
import type { FieldPath, SelectedClip } from "./inspector-model.js";

/** What every row reads: the selected clips, the playhead and the project's findings. */
export interface RowContext {
  clips: readonly SelectedClip[];
  frame: number;
  length: number;
  problems: readonly Problem[];
  /** The project's assets, for an asset value's list. */
  assets: readonly { id: string; type: string }[];
  /** The playhead now, read when an edit is made (`frame` follows it only while a value is
      animated, so still clips don't redraw in playback). */
  playhead(): number;
  /** A row took the focus: its value becomes the selection's focused value (the keyframe
      commands' value, #52). */
  focus(path: FieldPath): void;
}

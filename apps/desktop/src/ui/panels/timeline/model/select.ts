/**
 * What a click on the Timeline selects, from what it hit (`hitTest`) and the keys held, through
 * the selection's own helpers (`shared/selection.ts`, Task 24): a plain click selects only what
 * it hit, Shift adds it, Ctrl toggles it. A plain or Shift click on a key selects its clip too,
 * so the views that follow the primary clip keep it; Ctrl on a key toggles only the key (its clip
 * stays as it was: key ids are unique in the project, so a key needs no clip to be named). An empty lane focuses its track (where new clips go); a click
 * below the lanes clears the selection. With Shift or Ctrl, a click on nothing keeps it.
 *
 * Groups (#11, Task 37): `widen` gives the clips that select with a clip (`groupOf`: its group,
 * itself last). A clip's click then selects, adds or toggles them all, so a drag or a nudge of
 * the selection moves the group as one (`moveClips`). Ctrl on a selected clip of a group takes
 * the whole group out; on an unselected one it puts the whole group in. A plain click on a clip
 * whose group is already the whole selection goes in: only that clip (the "click again to go in"
 * of Keynote and Figma), so one clip of a group, such as a linked sound, can be edited on its own;
 * a plain click on the lone clip goes back out to its group.
 */
import {
  addToSelection,
  clearSelection,
  type ProjectSelection,
  replaceSelection,
  toggleInSelection,
} from "../../../../shared/selection.js";
import type { Hit } from "./hit-test.js";

/** The clips that select with `clip` (itself last); by default just the clip. */
export type Widen = (clip: string) => readonly string[];
const alone: Widen = (clip) => [clip];

/** Ctrl on a clip: its group out when the clip is selected, else its group in. */
function toggleClips(s: ProjectSelection, clip: string, widen: Widen): ProjectSelection {
  const all = widen(clip);
  if (!s.clips.includes(clip)) return addToSelection(s, "clips", all);
  const out = new Set(all);
  return { ...s, clips: s.clips.filter((c) => !out.has(c)) };
}

/** The clips that select with `clip`, or only `clip` when they already are the whole selection. */
function clicked(s: ProjectSelection, clip: string, widen: Widen): readonly string[] {
  const all = widen(clip);
  const whole =
    all.length > 1 && all.length === s.clips.length && all.every((c) => s.clips.includes(c));
  return whole ? [clip] : all;
}

export function selectionAfterClick(
  s: ProjectSelection,
  hit: Hit,
  keys: { shift: boolean; ctrl: boolean },
  widen: Widen = alone,
): ProjectSelection {
  const adds = keys.shift || keys.ctrl;
  switch (hit.kind) {
    case "clip":
    case "edge":
      if (keys.ctrl) return toggleClips(s, hit.clip, widen);
      if (keys.shift) return addToSelection(s, "clips", widen(hit.clip));
      return replaceSelection({ clips: [...clicked(s, hit.clip, widen)] });
    case "keyframe":
      if (keys.ctrl) return toggleInSelection(s, "keyframes", hit.key);
      if (keys.shift)
        return addToSelection(addToSelection(s, "clips", widen(hit.clip)), "keyframes", [hit.key]);
      return replaceSelection({
        clips: [...widen(hit.clip)],
        keyframes: [hit.key],
      });
    case "lane":
      return adds ? s : replaceSelection({ track: hit.track });
    case "none":
      return adds ? s : clearSelection();
  }
}

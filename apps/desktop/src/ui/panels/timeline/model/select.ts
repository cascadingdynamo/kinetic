/**
 * What a click on the Timeline selects, from what it hit (`hitTest`) and the keys held, through
 * the selection's own helpers (`shared/selection.ts`, Task 24): a plain click selects only what
 * it hit, Shift adds it, Ctrl toggles it. A plain or Shift click on a key selects its clip too,
 * so the views that follow the primary clip keep it; Ctrl on a key toggles only the key (its clip
 * stays as it was: key ids are unique in the project, so a key needs no clip to be named). An empty lane focuses its track (where new clips go); a click
 * below the lanes clears the selection. With Shift or Ctrl, a click on nothing keeps it.
 */
import {
  addToSelection,
  clearSelection,
  type ProjectSelection,
  replaceSelection,
  toggleInSelection,
} from "../../../../shared/selection.js";
import type { Hit } from "./hit-test.js";

export function selectionAfterClick(
  s: ProjectSelection,
  hit: Hit,
  keys: { shift: boolean; ctrl: boolean },
): ProjectSelection {
  const adds = keys.shift || keys.ctrl;
  switch (hit.kind) {
    case "clip":
    case "edge":
      if (keys.ctrl) return toggleInSelection(s, "clips", hit.clip);
      if (keys.shift) return addToSelection(s, "clips", [hit.clip]);
      return replaceSelection({ clips: [hit.clip] });
    case "keyframe":
      if (keys.ctrl) return toggleInSelection(s, "keyframes", hit.key);
      if (keys.shift)
        return addToSelection(addToSelection(s, "clips", [hit.clip]), "keyframes", [hit.key]);
      return replaceSelection({ clips: [hit.clip], keyframes: [hit.key] });
    case "lane":
      return adds ? s : replaceSelection({ track: hit.track });
    case "none":
      return adds ? s : clearSelection();
  }
}

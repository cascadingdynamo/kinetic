/**
 * Edit points (plan Task 38, #51): every clip's first frame and the frame after its last, on any
 * track: where Previous / Next Edit Point take the playhead. The model's `edges` hold them
 * in frame order already.
 */
import type { TimelineModel } from "./model.js";

/** The nearest edit point after `frame` (`dir` 1) or before it (-1); null when there is none.
    An edge past the project's last frame (the frame after the last clip, `last` + 1) stands on
    `last`, so Next Edit Point reaches the end (M3). An off clip's edges count too: it still sits
    on its lane, as in other editors (M8). */
export function editPoint(
  m: TimelineModel,
  frame: number,
  dir: 1 | -1,
  last: number,
): number | null {
  let found: number | null = null;
  for (const e of m.edges) {
    const at = Math.min(e.frame, last);
    if (dir === 1 && at > frame) return at;
    if (dir === -1 && at < frame) found = at;
    if (e.frame >= last) break;
  }
  return found;
}

/**
 * Edit points (plan Task 38, #51): every clip's first frame and the frame after its last, on any
 * track: where Previous / Next Edit Point take the playhead. The model's `edges` hold them
 * in frame order already.
 */
import type { TimelineModel } from "./model.js";

/** The nearest edit point after `frame` (`dir` 1) or before it (-1), at most `last` (the
    project's last frame); null when there is none. */
export function editPoint(
  m: TimelineModel,
  frame: number,
  dir: 1 | -1,
  last: number,
): number | null {
  let found: number | null = null;
  for (const e of m.edges) {
    if (e.frame > last) break;
    if (dir === 1 && e.frame > frame) return e.frame;
    if (dir === -1 && e.frame < frame) found = e.frame;
  }
  return found;
}

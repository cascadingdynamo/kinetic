/**
 * The Timeline's extent (release fix C1): how many frames the lanes hold, the content width the
 * kit Viewport fits and pans over.
 *
 * - It is the project's end (its length, or the last clip's end when a set length is shorter)
 *   plus a tail of empty room, so a clip can be dragged and dropped past the end, and the view
 *   panned into it. Fit fits the tail too.
 * - It holds still for the whole of a gesture. A drag's preview changes the shown project's
 *   length when the length fits the final clip (the default), and an extent that followed it
 *   would rescale the lanes under the pointer at every step.
 * - When a gesture ends, the extent grows if the project now needs more room, and never shrinks:
 *   shrinking would rescale the lanes under the pointer that just let go. `grew` counts the
 *   growths, so the panel can keep the view where it was (`from` is the extent before). Any later
 *   change outside a gesture (a key's edit, an undo, a reload) is followed both ways.
 */
import type { TimelineModel } from "./model/model.js";

/** The tail: a quarter of the project's end, at least two seconds. */
export function tailFrames(end: number, fps: number): number {
  return Math.max(Math.ceil(end / 4), Math.round(fps * 2));
}

/** The extent the project asks for: its end (at least one frame) and the tail after it. */
export function extentOf(o: { length: number; lastEnd: number; fps: number }): number {
  const end = Math.max(o.length, o.lastEnd, 1);
  return end + tailFrames(end, o.fps);
}

/** Where the last clip ends (0 with no clips). */
export function lastEndOf(m: TimelineModel): number {
  let end = 0;
  for (const c of m.clips.values()) if (c.end > end) end = c.end;
  return end;
}

export interface HeldExtent {
  /** The extent the lanes use. */
  readonly extent: number;
  /** The extent the project asked for when this was last followed (outside a gesture). */
  readonly live: number;
  readonly gesture: boolean;
  /** How many times a gesture's end grew the extent. */
  readonly grew: number;
  /** The extent before the last growth. */
  readonly from: number;
}

/** The extent after the project asks for `live`, with a gesture in progress or not. Gives back
    `prev` itself when nothing changed, so a second render with the same inputs is a no-op. */
export function holdExtent(prev: HeldExtent | null, live: number, gesture: boolean): HeldExtent {
  if (!prev) return { extent: live, live, gesture, grew: 0, from: live };
  if (gesture) return prev.gesture ? prev : { ...prev, gesture };
  if (prev.gesture) {
    // the gesture just ended: grow if needed, never shrink
    if (live <= prev.extent) return { ...prev, live, gesture };
    return { extent: live, live, gesture, grew: prev.grew + 1, from: prev.extent };
  }
  if (live === prev.live) return prev;
  return { ...prev, extent: live, live };
}

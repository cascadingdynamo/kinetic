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
 * - It never shrinks while the panel shows the project: a shorter extent at Fit would rescale
 *   every lane, under the pointer that just let go of a drag, at each Alt+Arrow nudge or Delete,
 *   or while an agent or another program edits the project (re-review I1). It shrinks to the
 *   project's own only when Zoom to Fit asks (`refit`), or with a fresh panel (a remount; opening
 *   a project remounts it).
 * - It is a time: at a new frame rate it is as many frames as that time then has, not rounded, so
 *   that at Fit nothing moves; the project's own rounding is no growth.
 * - It grows whenever the project needs more room, outside a gesture (a gesture's end, a key's
 *   edit, an undo, an agent's edit, an outside save). `grew` counts the growths, so the panel can
 *   keep the view's scale and place at Fit (`from` is the extent before).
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

/** How many frames rounding can add to what the project asks for at a new frame rate: under 1 for
    its end, a quarter of that and under 1 for the tail. */
const ROUNDING = 3;

export interface HeldExtent {
  /** The extent the lanes use, in frames of `fps`. */
  readonly extent: number;
  /** The project's frame rate when this was last followed (outside a gesture). */
  readonly fps: number;
  /** The extent the project asked for when this was last followed (outside a gesture). */
  readonly live: number;
  readonly gesture: boolean;
  /** How many times the extent grew. */
  readonly grew: number;
  /** The extent before the last growth. */
  readonly from: number;
  /** Which Zoom to Fit this follows: a new one fits the extent to the project again. */
  readonly refit: number;
}

/** The held extent in frames of `fps`: the same time while a gesture changes the frame rate. */
export const extentAt = (h: HeldExtent, fps: number): number => (h.extent * fps) / h.fps;

/** The extent after the project asks for `live` (frames of `fps`), with a gesture in progress or
    not, and the panel's Zoom to Fit count. Gives back `prev` itself when nothing changed, so a
    second render with the same inputs is a no-op. */
export function holdExtent(
  prev: HeldExtent | null,
  live: number,
  gesture: boolean,
  refit = 0,
  fps = 30,
): HeldExtent {
  // a fresh panel, or Zoom to Fit: the project's own extent (not a growth: Fit fits it)
  if (!prev || prev.refit !== refit)
    return { extent: live, live, gesture, grew: prev?.grew ?? 0, from: live, refit, fps };
  // a gesture: hold still, whatever its preview does to the length
  if (gesture) return prev.gesture ? prev : { ...prev, gesture };
  if (prev.fps !== fps) {
    const extent = extentAt(prev, fps);
    const asked = Math.max(extent, (prev.live * fps) / prev.fps);
    prev = { ...prev, extent, fps, live: live - asked < ROUNDING ? live : 0 };
  }
  // outside a gesture (or at its end): grow if needed, never shrink
  if (live > Math.max(prev.extent, prev.live))
    return { extent: live, live, gesture, grew: prev.grew + 1, from: prev.extent, refit, fps };
  return live === prev.live && !prev.gesture ? prev : { ...prev, live, gesture };
}

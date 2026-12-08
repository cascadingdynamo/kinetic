/**
 * Frame ↔ x on the Timeline: the kit Viewport's view on axis x (`viewport-math.ts`), whose
 * content unit is one frame, so `scale` is pixels per frame and frame f's left edge is at
 * offset + f × scale. What comes back as a frame is always a whole frame ≥ 0 (hard rule 1); the
 * fractional position under a pointer stays inside the model (`rawFrameAtX`, for snapping).
 */
import { contentAt, screenOf, type View } from "../../../look/kit/viewport-math.js";

/** The x of frame `frame`'s left edge. */
export function frameX(v: View, frame: number): number {
  return screenOf(v, { x: frame, y: 0 }).x;
}

/**
 * Where to put the middle of a line `width` px wide drawn at `x` through the lanes (the playhead):
 * at the lanes' left edge (x from 0 to half its width) it is moved in to half its width, so it is
 * seen whole rather than cut in half by the edge (owner, #301: frame 0's line 1 px off the ruler's
 * mark). Further left it is the frame off screen and stays there; anywhere else it is `x`.
 */
export function lineX(x: number, width: number): number {
  const half = width / 2;
  return x >= 0 && x < half ? half : x;
}

/** How wide `frames` frames are, in pixels. */
export function framesPx(v: View, frames: number): number {
  return frames * v.scale;
}

/** The position under `x` in frames, fractional and unclamped: for the model's own maths only. */
export function rawFrameAtX(v: View, x: number): number {
  return contentAt(v, { x, y: 0 }).x;
}

/** A whole frame ≥ 0, from a fractional position by rounding. */
export const wholeFrame = (raw: number): number => Math.max(0, Math.round(raw));

/** The frame boundary nearest `x` (where an edge or the playhead goes). */
export function frameAtX(v: View, x: number): number {
  return wholeFrame(rawFrameAtX(v, x));
}

/** The frame whose cell (its left edge to the next frame's) holds `x`. */
export function frameUnderX(v: View, x: number): number {
  return Math.max(0, Math.floor(rawFrameAtX(v, x)));
}

/** A range of whole frames, `to` exclusive. */
export interface FrameRange {
  from: number;
  to: number;
}

/** The frames a box `widthPx` wide shows, any part of them (`to` exclusive). */
export function visibleFrames(v: View, widthPx: number): FrameRange {
  return {
    from: Math.max(0, Math.floor(rawFrameAtX(v, 0))),
    to: Math.max(0, Math.ceil(rawFrameAtX(v, widthPx))),
  };
}

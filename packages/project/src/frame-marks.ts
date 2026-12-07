/**
 * Which members of project.json hold frames (#107): the schema marks them here, and a frame rate
 * change (`rescaleFrames`, frame-values.ts) finds them from the schema, never from a hand list.
 *
 * - `point`: a frame, a place in time (a clip's start, an offset).
 * - `length`: a length counted from 0 (a clip's content length, a set project length): rounded
 *   as a point, and at least 1 frame.
 * - `span`: a length counted from a sibling point (a clip's `duration`, from its `from`): it is
 *   rescaled as the distance between its rescaled start and end.
 * - `keyframed`: a record whose values may be keyframed (`{ keyframes: [{ frame, ... }] }`): each
 *   key's `frame` is a point.
 */
import { z } from "zod";

export type FrameMark =
  | { kind: "point" }
  | { kind: "length" }
  | { kind: "span"; start: string }
  | { kind: "keyframed" };

export const FRAME_MARKS = z.registry<FrameMark>();

/** `schema`, marked as holding frames. */
export function framed<S extends z.ZodType>(schema: S, mark: FrameMark): S {
  FRAME_MARKS.add(schema, mark);
  return schema;
}

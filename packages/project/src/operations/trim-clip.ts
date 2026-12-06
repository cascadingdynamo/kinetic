import { z } from "zod";
import {
  clipResultProblem,
  findClip,
  frameField,
  idField,
  noClip,
  type Obj,
  withClips,
} from "./clips.js";
import type { Operation } from "./types.js";

export interface TrimClipPayload {
  clip: string;
  /** Which edge moves: the start (the end stays) or the end (the start stays). */
  edge: "start" | "end";
  /** Where that edge goes: the new first frame, or the frame just after the new last one. */
  frame: number;
}

function trimmed(clip: Obj, p: TrimClipPayload): Obj {
  const from = Number(clip.from);
  const end = from + Number(clip.duration);
  return p.edge === "start"
    ? { ...clip, from: p.frame, duration: end - p.frame }
    : { ...clip, duration: p.frame - from };
}

/**
 * Moves one edge of a clip. Keys never move (spec §4.1): keys outside the clip stay and keep
 * shaping the motion at its edge. The inverse moves the edge back.
 */
export const trimClip: Operation<TrimClipPayload> = {
  type: "trimClip",
  about: {
    summary:
      "Moves one edge of a clip: its start (the end stays) or its end (the start stays). Keys stay where they are. Undo puts the edge back.",
    fields: {
      clip: "The id of the clip to trim.",
      edge: '"start" or "end".',
      frame:
        "Where that edge goes, in project frames: the new first frame, or the frame just after the new last one.",
    },
    example: { clip: "title", edge: "end", frame: 60 },
    refusals: [
      {
        when: "the clip would be shorter than 1 frame",
        payload: { clip: "title", edge: "start", frame: 90 },
      },
    ],
  },
  schema: z.object({
    clip: idField,
    edge: z.enum(["start", "end"]),
    frame: frameField("frame"),
  }) as z.ZodType<TrimClipPayload>,

  validate(doc, p) {
    const at = findClip(doc, p.clip);
    if (!at) return noClip(p.clip);
    if (Number(trimmed(at.clip, p).duration) < 1) return "A clip must be at least 1 frame long";
    return null;
  },

  apply(doc, p) {
    const at = findClip(doc, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const clips = [...at.track.clips];
    clips[at.ci] = trimmed(at.clip, p);
    return withClips(doc, new Map([[at.ti, clips]]));
  },

  check(before, p, after, ctx) {
    const at = findClip(after, p.clip);
    return clipResultProblem(before, after, new Set([p.clip]), new Set([at?.track.id ?? ""]), ctx);
  },

  invert(before, p) {
    const at = findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const from = Number(at.clip.from);
    const frame = p.edge === "start" ? from : from + Number(at.clip.duration);
    return { type: "trimClip", payload: { clip: p.clip, edge: p.edge, frame } };
  },
};

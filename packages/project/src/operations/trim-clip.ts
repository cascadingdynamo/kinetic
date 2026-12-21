import { say } from "@kinetic/engine";
import { z } from "zod";
import {
  clipResultProblem,
  findClip,
  frameField,
  idField,
  noClip,
  type Obj,
  trimLess,
  withClips,
} from "./clips.js";
import { sameDocument } from "./self-check.js";
import type { Operation, OperationCall } from "./types.js";

export interface TrimClipPayload {
  clip: string;
  /** Which edge moves: the start (the end stays) or the end (the start stays). */
  edge: "start" | "end";
  /** Where that edge goes: the new first frame, or the frame just after the new last one. */
  frame: number;
}

/** Whether a clip's track draws (its clips have a content length; ADR 0014). */
const isVisual = (track: { kind?: unknown }): boolean => track.kind !== "audio";

/** A clip's content offset (ADR 0014): its `offset`, absent meaning 0. */
export const offsetOf = (clip: Obj): number =>
  clip.offset === undefined ? 0 : Number(clip.offset);

/**
 * The clip with `offset` set to `value`: taken out at 0 (its default), else set where it stands
 * (last when new). Unchanged when the value is the same.
 */
export function withOffset(clip: Obj, value: number): Obj {
  if (value === offsetOf(clip)) return clip;
  if (value !== 0) return { ...clip, offset: value };
  const { offset: _, ...rest } = clip;
  return rest;
}

/**
 * The trimmed clip (ADR 0014). A start trim later moves `offset` with `from`, so the frames the
 * clip still covers draw what they drew; `contentLength` stays. A start trim earlier first shows
 * the content `offset` hides (it shrinks, the content stays put); past that the content's start
 * moves with the edge (the owner's ruling, 2026-12-05: "the animation moves with the edge"):
 * `offset` is 0 and the content is that much longer: a stored `contentLength` grows by it, an
 * unstored one follows `offset + duration` already.
 */
function trimmed(clip: Obj, p: TrimClipPayload, visual: boolean): Obj {
  const from = Number(clip.from);
  const end = from + Number(clip.duration);
  if (p.edge === "end") return { ...clip, duration: p.frame - from };
  const moved = { ...clip, from: p.frame, duration: end - p.frame };
  const offset = offsetOf(clip) + p.frame - from;
  if (offset >= 0) return withOffset(moved, offset);
  // earlier than the content's first frame by -offset: the content's start moves with the edge
  // only a visual clip has a content length; an audio clip's member of that name (left from
  // format 2) means nothing and stays as it is
  const grown =
    !visual || clip.contentLength === undefined
      ? moved
      : { ...moved, contentLength: Number(clip.contentLength) - offset };
  return withOffset(grown, 0);
}

/**
 * Moves one edge of a clip. Keys never move (spec §4.1): keys outside the clip stay and keep
 * shaping the motion at its edge. The start carries the content offset with it (ADR 0014): code
 * time stays where it was, until a start earlier than the content's first frame moves the
 * content's start with the edge. The inverse moves the edge back, or puts the clip back whole
 * when moving it back would not give the very same clip (the trim moved the content's start, or
 * took out a hand-written `"offset": 0`).
 */
export const trimClip: Operation<TrimClipPayload> = {
  type: "trimClip",
  about: {
    summary:
      "Moves one edge of a clip: its start (the end stays) or its end (the start stays). Keys stay where they are, and the clip keeps drawing the same thing at the frames it still covers: a start trim later moves the clip's `offset` (content frames skipped at its start) with it. A start trim earlier first shows the content the `offset` hides; past the content's first frame the animation moves with the edge (`offset` 0, and a stored `contentLength` grows by the rest). Undo puts the clip back as it was.",
    whenToUse:
      "To move one edge of a clip, keeping the other where it is. To move the whole clip use moveClip; to cut it in two use splitClip. To keep the later clips in step (a ripple trim), send one batch: trimClip, then moveClips of the later clips on its track (and the clips grouped with them) by its change in length; for a start trim, move the clip itself too. When the clip gets longer, send the moveClips first.",
    verify: { kind: "frames", why: "Render the frames the clip covered and covers now." },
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
    if (!at) return noClip(doc, p.clip);
    if (Number(trimmed(at.clip, p, isVisual(at.track)).duration) < 1)
      return say`A clip must be at least 1 frame long`;
    return null;
  },

  apply(doc, p) {
    const at = findClip(doc, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const clips = [...at.track.clips];
    clips[at.ci] = trimmed(at.clip, p, isVisual(at.track));
    return withClips(doc, new Map([[at.ti, clips]]));
  },

  check(before, p, after, ctx) {
    const at = findClip(after, p.clip);
    return clipResultProblem(before, after, new Set([p.clip]), new Set([at?.track.id ?? ""]), ctx, {
      overlap: trimLess(p.edge),
    });
  },

  invert(before, p, after): OperationCall {
    const at = findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const from = Number(at.clip.from);
    const frame = p.edge === "start" ? from : from + Number(at.clip.duration);
    const back: TrimClipPayload = { clip: p.clip, edge: p.edge, frame };
    const now = findClip(after, p.clip);
    if (now && sameDocument(trimmed(now.clip, back, isVisual(now.track)), at.clip)) {
      return { type: "trimClip", payload: back };
    }
    return {
      type: "replaceClips",
      // its clip stays on the track: put back where it is (no neighbours, which it doesn't need)
      payload: { remove: [], put: [{ track: at.track.id, clip: at.clip }] },
    };
  },
};

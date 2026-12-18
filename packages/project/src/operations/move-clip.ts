import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import {
  clipResultProblem,
  findClip,
  findTrack,
  frameField,
  idField,
  indexProblem,
  noClip,
  noTrack,
  type Obj,
  shiftedClip,
  startElsewhere,
  startOrderIndex,
  takenIds,
  withClips,
} from "./clips.js";
import {
  clipPlace,
  type Neighbours,
  neighbourFields,
  neighbourProblem,
  placeIn,
} from "./neighbours.js";
import { sameDocument } from "./self-check.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface MoveClipPayload extends Neighbours {
  clip: string;
  /** The new start. Every key of the clip moves by the same number of frames. */
  from?: number;
  /** The track to move it to (of the same kind). */
  track?: string;
  /**
   * Its place in the target track's clips. Default: where it was on its own track, in start
   * order on another.
   */
  index?: number;
}

/** The clip with its start at `from` and every key moved by the same delta (moveClips too). */
export function moved(clip: Obj, from: number): Obj {
  return shiftedClip(clip, from - Number(clip.from));
}

/**
 * Moves a clip in time and/or to another track. Keys move with it (spec §7.1). The inverse moves
 * it back to its start, track and place (next to the clips it sat between, `neighbours.ts`).
 */
export const moveClip: Operation<MoveClipPayload> = {
  type: "moveClip",
  about: {
    summary:
      "Moves a clip in time, to another track of the same kind, or both. Its keys move with it. Undo moves it back.",
    whenToUse:
      "To change when a clip starts or which track it is on, keeping its length. To change its length use trimClip. A clip with a group (such as a linked sound) moves with its group only in the app's selection: to keep them together, name every clip of the group in moveClips.",
    verify: { kind: "frames", why: "Render the frames it left and the frames it covers now." },
    fields: {
      clip: "The id of the clip to move.",
      from: "Its new first frame (a whole number of frames, 0 or more).",
      track: "The id of the track to move it to. Default: its own track.",
      index:
        "Its place in the target track's clips, from 0. Default: where it was on its own track, in start order on another.",
    },
    example: { clip: "box", from: 150 },
    refusals: [
      { when: "neither from nor track is given", payload: { clip: "box" } },
      { when: "it would overlap another clip", payload: { clip: "box", from: 60 } },
      { when: "from is not a whole number of frames", payload: { clip: "box", from: 1.5 } },
    ],
  },
  schema: z.object({
    clip: idField,
    from: frameField("from").optional(),
    track: idField.optional(),
    index: z.number().int().min(0).optional(),
    ...neighbourFields,
  }) as z.ZodType<MoveClipPayload>,

  validate(doc, p) {
    if (p.from === undefined && p.track === undefined)
      return say`Give the clip a new start (from), a new track, or both`;
    const at = findClip(doc, p.clip);
    if (!at) return noClip(doc, p.clip);
    const target = p.track === undefined ? at : findTrack(doc, p.track);
    if (!target) return noTrack(doc, String(p.track));
    const others = target.track.clips.filter((c) => c !== at.clip);
    const where = say` on track ${quoted(target.track.id)}`;
    const bad = neighbourProblem("moveClip", others, p, p.clip, takenIds(doc), "clip", where);
    if (bad) return bad;
    const place = placeIn(others, p, target.ti === at.ti ? at.ci : undefined);
    if (place !== undefined && place > others.length)
      return indexProblem(place, target.track, others.length);
    return null;
  },

  apply(doc, p) {
    const at = findClip(doc, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const clip = moved(at.clip, p.from ?? Number(at.clip.from));
    const target = (p.track === undefined ? at : findTrack(doc, p.track)) as {
      track: { clips: Obj[] };
      ti: number;
    };
    const rest = at.track.clips.filter((_, i) => i !== at.ci);
    if (target.ti === at.ti) {
      rest.splice(placeIn(rest, p, at.ci) as number, 0, clip);
      return withClips(doc, new Map([[at.ti, rest]]));
    }
    const into = [...target.track.clips];
    into.splice(placeIn(into, p) ?? startOrderIndex(into, Number(clip.from)), 0, clip);
    return withClips(
      doc,
      new Map([
        [at.ti, rest],
        [target.ti, into],
      ]),
    );
  },

  check(before, p, after, ctx) {
    const at = findClip(after, p.clip);
    return clipResultProblem(before, after, new Set([p.clip]), new Set([at?.track.id ?? ""]), ctx, {
      overlap: startElsewhere("from"),
    });
  },

  invert(before: ProjectDoc, p, after) {
    const at = findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const now = findClip(after, p.clip);
    const place = clipPlace(at);
    // kept between the same clips: its place needs no undo, and one named could go stale
    const kept = now?.ti === at.ti && sameDocument(clipPlace(now), place);
    const { after: _a, before: _b, ...track } = place;
    return {
      type: "moveClip",
      payload: { clip: p.clip, from: at.clip.from, ...(kept ? track : place) },
    };
  },
};

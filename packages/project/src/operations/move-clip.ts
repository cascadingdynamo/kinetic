import { z } from "zod";
import { nearestFreeStart } from "../placement.js";
import {
  clipResultProblem,
  findClip,
  findTrack,
  frameField,
  idField,
  indexProblem,
  isObj,
  leadOf,
  mapKeyed,
  noClip,
  noTrack,
  type Obj,
  startElsewhere,
  startOrderIndex,
  withClips,
} from "./clips.js";
import { withBoxKeyBefore } from "./example-project.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface MoveClipPayload {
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
  const delta = from - Number(clip.from);
  const out =
    delta === 0
      ? clip
      : mapKeyed(clip, (v) => ({
          ...v,
          keyframes: v.keyframes.map((k) =>
            typeof k.frame === "number" ? { ...k, frame: k.frame + delta } : k,
          ),
        }));
  return { ...out, from };
}

/**
 * Moves a clip in time and/or to another track. Keys move with it (spec §7.1). The inverse moves
 * it back to its start, track and place.
 */
export const moveClip: Operation<MoveClipPayload> = {
  type: "moveClip",
  about: {
    summary:
      "Moves a clip in time, to another track of the same kind, or both. Its keys move with it. Undo moves it back.",
    whenToUse:
      "To change when a clip starts or which track it is on, keeping its length. To change its length use trimClip.",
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
      {
        when: "a key of the clip would go before frame 0 (here box has a key 20 frames before its start)",
        doc: (d) => withBoxKeyBefore(d),
        payload: { clip: "box", from: 10 },
      },
    ],
  },
  schema: z.object({
    clip: idField,
    from: frameField("from").optional(),
    track: idField.optional(),
    index: z.number().int().min(0).optional(),
  }) as z.ZodType<MoveClipPayload>,

  validate(doc, p) {
    if (p.from === undefined && p.track === undefined)
      return "Give the clip a new start (from), a new track, or both";
    const at = findClip(doc, p.clip);
    if (!at) return noClip(doc, p.clip);
    const target = p.track === undefined ? at : findTrack(doc, p.track);
    if (!target) return noTrack(doc, String(p.track));
    const n = target.track.clips.length - (target.ti === at.ti ? 1 : 0);
    if (p.index !== undefined && p.index > n) return indexProblem(p.index, target.track, n);
    const lead = leadOf(at.clip);
    if (p.from !== undefined && p.from < lead) {
      // its earliest key would go before frame 0 (placement.ts, ClipSpan.lead)
      const others = target.track.clips
        .filter((c) => isObj(c) && c !== at.clip)
        .map((c) => ({ from: Number(c.from), end: Number(c.from) + Number(c.duration) }));
      const free = nearestFreeStart(others, Number(at.clip.duration), p.from, lead);
      return {
        code: "clip.keyBeforeZero",
        message: `Clip "${p.clip}" has a key ${lead} frames before its start, which would go before frame 0. The nearest free start is frame ${free}.`,
        field: "from",
        accepted: free,
      };
    }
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
      rest.splice(p.index ?? at.ci, 0, clip);
      return withClips(doc, new Map([[at.ti, rest]]));
    }
    const into = [...target.track.clips];
    into.splice(p.index ?? startOrderIndex(into, Number(clip.from)), 0, clip);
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

  invert(before: ProjectDoc, p) {
    const at = findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    return {
      type: "moveClip",
      payload: { clip: p.clip, from: at.clip.from, track: at.track.id, index: at.ci },
    };
  },
};

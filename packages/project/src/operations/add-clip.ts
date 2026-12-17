import { z } from "zod";
import {
  clipFramesProblem,
  clipResultProblem,
  findTrack,
  idField,
  indexProblem,
  isObj,
  mapKeyed,
  noClip,
  noTrack,
  type Obj,
  startElsewhere,
  startOrderIndex,
  takenIds,
  withClips,
} from "./clips.js";
import { freshId } from "./context.js";
import { missingNeighbour, type Neighbours, neighbourFields, placeIn } from "./neighbours.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface AddClipPayload extends Neighbours {
  track: string;
  /** The clip as it is written. Without an id it gets a new one, and so does each key or modifier without one. */
  clip: Obj;
  /** Its place in the track's clips. Default: in start order. */
  index?: number;
}

function placeOf(doc: ProjectDoc, p: AddClipPayload): number {
  const found = findTrack(doc, p.track);
  const clips = found?.track.clips ?? [];
  return placeIn(clips, p.index, p) ?? startOrderIndex(clips, Number(p.clip.from));
}

/** Adds a clip to a track. The inverse removes it. */
export const addClip: Operation<AddClipPayload> = {
  type: "addClip",
  about: {
    summary:
      "Adds a clip to a track. Missing ids (the clip's, its keys', its modifiers') are made up and the new clip's id is in the result. Undo removes it.",
    whenToUse: "To put a new element on a track. To cut an existing clip in two use splitClip.",
    verify: { kind: "frames", why: "Render the frames the new clip covers." },
    fields: {
      track:
        "The id of the track to add it to (visual for a component clip, audio for an audio clip).",
      clip: "The clip as project.json holds it: component (or asset for audio), from and duration in frames, props, and optionally transform, modifiers, name, label, and content time: offset (content frames skipped at its start, default 0), contentLength (default offset + duration) and seed (time.random's seed, default the clip's id).",
      index: "Its place in the track's clips, from 0. Default: in order of start frame.",
      after:
        "The id of the clip on the track it goes right after, or null for first. Wins over index when that clip is there.",
      before:
        "The id of the clip on the track it goes right before, or null for last, when after doesn't place it.",
    },
    example: {
      track: "main",
      clip: { component: "Rect", from: 200, duration: 30, props: { fill: "#3366ff" } },
    },
    refusals: [
      {
        when: "it would overlap another clip on the track",
        payload: { track: "main", clip: { component: "Rect", from: 100, duration: 30, props: {} } },
      },
      {
        when: "the track is locked",
        payload: { track: "locked", clip: { component: "Rect", from: 0, duration: 30, props: {} } },
      },
      {
        when: "the track doesn't exist",
        payload: { track: "nope", clip: { component: "Rect", from: 0, duration: 30, props: {} } },
      },
    ],
  },
  schema: z.object({
    track: idField,
    clip: z.record(z.string(), z.unknown()),
    index: z.number().int().min(0).optional(),
    ...neighbourFields,
  }) as z.ZodType<AddClipPayload>,

  validate(doc, p) {
    const found = findTrack(doc, p.track);
    if (!found) return noTrack(doc, p.track);
    if (p.clip.id !== undefined && (typeof p.clip.id !== "string" || p.clip.id === ""))
      return "A clip id must be a non-empty string";
    const frames = clipFramesProblem(p.clip);
    if (frames) return frames;
    if (p.clip.component !== undefined && p.clip.props === undefined)
      return {
        code: "addClip.refused",
        message: "The clip has no props: give them, or {} to leave each at its default.",
        field: "clip.props",
        accepted: { type: "addClip", payload: addClip.about?.example },
      };
    const n = found.track.clips.length;
    const gone = missingNeighbour(found.track.clips, p.index, p);
    if (gone) return noClip(doc, gone.id, gone.field);
    const at = placeIn(found.track.clips, p.index, p);
    if (at !== undefined && at > n) return indexProblem(at, found.track, n);
    return null;
  },

  apply(doc, p, ctx) {
    const { track, ti } = findTrack(doc, p.track) as NonNullable<ReturnType<typeof findTrack>>;
    const taken = takenIds(doc);
    let clip: Obj = p.clip.id === undefined ? { id: freshId(ctx, "c", taken), ...p.clip } : p.clip;
    clip = mapKeyed(clip, (v) => ({
      ...v,
      keyframes: v.keyframes.map((k) =>
        k.id === undefined ? { id: freshId(ctx, "k", taken), ...k } : k,
      ),
    }));
    if (Array.isArray(clip.modifiers))
      clip = {
        ...clip,
        modifiers: clip.modifiers.map((m) =>
          isObj(m) && m.id === undefined ? { id: freshId(ctx, "m", taken), ...m } : m,
        ),
      };
    const clips = [...track.clips];
    clips.splice(placeOf(doc, p), 0, clip);
    return withClips(doc, new Map([[ti, clips]]));
  },

  check(before, p, after, ctx) {
    const added = findTrack(after, p.track)?.track.clips[placeOf(before, p)];
    return clipResultProblem(before, after, new Set([String(added?.id)]), new Set([p.track]), ctx, {
      overlap: startElsewhere("clip.from"),
    });
  },

  invert(before, p, after) {
    const added = findTrack(after, p.track)?.track.clips[placeOf(before, p)];
    return { type: "removeClip", payload: { clip: String(added?.id) } };
  },
};

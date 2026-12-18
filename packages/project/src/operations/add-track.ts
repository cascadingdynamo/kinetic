import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { isObj, type Obj, takenIds } from "./clips.js";
import { freshId } from "./context.js";
import { type Neighbours, neighbourFields, neighbourProblem, placeIn } from "./neighbours.js";
import { newIdsResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";
import { copyOf } from "./values.js";

export interface AddTrackPayload extends Neighbours {
  /** The track as it is written: `kind` and `name` at least. Without an id it gets a new one; without clips, an empty list. */
  track: Obj;
  /** Its place in the tracks (layer order, the first drawn at the bottom). Default: last, on top. */
  index?: number;
}

const tracksIn = (doc: ProjectDoc): unknown[] => (Array.isArray(doc.tracks) ? doc.tracks : []);

const placeOf = (doc: ProjectDoc, p: AddTrackPayload): number =>
  placeIn(tracksIn(doc), p) ?? tracksIn(doc).length;

/** Adds a track. The inverse removes it. */
export const addTrack: Operation<AddTrackPayload> = {
  type: "addTrack",
  about: {
    summary: "Adds a track. Without an id it gets a new one (in the result). Undo removes it.",
    whenToUse:
      "To add a layer for clips. To rename it or set its flags later use setTrackMeta; to change the layer order use reorderTracks.",
    verify: {
      kind: "frames",
      why: "An empty track draws nothing: read the project back; with clips, render their frames.",
    },
    fields: {
      track:
        'The track as project.json holds it: name and kind ("visual" or "audio") at least, and clips (default: none).',
      index:
        "Its place in the tracks, from 0: the first is drawn at the bottom. Default: last, on top.",
    },
    example: { track: { name: "Overlay", kind: "visual" } },
    refusals: [
      {
        when: "the kind is not visual or audio",
        payload: { track: { name: "Video", kind: "video" } },
      },
    ],
  },
  schema: z.object({
    track: z.record(z.string(), z.unknown()),
    index: z.number().int().min(0).optional(),
    ...neighbourFields,
  }) as z.ZodType<AddTrackPayload>,

  validate(doc, p) {
    if (!Array.isArray(doc.tracks)) return say`tracks in project.json is not a list`;
    const t = p.track;
    if (t.kind !== "visual" && t.kind !== "audio")
      return say`A track's kind must be visual or audio`;
    if (typeof t.name !== "string") return say`A track needs a name (text)`;
    if (t.id !== undefined) {
      if (typeof t.id !== "string" || t.id === "")
        return say`A track id must be a non-empty string`;
      if (takenIds(doc).has(t.id))
        return say`The id ${quoted(t.id)} is already used in this project`;
    }
    if (t.clips !== undefined && !Array.isArray(t.clips))
      return say`A track's clips must be a list`;
    // its undo would remove clips under a lock, which the lock rule refuses
    if (t.locked === true && Array.isArray(t.clips) && t.clips.length > 0)
      return say`A new track can't be locked with clips on it. Add it unlocked, then lock it.`;
    const n = doc.tracks.length;
    const bad = neighbourProblem("addTrack", doc.tracks, p, t.id, takenIds(doc), "track", say``);
    if (bad) return bad;
    const at = placeIn(doc.tracks, p);
    if (at !== undefined && at > n)
      return say`index ${at} is past the end of the tracks (${n} tracks)`;
    return null;
  },

  apply(doc, p, ctx) {
    let track = copyOf(p.track);
    if (track.id === undefined) track = { id: freshId(ctx, "t", takenIds(doc)), ...track };
    if (track.clips === undefined) track = { ...track, clips: [] };
    const tracks = [...tracksIn(doc)];
    tracks.splice(placeOf(doc, p), 0, track);
    return { ...doc, tracks };
  },

  check(before, p, after, ctx) {
    const added = tracksIn(after)[placeOf(before, p)];
    const track = isObj(added) ? added : {};
    const clips = Array.isArray(track.clips) ? track.clips : [];
    return newIdsResultProblem(
      before,
      after,
      ctx,
      new Set(clips.map((c) => String(isObj(c) ? c.id : ""))),
      new Set([String(track.id)]),
    );
  },

  invert(before, p, after) {
    const added = tracksIn(after)[placeOf(before, p)];
    return { type: "removeTrack", payload: { track: String(isObj(added) ? added.id : "") } };
  },
};

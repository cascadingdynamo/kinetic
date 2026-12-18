import { joined, quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { idField, isObj } from "./clips.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface ReorderTracksPayload {
  /** Every track id once, in the new layer order (the first drawn at the bottom). */
  order: string[];
}

const idsOf = (doc: ProjectDoc): unknown[] =>
  (Array.isArray(doc.tracks) ? doc.tracks : []).map((t) => (isObj(t) ? t.id : undefined));

/** Puts the tracks in a new layer order; their clips stay as they are. The inverse puts the old order back. */
export const reorderTracks: Operation<ReorderTracksPayload> = {
  type: "reorderTracks",
  about: {
    summary:
      "Puts the tracks in a new layer order (the first is drawn at the bottom). Undo puts the old order back.",
    whenToUse:
      "To change which track draws on top of which. To move one clip to another track use moveClip.",
    verify: {
      kind: "frames",
      why: "Render the frames where clips of the tracks that changed places overlap: no other can look different.",
    },
    fields: { order: "Every track id once, in the new order." },
    example: { order: ["background", "locked", "main", "audio"] },
    refusals: [{ when: "a track is missing from the order", payload: { order: ["main"] } }],
  },
  schema: z.object({ order: z.array(idField) }) as z.ZodType<ReorderTracksPayload>,

  validate(doc, p) {
    const ids = idsOf(doc);
    if (ids.some((id) => typeof id !== "string")) return say`A track in project.json has no id`;
    const want = new Set(ids);
    const given = new Set(p.order);
    if (
      want.size !== ids.length ||
      given.size !== p.order.length ||
      p.order.length !== ids.length ||
      p.order.some((id) => !want.has(id))
    )
      return say`order must name every track once (${joined(ids.map(quoted), ", ")})`;
    return null;
  },

  apply(doc, p) {
    const byId = new Map((doc.tracks as { id: string }[]).map((t) => [t.id, t]));
    return { ...doc, tracks: p.order.map((id) => byId.get(id)) };
  },

  invert(before) {
    return { type: "reorderTracks", payload: { order: idsOf(before) } };
  },
};

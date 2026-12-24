import { z } from "zod";
import { frameField, idField } from "./clips.js";
import { findMarker, noMarker } from "./markers.js";
import { applyMembers, restoreMembersCall } from "./members.js";
import type { Operation } from "./types.js";

export interface MoveMarkerPayload {
  marker: string;
  frame: number;
}

/** Puts a marker at another frame. The inverse puts its old frame back exactly (`restoreMembers`). */
export const moveMarker: Operation<MoveMarkerPayload> = {
  type: "moveMarker",
  about: {
    summary: "Puts a marker at another frame. No clip or key moves with it. Undo puts it back.",
    whenToUse:
      "When the moment a marker stands for is at another frame. To move the clips timed to it too, use moveClips in the same batch, by the same frames.",
    verify: { kind: "none", why: "A marker draws nothing: nothing to render." },
    fields: {
      marker: "The id of the marker.",
      frame: "Its new frame, a frame of the video (0 or more). It may be past the end.",
    },
    example: { marker: "mk_drop", frame: 130 },
    refusals: [
      { when: "there is no such marker", payload: { marker: "nope", frame: 130 } },
      { when: "the frame is not whole", payload: { marker: "mk_drop", frame: 12.5 } },
    ],
  },
  schema: z.object({
    marker: idField,
    frame: frameField("frame"),
  }) as z.ZodType<MoveMarkerPayload>,

  validate(doc, p) {
    return findMarker(doc, p.marker) ? null : noMarker(doc, p.marker);
  },

  apply(doc, p) {
    return applyMembers(doc, [
      { target: { marker: p.marker }, changes: [{ name: "frame", value: p.frame }] },
    ]);
  },

  invert(before, p) {
    return restoreMembersCall(before, [{ target: { marker: p.marker }, names: ["frame"] }]);
  },
};

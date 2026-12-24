import { z } from "zod";
import { idField } from "./clips.js";
import { findMarker, noMarker } from "./markers.js";
import { applyMembers, restoreMembersCall } from "./members.js";
import type { Operation } from "./types.js";

export interface SetMarkerNamePayload {
  marker: string;
  /** null takes the name out. */
  name: string | null;
}

/** Names a marker. The inverse puts the old name back exactly (`restoreMembers`). */
export const setMarkerName: Operation<SetMarkerNamePayload> = {
  type: "setMarkerName",
  about: {
    summary: "Names a marker, or takes its name out. Undo puts the old name back.",
    whenToUse:
      "To rename a marker. Its id stays, so whatever names it by id still finds it. To put it at another frame use moveMarker.",
    verify: { kind: "none", why: "A marker draws nothing: nothing to render." },
    fields: { marker: "The id of the marker.", name: "Its new name; null takes it out." },
    example: { marker: "mk_drop", name: "Impact" },
    refusals: [{ when: "there is no such marker", payload: { marker: "nope", name: "Impact" } }],
  },
  schema: z.object({
    marker: idField,
    name: z.string({ error: "name must be text, or null to take it out" }).nullable(),
  }) as z.ZodType<SetMarkerNamePayload>,

  validate(doc, p) {
    return findMarker(doc, p.marker) ? null : noMarker(doc, p.marker);
  },

  apply(doc, p) {
    return applyMembers(doc, [
      { target: { marker: p.marker }, changes: [{ name: "name", value: p.name ?? undefined }] },
    ]);
  },

  invert(before, p) {
    return restoreMembersCall(before, [{ target: { marker: p.marker }, names: ["name"] }]);
  },
};

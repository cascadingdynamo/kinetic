import { z } from "zod";
import { idField } from "./clips.js";
import { findMarker, noMarker } from "./markers.js";
import { withMembers } from "./members.js";
import { neighboursAt, UNDO_ONLY } from "./neighbours.js";
import type { Operation } from "./types.js";

export interface RemoveMarkerPayload {
  marker: string;
  /** Undo-only: the list was there and empty before the marker was added, so it stays. */
  keepList?: boolean;
}

/** Removes a marker, and the list with the last one. The inverse adds it back at its place. */
export const removeMarker: Operation<RemoveMarkerPayload> = {
  type: "removeMarker",
  about: {
    summary: "Removes a marker. No clip or key changes. Undo puts it back.",
    whenToUse:
      "To take out a marker nothing is timed to any more. To put it at another frame use moveMarker.",
    verify: { kind: "none", why: "A marker draws nothing: nothing to render." },
    fields: { marker: "The id of the marker." },
    example: { marker: "mk_drop" },
    refusals: [{ when: "there is no such marker", payload: { marker: "nope" } }],
  },
  schema: z.object({
    marker: idField,
    keepList: z.literal(true).optional().meta(UNDO_ONLY),
  }) as z.ZodType<RemoveMarkerPayload>,

  validate(doc, p) {
    return findMarker(doc, p.marker) ? null : noMarker(doc, p.marker);
  },

  apply(doc, p) {
    const gone = findMarker(doc, p.marker);
    const list = (doc.markers as unknown[]).filter((m) => m !== gone);
    const value = list.length > 0 || p.keepList === true ? list : undefined;
    return withMembers(doc, [{ name: "markers", value }]);
  },

  invert(before, p, after) {
    const list = before.markers as unknown[];
    const marker = findMarker(before, p.marker);
    const keys = Object.keys(before);
    const at = keys.indexOf("markers");
    // a list that was last goes back last, whatever came or went before it since
    const placed = !Object.hasOwn(after, "markers") && at < keys.length - 1;
    return {
      type: "addMarker",
      payload: {
        marker,
        ...neighboursAt(list, list.indexOf(marker)),
        ...(placed ? { listIndex: at } : {}),
      },
    };
  },
};

import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { frameField, type Obj, takenIds } from "./clips.js";
import { freshId } from "./context.js";
import { markersOf } from "./markers.js";
import { withMembers } from "./members.js";
import { type Neighbours, neighbourFields, placeIn, UNDO_ONLY } from "./neighbours.js";
import { newIdsResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";
import { copyOf } from "./values.js";

export interface AddMarkerPayload extends Neighbours {
  /** The marker as it is written: `frame` at least. Without an id it gets a new one. */
  marker: Obj;
  /** Undo-only: where `markers` was among the project's members, when removing its last marker took
      it out and it wasn't last. A list made since stays where it is. */
  listIndex?: number;
}

/** The neighbours only say where it was. The order says nothing (ADR 0021), so without them it goes
    last, where a clip or a track would be refused (`neighbourProblem`). */
const placeOf = (doc: ProjectDoc, p: AddMarkerPayload): number => {
  const { length } = markersOf(doc);
  return Math.min(placeIn(markersOf(doc), p) ?? length, length);
};

/** Adds a marker (#753). The inverse removes it. */
export const addMarker: Operation<AddMarkerPayload> = {
  type: "addMarker",
  about: {
    summary:
      "Adds a marker: a frame of the video with a name, such as the moment of a goal. Without an id it gets a new one. Undo removes it.",
    whenToUse:
      "To keep a moment that clips or keys are timed to, so it can be found by name. To move it later use moveMarker; to rename it use setMarkerName.",
    verify: { kind: "none", why: "A marker draws nothing: nothing to render." },
    fields: {
      marker:
        "The marker as project.json holds it: frame at least (a frame of the video, 0 or more; it may be past the end), and name. Several markers may share a frame or a name.",
    },
    example: { marker: { name: "Goal", frame: 212 } },
    refusals: [
      { when: "the frame is below 0", payload: { marker: { name: "Goal", frame: -1 } } },
      { when: "the id is taken", payload: { marker: { id: "title", frame: 212 } } },
    ],
  },
  schema: z.object({
    marker: z.record(z.string(), z.unknown()),
    ...neighbourFields,
    listIndex: z.number().int().min(0).optional().meta(UNDO_ONLY),
  }) as z.ZodType<AddMarkerPayload>,

  validate(doc, p) {
    if (doc.markers !== undefined && !Array.isArray(doc.markers))
      return say`markers in project.json is not a list`;
    const { id, name, frame } = p.marker;
    if (id !== undefined && (typeof id !== "string" || id === ""))
      return say`A marker id must be a non-empty string`;
    if (!frameField("frame").safeParse(frame).success)
      return say`marker.frame must be a whole number of frames (0 or more)`;
    if (name !== undefined && typeof name !== "string") return say`marker.name must be text`;
    if (id !== undefined && takenIds(doc).has(id))
      return say`The id ${quoted(id)} is already used in this project. Give another, or leave it out.`;
    return null;
  },

  apply(doc, p, ctx) {
    let marker: Obj = copyOf(p.marker);
    if (marker.id === undefined) marker = { id: freshId(ctx, "mk", takenIds(doc)), ...marker };
    const list = [...markersOf(doc)];
    list.splice(placeOf(doc, p), 0, marker);
    const index =
      p.listIndex === undefined || doc.markers !== undefined ? {} : { index: p.listIndex };
    return withMembers(doc, [{ name: "markers", value: list, ...index }]);
  },

  check(before, _p, after, ctx) {
    return newIdsResultProblem(before, after, ctx);
  },

  invert(before, p, after) {
    const empty = Array.isArray(before.markers) && before.markers.length === 0;
    return {
      type: "removeMarker",
      payload: {
        marker: String(markersOf(after)[placeOf(before, p)]?.id),
        ...(empty ? { keepList: true } : {}),
      },
    };
  },
};

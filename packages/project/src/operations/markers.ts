/**
 * Named markers on the project's time (#753, ADR 0021): the shared parts of their operations. No
 * `markers` member means no markers; the list's order and its place in the file say nothing.
 */
import { joined, quoted, say } from "@kinetic/engine";
import { isObj, type Obj } from "./clips.js";
import { closest, type Refusal } from "./refusal.js";
import type { ProjectDoc } from "./types.js";

export const markersOf = (doc: ProjectDoc): Obj[] =>
  Array.isArray(doc.markers) ? doc.markers.filter(isObj) : [];

export const findMarker = (doc: ProjectDoc, id: string): Obj | undefined =>
  markersOf(doc).find((m) => m.id === id);

/** The most markers of one name a refusal lists. */
const MAX_NAMED = 5;

/** The refusal for a marker id `doc` doesn't hold: it lists the markers of that name, as a name may
    be given for an id, else the closest ids; each with its frame, which tells two of one name apart. */
export function noMarker(doc: ProjectDoc, id: string): Refusal {
  const all = markersOf(doc).filter((m): m is Obj & { id: string } => typeof m.id === "string");
  const keep = closest(
    all.map((m) => m.id),
    id,
  );
  const called = all.filter((m) => m.name === id);
  const shown = called.length > 0 ? called.slice(0, MAX_NAMED) : all.filter((m) => keep.has(m.id));
  const more = (called.length > 0 ? called : all).length - shown.length;
  const named = (m: Obj) =>
    say`${quoted(m.id)}${called.length === 0 && typeof m.name === "string" && m.name !== "" ? say` (${quoted(m.name)})` : ""}${
      typeof m.frame === "number" ? say` at frame ${m.frame}` : ""
    }`;
  return {
    code: "marker.notFound",
    message: say`There is no marker ${quoted(id)}. ${
      shown.length === 0
        ? say`The project has no markers: make one with addMarker.`
        : say`${called.length > 0 ? "Markers of that name" : "Markers"}: ${joined(shown.map(named), ", ")}${more > 0 ? say` and ${more} more` : ""}.`
    }`,
    field: "marker",
    accepted: shown.map((m) => m.id),
  };
}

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

/** The refusal for a marker id `doc` doesn't hold: it lists the markers of that name, as a name may
    be given for an id, else the closest ids. */
export function noMarker(doc: ProjectDoc, id: string): Refusal {
  const all = markersOf(doc).filter((m): m is Obj & { id: string } => typeof m.id === "string");
  const keep = closest(
    all.map((m) => m.id),
    id,
  );
  const called = all.filter((m) => m.name === id).slice(0, 5);
  const shown = called.length > 0 ? called : all.filter((m) => keep.has(m.id));
  const named = (m: Obj) =>
    typeof m.name === "string" && m.name !== ""
      ? say`${quoted(m.id)} (${quoted(m.name)})`
      : quoted(m.id);
  return {
    code: "marker.notFound",
    message: say`There is no marker ${quoted(id)}. ${
      shown.length === 0
        ? say`The project has no markers: make one with addMarker.`
        : say`Markers: ${joined(shown.map(named), ", ")}.`
    }`,
    field: "marker",
    accepted: shown.map((m) => m.id),
  };
}

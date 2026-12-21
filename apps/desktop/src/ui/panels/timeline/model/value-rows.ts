/**
 * The value rows of open clips (#685): one row a value, shared by every open clip of the track, in
 * the Inspector's order (`inspector/clip-values.ts`), each with the Inspector's name. A clip's
 * `rows` are then its track's: undefined where it doesn't animate the value. So drawing, pressing
 * and the arrow keys read one row number. Closed clips keep their boxes.
 */

import { userText } from "../../../../shared/strings/index.js";
import { keyTitle } from "../../../prop-words.js";
import type { ClipValue } from "../../inspector/clip-values.js";
import type { ClipBox, KeyMark, TimelineModel } from "./model.js";

type ValueName = ClipValue["name"];
export type ValuesOf = (clip: Readonly<Record<string, unknown>>) => readonly ClipValue[];

/** Each track's row names, by the track's index. */
export type RowNames = ReadonlyMap<number, readonly ValueName[]>;

/** The value at `path`; one the Inspector doesn't list goes last, under its code name in words. */
function valueAt(values: ReadonlyMap<string, ClipValue>, path: readonly string[]) {
  const id = JSON.stringify(path);
  const known = values.get(id);
  return known ?? { section: "other" as const, id, name: userText(keyTitle(path.at(-1) ?? "")) };
}

const byPath = (values: readonly ClipValue[]) =>
  new Map(values.map((v) => [JSON.stringify(v.path), v]));

/** The name of the value at `path` of a clip. */
export const valueNameAt = (values: readonly ClipValue[], path: readonly string[]): ValueName =>
  valueAt(byPath(values), path).name;

/** Puts `ids` into `order`, each new one after the one before it; where two clips disagree, the
    order already there stays. */
function merge(order: string[], ids: readonly string[]): void {
  const first = order.findIndex((id) => ids.includes(id));
  let at = first < 0 ? order.length : first;
  for (const id of ids) {
    const i = order.indexOf(id);
    if (i < 0) order.splice(at++, 0, id);
    else at = i + 1;
  }
}

export function alignRows(
  m: TimelineModel,
  expanded: ReadonlySet<string>,
  valuesOf: ValuesOf,
): { model: TimelineModel; rows: RowNames } {
  const open = new Map<number, { box: ClipBox; ids: (string | undefined)[] }[]>();
  const orders = new Map<number, Record<ClipValue["section"] | "other", string[]>>();
  const names = new Map<number, Map<string, ValueName>>();
  for (const clip of expanded) {
    const box = m.clips.get(clip);
    if (!box?.rows.length) continue;
    const values = valuesOf(box.source);
    const known = byPath(values);
    const order = orders.get(box.track) ?? { transform: [], content: [], modifiers: [], other: [] };
    orders.set(box.track, order);
    const named = names.get(box.track) ?? new Map<string, ValueName>();
    names.set(box.track, named);
    for (const s of ["transform", "content", "modifiers"] as const)
      merge(
        order[s],
        values.filter((v) => v.section === s).map((v) => v.id),
      );
    const ids = box.rows.map((path) => {
      if (!path) return undefined;
      const v = valueAt(known, path);
      if (v.section === "other" && !order.other.includes(v.id)) order.other.push(v.id);
      named.set(v.id, v.name);
      return v.id;
    });
    open.set(box.track, [...(open.get(box.track) ?? []), { box, ids }]);
  }
  if (open.size === 0) return { model: m, rows: new Map() };

  const rows = new Map<number, ValueName[]>();
  const clips = new Map(m.clips);
  const tracks = [...m.tracks];
  for (const [track, boxes] of open) {
    const order = orders.get(track);
    const named = names.get(track);
    const t = tracks[track];
    if (!order || !named || !t) continue;
    const shown = Object.values(order)
      .flat()
      .filter((id) => named.has(id));
    rows.set(
      track,
      shown.flatMap((id) => named.get(id) ?? []),
    );
    const slot = new Map(shown.map((id, i) => [id, i]));
    for (const { box, ids } of boxes) {
      const to = ids.map((id) => slot.get(id ?? "") ?? 0);
      const paths: (readonly string[] | undefined)[] = shown.map(() => undefined);
      box.rows.forEach((path, i) => {
        paths[to[i] ?? 0] = path;
      });
      const moved = (k: KeyMark): KeyMark => ({ ...k, row: to[k.row] ?? 0 });
      clips.set(box.id, {
        ...box,
        rows: paths,
        keys: box.keys.map(moved).sort((a, b) => a.frame - b.frame || a.row - b.row),
        ...(box.trimmedKeys ? { trimmedKeys: box.trimmedKeys.map(moved) } : {}),
      });
    }
    tracks[track] = { ...t, clips: t.clips.map((c) => clips.get(c.id) ?? c) };
  }
  return { model: { ...m, tracks, clips }, rows };
}

/** The rows a chosen key of an open clip is on, by the track's index. */
export function litRows(
  m: TimelineModel,
  expanded: ReadonlySet<string>,
  chosen: ReadonlySet<string>,
): ReadonlyMap<number, ReadonlySet<number>> {
  const lit = new Map<number, Set<number>>();
  if (chosen.size === 0) return lit;
  for (const clip of expanded) {
    const box = m.clips.get(clip);
    for (const k of box ? [...box.keys, ...(box.trimmedKeys ?? [])] : [])
      if (box && chosen.has(k.id)) lit.set(box.track, (lit.get(box.track) ?? new Set()).add(k.row));
  }
  return lit;
}

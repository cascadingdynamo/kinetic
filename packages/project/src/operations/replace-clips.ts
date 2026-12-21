import { say } from "@kinetic/engine";
import { z } from "zod";
import { withMutesBack, withoutGoneMutes } from "./clip-mutes.js";
import {
  clipResultProblem,
  findClip,
  findTrack,
  idField,
  indexProblem,
  isObj,
  noClip,
  noTrack,
  type Obj,
  startElsewhere,
  startOrderIndex,
  tracksOf,
  withClips,
} from "./clips.js";
import { clipPlace, type Neighbours, neighbourFields, placeIn } from "./neighbours.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

export interface ReplaceClipsPayload {
  /** Clips to take out. */
  remove: string[];
  /**
   * Clips to put in, each at its final place in its track (a clip with the same id is taken out
   * first). Without an index (an undo that follows a move, #282): where the clip with its id is
   * on that track now, else in start order, after the ones given an index. With neighbours (an
   * undo's): next to them when one is there (`neighbours.ts`).
   */
  put: ({ track: string; index?: number; clip: Obj } & Neighbours)[];
}

const idsOf = (p: ReplaceClipsPayload): Set<string> =>
  new Set([...p.remove, ...p.put.map((x) => String(x.clip.id))]);

/** The tracks a replace changes: those it takes clips from, and those it puts clips on. */
function touchedTracks(doc: ProjectDoc, p: ReplaceClipsPayload): Set<string> {
  const out = new Set(p.put.map((x) => x.track));
  for (const id of idsOf(p)) {
    const at = findClip(doc, id);
    if (at) out.add(at.track.id);
  }
  return out;
}

/** The puts by track index: clips the track holds now first (the others' places count them), then
    each track's in index order. */
function putsByTrack(
  doc: ProjectDoc,
  p: ReplaceClipsPayload,
): Map<number, ReplaceClipsPayload["put"]> {
  const out = new Map<number, ReplaceClipsPayload["put"]>();
  for (const x of p.put) {
    const ti = findTrack(doc, x.track)?.ti ?? -1;
    out.set(ti, [...(out.get(ti) ?? []), x]);
  }
  // the ones without an index last, in the order given
  const at = (x: ReplaceClipsPayload["put"][0]) =>
    findClip(doc, String(x.clip.id))?.track.id === x.track
      ? -1
      : (x.index ?? x.repairIndex ?? Number.POSITIVE_INFINITY);
  for (const list of out.values()) list.sort((a, b) => at(a) - at(b));
  return out;
}

/** Where a clip put without an index goes among `kept`: right after the last clip there that came
    before the clip with its id in `clips` (the track before), else in start order. */
function placeOf(clips: readonly unknown[], kept: readonly unknown[], clip: Obj): number {
  const was = clips.findIndex((c) => isObj(c) && c.id === clip.id);
  if (was < 0) return startOrderIndex(kept as Obj[], Number(clip.from));
  // a clip this call put back before it is a new object, known by its id; any other by itself, as
  // hand-written clips may share an id or have none (#259)
  const now = new Set(clips);
  const before = new Set(clips.slice(0, was).flatMap((c) => (isObj(c) ? [c, c.id] : [c])));
  let last = -1;
  kept.forEach((c, i) => {
    if (before.has(c) || (isObj(c) && !now.has(c) && before.has(c.id))) last = i;
  });
  return last + 1;
}

/** Where put `x` goes among `kept`: where its clip is now when the track holds it (`placeOf`; a
    split's or a trim's undo only replaces it), else by its neighbours, else at its index, else in
    start order. */
function putAt(
  clips: readonly unknown[],
  kept: readonly unknown[],
  x: ReplaceClipsPayload["put"][0],
) {
  if (clips.some((c) => isObj(c) && c.id === x.clip.id)) return placeOf(clips, kept, x.clip);
  return placeIn(kept, x) ?? placeOf(clips, kept, x.clip);
}

/**
 * Internal (the undo of a split, and of other changes to several clips at once): takes out the
 * clips named, then puts each clip given at its place; a clip taken out and not put back takes its
 * muted checks with it (`clip-mutes.ts`). The inverse puts back exactly the clips that were there,
 * at their places, with those muted checks, and takes out the ones that weren't.
 */
export const replaceClips: Operation<ReplaceClipsPayload> = {
  type: "replaceClips",
  internal: true,
  schema: z.object({
    remove: z.array(idField),
    put: z.array(
      z.object({
        track: idField,
        index: z.number().int().min(0).optional(),
        ...neighbourFields,
        clip: z.record(z.string(), z.unknown()),
      }),
    ),
  }) as z.ZodType<ReplaceClipsPayload>,

  validate(doc, p) {
    for (const id of p.remove) if (!findClip(doc, id)) return noClip(doc, id, "remove");
    for (const x of p.put) {
      if (typeof x.clip.id !== "string" || x.clip.id === "") return say`Each clip put needs an id`;
      if (!findTrack(doc, x.track)) return noTrack(doc, x.track, "put");
    }
    const ids = idsOf(p);
    for (const [ti, list] of putsByTrack(doc, p)) {
      const t = tracksOf(doc).find((x) => x === (doc.tracks as unknown[])[ti]);
      if (!t) continue; // a put on an unknown track is refused above
      const kept: unknown[] = t.clips.filter((c) => !(isObj(c) && ids.has(String(c.id))));
      for (const x of list) {
        const at = putAt(t.clips, kept, x);
        if (at > kept.length) return indexProblem(at, t, kept.length);
        kept.splice(at, 0, x.clip);
      }
    }
    return null;
  },

  check(before, p, after, ctx) {
    const put = new Set(p.put.map((x) => String(x.clip.id)));
    // the clip at fault is named by its place in `put`
    const at = (moved: { id: string }) => {
      const i = p.put.findIndex((x) => x.clip.id === moved.id);
      return i < 0 ? "put" : `put.${i}.clip.from`;
    };
    return clipResultProblem(before, after, put, touchedTracks(before, p), ctx, {
      overlap: startElsewhere(at),
    });
  },

  apply(doc, p) {
    const ids = idsOf(p);
    const puts = putsByTrack(doc, p);
    const changes = new Map<number, Obj[]>();
    (doc.tracks as unknown[]).forEach((t, ti) => {
      if (!isObj(t) || !Array.isArray(t.clips)) return;
      const clips = t.clips as unknown[];
      const kept = clips.filter((c) => !(isObj(c) && ids.has(String(c.id))));
      const list = puts.get(ti);
      if (kept.length === clips.length && !list) return;
      for (const x of list ?? []) kept.splice(putAt(clips, kept, x), 0, x.clip);
      changes.set(ti, kept as Obj[]);
    });
    return withoutGoneMutes(doc, withClips(doc, changes));
  },

  invert(before, p, after): OperationCall {
    const remove: string[] = [];
    const put: ReplaceClipsPayload["put"] = [];
    for (const id of idsOf(p)) {
      const at = findClip(before, id);
      // one still on its track goes back where it is: no neighbours, which it doesn't need
      const stays = at && findClip(after, id)?.track.id === at.track.id;
      if (at) put.push({ ...(stays ? { track: at.track.id } : clipPlace(at)), clip: at.clip });
      else remove.push(id);
    }
    return withMutesBack(before, after, { type: "replaceClips", payload: { remove, put } });
  },
};

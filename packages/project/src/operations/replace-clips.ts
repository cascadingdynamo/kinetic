import { z } from "zod";
import {
  clipRulesProblem,
  findClip,
  findTrack,
  idField,
  indexProblem,
  isObj,
  lockedProblem,
  noClip,
  noTrack,
  type Obj,
  tracksOf,
  withClips,
} from "./clips.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

export interface ReplaceClipsPayload {
  /** Clips to take out. */
  remove: string[];
  /** Clips to put in, each at its final place in its track (a clip with the same id is taken out first). */
  put: { track: string; index: number; clip: Obj }[];
}

const idsOf = (p: ReplaceClipsPayload): Set<string> =>
  new Set([...p.remove, ...p.put.map((x) => String(x.clip.id))]);

/** The puts by track index, each track's in index order. */
function putsByTrack(
  doc: ProjectDoc,
  p: ReplaceClipsPayload,
): Map<number, ReplaceClipsPayload["put"]> {
  const out = new Map<number, ReplaceClipsPayload["put"]>();
  for (const x of p.put) {
    const ti = findTrack(doc, x.track)?.ti ?? -1;
    out.set(ti, [...(out.get(ti) ?? []), x]);
  }
  for (const list of out.values()) list.sort((a, b) => a.index - b.index);
  return out;
}

/**
 * Internal (the undo of a split, and of other changes to several clips at once): takes out the
 * clips named, then puts each clip given at its place. The inverse puts back exactly the clips
 * that were there, at their places, and takes out the ones that weren't.
 */
export const replaceClips: Operation<ReplaceClipsPayload> = {
  type: "replaceClips",
  internal: true,
  schema: z.object({
    remove: z.array(idField),
    put: z.array(
      z.object({
        track: idField,
        index: z.number().int().min(0),
        clip: z.record(z.string(), z.unknown()),
      }),
    ),
  }) as z.ZodType<ReplaceClipsPayload>,

  validate(doc, p, ctx) {
    const touched = new Set<string>();
    for (const id of p.remove) {
      const at = findClip(doc, id);
      if (!at) return noClip(id);
      touched.add(at.track.id);
    }
    for (const x of p.put) {
      if (typeof x.clip.id !== "string" || x.clip.id === "") return "Each clip put needs an id";
      if (!findTrack(doc, x.track)) return noTrack(x.track);
      touched.add(x.track);
      const old = findClip(doc, x.clip.id);
      if (old) touched.add(old.track.id);
    }
    for (const id of touched) {
      const t = findTrack(doc, id)?.track;
      const locked = t ? lockedProblem(t) : null;
      if (locked) return locked;
    }
    const ids = idsOf(p);
    for (const [ti, list] of putsByTrack(doc, p)) {
      const t = tracksOf(doc).find((x) => x === (doc.tracks as unknown[])[ti]);
      if (!t) continue; // a put on an unknown track is refused above
      let n = t.clips.filter((c) => !(isObj(c) && ids.has(String(c.id)))).length;
      for (const x of list) {
        if (x.index > n) return indexProblem(x.index, t, n);
        n++;
      }
    }
    const after = this.apply(doc, p, ctx);
    return clipRulesProblem(after, new Set(p.put.map((x) => String(x.clip.id))), touched);
  },

  apply(doc, p) {
    const ids = idsOf(p);
    const puts = putsByTrack(doc, p);
    const changes = new Map<number, Obj[]>();
    (doc.tracks as unknown[]).forEach((t, ti) => {
      if (!isObj(t) || !Array.isArray(t.clips)) return;
      const kept = (t.clips as unknown[]).filter((c) => !(isObj(c) && ids.has(String(c.id))));
      const list = puts.get(ti);
      if (kept.length === t.clips.length && !list) return;
      for (const x of list ?? []) kept.splice(x.index, 0, x.clip);
      changes.set(ti, kept as Obj[]);
    });
    return withClips(doc, changes);
  },

  invert(before, p): OperationCall {
    const remove: string[] = [];
    const put: ReplaceClipsPayload["put"] = [];
    for (const id of idsOf(p)) {
      const at = findClip(before, id);
      if (at) put.push({ track: at.track.id, index: at.ci, clip: at.clip });
      else remove.push(id);
    }
    return { type: "replaceClips", payload: { remove, put } };
  },
};

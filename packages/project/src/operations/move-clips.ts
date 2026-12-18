import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { type MoveGroup, nearestFreeDelta } from "../placement.js";
import {
  type ClipAt,
  clipResultProblem,
  findClip,
  idField,
  indexProblem,
  isObj,
  noClip,
  type Obj,
  startOrderIndex,
  type Track,
  withClips,
} from "./clips.js";
import { moved } from "./move-clip.js";
import { clipPlace } from "./neighbours.js";
import type { Reason, Refusal } from "./refusal.js";
import { sameDocument } from "./self-check.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

export interface MoveClipsPayload {
  /** The clips to move together, each once. */
  clips: string[];
  /** How many frames every clip moves (negative: earlier). Default 0. */
  by?: number;
  /** How many places in the track order every clip moves (positive: down). Default 0. */
  tracks?: number;
  /**
   * Each clip's place in its track's clips afterwards, in the order of `clips`. Default: where it
   * was on its own track, in start order on another.
   */
  indexes?: number[];
}

/** The track at `ti` in the document's tracks, if it is one a clip can be on. */
function trackAt(doc: ProjectDoc, ti: number): { track: Track; ti: number } | undefined {
  const t = Array.isArray(doc.tracks) ? (doc.tracks as unknown[])[ti] : undefined;
  if (!isObj(t) || typeof t.id !== "string" || !Array.isArray(t.clips)) return undefined;
  if (t.kind !== "visual" && t.kind !== "audio") return undefined;
  return { track: t as Track, ti };
}

/**
 * Why clip `id` (on the track at `ti`) can't move `p.tracks` places: there is no track there
 * (`accepted`: the steps every named clip can take, `lo` to `hi`), or the track there can't
 * hold clips (a kind Kinetic doesn't know).
 */
function trackProblem(doc: ProjectDoc, p: MoveClipsPayload, id: string, ti: number): Refusal {
  const all = doc.tracks as unknown[];
  const to = ti + (p.tracks ?? 0);
  if (to >= 0 && to < all.length) {
    const t = all[to];
    const name = isObj(t) && typeof t.id === "string" ? quoted(t.id) : to + 1;
    return {
      code: "moveClips.unreadableTrack",
      message: say`Track ${name} can't hold clips: its kind is not visual or audio. Fix it in project.json, or move the clips by another number of tracks.`,
      field: "tracks",
    };
  }
  const places = p.clips.map((c) => (findClip(doc, c) as ClipAt).ti);
  const lo = 0 - Math.min(...places);
  const hi = all.length - 1 - Math.max(...places);
  return {
    code: "moveClips.noTrack",
    message: say`Clip ${quoted(id)} is on track ${ti + 1} of ${all.length}: there is no track ${Math.abs(to - ti)} ${to > ti ? "below" : "above"} it. tracks may be ${lo} to ${hi}.`,
    field: "tracks",
    accepted: { lo, hi },
  };
}

/** Each named clip where it is (`validate` checked that every one is there). */
const placesOf = (doc: ProjectDoc, p: MoveClipsPayload): ClipAt[] =>
  p.clips.map((id) => findClip(doc, id) as ClipAt);

const spanOf = (c: Obj) => ({ from: Number(c.from), end: Number(c.from) + Number(c.duration) });

/**
 * The move as the placement rule takes it: for each track the clips land on, the moved clips
 * landing there (where they are now) and its clips that stay.
 */
function groupsOf(doc: ProjectDoc, p: MoveClipsPayload): MoveGroup[] {
  const ids = new Set(p.clips);
  const step = p.tracks ?? 0;
  const byTrack = new Map<
    number,
    { moved: { from: number; end: number }[]; others: { from: number; end: number }[] }
  >();
  for (const at of placesOf(doc, p)) {
    const to = trackAt(doc, at.ti + step);
    if (!to) continue;
    let g = byTrack.get(to.ti);
    if (!g) {
      const stay = to.track.clips.filter((c) => isObj(c) && !ids.has(String(c.id)));
      g = { moved: [], others: stay.map(spanOf) };
      byTrack.set(to.ti, g);
    }
    g.moved.push(spanOf(at.clip));
  }
  return [...byTrack.values()];
}

/** Each moved clip, shifted, with the track it goes on and its place there (null: the default). */
function landings(doc: ProjectDoc, p: MoveClipsPayload) {
  const by = p.by ?? 0;
  const step = p.tracks ?? 0;
  return placesOf(doc, p).map((at, i) => ({
    at,
    to: at.ti + step,
    clip: moved(at.clip, Number(at.clip.from) + by),
    index: p.indexes?.[i] ?? (step === 0 ? at.ci : null),
  }));
}

/**
 * Moves several clips together: each by the same number of frames and the same number of
 * tracks, keys and all (spec §7.1), as a selection is dragged on the Timeline. The clips moved
 * together are never each other's obstacles, so clips side by side move as one where moveClip
 * one at a time would refuse the first into the second; an overlap with a clip that stays names
 * the nearest `by` that fits for all of them (`nearestFreeDelta`, the Timeline's rule too). The
 * inverse moves them back, each to its place.
 */
export const moveClips: Operation<MoveClipsPayload> = {
  type: "moveClips",
  about: {
    summary:
      "Moves several clips together by the same number of frames, the same number of tracks, or both. Their keys move with them. Undo moves them back.",
    whenToUse:
      "To move a set of clips as one (a selection, clips side by side). For one clip use moveClip; to change a length use trimClip.",
    verify: {
      kind: "frames",
      why: "Render the frames the clips left and the frames they cover now.",
    },
    fields: {
      clips: "The ids of the clips to move, each once (at least one).",
      by: "How many frames every clip moves: positive later, negative earlier. Default 0.",
      tracks:
        "How many tracks every clip moves, each a place in the track order: positive down, negative up. Default 0.",
      indexes:
        "Each clip's place in its track's clips afterwards, from 0, in the order of clips. Default: where it was on its own track, in start order on another.",
    },
    example: { clips: ["title", "box"], by: 30 },
    refusals: [
      { when: "neither by nor tracks is given", payload: { clips: ["box"] } },
      { when: "a clip would overlap a clip that stays", payload: { clips: ["box"], by: -90 } },
      {
        when: "a clip or one of its keys would go before frame 0",
        payload: { clips: ["box"], by: -1000 },
      },
      { when: "there is no track that many places away", payload: { clips: ["box"], tracks: 5 } },
      {
        when: 'the track there is of a kind Kinetic doesn\'t know (here a track of kind "notes" below Main)',
        doc: (d) => ({
          ...d,
          tracks: (d.tracks as unknown[]).toSpliced(2, 0, {
            id: "notes",
            name: "Notes",
            kind: "notes",
            clips: [],
          }),
        }),
        payload: { clips: ["box"], tracks: 1 },
      },
    ],
  },
  schema: z.object({
    clips: z.array(idField).min(1),
    by: z
      .number({ error: "by must be a whole number of frames" })
      .int({ error: "by must be a whole number of frames" })
      .optional(),
    tracks: z.number().int().optional(),
    indexes: z.array(z.number().int().min(0)).optional(),
  }) as z.ZodType<MoveClipsPayload>,

  validate(doc, p): Reason {
    if (p.by === undefined && p.tracks === undefined)
      return say`Give the clips a number of frames (by), of tracks (tracks), or both`;
    if (p.indexes && p.indexes.length !== p.clips.length)
      return {
        code: "moveClips.indexes",
        message: say`indexes has ${p.indexes.length} places for ${p.clips.length} clips: give one per clip, or none`,
        field: "indexes",
      };
    const seen = new Set<string>();
    for (const [i, id] of p.clips.entries()) {
      if (seen.has(id))
        return {
          code: "moveClips.repeated",
          message: say`Clip ${quoted(id)} is named twice in clips: name each clip once`,
          field: `clips.${i}`,
        };
      seen.add(id);
      const at = findClip(doc, id);
      if (!at) return noClip(doc, id, `clips.${i}`);
      if (p.tracks && !trackAt(doc, at.ti + p.tracks)) return trackProblem(doc, p, id, at.ti);
    }
    // a clip stays at frame 0 or later; its keys may go before it (placement.ts, ClipSpan)
    const floor = Math.max(...placesOf(doc, p).map((at) => -Number(at.clip.from)));
    if ((p.by ?? 0) < floor) {
      // what would work: the placement rule's answer, which also clears the clips that stay
      const fits = nearestFreeDelta(groupsOf(doc, p), p.by ?? 0);
      return {
        code: "moveClips.beforeZero",
        message: say`A clip would go before frame 0. The nearest move that fits every clip is by ${fits}.`,
        field: "by",
        accepted: fits,
      };
    }
    if (p.indexes) {
      // as replaceClips: each track's places in order, each at most the clips there by then
      const ids = new Set(p.clips);
      const byTrack = new Map<number, number[]>();
      for (const l of landings(doc, p))
        byTrack.set(l.to, [...(byTrack.get(l.to) ?? []), l.index as number]);
      for (const [ti, list] of byTrack) {
        const t = (trackAt(doc, ti) as { track: Track }).track;
        let n = t.clips.filter((c) => !(isObj(c) && ids.has(String(c.id)))).length;
        for (const index of list.sort((a, b) => a - b)) {
          if (index > n) return indexProblem(index, t, n);
          n++;
        }
      }
    }
    return null;
  },

  apply(doc, p) {
    const ids = new Set(p.clips);
    const ts = doc.tracks as unknown[];
    const all = landings(doc, p);
    const changes = new Map<number, Obj[]>();
    // every moved clip out first, so the ones moved together never meet half-way
    const touched = new Set([...all.map((l) => l.at.ti), ...all.map((l) => l.to)]);
    for (const ti of touched)
      changes.set(
        ti,
        ((ts[ti] as Track).clips as unknown[]).filter(
          (c) => !(isObj(c) && ids.has(String(c.id))),
        ) as Obj[],
      );
    // then each in: given places first, by place; the rest in start order
    const placed = all
      .filter((l) => l.index !== null)
      .sort((a, b) => (a.index as number) - (b.index as number));
    for (const l of placed) (changes.get(l.to) as Obj[]).splice(l.index as number, 0, l.clip);
    const rest = all
      .filter((l) => l.index === null)
      .sort((a, b) => Number(a.clip.from) - Number(b.clip.from));
    for (const l of rest) {
      const list = changes.get(l.to) as Obj[];
      list.splice(startOrderIndex(list, Number(l.clip.from)), 0, l.clip);
    }
    return withClips(doc, changes);
  },

  check(before, p, after, ctx) {
    const tracks = new Set<string>();
    for (const l of landings(before, p)) {
      tracks.add(l.at.track.id);
      tracks.add((trackAt(before, l.to) as { track: Track }).track.id);
    }
    return clipResultProblem(before, after, new Set(p.clips), tracks, ctx, {
      overlap: () => {
        const fits = nearestFreeDelta(groupsOf(before, p), p.by ?? 0);
        return {
          field: "by",
          accepted: fits,
          says: say`The nearest move that fits every clip is by ${fits}.`,
        };
      },
    });
  },

  invert(before, p, after): OperationCall {
    const by = p.by ?? 0;
    const step = p.tracks ?? 0;
    const was = placesOf(before, p);
    // each kept between the same clips: their places need no undo, and an index could go stale
    const kept =
      step === 0 &&
      was.every((at) => {
        const now = findClip(after, String(at.clip.id));
        return now?.ti === at.ti && sameDocument(clipPlace(now), clipPlace(at));
      });
    return {
      type: "moveClips",
      payload: {
        clips: p.clips,
        by: by === 0 ? 0 : -by,
        ...(step !== 0 ? { tracks: -step } : {}),
        ...(kept ? {} : { indexes: was.map((at) => at.ci) }),
      },
    };
  },
};

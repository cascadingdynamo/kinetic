import { type Animatable, PROP_KIND_TRAITS, resolveAnimatable, say } from "@kinetic/engine";
import { z } from "zod";
import { splitRange } from "../placement.js";
import {
  clipResultProblem,
  findClip,
  frameField,
  idField,
  isObj,
  type Keyed,
  mapKeyed,
  noClip,
  type Obj,
  type Place,
  takenIds,
  withClips,
} from "./clips.js";
import { freshId, type OperationContext } from "./context.js";
import { offsetOf, withOffset } from "./trim-clip.js";
import type { Operation } from "./types.js";
import { defAtPlace } from "./values.js";

export interface SplitClipPayload {
  clip: string;
  /** The first frame of the second half: inside the clip, after its first frame. */
  at: number;
}

type Interp = "number" | "int" | "color" | "discrete";

/**
 * How a keyframed value in this place is resolved between keys, if known (the definition as the
 * value operations find it: built-ins first, then the table; modifier props from the registry).
 */
function interpOf(clip: Obj, at: Place, ctx: OperationContext): Interp | undefined {
  const def = defAtPlace(clip, at, ctx);
  const interp = def ? PROP_KIND_TRAITS[def.kind]?.interp : undefined;
  return interp === "none" ? undefined : interp;
}

/**
 * Whether a key at the cut, with the value resolved there, leaves the segment it cuts drawing
 * exactly the same frames: true for held values, and for linear numbers. An eased segment, a
 * whole-number one (rounded at the cut) and a colour (rounded per channel) would change.
 */
function cutIsExact(interp: Interp | undefined, easing: unknown): boolean {
  if (interp === "discrete") return true;
  return interp === "number" && (easing === undefined || easing === "linear");
}

/**
 * The keys of each half. Each half keeps the keys that shape its own frames. Where the cut falls
 * between two keys, both halves get a key at the cut with the value resolved there when that
 * changes nothing; otherwise each keeps the key on the other side of the cut, outside the clip,
 * where it keeps shaping the motion at the edge (as after a trim). Either way both halves draw the
 * frames the clip drew.
 */
function splitKeys(
  v: Keyed,
  cut: number,
  interp: Interp | undefined,
  newKey: () => string,
): [Obj[], Obj[]] {
  const kfs = v.keyframes;
  const frame = (k: Obj | undefined) => Number(k?.frame);
  const on = kfs.findIndex((k) => frame(k) === cut);
  if (on >= 0) return [kfs.slice(0, on + 1), kfs.slice(on)];
  const next = kfs.findIndex((k) => frame(k) > cut);
  if (next < 0) return [kfs, kfs.slice(-1)];
  if (next === 0) return [kfs.slice(0, 1), kfs];
  const a = kfs[next - 1] as Obj;
  if (interp !== undefined && cutIsExact(interp, a.easing)) {
    const value = resolveAnimatable(v as Animatable<unknown>, cut, interp);
    const key = (): Obj => ({
      id: newKey(),
      frame: cut,
      value,
      ...(a.easing !== undefined ? { easing: a.easing } : {}),
    });
    return [
      [...kfs.slice(0, next), key()],
      [key(), ...kfs.slice(next)],
    ];
  }
  return [kfs.slice(0, next + 1), kfs.slice(next - 1)];
}

/**
 * The content time of the halves (ADR 0014): both store the clip's content length (its
 * `contentLength`, else offset + duration), so a later end trim of either half changes nothing it
 * draws; the first keeps its `offset`, the second starts that much further into the content, with
 * the clip's seed. An audio clip has only `offset`.
 */
function contentOfHalves(
  clip: Obj,
  first: Obj,
  second: Obj,
  cut: number,
  visual: boolean,
): [Obj, Obj] {
  const from = Number(clip.from);
  const offset = offsetOf(clip);
  const secondHalf = withOffset(second, offset + cut - from);
  if (!visual) return [first, secondHalf];
  const length =
    clip.contentLength === undefined ? offset + Number(clip.duration) : Number(clip.contentLength);
  // both halves store it: the second's own default (offset + duration) would follow its end, so
  // a later end trim of it would change what it draws
  return [
    { ...first, contentLength: length },
    {
      ...secondHalf,
      contentLength: length,
      seed: clip.seed === undefined ? String(clip.id) : clip.seed,
    },
  ];
}

/** The two halves of the clip: the first keeps the clip's id and the ids of its keys. */
function halves(
  clip: Obj,
  cut: number,
  ctx: OperationContext,
  taken: Set<string>,
  visual: boolean,
): [Obj, Obj] {
  const from = Number(clip.from);
  const end = from + Number(clip.duration);
  const seconds = new Map<Keyed, Obj[]>();
  const newKey = () => freshId(ctx, "k", taken);
  const first = mapKeyed(clip, (v, at) => {
    const [a, b] = splitKeys(v, cut, interpOf(clip, at, ctx), newKey);
    // keys the halves share get a new id in the second half: key ids are unique in a project
    seconds.set(
      v,
      b.map((k) => (a.includes(k) ? { ...k, id: newKey() } : k)),
    );
    return { ...v, keyframes: a };
  });
  let second = mapKeyed(clip, (v) => ({ ...v, keyframes: seconds.get(v) ?? v.keyframes }));
  if (Array.isArray(second.modifiers))
    second = {
      ...second,
      modifiers: second.modifiers.map((m) =>
        isObj(m) && "id" in m ? { ...m, id: freshId(ctx, "m", taken) } : m,
      ),
    };
  return contentOfHalves(
    clip,
    { ...first, duration: cut - from },
    { ...second, id: freshId(ctx, "c", taken), from: cut, duration: end - cut },
    cut,
    visual,
  );
}

/**
 * Cuts a clip in two at a frame. The second half is a new clip right after the first in the
 * track, with new ids for itself, its modifiers and its keys; both halves draw the frames the
 * clip drew (spec §4.1), keys and code alike: the halves keep the clip's content time and random
 * seed (ADR 0014). The inverse puts the clip back as it was.
 */
export const splitClip: Operation<SplitClipPayload> = {
  type: "splitClip",
  about: {
    summary:
      "Cuts a clip in two at a frame. The second half is a new clip (new ids) right after the first; both halves draw the same frames as before, keyframed and code-drawn alike: both store the clip's content length (`contentLength`, so trimming either half's end later changes nothing it draws), and the second half gets an `offset` further into the content and the clip's `seed`. Undo joins them back.",
    whenToUse:
      "To cut a clip in two at a frame, so each half can be changed on its own. To shorten a clip use trimClip.",
    verify: {
      kind: "frames",
      why: "Both halves draw what the clip drew: render the frames around the cut.",
    },
    fields: {
      clip: "The id of the clip to split.",
      at: "The first frame of the second half, in project frames: inside the clip, after its first frame.",
    },
    example: { clip: "title", at: 45 },
    refusals: [{ when: "the frame is not inside the clip", payload: { clip: "title", at: 0 } }],
  },
  schema: z.object({ clip: idField, at: frameField("at") }) as z.ZodType<SplitClipPayload>,

  validate(doc, p) {
    const at = findClip(doc, p.clip);
    if (!at) return noClip(doc, p.clip);
    const from = Number(at.clip.from);
    // the frames the Timeline offers too (placement.ts)
    const room = splitRange({ from, end: from + Number(at.clip.duration) });
    if (!room) return say`A clip 1 frame long can't be split`;
    if (!(p.at >= room.lo && p.at <= room.hi))
      return say`Split at a frame inside the clip (${room.lo} to ${room.hi})`;
    return null;
  },

  apply(doc, p, ctx) {
    const at = findClip(doc, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const clips = [...at.track.clips];
    const visual = at.track.kind === "visual";
    clips.splice(at.ci, 1, ...halves(at.clip, p.at, ctx, takenIds(doc), visual));
    return withClips(doc, new Map([[at.ti, clips]]));
  },

  check(before, p, after, ctx) {
    const first = findClip(after, p.clip);
    const newId = String(first?.track.clips[first.ci + 1]?.id);
    const halves = new Set([p.clip, newId]);
    // the new half came from the clip: errors the clip already had are not new
    return clipResultProblem(before, after, halves, new Set([first?.track.id ?? ""]), ctx, {
      sources: new Set([p.clip]),
    });
  },

  invert(before, p, after) {
    const at = findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const second = findClip(after, p.clip);
    const newId = String(second?.track.clips[second.ci + 1]?.id);
    return {
      type: "replaceClips",
      // its clip stays on the track: put back where it is (no neighbours, which it doesn't need)
      payload: { remove: [newId], put: [{ track: at.track.id, clip: at.clip }] },
    };
  },
};

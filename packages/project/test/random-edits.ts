/**
 * Random edits for the seeded tests (text-fuzz, check-scope equivalence): a call that fits the
 * document now, from most operations a user or agent makes. Many are refused, which is fine.
 * Some values are -0 and some objects have an own "__proto__" key, as a hand-written file may
 * (#264): every operation must keep them and its undo give them back.
 */
import type { OperationCall, ProjectDoc, Touched } from "../src/index.js";
import { isKeyFrameLeaf } from "../src/touched.js";

type Obj = Record<string, unknown>;

/** The value at `path` in `v`, a list with ids stepped by id as `Touched` names them. */
const at = (v: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((x, k) => {
    if (Array.isArray(x)) return x.find((i) => (i as Obj | null)?.id === k);
    return x && typeof x === "object" ? (x as Obj)[k] : undefined;
  }, v);

/** Clip `id` of `doc`, on whichever track it sits. */
export const clipOf = (doc: ProjectDoc, id: string): Obj | undefined => {
  for (const tr of (doc as { tracks?: { clips?: Obj[] }[] }).tracks ?? []) {
    const c = tr.clips?.find((x) => x.id === id);
    if (c) return c;
  }
  return undefined;
};

/** A keyframe must move by exactly the clip's moves. In these tests a trim only cuts inward
    or undoes such a cut, so from and offset change equally and the key stays put. */
export const ridesClip = (
  calls: readonly OperationCall[],
  t: Touched,
  before: ProjectDoc,
  after: ProjectDoc,
): boolean => {
  if ("file" in t || !isKeyFrameLeaf(t.path) || !t.clip) return false;
  const clip = t.clip;
  const moves = (c: OperationCall) => {
    const p = c.payload as { clip?: string; clips?: unknown };
    return c.type === "moveClip"
      ? p.clip === clip
      : c.type === "moveClips" && Array.isArray(p.clips) && p.clips.includes(clip);
  };
  if (!calls.some(moves)) return false;
  const c0 = clipOf(before, clip);
  const c1 = clipOf(after, clip);
  const k0 = at(c0, t.path);
  const k1 = at(c1, t.path);
  return (
    typeof c0?.from === "number" &&
    typeof c1?.from === "number" &&
    typeof k0 === "number" &&
    typeof k1 === "number" &&
    k1 - k0 === c1.from - Number(c1.offset ?? 0) - (c0.from - Number(c0.offset ?? 0))
  );
};

/** mulberry32: a small seeded generator, the same numbers on every machine. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One random call that fits the document; many are refused, which is fine (and checked). */
export function randomCall(
  doc: ProjectDoc,
  rnd: () => number,
  n: number,
  markers = true,
): OperationCall | null {
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T | undefined => xs[Math.floor(rnd() * xs.length)];
  const tracks = (Array.isArray(doc.tracks) ? doc.tracks : []) as Obj[];
  const clips = tracks.flatMap((t) =>
    (Array.isArray(t.clips) ? (t.clips as Obj[]) : []).map((c) => ({ t, c })),
  );
  const visual = clips.filter((x) => x.t.kind === "visual");
  const one = pick(clips);
  const v = pick(visual);
  const from = (x: { c: Obj }) => Number(x.c.from);
  const dur = (x: { c: Obj }) => Number(x.c.duration);
  const modsOf = (x: { c: Obj }) => (Array.isArray(x.c.modifiers) ? (x.c.modifiers as Obj[]) : []);
  const assets = (Array.isArray(doc.assets) ? doc.assets : []) as Obj[];
  /** Now and then -0 instead of 0. */
  const zero = () => (rnd() < 0.5 ? -0 : 0);
  /** Now and then an extra member holding an own "__proto__" key, as JSON.parse makes it. */
  const odd = (): Obj =>
    rnd() < 0.3 ? { x: JSON.parse(`{"__proto__": {"a": ${rnd() < 0.5 ? "-0" : "1"}}}`) } : {};
  switch (int(0, markers ? 25 : 21)) {
    case 0:
      return one ? { type: "moveClip", payload: { clip: one.c.id, from: int(0, 300) } } : null;
    case 1: {
      const other = pick(tracks.filter((t) => one && t.kind === one.t.kind && t.id !== one.t.id));
      return one && other
        ? { type: "moveClip", payload: { clip: one.c.id, track: other.id, from: int(0, 300) } }
        : null;
    }
    case 2:
      return one
        ? {
            type: "trimClip",
            payload: {
              clip: one.c.id,
              edge: rnd() < 0.5 ? "end" : "start",
              frame: from(one) + int(1, Math.max(1, dur(one) - 1)),
            },
          }
        : null;
    case 3:
      return v && dur(v) > 1
        ? { type: "splitClip", payload: { clip: v.c.id, at: from(v) + int(1, dur(v) - 1) } }
        : null;
    case 4:
      return one ? { type: "setClipMeta", payload: { clip: one.c.id, name: `n${n}` } } : null;
    case 5:
      return one ? { type: "removeClip", payload: { clip: one.c.id } } : null;
    case 6: {
      const t = pick(tracks.filter((x) => x.kind === "visual"));
      return t
        ? {
            type: "addClip",
            payload: {
              track: t.id,
              clip: {
                component: "Box",
                from: int(0, 400),
                duration: int(2, 20),
                props: rnd() < 0.3 ? { size: zero() } : {},
                ...odd(),
              },
            },
          }
        : null;
    }
    case 7: {
      const order = tracks.map((t) => t.id);
      for (let i = order.length - 1; i > 0; i--) {
        const j = int(0, i);
        [order[i], order[j]] = [order[j], order[i]];
      }
      return { type: "reorderTracks", payload: { order } };
    }
    case 8:
      return {
        type: "addTrack",
        payload: { track: { name: `T${n}`, kind: rnd() < 0.7 ? "visual" : "audio" } },
      };
    case 9: {
      const t = pick(tracks);
      return t ? { type: "removeTrack", payload: { track: t.id } } : null;
    }
    case 10:
      // a new frame rate rescales every frame value (#107): its undo must keep others' work
      return rnd() < 0.5
        ? { type: "updateSettings", payload: { fps: pick([24, 25, 50, 60]) } }
        : {
            type: "updateSettings",
            payload: { background: `#${int(0, 0xffffff).toString(16).padStart(6, "0")}` },
          };
    case 11:
      return v
        ? {
            type: "setAnimated",
            payload: { clip: v.c.id, path: ["transform", "x"], animated: true, frame: from(v) },
          }
        : null;
    case 12:
      return v
        ? {
            type: "setKeyframe",
            payload: {
              clip: v.c.id,
              path: ["transform", "x"],
              frame: from(v) + int(0, Math.max(0, dur(v) - 1)),
              value: rnd() < 0.2 ? zero() : int(-50, 50),
            },
          }
        : null;
    case 13:
      return v
        ? { type: "addModifier", payload: { clip: v.c.id, modifier: { type: "Shadow" } } }
        : null;
    case 14: {
      const m = v && pick(modsOf(v));
      return v && m ? { type: "removeModifier", payload: { clip: v.c.id, modifier: m.id } } : null;
    }
    case 15: {
      const m = v && pick(modsOf(v));
      return v && m
        ? {
            type: "moveModifier",
            payload: { clip: v.c.id, modifier: m.id, index: int(0, modsOf(v).length - 1) },
          }
        : null;
    }
    case 16:
      return {
        type: "addAsset",
        payload: { asset: { type: "image", path: `img/x${n}.png`, ...odd() } },
      };
    case 17: {
      const a = pick(assets);
      return a ? { type: "removeAsset", payload: { asset: a.id } } : null;
    }
    case 18:
      return v
        ? { type: "setProp", payload: { clip: v.c.id, path: ["props", "size"], value: int(1, 99) } }
        : null;
    case 19: {
      const two = [pick(clips), pick(clips)].flatMap((x) => (x ? [x.c.id] : []));
      return two.length > 0
        ? { type: "moveClips", payload: { clips: [...new Set(two)], by: int(-40, 40) } }
        : null;
    }
    case 20: {
      // now and then the path an asset has already, its own or another's
      const a = pick(assets);
      const path = rnd() < 0.3 ? pick(assets)?.path : `img/y${n}.png`;
      return a ? { type: "setAssetPath", payload: { asset: a.id, path } } : null;
    }
    case 22:
    case 23:
    case 24:
    case 25: {
      const marker = pick((Array.isArray(doc.markers) ? doc.markers : []) as Obj[]);
      const id = marker && { marker: marker.id };
      const kind = id ? int(0, 3) : 0;
      if (kind === 1) return { type: "moveMarker", payload: { ...id, frame: int(0, 400) } };
      if (kind === 2)
        return { type: "setMarkerName", payload: { ...id, name: rnd() < 0.3 ? null : `M${n}` } };
      if (kind === 3) return { type: "removeMarker", payload: id };
      const frame = rnd() < 0.2 ? zero() : int(0, 400);
      return { type: "addMarker", payload: { marker: { frame, ...odd() } } };
    }
    default: {
      const t = pick(tracks);
      return t ? { type: "setTrackMeta", payload: { track: t.id, name: `Track ${n}` } } : null;
    }
  }
}

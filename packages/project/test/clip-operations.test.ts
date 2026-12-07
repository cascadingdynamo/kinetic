/**
 * The clip operations (spec §4.1): addClip, removeClip, moveClip, trimClip, splitClip and the
 * internal replaceClips, each through the operation kit (apply, refuse, undo byte for byte), plus
 * the keyframe rules: moveClip moves every key by the delta, trimClip keeps keys, splitClip keeps
 * the motion of both halves.
 */
import {
  BUILTIN_MODIFIERS,
  defineComponent,
  defineModifier,
  p,
  resolveFrame,
} from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  addClip,
  applyBatch,
  applyOperation,
  moveClip,
  type ProjectDoc,
  removeClip,
  replaceClips,
  splitClip,
  trimClip,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { clip, kf, minimal, registry } from "./fixtures.js";
import { describeOperation, noNewIds, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;

/**
 * Two visual tracks, t1 (c1 0–30, c2 60–90 with keys) and t2 (empty), and an audio track a3. It
 * validates without errors, as every file main writes to does (the kit checks it).
 */
function doc(): ProjectDoc {
  const d = minimal();
  d.assets = [{ id: "snd", type: "audio", path: "a.wav" }];
  d.tracks = [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        clip("c1", 0, 30, { props: { size: 50 } }),
        clip("c2", 60, 30, {
          props: {
            size: { keyframes: [kf("k1", 50, 0), kf("k2", 70, 100), kf("k3", 120, 0)] },
            fill: "#ff0000",
          },
          transform: {
            x: { keyframes: [kf("k4", 60, 0), kf("k5", 90, 300, { easing: "easeInQuad" })] },
          },
        }),
      ],
    },
    { id: "t2", name: "Over", kind: "visual", clips: [] },
    {
      id: "a3",
      name: "Sound",
      kind: "audio",
      clips: [{ id: "s1", asset: "snd", from: 0, duration: 40 }],
    },
  ];
  return d;
}

/**
 * `doc()` with content time (ADR 0014): c2 shows content frames from 20 of 70 with its own seed,
 * c9 on t2 (100–120) has a hand-written `"offset": 0`, and s1 starts 10 frames into its sound.
 */
function withContent(): ProjectDoc {
  const d = doc();
  const [t1, t2, a3] = d.tracks as { clips: Obj[] }[];
  if (!t1 || !t2 || !a3) throw new Error("tracks");
  t1.clips[1] = { ...(t1.clips[1] as Obj), offset: 20, contentLength: 70, seed: "s" };
  t2.clips = [clip("c9", 100, 20, { offset: 0 })];
  a3.clips = [{ id: "s1", asset: "snd", from: 0, duration: 40, offset: 10 }];
  return d;
}

function locked(): ProjectDoc {
  const d = doc();
  (d.tracks as Obj[])[0] = { ...(d.tracks as Obj[])[0], locked: true };
  return d;
}

const trackOf = (d: ProjectDoc, i: number) => (d.tracks as Obj[])[i] as { clips: Obj[] };
const clipIn = (d: ProjectDoc, id: string): Obj => {
  for (const t of d.tracks as { clips: Obj[] }[]) {
    const c = t.clips.find((x) => x.id === id);
    if (c) return c;
  }
  throw new Error(`no clip ${id}`);
};
const keys = (v: unknown) =>
  (v as { keyframes: { id: string; frame: number; value: unknown }[] }).keyframes;

describeOperation(addClip, {
  applies: [
    {
      name: "a visual clip in a gap, in start order, with a new id",
      doc,
      payload: { track: "t1", clip: { component: "Box", from: 30, duration: 30, props: {} } },
      check: (after) => {
        const ids = trackOf(after, 0).clips.map((c) => c.id);
        expect(ids).toEqual(["c1", expect.stringMatching(/^c_\d+$/), "c2"]);
      },
    },
    {
      name: "a clip with its id and keys at a given index",
      doc,
      payload: {
        track: "t2",
        index: 0,
        clip: clip("n1", 5, 10, { props: { size: { keyframes: [kf("kn", 5, 1)] } } }),
      },
      check: (after) => expect(trackOf(after, 1).clips[0]?.id).toBe("n1"),
    },
    {
      name: "keys without ids get new ones",
      doc,
      payload: {
        track: "t2",
        clip: clip("n1", 5, 10, { props: { size: { keyframes: [{ frame: 5, value: 1 }] } } }),
      },
      check: (after) => {
        const size = (clipIn(after, "n1").props as Obj).size;
        expect(keys(size)[0]?.id).toMatch(/^k_\d+$/);
      },
    },
    {
      name: "an audio clip",
      doc,
      payload: { track: "a3", clip: { asset: "snd", from: 40, duration: 10 } },
    },
  ],
  refuses: [
    {
      name: "an unknown track",
      doc,
      payload: { track: "zz", clip: clip("n", 0, 1) },
      problem: /track "zz"/,
    },
    {
      name: "a locked track",
      doc: locked,
      payload: { track: "t1", clip: clip("n", 30, 1) },
      problem: /locked/,
    },
    {
      name: "an overlap",
      doc,
      payload: { track: "t1", clip: clip("n", 20, 20) },
      problem: /overlap/,
    },
    {
      name: "a taken id",
      doc,
      payload: { track: "t2", clip: clip("c1", 0, 1) },
      problem: /"c1".*already/,
    },
    {
      name: "a taken keyframe id",
      doc,
      payload: {
        track: "t2",
        clip: clip("n", 0, 5, { props: { size: { keyframes: [kf("k1", 0, 1)] } } }),
      },
      problem: /"k1"/,
    },
    {
      name: "a fractional start",
      doc,
      payload: { track: "t2", clip: clip("n", 1.5, 1) },
      problem: /whole number/,
    },
    {
      name: "a zero length",
      doc,
      payload: { track: "t2", clip: clip("n", 0, 0) },
      problem: /duration/,
    },
    {
      name: "a visual clip on an audio track",
      doc,
      payload: { track: "a3", clip: clip("n", 50, 5) },
      problem: /audio/,
    },
    {
      name: "an unknown asset",
      doc,
      payload: { track: "a3", clip: { asset: "x", from: 50, duration: 5 } },
      problem: /asset "x"/,
    },
    // the result must not add validation errors (main refuses every later change, its undo too)
    {
      name: "a prop of the wrong type",
      doc,
      payload: { track: "t2", clip: clip("n", 0, 5, { props: { size: "big" } }) },
      problem: /size/,
    },
    {
      name: "a misspelt keyframe key",
      doc,
      payload: {
        track: "t2",
        clip: clip("n", 0, 5, {
          props: { size: { keyframes: [{ id: "kn", frame: 0, value: 1, ease: "linear" }] } },
        }),
      },
      problem: /ease/,
    },
    {
      name: "an easing that doesn't exist",
      doc,
      payload: {
        track: "t2",
        clip: clip("n", 0, 5, {
          props: { size: { keyframes: [{ id: "kn", frame: 0, value: 1, easing: "bouncy" }] } },
        }),
      },
      problem: /size|easing/,
    },
    {
      name: "a transform value that is text",
      doc,
      payload: { track: "t2", clip: clip("n", 0, 5, { transform: { x: "10" } }) },
      problem: /transform|x/,
    },
    {
      name: "an index past the end",
      doc,
      payload: { track: "t2", index: 3, clip: clip("n", 0, 5) },
      problem: /index/,
    },
  ],
});

describeOperation(removeClip, {
  applies: [
    {
      name: "a clip with keys",
      doc,
      payload: { clip: "c2" },
      check: (a) => expect(trackOf(a, 0).clips).toHaveLength(1),
    },
    { name: "the first clip", doc, payload: { clip: "c1" } },
    { name: "an audio clip", doc, payload: { clip: "s1" } },
  ],
  refuses: [
    { name: "an unknown clip", doc, payload: { clip: "zz" }, problem: /clip "zz"/ },
    { name: "a clip on a locked track", doc: locked, payload: { clip: "c1" }, problem: /locked/ },
  ],
});

describeOperation(moveClip, {
  applies: [
    {
      name: "later in time: every key moves by the delta",
      doc,
      payload: { clip: "c2", from: 100 },
      check: (after) => {
        const c = clipIn(after, "c2");
        expect(c.from).toBe(100);
        expect(keys((c.props as Obj).size).map((k) => k.frame)).toEqual([90, 110, 160]);
        expect(keys((c.transform as Obj).x).map((k) => k.frame)).toEqual([100, 130]);
        // ids stay
        expect(keys((c.props as Obj).size).map((k) => k.id)).toEqual(["k1", "k2", "k3"]);
      },
    },
    { name: "earlier in time", doc, payload: { clip: "c2", from: 50 } },
    {
      name: "to another track",
      doc,
      payload: { clip: "c1", track: "t2" },
      check: (after) => {
        expect(trackOf(after, 0).clips.map((c) => c.id)).toEqual(["c2"]);
        expect(trackOf(after, 1).clips.map((c) => c.id)).toEqual(["c1"]);
      },
    },
    { name: "to another track and time", doc, payload: { clip: "c2", track: "t2", from: 10 } },
    { name: "past a neighbour on its track", doc, payload: { clip: "c1", from: 200 } },
  ],
  refuses: [
    { name: "an overlap", doc, payload: { clip: "c1", from: 50 }, problem: /overlap/ },
    {
      name: "a fractional frame",
      doc,
      payload: { clip: "c1", from: 30.5 },
      problem: /whole number/,
    },
    { name: "a negative frame", doc, payload: { clip: "c1", from: -1 }, problem: /whole number/ },
    { name: "a locked track", doc: locked, payload: { clip: "c1", from: 40 }, problem: /locked/ },
    {
      name: "an audio clip onto a visual track",
      doc,
      payload: { clip: "s1", track: "t2" },
      problem: /visual/,
    },
    { name: "nothing to change", doc, payload: { clip: "c1" }, problem: /from.*track/ },
    { name: "an unknown clip", doc, payload: { clip: "zz", from: 1 }, problem: /clip "zz"/ },
  ],
});

describe("moveClip and a key before the clip's start", () => {
  it("does not limit how early the clip goes: the key may land before frame 0", () => {
    // c2 (60–90) has k1 at 50, 10 frames before its start; c2 onto t2 at 5 puts k1 at -5
    const r = applyOperation(
      doc(),
      { type: "moveClip", payload: { clip: "c2", track: "t2", from: 5 } },
      testContext(),
    );
    if (!("doc" in r)) throw new Error(r.problem);
    const moved = (r.doc.tracks as { clips: Record<string, unknown>[] }[])[1]?.clips[0] as {
      props: { size: { keyframes: { id: string; frame: number }[] } };
    };
    expect(moved.props.size.keyframes[0]).toMatchObject({ id: "k1", frame: -5 });
  });
});

describeOperation(trimClip, {
  applies: [
    {
      name: "the start, keys stay",
      doc,
      payload: { clip: "c2", edge: "start", frame: 70 },
      check: (after, before) => {
        const c = clipIn(after, "c2");
        expect([c.from, c.duration]).toEqual([70, 20]);
        expect(c.props).toEqual(clipIn(before, "c2").props);
        expect(c.transform).toEqual(clipIn(before, "c2").transform);
      },
    },
    {
      name: "the end, keys stay",
      doc,
      payload: { clip: "c2", edge: "end", frame: 75 },
      check: (after, before) => {
        const c = clipIn(after, "c2");
        expect([c.from, c.duration]).toEqual([60, 15]);
        expect(c.modifiers).toEqual(clipIn(before, "c2").modifiers);
      },
    },
    {
      name: "the start later: the content offset moves with it, so the rest draws the same",
      doc,
      payload: { clip: "c2", edge: "start", frame: 70 },
      check: (after) => {
        const c = clipIn(after, "c2");
        expect([c.from, c.duration, c.offset]).toEqual([70, 20, 10]);
        expect(Object.keys(c).at(-1)).toBe("offset");
        expect(c.contentLength).toBeUndefined();
      },
    },
    {
      name: "the start earlier, into a gap, as far as the content goes back",
      doc: withContent,
      payload: { clip: "c2", edge: "start", frame: 45 },
      check: (after) => {
        const c = clipIn(after, "c2");
        expect([c.from, c.duration, c.offset, c.contentLength, c.seed]).toEqual([
          45,
          45,
          5,
          70,
          "s",
        ]);
      },
    },
    {
      // the owner's ruling (2026-12-05): the animation moves with the edge
      name: "the start earlier, into a gap",
      doc,
      payload: { clip: "c2", edge: "start", frame: 30 },
      check: (after) => {
        const c = clipIn(after, "c2");
        // no hidden content to show: the content's start moves with the edge
        expect([c.from, c.duration, "offset" in c, "contentLength" in c]).toEqual([
          30,
          60,
          false,
          false,
        ]);
      },
    },
    {
      name: "the start earlier than the hidden content: the rest moves the content's start",
      doc: withContent,
      payload: { clip: "c2", edge: "start", frame: 30 },
      check: (after) => {
        const c = clipIn(after, "c2");
        // 30 earlier: 20 show the hidden frames, the other 10 move the content's start, and the
        // stored length grows by them
        expect([c.from, c.duration, "offset" in c, c.contentLength, c.seed]).toEqual([
          30,
          60,
          false,
          80,
          "s",
        ]);
      },
    },
    {
      name: "an audio clip's leftover contentLength (format 2) is left as it is (review)",
      doc: () => {
        const d = withContent();
        const a3 = (d.tracks as { clips: Obj[] }[])[2] as { clips: Obj[] };
        a3.clips = [
          { id: "s1", asset: "snd", from: 20, duration: 40, offset: 5, contentLength: "mine" },
        ];
        return d;
      },
      payload: { clip: "s1", edge: "start", frame: 0 },
      check: (after) => {
        const c = clipIn(after, "s1");
        expect([c.from, c.duration, "offset" in c, c.contentLength]).toEqual([
          0,
          60,
          false,
          "mine",
        ]);
      },
    },
    {
      name: "the start back to the content's first frame takes the offset out",
      doc: withContent,
      payload: { clip: "c2", edge: "start", frame: 40 },
      check: (after) => {
        const c = clipIn(after, "c2");
        expect([c.from, c.duration, "offset" in c]).toEqual([40, 50, false]);
      },
    },
    {
      name: "the start of a clip with a hand-written offset 0",
      doc: withContent,
      payload: { clip: "c9", edge: "start", frame: 110 },
      check: (after) => expect(clipIn(after, "c9").offset).toBe(10),
    },
    {
      name: "the start of an audio clip moves into its sound",
      doc: withContent,
      payload: { clip: "s1", edge: "start", frame: 5 },
      check: (after) => expect(clipIn(after, "s1").offset).toBe(15),
    },
    {
      name: "the end leaves the content offset, length and seed",
      doc: withContent,
      payload: { clip: "c2", edge: "end", frame: 100 },
      check: (after, before) => {
        const c = clipIn(after, "c2");
        const b = clipIn(before, "c2");
        expect([c.duration, c.offset, c.contentLength, c.seed]).toEqual([
          40,
          b.offset,
          b.contentLength,
          b.seed,
        ]);
      },
    },
  ],
  refuses: [
    {
      name: "a start at the end",
      doc,
      payload: { clip: "c1", edge: "start", frame: 30 },
      problem: /at least 1 frame/,
    },
    {
      name: "an end before the start",
      doc,
      payload: { clip: "c1", edge: "end", frame: 0 },
      problem: /at least 1 frame/,
    },
    {
      name: "an overlap",
      doc,
      payload: { clip: "c1", edge: "end", frame: 61 },
      problem: /overlap/,
    },
    {
      name: "a fractional frame",
      doc,
      payload: { clip: "c1", edge: "end", frame: 10.25 },
      problem: /whole number/,
    },
    {
      name: "a locked track",
      doc: locked,
      payload: { clip: "c1", edge: "end", frame: 10 },
      problem: /locked/,
    },
  ],
});

describeOperation(splitClip, {
  applies: [
    {
      name: "a clip with keys",
      doc,
      payload: { clip: "c2", at: 75 },
      check: (after) => {
        const ids = trackOf(after, 0).clips.map((c) => c.id);
        expect(ids).toHaveLength(3);
        const [a, b] = [clipIn(after, "c2"), trackOf(after, 0).clips[2] as Obj];
        expect([a.from, a.duration, b.from, b.duration]).toEqual([60, 15, 75, 15]);
      },
    },
    {
      name: "a clip without keys: the halves keep its content time and seed",
      doc,
      payload: { clip: "c1", at: 10 },
      check: (after) => {
        const [a, b] = trackOf(after, 0).clips as Obj[];
        expect(a).toEqual({ ...clipIn(doc(), "c1"), duration: 10, contentLength: 30 });
        // both halves store the content length: an end trim of either can't change it
        expect(b).toMatchObject({
          from: 10,
          duration: 20,
          offset: 10,
          contentLength: 30,
          seed: "c1",
        });
      },
    },
    {
      name: "a clip with content time: the second half carries on from its offset",
      doc: withContent,
      payload: { clip: "c2", at: 75 },
      check: (after) => {
        const [, a, b] = trackOf(after, 0).clips as Obj[];
        expect(a).toMatchObject({
          from: 60,
          duration: 15,
          offset: 20,
          contentLength: 70,
          seed: "s",
        });
        expect(b).toMatchObject({
          from: 75,
          duration: 15,
          offset: 35,
          contentLength: 70,
          seed: "s",
        });
      },
    },
    {
      name: "an audio clip: the second half starts further into the sound, no seed or length",
      doc: withContent,
      payload: { clip: "s1", at: 30 },
      check: (after) => {
        const [a, b] = (trackOf(after, 2).clips ?? []) as Obj[];
        expect(a).toEqual({ id: "s1", asset: "snd", from: 0, duration: 30, offset: 10 });
        expect(b).toMatchObject({ from: 30, duration: 10, offset: 40 });
        expect(b && ("seed" in b || "contentLength" in b)).toBe(false);
      },
    },
  ],
  refuses: [
    { name: "at its start", doc, payload: { clip: "c1", at: 0 }, problem: /inside/ },
    { name: "at its end", doc, payload: { clip: "c1", at: 30 }, problem: /inside/ },
    { name: "a fractional frame", doc, payload: { clip: "c1", at: 1.5 }, problem: /whole number/ },
    { name: "a locked track", doc: locked, payload: { clip: "c1", at: 10 }, problem: /locked/ },
  ],
});

describeOperation(replaceClips, {
  applies: [
    {
      name: "removes one clip and puts another back",
      doc,
      payload: { remove: ["c1"], put: [{ track: "t2", index: 0, clip: clip("c9", 0, 5) }] },
    },
    {
      name: "replaces a clip in place",
      doc,
      payload: { remove: [], put: [{ track: "t1", index: 0, clip: clip("c1", 0, 10) }] },
    },
    {
      name: "without an index: a clip with its id keeps its place (an undo following a move)",
      doc,
      payload: { remove: [], put: [{ track: "t1", clip: clip("c1", 2, 10) }] },
    },
    {
      name: "without an index: a new clip on a track goes in start order",
      doc,
      payload: { remove: ["c1"], put: [{ track: "t1", clip: clip("c9", 100, 5) }] },
    },
  ],
  refuses: [
    {
      name: "a clip with a prop of the wrong type",
      doc,
      payload: {
        remove: [],
        put: [{ track: "t2", index: 0, clip: clip("c9", 0, 5, { props: { size: "big" } }) }],
      },
      problem: /size/,
    },
    {
      name: "an unknown clip to remove",
      doc,
      payload: { remove: ["zz"], put: [] },
      problem: /clip "zz"/,
    },
    {
      name: "an overlap",
      doc,
      payload: { remove: [], put: [{ track: "t1", index: 0, clip: clip("c9", 0, 5) }] },
      problem: /overlap/,
    },
    {
      name: "a locked track",
      doc: locked,
      payload: { remove: ["c1"], put: [] },
      problem: /locked/,
    },
  ],
});

describe("replaceClips without an index (#282 review I3)", () => {
  const order = (d: ProjectDoc) =>
    (d.tracks as { id: string; clips: { id: string }[] }[]).map((t) => t.clips.map((c) => c.id));
  const put = (p: unknown) => {
    const r = applyOperation(doc(), { type: "replaceClips", payload: p }, testContext());
    if ("problem" in r) throw new Error(r.problem);
    return order(r.doc);
  };
  it("puts a clip with its id where it was, a new one in start order", () => {
    expect(put({ remove: [], put: [{ track: "t1", clip: clip("c1", 2, 10) }] })[0]).toEqual([
      "c1",
      "c2",
    ]);
    expect(put({ remove: [], put: [{ track: "t1", clip: clip("c9", 40, 10) }] })[0]).toEqual([
      "c1",
      "c9",
      "c2",
    ]);
    expect(put({ remove: [], put: [{ track: "t1", clip: clip("c9", 100, 5) }] })[0]).toEqual([
      "c1",
      "c2",
      "c9",
    ]);
  });
});

describe("splitClip keeps the motion", () => {
  /** What each clip draws at each frame, by clip start (the halves stand in for the original). */
  function drawn(d: ProjectDoc) {
    const out: unknown[] = [];
    for (let f = 0; f < 150; f++) {
      const list = resolveFrame(d as never, registry, f);
      out.push(list.items.map((i) => ({ props: i.props, transform: i.transform })));
    }
    return out;
  }

  function closeTo(a: unknown, b: unknown): void {
    if (typeof a === "number" && typeof b === "number") {
      expect(a).toBeCloseTo(b, 9);
      return;
    }
    if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
      expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
      for (const k of Object.keys(a)) closeTo((a as Obj)[k], (b as Obj)[k]);
      return;
    }
    expect(a).toEqual(b);
  }

  const cases: [string, Obj][] = [
    ["linear number", { size: { keyframes: [kf("ka", 0, 0), kf("kb", 100, 100)] } }],
    [
      "eased number",
      { size: { keyframes: [kf("ka", 10, 0, { easing: "easeInOutCubic" }), kf("kb", 50, 80)] } },
    ],
    ["color", { fill: { keyframes: [kf("ka", 0, "#000000"), kf("kb", 99, "#ff8800")] } }],
    [
      "select (discrete)",
      { shape: { keyframes: [kf("ka", 0, "square"), kf("kb", 33, "circle")] } },
    ],
    [
      "a key exactly at the cut",
      { size: { keyframes: [kf("ka", 0, 0), kf("kb", 40, 10), kf("kc", 99, 0)] } },
    ],
    ["all keys before the cut", { size: { keyframes: [kf("ka", 0, 0), kf("kb", 20, 10)] } }],
    ["all keys after the cut", { size: { keyframes: [kf("ka", 60, 0), kf("kb", 80, 10)] } }],
  ];

  for (const [name, props] of cases) {
    it(`renders the same frames: ${name}`, () => {
      const d = minimal();
      d.tracks = [
        {
          id: "t1",
          name: "Main",
          kind: "visual",
          clips: [
            clip("c1", 0, 100, {
              props,
              transform: { x: { keyframes: [kf("kx", 0, 0), kf("ky", 100, 500)] } },
            }),
          ],
        },
      ];
      const r = applyOperation(
        d,
        { type: "splitClip", payload: { clip: "c1", at: 40 } },
        testContext(),
      );
      if ("problem" in r) throw new Error(r.problem);
      closeTo(drawn(r.doc), drawn(d));
    });
  }

  it("adds a key at the cut equal to the resolved value (linear number, discrete)", () => {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [
          clip("c1", 0, 100, {
            props: {
              size: { keyframes: [kf("ka", 0, 0), kf("kb", 100, 100)] },
              shape: { keyframes: [kf("kc", 0, "square"), kf("kd", 90, "circle")] },
            },
          }),
        ],
      },
    ];
    const r = applyOperation(
      d,
      { type: "splitClip", payload: { clip: "c1", at: 40 } },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    const [first, second] = trackOf(r.doc, 0).clips as { props: Obj }[];
    expect(keys(first?.props.size).at(-1)).toMatchObject({ frame: 40, value: 40 });
    expect(keys(second?.props.size)[0]).toMatchObject({ frame: 40, value: 40 });
    expect(keys(first?.props.shape).at(-1)).toMatchObject({ frame: 40, value: "square" });
    expect(keys(second?.props.shape).map((k) => k.frame)).toEqual([40, 90]);
    // every key id in the project stays unique
    const all = [first, second].flatMap((c) =>
      [...keys(c?.props.size), ...keys(c?.props.shape)].map((k) => k.id),
    );
    expect(new Set(all).size).toBe(all.length);
  });

  it("splits a built-in's value by the built-in, whatever a same-named project component says", () => {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [
          {
            id: "r1",
            component: "Rect",
            from: 0,
            duration: 100,
            props: { fill: { keyframes: [kf("ka", 0, "#000000"), kf("kb", 99, "#ff8800")] } },
          },
        ],
      },
    ];
    const ProjectRect = defineComponent<unknown>({
      name: "Rect",
      props: { fill: p.number() },
      draw: () => {},
    });
    const split = (components: Parameters<typeof testContext>[0]) => {
      const r = applyOperation(
        d,
        { type: "splitClip", payload: { clip: "r1", at: 40 } },
        testContext(components),
      );
      if ("problem" in r) throw new Error(r.problem);
      return r.doc;
    };
    const plain = split(registry);
    const shadowed = split(new Map([...registry, ["Rect", ProjectRect]]));
    expect(shadowed).toEqual(plain);
    // a colour can't take an exact key at the cut: each half keeps the far key
    expect(keys((trackOf(shadowed, 0).clips[0] as { props: Obj }).props.fill)).toEqual([
      kf("ka", 0, "#000000"),
      kf("kb", 99, "#ff8800"),
    ]);
  });

  it("adds an exact key at the cut for a built-in's and a modifier's linear number", () => {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [
          {
            id: "r1",
            component: "Rect",
            from: 0,
            duration: 100,
            props: { w: { keyframes: [kf("ka", 0, 0), kf("kb", 100, 100)] } },
            modifiers: [
              {
                id: "m1",
                type: "Shadow",
                props: { x: { keyframes: [kf("kc", 0, 0), kf("kd", 100, 50)] } },
              },
            ],
          },
        ],
      },
    ];
    const r = applyOperation(
      d,
      { type: "splitClip", payload: { clip: "r1", at: 40 } },
      testContext(null),
    );
    if ("problem" in r) throw new Error(r.problem);
    const [first] = trackOf(r.doc, 0).clips as { props: Obj; modifiers: { props: Obj }[] }[];
    expect(keys(first?.props.w).at(-1)).toMatchObject({ frame: 40, value: 40 });
    expect(keys(first?.modifiers[0]?.props.x).at(-1)).toMatchObject({ frame: 40, value: 20 });
  });

  it("works without a component table (keeps the key across the cut instead)", () => {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [
          clip("c1", 0, 100, {
            props: { size: { keyframes: [kf("ka", 0, 0), kf("kb", 100, 100)] } },
          }),
        ],
      },
    ];
    const r = applyOperation(
      d,
      { type: "splitClip", payload: { clip: "c1", at: 40 } },
      testContext(null),
    );
    if ("problem" in r) throw new Error(r.problem);
    closeTo(drawn(r.doc), drawn(d));
  });
});

describe("applyBatch", () => {
  const ctx = () => testContext();

  it("applies every call and gives the undo calls in reverse order", () => {
    const before = doc();
    const r = applyBatch(
      before,
      [
        { type: "moveClip", payload: { clip: "c1", from: 30 } },
        { type: "trimClip", payload: { clip: "c1", edge: "end", frame: 60 } },
      ],
      ctx(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(clipIn(r.doc, "c1")).toMatchObject({ from: 30, duration: 30 });
    expect(r.inverse.map((c) => c.type)).toEqual(["trimClip", "moveClip"]);
    const undone = applyBatch(r.doc, r.inverse, ctx());
    if ("problem" in undone) throw new Error(undone.problem);
    expect(sameDocument(undone.doc, before)).toBe(true);
  });

  it("is all or nothing: a refused call refuses the batch and names it", () => {
    const before = doc();
    const r = applyBatch(
      before,
      [
        { type: "moveClip", payload: { clip: "c1", from: 30 } },
        { type: "moveClip", payload: { clip: "c1", from: 70 } },
      ],
      ctx(),
    );
    expect(r).toHaveProperty("problem");
    expect((r as { problem: string }).problem).toMatch(/overlap/);
    expect((r as { problem: string }).problem).toMatch(/2 of 2/);
  });

  it("an empty batch changes nothing", () => {
    const before = doc();
    const r = applyBatch(before, [], ctx());
    if ("problem" in r) throw new Error(r.problem);
    expect(r.doc).toBe(before);
    expect(r.inverse).toEqual([]);
  });

  it("passes the same context to every call: two adds get two ids", () => {
    const r = applyBatch(
      doc(),
      [
        { type: "addClip", payload: { track: "t2", clip: clip("x", 0, 5) } },
        {
          type: "addClip",
          payload: { track: "t2", clip: { component: "Box", from: 5, duration: 5, props: {} } },
        },
        {
          type: "addClip",
          payload: { track: "t2", clip: { component: "Box", from: 10, duration: 5, props: {} } },
        },
      ],
      ctx(),
    );
    if ("problem" in r) throw new Error(r.problem);
    const ids = trackOf(r.doc, 1).clips.map((c) => c.id);
    expect(new Set(ids).size).toBe(3);
  });
});

describe("ids from the context never collide with the document", () => {
  it("skips ids the document already has", () => {
    const d = doc();
    trackOf(d, 1).clips.push(clip("c_1", 200, 5));
    const r = applyOperation(
      d,
      {
        type: "addClip",
        payload: { track: "t2", clip: { component: "Box", from: 0, duration: 5, props: {} } },
      },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    const [made, kept] = trackOf(r.doc, 1).clips.map((c) => c.id);
    expect(kept).toBe("c_1");
    expect(made).toMatch(/^c_\d+$/);
    expect(made).not.toBe("c_1");
  });
});

describe("modifier keys", () => {
  function withBlur(): ProjectDoc {
    const d = doc();
    const c2 = trackOf(d, 0).clips[1] as Obj;
    c2.modifiers = [
      {
        id: "m1",
        type: "Blur",
        props: { radius: { keyframes: [kf("k6", 60, 0), kf("k7", 89, 10)] } },
      },
    ];
    return d;
  }
  const radius = (c: Obj, i = 0) => keys((c.modifiers as { props: Obj }[])[i]?.props.radius);

  it("moveClip moves them by the delta", () => {
    const r = applyOperation(
      withBlur(),
      { type: "moveClip", payload: { clip: "c2", from: 100 } },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(radius(clipIn(r.doc, "c2")).map((k) => k.frame)).toEqual([100, 129]);
  });

  it("splitClip gives the new half its own modifier and key ids, and undoes exactly", () => {
    const before = withBlur();
    const r = applyOperation(
      before,
      { type: "splitClip", payload: { clip: "c2", at: 75 } },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    const [a, b] = [trackOf(r.doc, 0).clips[1] as Obj, trackOf(r.doc, 0).clips[2] as Obj];
    expect((b.modifiers as Obj[])[0]?.id).not.toBe("m1");
    const ids = [...radius(a), ...radius(b)].map((k) => k.id);
    expect(new Set(ids).size).toBe(ids.length);
    const undone = applyOperation(r.doc, r.inverse, noNewIds());
    if ("problem" in undone) throw new Error(undone.problem);
    expect(sameDocument(undone.doc, before)).toBe(true);
  });
});

describe("the undo check judges an undo against the document it returns to (hard rule 3, #259)", () => {
  it("removes a clip with a hand-written error: its undo gives back exactly what the file held", () => {
    // c1's size is the wrong type: addClip's check alone would refuse a clip with that error
    const d = doc();
    const c1 = trackOf(d, 0).clips[0] as Obj;
    c1.props = { size: "big" };
    const r = applyOperation(d, { type: "removeClip", payload: { clip: "c1" } }, testContext());
    if ("problem" in r) throw new Error(r.problem);
    const undone = applyBatch(r.doc, [r.inverse], noNewIds(), { returnsTo: d });
    if ("problem" in undone) throw new Error(undone.problem);
    expect(sameDocument(undone.doc, d)).toBe(true);
  });
});

describe("a project component never shadows a built-in in the checks", () => {
  it("checks a Rect clip against the built-in Rect, as main does", () => {
    // main checks project.json with the built-ins alone: a project file named Rect must not let a
    // change through that main would then refuse to write
    const MyRect = defineComponent<unknown>({
      name: "Rect",
      props: { w: p.text() },
      draw: () => {},
    });
    const table = new Map([...registry, ["Rect", MyRect]]);
    const call = {
      type: "addClip",
      payload: {
        track: "t2",
        clip: { component: "Rect", from: 0, duration: 10, props: { w: "wide" } },
      },
    };
    const r = applyOperation(doc(), call, testContext(table));
    expect(r).toHaveProperty("problem");
  });
});

describe("modifier props are checked with the context's modifier registry", () => {
  const Glow = defineModifier<unknown>({
    type: "Glow",
    summary: "Glows.",
    props: { strength: p.number({ min: 0 }) },
    apply: () => {},
  });
  const withGlow = (strength: unknown) => ({
    type: "addClip",
    payload: {
      track: "t2",
      clip: clip("n1", 0, 10, { modifiers: [{ id: "m9", type: "Glow", props: { strength } }] }),
    },
  });
  const ctxWith = () => ({
    ...testContext(),
    modifiers: new Map([...BUILTIN_MODIFIERS, ["Glow", Glow]]),
  });

  it("knows a modifier the registry passed in has", () => {
    const r = applyOperation(doc(), withGlow(3), ctxWith());
    if ("problem" in r) throw new Error(r.problem);
  });

  it("checks its props by that registry's definition", () => {
    expect(applyOperation(doc(), withGlow("lots"), ctxWith())).toHaveProperty("problem");
  });

  it("refuses a modifier the registry doesn't have", () => {
    expect(applyOperation(doc(), withGlow(3), testContext())).toHaveProperty("problem");
  });
});

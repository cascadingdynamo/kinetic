/**
 * moveClips (several clips moved as one, the Timeline's selection drag): through the operation
 * kit (apply, refuse, undo byte for byte), and its overlap refusal names the move the placement
 * rule gives (`nearestFreeDelta`), the spot the Timeline's drag shows.
 */
import { describe, expect, it } from "vitest";
import { applyBatch, applyOperation, moveClips, type ProjectDoc } from "../src/index.js";
import { clip, kf, minimal } from "./fixtures.js";
import { describeOperation, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;

/**
 * t1: c1 0–30 and c2 30–60 side by side (c2 with keys), c3 100–110 (a key 5 frames before its
 * start); t2: c4 0–20; t3 empty;
 * a4 (audio): s1 0–40; t5 (locked): c9 0–10.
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
        clip("c1", 0, 30),
        clip("c2", 30, 30, { transform: { x: { keyframes: [kf("k1", 30, 0), kf("k2", 59, 9)] } } }),
        clip("c3", 100, 10, {
          transform: { y: { keyframes: [kf("k3", 95, 0), kf("k4", 105, 9)] } },
        }),
      ],
    },
    { id: "t2", name: "Over", kind: "visual", clips: [clip("c4", 0, 20)] },
    { id: "t3", name: "Top", kind: "visual", clips: [] },
    {
      id: "a4",
      name: "Sound",
      kind: "audio",
      clips: [{ id: "s1", asset: "snd", from: 0, duration: 40 }],
    },
    { id: "t5", name: "Held", kind: "visual", locked: true, clips: [clip("c9", 0, 10)] },
  ];
  return d;
}

const tracks = (d: ProjectDoc) => d.tracks as { id: string; clips: Obj[] }[];
const clipIn = (d: ProjectDoc, id: string) =>
  tracks(d)
    .flatMap((t) => t.clips)
    .find((c) => c.id === id) as Obj;
const idsOn = (d: ProjectDoc, i: number) => tracks(d)[i]?.clips.map((c) => c.id);

describeOperation(moveClips, {
  applies: [
    {
      name: "clips side by side, later: neither is in the other's way, keys move too",
      doc,
      payload: { clips: ["c1", "c2"], by: 10 },
      check: (after) => {
        expect(clipIn(after, "c1").from).toBe(10);
        expect(clipIn(after, "c2").from).toBe(40);
        const x = (clipIn(after, "c2").transform as { x: { keyframes: Obj[] } }).x;
        expect(x.keyframes.map((k) => k.frame)).toEqual([40, 69]);
        expect(idsOn(after, 0)).toEqual(["c1", "c2", "c3"]);
      },
    },
    { name: "earlier", doc, payload: { clips: ["c3"], by: -40 } },
    {
      name: "to another track and later",
      doc,
      payload: { clips: ["c2", "c3"], by: 30, tracks: 1 },
      check: (after) => expect(idsOn(after, 1)).toEqual(["c4", "c2", "c3"]),
    },
    {
      name: "down a track, from two tracks at once",
      doc,
      payload: { clips: ["c3", "c4"], tracks: 1 },
      check: (after) => {
        expect(idsOn(after, 0)).toEqual(["c1", "c2"]);
        expect(idsOn(after, 1)).toEqual(["c3"]);
        expect(idsOn(after, 2)).toEqual(["c4"]);
      },
    },
    {
      name: "up a track and later, to a given place",
      doc,
      payload: { clips: ["c4"], tracks: -1, by: 70, indexes: [3] },
      check: (after) => expect(idsOn(after, 0)).toEqual(["c1", "c2", "c3", "c4"]),
    },
  ],
  refuses: [
    { name: "nothing to change", doc, payload: { clips: ["c1"] }, problem: /by.*tracks/ },
    {
      name: "an overlap with a clip that stays",
      doc,
      payload: { clips: ["c1", "c2"], by: 50 },
      problem: /overlap.*by 40/,
    },
    { name: "before frame 0", doc, payload: { clips: ["c2"], by: -31 }, problem: /frame 0/ },
    { name: "a fractional move", doc, payload: { clips: ["c1"], by: 1.5 }, problem: /whole/ },
    { name: "a clip named twice", doc, payload: { clips: ["c1", "c1"], by: 1 }, problem: /twice/ },
    { name: "an unknown clip", doc, payload: { clips: ["zz"], by: 1 }, problem: /clip "zz"/ },
    {
      name: "past the last track",
      doc,
      payload: { clips: ["c9"], tracks: 1 },
      problem: /no track/,
    },
    { name: "a locked track", doc, payload: { clips: ["c9"], by: 5 }, problem: /locked/ },
    {
      name: "onto a track of another kind",
      doc,
      payload: { clips: ["c3"], tracks: 3 },
      problem: /audio/,
    },
    {
      name: "a place past the end of the track",
      doc,
      payload: { clips: ["c4"], tracks: -1, by: 70, indexes: [4] },
      problem: /past the end/,
    },
  ],
});

describe("moveClips's refusals", () => {
  const ctx = () => testContext();
  it("an overlap names the nearest move that fits every clip", () => {
    const r = applyOperation(
      doc(),
      { type: "moveClips", payload: { clips: ["c1", "c2"], by: 50 } },
      ctx(),
    );
    if (!("refusal" in r)) throw new Error("not refused");
    // by 50 puts c2 at 80–110, over c3 (100–110): by 40 is the latest that fits, by 110 the next
    expect(r.refusal).toMatchObject({ code: "clip.overlap", field: "by", accepted: 40 });
  });
  it("a key before a clip's start doesn't limit it: the key may land before frame 0", () => {
    // c3 (100–110) with k3 at 95, onto empty t3 at frame 0: k3 lands at -5
    const r = applyOperation(
      doc(),
      { type: "moveClips", payload: { clips: ["c3"], by: -100, tracks: 2 } },
      ctx(),
    );
    if (!("doc" in r)) throw new Error(r.problem);
    const c3 = (r.doc.tracks as { clips: Obj[] }[])[2]?.clips[0] as {
      from: number;
      transform: { y: { keyframes: { id: string; frame: number }[] } };
    };
    expect(c3.from).toBe(0);
    expect(c3.transform.y.keyframes[0]).toMatchObject({ id: "k3", frame: -5 });
  });
  it("past the first or last track names the steps every clip can take", () => {
    const r = applyOperation(
      doc(),
      { type: "moveClips", payload: { clips: ["c3", "c4"], tracks: 4 } },
      ctx(),
    );
    if (!("refusal" in r)) throw new Error("not refused");
    // c3 is on track 1 of 5 and c4 on track 2: down 3 at most, up 0
    expect(r.refusal).toMatchObject({
      code: "moveClips.noTrack",
      field: "tracks",
      accepted: { lo: 0, hi: 3 },
    });
  });
  it("a track whose kind Kinetic doesn't know is named as such, not as no track", () => {
    const d = doc();
    (d.tracks as unknown[]).splice(1, 0, { id: "odd", kind: "video", clips: [] });
    const r = applyOperation(
      d,
      { type: "moveClips", payload: { clips: ["c1"], tracks: 1 } },
      ctx(),
    );
    if (!("refusal" in r)) throw new Error("not refused");
    expect(r.refusal).toMatchObject({ code: "moveClips.unreadableTrack", field: "tracks" });
    expect(r.refusal.message).toMatch(/"odd"/);
  });
  it("before frame 0 names the nearest move that fits every clip, not just frame 0", () => {
    // by -30 would bring c2 to 0, onto c1 (0–30), which stays: c2 can't move earlier at all
    const refusalOf = (payload: object) => {
      const r = applyOperation(doc(), { type: "moveClips", payload }, ctx());
      if (!("refusal" in r)) throw new Error("not refused");
      return r.refusal;
    };
    expect(refusalOf({ clips: ["c2", "c3"], by: -50 })).toMatchObject({ field: "by", accepted: 0 });
    expect(refusalOf({ clips: ["c2"], by: -31 })).toMatchObject({ field: "by", accepted: 0 });
    // with c1 moved too, the clips side by side can go to frame 0 together
    expect(refusalOf({ clips: ["c1", "c2"], by: -5 })).toMatchObject({ field: "by", accepted: 0 });
  });
  it("where a batch of moveClip refuses clips side by side in the wrong order, it moves them", () => {
    const calls = [
      { type: "moveClip", payload: { clip: "c1", from: 10 } },
      { type: "moveClip", payload: { clip: "c2", from: 40 } },
    ];
    expect("problem" in applyBatch(doc(), calls, ctx())).toBe(true);
    const r = applyOperation(
      doc(),
      { type: "moveClips", payload: { clips: ["c1", "c2"], by: 10 } },
      ctx(),
    );
    expect("doc" in r).toBe(true);
  });
});

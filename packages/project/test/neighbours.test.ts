/**
 * The neighbours an undo puts an item back between (`after`, `before`; neighbours.ts): undo-only
 * members, left out of what agents learn, yet checked like any member when a call names them, so
 * an invalid one is refused instead of ignored (#78 review).
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  clashesWith,
  getOperation,
  type Operation,
  type OperationCall,
  type ProjectDoc,
  payloadFields,
  touchedValues,
  undoFootprint,
} from "../src/index.js";
import { clip, editingDoc } from "./fixtures.js";
import { noNewIds, testContext } from "./operation-kit.js";

/** editingDoc with clips A, B, C on track t1. */
function threeClips(): ProjectDoc {
  const d = editingDoc() as { tracks: { clips: unknown[] }[] };
  (d.tracks[0] as { clips: unknown[] }).clips = [
    clip("A", 0, 10),
    clip("B", 20, 10),
    clip("C", 40, 10),
  ];
  return d as unknown as ProjectDoc;
}

const run = (d: ProjectDoc, calls: OperationCall[], ctx = testContext()) =>
  applyBatch(d, calls, ctx);
const ids = (l: unknown) => (l as { id: string }[]).map((x) => x.id).join(",");
const t1 = (d: ProjectDoc) => ids((d.tracks as { clips: unknown }[])[0]?.clips);
const box = (extra: object = {}) => ({
  component: "Box",
  from: 100,
  duration: 5,
  props: {},
  ...extra,
});

describe("after and before", () => {
  it.each<[string, OperationCall, string]>([
    [
      "a missing clip",
      { type: "moveClip", payload: { clip: "A", from: 0, after: "nope" } },
      "after",
    ],
    ["itself", { type: "moveClip", payload: { clip: "A", from: 0, after: "A" } }, "after"],
    [
      "itself, with an index",
      { type: "moveClip", payload: { clip: "A", from: 0, before: "A", index: 2 } },
      "before",
    ],
    ["a track", { type: "moveClip", payload: { clip: "A", from: 0, after: "t1" } }, "after"],
    [
      "a clip on another track",
      { type: "moveClip", payload: { clip: "A", from: 0, after: "c3" } },
      "after",
    ],
    [
      "a group undo next to a clip on another track",
      {
        type: "moveClips",
        payload: { clips: ["A"], by: 0, places: [{ track: "t1", after: "c3" }] },
      },
      "after",
    ],
    ["a modifier", { type: "moveClip", payload: { clip: "A", from: 0, after: "m1" } }, "after"],
    [
      "after and before the wrong way round",
      { type: "moveClip", payload: { clip: "B", from: 20, after: "C", before: "A" } },
      "before",
    ],
    [
      "after with an index",
      { type: "moveClip", payload: { clip: "A", from: 0, after: "C", index: 0 } },
      "index",
    ],
    [
      "addClip: a misspelled after with an index",
      { type: "addClip", payload: { track: "t1", after: "nope", index: 0, clip: box() } },
      "after",
    ],
    [
      "addClip: a misspelled after",
      { type: "addClip", payload: { track: "t1", after: "nope", clip: box() } },
      "after",
    ],
    [
      "addClip: its own id",
      { type: "addClip", payload: { track: "t1", after: "X", clip: box({ id: "X" }) } },
      "after",
    ],
    [
      "addTrack: a clip id",
      { type: "addTrack", payload: { after: "A", track: { name: "x", kind: "visual" } } },
      "after",
    ],
    [
      "addTrack: after with an index",
      {
        type: "addTrack",
        payload: { after: "t1", index: 99, track: { name: "x", kind: "visual" } },
      },
      "index",
    ],
    [
      "addModifier: another clip's modifier",
      { type: "addModifier", payload: { clip: "A", after: "m3", modifier: { type: "Shadow" } } },
      "after",
    ],
    [
      "addModifier: a misspelled after with an index",
      {
        type: "addModifier",
        payload: { clip: "A", after: "nope", index: 0, modifier: { type: "Shadow" } },
      },
      "after",
    ],
  ])("refuses %s", (_, call, field) => {
    const r = run(threeClips(), [call]);
    expect("problem" in r && r.refusal.field).toBe(field);
  });

  it.each<[string, OperationCall, string]>([
    [
      "after:null puts it first",
      { type: "moveClip", payload: { clip: "C", from: 40, after: null } },
      "C,A,B",
    ],
    [
      "before:null puts it last",
      { type: "moveClip", payload: { clip: "A", from: 0, before: null } },
      "B,C,A",
    ],
    [
      "a named neighbour wins over an end",
      { type: "moveClip", payload: { clip: "C", from: 40, after: null, before: "B" } },
      "A,C,B",
    ],
    [
      "after and before in order",
      { type: "moveClip", payload: { clip: "A", from: 0, after: "B", before: "C" } },
      "B,A,C",
    ],
  ])("%s", (_, call, order) => {
    const r = run(threeClips(), [call]);
    if ("problem" in r) throw new Error(r.problem);
    expect(t1(r.doc)).toBe(order);
    const back = run(r.doc, r.inverse, noNewIds());
    expect("problem" in back ? back.problem : t1(back.doc)).toBe("A,B,C");
  });

  it("an undo puts the item back by the neighbour still there when the other was removed", () => {
    const d = threeClips();
    const A = run(d, [{ type: "removeClip", payload: { clip: "B" } }]);
    if ("problem" in A) throw new Error(A.problem);
    const B = run(A.doc, [{ type: "removeClip", payload: { clip: "C" } }]);
    if ("problem" in B) throw new Error(B.problem);
    const u = run(B.doc, A.inverse, noNewIds());
    expect("problem" in u ? u.problem : t1(u.doc)).toBe("A,B");
  });

  it("removing one neighbour of a removed item asks before its undo: undoing that removal next couldn't tell its side", () => {
    // without the question, B goes back after A, and then C's undo (after A, last) can't tell
    // whether it goes before or after B
    const d = threeClips();
    const A = run(d, [{ type: "removeClip", payload: { clip: "B" } }]);
    if ("problem" in A) throw new Error(A.problem);
    const B = run(A.doc, [{ type: "removeClip", payload: { clip: "C" } }]);
    if ("problem" in B) throw new Error(B.problem);
    const tA = touchedValues(d, A.doc);
    expect(clashesWith(undoFootprint(tA, A.inverse), touchedValues(A.doc, B.doc))).toBe(true);
  });

  it("agents don't learn them: they are an undo's", () => {
    for (const type of [
      "addTrack",
      "addClip",
      "moveClip",
      "moveClips",
      "addModifier",
      "removeModifier",
    ]) {
      const op = getOperation(type) as Operation<unknown>;
      const keys = Object.keys(payloadFields(op).properties);
      expect(keys).not.toContain("after");
      expect(keys).not.toContain("before");
      expect(keys).not.toContain("keepList");
      expect(keys).not.toContain("places");
    }
  });
});

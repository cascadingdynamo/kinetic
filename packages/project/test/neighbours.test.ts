/**
 * The neighbours an undo puts an item back between (`after`, `before`; neighbours.ts): undo-only
 * members, left out of what agents learn, yet checked like any member when a call names them, so
 * an invalid one is refused instead of ignored (#78 review).
 */
import { describe, expect, it, vi } from "vitest";
import {
  applyBatch,
  clashesWith,
  getOperation,
  moveModifier,
  type Operation,
  type OperationCall,
  type ProjectDoc,
  payloadFields,
  touchedValues,
  undoFootprint,
} from "../src/index.js";
import { clip, editingDoc, minimal } from "./fixtures.js";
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
  describe.each([
    ["missing", {}],
    ["empty", { id: "" }],
    ["duplicate", { id: "a" }],
  ] as const)("a %s neighbour id in a hand-written file (#259)", (_, bad) => {
    const entries = [{ id: "a" }, bad, { id: "remove" }];
    const clips = entries.map((member, i) => ({
      ...member,
      component: "Box",
      from: i * 20,
      duration: 10,
      props: {},
    }));
    const track = { id: "t1", name: "Main", kind: "visual", clips };
    const target = { id: "t2", name: "Other", kind: "visual", clips: [] };
    const mods = entries.map((member) => ({ ...member, type: "Blur", props: {} }));
    const assets = entries.map((member, i) => ({
      ...member,
      type: "image",
      path: `image-${i}.png`,
    }));
    const tracks = entries.map((member) => ({
      ...member,
      name: "Layer",
      kind: "visual",
      clips: [],
    }));
    // Undo, Redo and Undo again, for an edit of "edit" with bad ids on each side of it
    it.each([
      ["after", [{ id: "a" }, { id: "edit" }, bad, { id: "z" }]],
      ["before", [bad, { id: "a" }, { id: "edit" }, { id: "z" }]],
      ["on both sides", [{ id: "a" }, bad, { id: "edit" }, bad]],
      ["only", [bad, { id: "edit" }, bad]],
    ])("every clip edit beside it is undone and redone exactly: %s", (_where, list) => {
      const d: ProjectDoc = {
        ...minimal(),
        tracks: [
          {
            ...track,
            clips: list.map((m, i) => ({
              ...clips[0],
              id: undefined,
              ...m,
              from: i * 40,
              duration: 20,
            })),
          },
          target,
        ].map((t) => JSON.parse(JSON.stringify(t))),
      };
      const from = list.findIndex((m) => "id" in m && m.id === "edit") * 40;
      const edits: [string, object][] = [
        ["splitClip", { clip: "edit", at: from + 5 }],
        ["trimClip", { clip: "edit", edge: "start", frame: from - 5 }],
        ["trimClip", { clip: "edit", edge: "start", frame: from + 5 }],
        ["trimClip", { clip: "edit", edge: "end", frame: from + 5 }],
        ["removeClip", { clip: "edit" }],
        ["addClip", { track: "t1", index: 0, clip: box({ from: 400 }) }],
        ["moveClip", { clip: "edit", from, index: 0 }],
        ["moveClip", { clip: "edit", from, track: "t2" }],
        ["moveClips", { clips: ["edit"], by: 3 }],
      ];
      for (const [type, payload] of edits) {
        const A = run(d, [{ type, payload }]);
        if ("problem" in A) {
          // as before #78: an edit that checks the clips' ids refuses an id used twice
          expect(A.problem, type).toMatch(/^The id "a?" is already used in this project/);
          continue;
        }
        let calls = A.inverse;
        for (const [from, to] of [
          [A.doc, d],
          [d, A.doc],
          [A.doc, d],
        ] as const) {
          const r = applyBatch(from, calls, noNewIds(), { returnsTo: to });
          if ("problem" in r) throw new Error(`${type}: ${r.problem}`);
          expect(JSON.stringify(r.doc), type).toBe(JSON.stringify(to));
          calls = r.inverse;
        }
      }
    });

    it.each<[string, unknown, ProjectDoc]>([
      ["removeClip", { clip: "remove" }, { tracks: [track] }],
      ["removeTrack", { track: "remove" }, { tracks }],
      ["removeAsset", { asset: "remove" }, { assets }],
      [
        "removeModifier",
        { clip: "box", modifier: "remove" },
        { tracks: [{ ...track, clips: [clip("box", 0, 20, { modifiers: mods })] }] },
      ],
      [
        "moveModifier",
        { clip: "box", modifier: "remove", index: 0 },
        { tracks: [{ ...track, clips: [clip("box", 0, 20, { modifiers: mods })] }] },
      ],
      ["moveClip", { clip: "remove", track: "t2" }, { tracks: [track, target] }],
      ["moveClips", { clips: ["remove"], tracks: 1 }, { tracks: [track, target] }],
    ])("%s keeps its repair behavior", (type, payload, items) => {
      const d = { ...minimal(), ...items };
      const r = run(d, [{ type, payload }]);
      if ("id" in bad && bad.id === "a" && type.startsWith("moveClip")) {
        // As before #78, moving a clip on a track with duplicate ids is itself refused.
        expect(r).toMatchObject({ refusal: { code: `${type}.refused` } });
        return;
      }
      if ("problem" in r) throw new Error(r.problem);
      const back = applyBatch(r.doc, r.inverse, noNewIds(), { returnsTo: d });
      if ("problem" in back) throw new Error(back.problem);
      expect(JSON.stringify(back.doc)).toBe(JSON.stringify(d));
      const list = type.endsWith("Modifier")
        ? { clip: "box", path: ["modifiers"] }
        : type === "removeTrack"
          ? { path: ["tracks"] }
          : type === "removeAsset"
            ? { path: ["assets"] }
            : { path: ["tracks", "t1", "clips"] };
      expect(undoFootprint([], r.inverse)).toContainEqual(list);
    });
  });
  it.each<[string, OperationCall, string]>([
    [
      "a repair position mixed with neighbours",
      { type: "moveClip", payload: { clip: "A", from: 0, after: "C", repairIndex: 0 } },
      "repairIndex",
    ],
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

  it.each([
    [
      "renames",
      "restoreMembers",
      ["A", "B", "C"].map((c) => ({ type: "setClipMeta", payload: { clip: c, name: "x" } })),
    ],
    [
      "removals of clips that aren't neighbours",
      "addClip",
      ["A", "C"].map((c) => ({ type: "removeClip", payload: { clip: c } })),
    ],
  ] as [string, string, OperationCall[]][])(
    "a batch of %s runs each undo once, to check it: no replay of the whole batch",
    (_, type, calls) => {
      const apply = vi.spyOn(getOperation(type) as Operation<unknown>, "apply");
      try {
        const r = run(threeClips(), calls);
        if ("problem" in r) throw new Error(r.problem);
        expect(r.inverse.map((c) => c.type)).toEqual(calls.map(() => type));
        expect(apply).toHaveBeenCalledTimes(calls.length);
      } finally {
        apply.mockRestore();
      }
    },
  );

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

  it("a modifier move depends on its neighbour's presence but not its settings", () => {
    const d = editingDoc();
    const r = run(d, [{ type: "moveModifier", payload: { clip: "c2", modifier: "m1", index: 1 } }]);
    if ("problem" in r) throw new Error(r.problem);
    const reach = undoFootprint([], r.inverse);
    expect(clashesWith(reach, [{ clip: "c2", path: ["modifiers", "m1"] }])).toBe(true);
    expect(clashesWith(reach, [{ clip: "c2", path: ["modifiers", "m2"] }])).toBe(true);
    expect(clashesWith(reach, [{ clip: "c2", path: ["modifiers", "m2", "props"] }])).toBe(false);
  });

  it("moveModifier requires the public index and checks the private placement", () => {
    expect(payloadFields(moveModifier).required).toContain("index");
    const payload = { clip: "c2", modifier: "m1", index: 1, after: "m1" };
    expect(run(editingDoc(), [{ type: "moveModifier", payload }])).toMatchObject({
      refusal: { field: "after" },
    });
  });

  it("agents don't learn them: they are an undo's", () => {
    for (const type of [
      "addTrack",
      "addClip",
      "moveClip",
      "moveClips",
      "addModifier",
      "moveModifier",
      "removeModifier",
    ]) {
      const op = getOperation(type) as Operation<unknown>;
      const keys = Object.keys(payloadFields(op).properties);
      expect(keys).not.toContain("after");
      expect(keys).not.toContain("before");
      expect(keys).not.toContain("keepList");
      expect(keys).not.toContain("places");
      expect(keys).not.toContain("repairIndex");
    }
  });
});

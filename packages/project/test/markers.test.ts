/**
 * Named markers (#753, ADR 0021): their operations, a frame rate change, an upgrade, what a change
 * touches (one marker, never the list), and an older Kinetic that doesn't know them.
 */
import { BUILTIN_MODIFIERS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  addMarker,
  applyBatch,
  changedSince,
  clashesWith,
  conflictRefusal,
  migrate,
  migrateText,
  moveMarker,
  type OperationCall,
  type ProjectDoc,
  removeMarker,
  setMarkerName,
  touchedValues,
  undoReach,
  validateProject,
  withFrameRate,
} from "../src/index.js";
import { editingDoc, minimal, registry } from "./fixtures.js";
import { mainProject } from "./main-oracle.js";
import { describeOperation, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;
const goal = { id: "mk_goal", name: "Goal", frame: 212 };
const plain = { id: "mk_2", frame: 340, note: "kept" };
const withMarkers = (...list: Obj[]) => ({ ...editingDoc(), markers: structuredClone(list) });
const doc = () => withMarkers(goal, plain);
const listOf = (d: ProjectDoc) => d.markers as Obj[] | undefined;
const run = (d: ProjectDoc, ...calls: OperationCall[]) => {
  const r = applyBatch(d, calls, testContext());
  if ("problem" in r) throw new Error(r.problem);
  return r;
};
const add = (marker: Obj): OperationCall => ({ type: "addMarker", payload: { marker } });
const move = (marker: string, frame: number) => ({
  type: "moveMarker",
  payload: { marker, frame },
});
const remove = (marker: string) => ({ type: "removeMarker", payload: { marker } });

describeOperation(addMarker, {
  applies: [
    {
      name: "the first one, with a new id",
      doc: editingDoc,
      payload: { marker: { name: "Goal", frame: 212 } },
      check: (after) => expect(listOf(after)).toEqual([{ id: "mk_1", name: "Goal", frame: 212 }]),
    },
    {
      name: "into a hand-written empty list",
      doc: () => withMarkers(),
      payload: { marker: { frame: 0 } },
      check: (after) => expect(listOf(after)).toHaveLength(1),
    },
    {
      name: "at a taken frame, with a taken name, past the end",
      doc,
      payload: { marker: { id: "mk_3", name: "Goal", frame: 100000 } },
      check: (after) =>
        expect(listOf(after)?.map((m) => m.id)).toEqual(["mk_goal", "mk_2", "mk_3"]),
    },
  ],
  refuses: [
    { name: "a frame below 0", doc, payload: { marker: { frame: -1 } }, problem: /frame/ },
    {
      name: "a frame that isn't whole",
      doc,
      payload: { marker: { frame: 1.5 } },
      problem: /whole/,
    },
    { name: "no frame", doc, payload: { marker: { name: "Goal" } }, problem: /frame/ },
    {
      name: "a marker's id",
      doc,
      payload: { marker: { id: "mk_goal", frame: 1 } },
      problem: /"mk_goal" is already used/,
    },
    {
      name: "a clip's id",
      doc,
      payload: { marker: { id: "c1", frame: 1 } },
      problem: /"c1" is already used/,
    },
  ],
});

describeOperation(setMarkerName, {
  applies: [
    {
      name: "a new name",
      doc,
      payload: { marker: "mk_goal", name: "Whistle" },
      check: (after) =>
        expect(listOf(after)?.[0]).toEqual({ id: "mk_goal", name: "Whistle", frame: 212 }),
    },
    {
      name: "a first name",
      doc,
      payload: { marker: "mk_2", name: "End" },
      check: (after) => expect(listOf(after)?.[1]).toEqual({ ...plain, name: "End" }),
    },
    {
      name: "no name any more",
      doc,
      payload: { marker: "mk_goal", name: null },
      check: (after) => expect(listOf(after)?.[0]).toEqual({ id: "mk_goal", frame: 212 }),
    },
  ],
  refuses: [
    {
      name: "a name where the id goes, listing the markers of that name among many",
      doc: () =>
        withMarkers(...Array.from({ length: 30 }, (_, i) => ({ id: `Goa${i}`, frame: i })), goal),
      payload: { marker: "Goal", name: "x" },
      problem: /no marker "Goal"\. Markers of that name: "mk_goal" at frame 212\.$/,
    },
    {
      name: "a name several have: each at its frame, and how many more there are",
      doc: () =>
        withMarkers(
          plain,
          ...Array.from({ length: 7 }, (_, i) => ({ id: `mk_${i}n`, name: "Hit", frame: i * 10 })),
        ),
      payload: { marker: "Hit", name: "x" },
      problem: /Markers of that name: "mk_0n" at frame 0, .*"mk_4n" at frame 40 and 2 more\.$/,
    },
  ],
});

describeOperation(moveMarker, {
  applies: [
    {
      name: "to another frame, and nothing else",
      doc,
      payload: { marker: "mk_2", frame: 20 },
      check: (after) =>
        expect(after).toEqual({ ...editingDoc(), markers: [goal, { ...plain, frame: 20 }] }),
    },
  ],
  refuses: [
    { name: "an unknown one", doc, payload: { marker: "zz", frame: 1 }, problem: /marker "zz"/ },
    { name: "a frame below 0", doc, payload: { marker: "mk_2", frame: -1 }, problem: /frame/ },
    {
      name: "one of a project without any, saying how to make one",
      doc: editingDoc,
      payload: { marker: "zz", frame: 1 },
      problem: /no markers: make one with addMarker/,
    },
  ],
});

describeOperation(removeMarker, {
  applies: [
    {
      name: "one of several",
      doc,
      payload: { marker: "mk_goal" },
      check: (after) => expect(listOf(after)).toEqual([plain]),
    },
    {
      name: "the last one, and the list with it",
      doc: () => withMarkers(goal),
      payload: { marker: "mk_goal" },
      check: (after) => expect(after).toEqual(editingDoc()),
    },
  ],
  refuses: [{ name: "an unknown one", doc, payload: { marker: "zz" }, problem: /marker "zz"/ }],
});

describe("a frame rate change", () => {
  const fps = (n: number) => ({ type: "updateSettings", payload: { fps: n } });

  it("keeps each marker's time, and its undo is exact", () => {
    const r = run(doc(), fps(24));
    expect(listOf(r.doc)?.map((m) => m.frame)).toEqual([170, 272]);
    expect(run(r.doc, ...r.inverse).doc).toEqual(doc());
  });

  it("refuses a marker written with a frame of the old rate, not its name", () => {
    const now = run(doc(), fps(60)).doc;
    const changed = changedSince(doc(), now);
    const refusal = (c: OperationCall) => {
      const written = run(now, c).doc;
      const planned = withFrameRate(touchedValues(now, written), [now, written], testContext());
      return conflictRefusal(changed, planned, now)?.code;
    };
    expect(refusal(move("mk_goal", 100))).toBe("conflict.changedSince");
    expect(refusal(add({ frame: 100 }))).toBe("conflict.changedSince");
    expect(
      refusal({ type: "setMarkerName", payload: { marker: "mk_goal", name: "x" } }),
    ).toBeUndefined();
  });

  it("of a project with more markers than a change lists stops no edit without a frame", () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `mk_${i}n`, frame: 10 * i }));
    const seen = withMarkers(...many);
    const now = run(seen, fps(60)).doc;
    const changed = changedSince(seen, now);
    const refusal = (c: OperationCall) => {
      const planned = touchedValues(now, run(now, c).doc);
      return conflictRefusal(changed, withFrameRate(planned, [now], testContext()), now)?.code;
    };
    const name = { type: "setClipMeta", payload: { clip: "c1", name: "x" } };
    expect(refusal(name)).toBeUndefined();
    expect(refusal(move("mk_3n", 100))).toBe("conflict.changedSince");
  });
});

describe("what a change of markers touches", () => {
  it("is that marker, also the first one and the last", () => {
    const first = run(editingDoc(), add(goal)).doc;
    expect(touchedValues(editingDoc(), first)).toEqual([{ path: ["markers", "mk_goal"] }]);
    expect(touchedValues(first, run(first, remove("mk_goal")).doc)).toEqual([
      { path: ["markers", "mk_goal"] },
    ]);
    expect(touchedValues(doc(), run(doc(), move("mk_goal", 3)).doc)).toEqual([
      { path: ["markers", "mk_goal", "frame"] },
    ]);
    expect(touchedValues(editingDoc(), withMarkers())).toEqual([{ path: ["markers"] }]);
  });

  it("so two people's markers are undone in either order", () => {
    const mine = run(editingDoc(), add(goal));
    const theirs = run(mine.doc, add({ id: "mk_x", frame: 9 }));
    expect(clashesWith(undoReach(mine.inverse), touchedValues(mine.doc, theirs.doc))).toBe(false);
    const undone = run(theirs.doc, ...mine.inverse);
    expect(listOf(undone.doc)).toEqual([{ id: "mk_x", frame: 9 }]);
    expect(run(undone.doc, ...theirs.inverse).doc).toEqual(editingDoc());
  });
});

describe("the file", () => {
  it("refuses an id another item has, and a frame that isn't whole or is below 0", () => {
    const problems = (m: Obj) =>
      validateProject(withMarkers(goal, m), registry, BUILTIN_MODIFIERS).problems.map(
        (p) => p.code,
      );
    expect(problems(plain)).toEqual([]);
    expect(problems({ id: "c1", frame: 1 })).toEqual(["duplicate-id"]);
    expect(problems({ id: "mk_goal", frame: 1 })).toEqual(["duplicate-id"]);
    for (const frame of [-1, 1.5, "1"]) expect(problems({ id: "mk_9", frame })).toContain("schema");
  });

  it("a version 2 file's own `markers` is moved aside, in memory and as text", () => {
    const v2 = { ...minimal(), schemaVersion: 2, markers: "notes" };
    const want = { v2_markers: "notes", schemaVersion: 3 };
    const r = migrate(v2);
    expect(r).toMatchObject({ json: want, problems: [{ path: ["markers"] }] });
    const t = migrateText(JSON.stringify(v2));
    if (!("text" in t)) throw new Error("no text");
    expect(JSON.parse(t.text)).toEqual("json" in r && r.json);
  });
});

it("an older Kinetic keeps them through its edits and undo, and leaves them at a new rate", async () => {
  const old = await mainProject();
  if (!old) return; // a shallow clone
  const ctx = old.createOperationContext(registry);
  const edit = (d: ProjectDoc, ...calls: OperationCall[]) => {
    const r = old.applyBatch(d, calls, ctx);
    if ("problem" in r) throw new Error(r.problem);
    return r;
  };
  expect(
    old
      .validateProject(doc(), registry, BUILTIN_MODIFIERS)
      .problems.filter((p) => p.severity === "error"),
  ).toEqual([]);
  const edits = [
    { type: "moveClip", payload: { clip: "c1", from: 5 } },
    { type: "splitClip", payload: { clip: "c1", at: 20 } },
    { type: "removeClip", payload: { clip: "c2" } },
    // a cost, in ADR 0021: that version doesn't know this is a frame
    { type: "updateSettings", payload: { fps: 60 } },
  ];
  const r = edit(doc(), ...edits);
  expect(listOf(r.doc)).toEqual([goal, plain]);
  expect(edit(r.doc, ...r.inverse).doc).toEqual(doc());
});

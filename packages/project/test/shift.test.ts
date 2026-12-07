/**
 * Whole-clip moves among touched values, and undo calls that follow them (#282): `touchedValues`
 * names a move (`#shift`), `clashesWith` lets a flip pass a later move of the same clip,
 * `mergeTouched` keeps a marker honest across merged entries, and `rebaseCalls` moves an undo's
 * frames so that undoing after a move gives the move of the document from before.
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  applyOperation,
  clashesWith,
  exampleProject,
  getOperation,
  mergeTouched,
  moveStartsBy,
  movesOnly,
  type OperationCall,
  operationTypes,
  type ProjectDoc,
  REBASE,
  rebaseCalls,
  SHIFT,
  shiftsOf,
  shiftValueAt,
  startShifts,
  TAKES_CLIPS_OUT,
  type Touched,
  touchedValues,
  undoReach,
  unfollowableClips,
  valueUndoCall,
} from "../src/index.js";
import { editingDoc, kf } from "./fixtures.js";
import { testContext } from "./operation-kit.js";

const run = (d: ProjectDoc, calls: OperationCall[]) => {
  const r = applyBatch(d, calls, testContext());
  if ("problem" in r) throw new Error(r.problem);
  return r;
};
const moveC2 = (from: number): OperationCall => ({
  type: "moveClip",
  payload: { clip: "c2", from },
});
const markers = (t: Touched[]) => t.filter((x) => "clip" in x && x.path[0] === SHIFT);
type Clips = { tracks: { clips: Record<string, unknown>[] }[] };
const c2Of = (d: ProjectDoc) =>
  (d as unknown as Clips).tracks[0]?.clips.find((c) => c.id === "c2") as Record<string, unknown>;

describe("touchedValues names a whole-clip move", () => {
  it("moveClip: the clip's start and its keys moved by the same frames", () => {
    const d = editingDoc();
    const t = touchedValues(d, run(d, [moveC2(100)]).doc);
    expect(markers(t)).toEqual([{ clip: "c2", path: [SHIFT, "40"] }]);
    expect(t).toContainEqual({ clip: "c2", path: ["props", "size", "keyframes", "k1", "frame"] });
  });

  it("a hand edit that moves the start and every key the same is a move too", () => {
    const d = editingDoc();
    const after = structuredClone(d);
    const c = c2Of(after);
    c.from = 70;
    (c.props as { size: { keyframes: { frame: number }[] } }).size.keyframes.forEach((k) => {
      k.frame += 10;
    });
    expect(markers(touchedValues(d, after))).toEqual([{ clip: "c2", path: [SHIFT, "10"] }]);
  });

  it("not a move: a trim, a split, one key moved with the start, the start alone, a rate change", () => {
    const d = editingDoc();
    const none = (calls: OperationCall[]) =>
      expect(markers(touchedValues(d, run(d, calls).doc)), JSON.stringify(calls)).toEqual([]);
    none([{ type: "trimClip", payload: { clip: "c2", edge: "start", frame: 65 } }]);
    none([{ type: "trimClip", payload: { clip: "c2", edge: "end", frame: 80 } }]);
    none([{ type: "splitClip", payload: { clip: "c2", at: 70 } }]);
    none([
      moveC2(100),
      {
        type: "setKeyframe",
        payload: { clip: "c2", path: ["props", "size"], key: "k1", frame: 105, value: 0 },
      },
    ]);
    none([{ type: "updateSettings", payload: { fps: 60 } }]);
    // the start alone, by hand: its keys stayed
    const after = structuredClone(d);
    c2Of(after).from = 70;
    expect(markers(touchedValues(d, after))).toEqual([]);
  });

  it("a clip without keys moved whole (its length and content time kept) is a move", () => {
    const d = editingDoc();
    const t = touchedValues(
      d,
      run(d, [{ type: "moveClip", payload: { clip: "c1", from: 200 } }]).doc,
    );
    expect(markers(t)).toEqual([{ clip: "c1", path: [SHIFT, "200"] }]);
  });
});

describe("clashesWith: what a later move leaves alone", () => {
  const move: Touched[] = [
    { clip: "c2", path: ["from"] },
    { clip: "c2", path: ["props", "size", "keyframes", "k1", "frame"] },
    { clip: "c2", path: [SHIFT, "40"] },
  ];

  it("a value of the moved clip meets only what the move made: no clash", () => {
    expect(clashesWith([{ clip: "c2", path: ["props", "size"] }], move)).toBe(false);
    expect(clashesWith([{ clip: "c2", path: ["from"] }], move)).toBe(false);
  });

  it("the whole clip (added or taken out) and its place never pass a move (review I1)", () => {
    expect(clashesWith([{ clip: "c2", path: [] }], move)).toBe(true);
    expect(
      clashesWith([{ clip: "c2", path: ["#place"] }], [...move, { clip: "c2", path: ["#place"] }]),
    ).toBe(true);
  });

  it("carried: a clip the flip only moves passes any change of it but its whole and its place", () => {
    const trimmed: Touched[] = [
      { clip: "c2", path: ["from"] },
      { clip: "c2", path: ["duration"] },
      { clip: "c2", path: ["props", "size", "keyframes", "k1"] },
    ];
    const reach: Touched[] = [
      { clip: "c2", path: ["from"] },
      { clip: "c2", path: ["props", "size", "keyframes", "k1", "frame"] },
      { clip: "c2", path: ["#place"] },
    ];
    expect(clashesWith(reach, trimmed)).toBe(true);
    expect(clashesWith(reach, trimmed, new Set(["c2"]))).toBe(false);
    expect(clashesWith(reach, trimmed, new Set(["c1"]))).toBe(true);
    expect(clashesWith(reach, [{ clip: "c2", path: [] }], new Set(["c2"]))).toBe(true);
    expect(clashesWith(reach, [{ clip: "c2", path: ["#place"] }], new Set(["c2"]))).toBe(true);
  });

  it("anything beyond the move still clashes", () => {
    const more: Touched[] = [
      ...move,
      { clip: "c2", path: ["props", "size", "keyframes", "k1", "value"] },
    ];
    expect(clashesWith([{ clip: "c2", path: ["props", "size"] }], more)).toBe(true);
    // the same names without a marker: a key moved by hand
    expect(clashesWith([{ clip: "c2", path: ["props", "size"] }], move.slice(0, 2))).toBe(true);
  });

  it("any clip or the whole project never passes a move: a rate change's undo, a whole document", () => {
    const rate = undoReach([{ type: "restoreTiming", payload: { values: [] } }]);
    expect(clashesWith(rate, move)).toBe(true);
    expect(clashesWith([{ path: [] }], move)).toBe(true);
  });

  it("markers add up per clip; a move there and back is no move", () => {
    expect(shiftsOf([...move, { clip: "c2", path: [SHIFT, "5"] }])).toEqual(new Map([["c2", 45]]));
    expect(shiftsOf([...move, { clip: "c2", path: [SHIFT, "-40"] }]).size).toBe(0);
  });
});

describe("mergeTouched", () => {
  it("two nudges keep both markers (their sum)", () => {
    const a: Touched[] = [
      { clip: "c2", path: ["from"] },
      { clip: "c2", path: [SHIFT, "1"] },
    ];
    const b: Touched[] = [
      { clip: "c2", path: ["from"] },
      { clip: "c2", path: [SHIFT, "2"] },
    ];
    expect(shiftsOf(mergeTouched(a, b))).toEqual(new Map([["c2", 3]]));
  });

  it("a part that moved a key by hand drops the clip's marker", () => {
    const a: Touched[] = [
      { clip: "c2", path: ["from"] },
      { clip: "c2", path: [SHIFT, "1"] },
    ];
    const b: Touched[] = [{ clip: "c2", path: ["props", "size", "keyframes", "k1", "frame"] }];
    expect(shiftsOf(mergeTouched(a, b)).size).toBe(0);
    expect(shiftsOf(mergeTouched(b, a)).size).toBe(0);
    // another clip's or another value's change keeps it
    const c: Touched[] = [{ clip: "c2", path: ["props", "size", "keyframes", "k1", "value"] }];
    expect(shiftsOf(mergeTouched(a, c))).toEqual(new Map([["c2", 1]]));
  });
});

describe("rebaseCalls", () => {
  it("every operation type is classified (a guard: a new one must say how it follows a move)", () => {
    expect(operationTypes().filter((t) => REBASE[t] === undefined)).toEqual([]);
  });

  /**
   * The history checks `rebaseCalls` only against moves of the clips `unfollowableClips` names
   * (#282 fix round 2): for every type's example, and its undo, a move of any id it holds, by any
   * frames, that refuses to follow is one of them.
   */
  it("unfollowableClips names every clip whose move a call refuses to follow", () => {
    const missed: string[] = [];
    for (const type of operationTypes()) {
      const op = getOperation(type);
      if (!op?.about) continue;
      const call: OperationCall = { type, payload: op.about.example };
      const done = applyOperation(exampleProject(), call, testContext());
      const calls = "problem" in done ? [call] : [call, done.inverse];
      for (const c of calls) {
        const named = unfollowableClips([c]);
        const strings = new Set<string>();
        const stack: unknown[] = [c.payload];
        while (stack.length > 0) {
          const x = stack.pop();
          if (typeof x === "string") strings.add(x);
          else if (Array.isArray(x)) stack.push(...x);
          else if (x && typeof x === "object") stack.push(...Object.values(x));
        }
        for (const id of strings)
          for (const d of [-7, 1, 30])
            if (rebaseCalls([c], new Map([[id, d]])) === null && named !== "all" && !named.has(id))
              missed.push(`${c.type} ${id} ${d}`);
      }
    }
    expect(missed).toEqual([]);
    expect(
      unfollowableClips([
        { type: "setProp", payload: { clip: "c", path: ["props", "x"], value: 1 } },
      ]),
    ).toEqual(new Set());
    expect(unfollowableClips([{ type: "replaceDocument", payload: { doc: {} } }])).toBe("all");
  });

  /**
   * A guard (review M3): every type whose example takes a clip out of the project is listed in
   * `TAKES_CLIPS_OUT`, and none of those is "frameless", which would let it pass a moved clip
   * unseen. Types without an example (internal ones) are listed by hand.
   */
  it("every type that can take a clip out says so, and never passes a move unseen", () => {
    const ids = (d: ProjectDoc) =>
      new Set((d as unknown as Clips).tracks.flatMap((t) => t.clips.map((c) => String(c.id))));
    const takesOut: string[] = [];
    for (const type of operationTypes()) {
      const op = getOperation(type);
      if (!op?.about) continue;
      const doc = exampleProject();
      const r = applyOperation(doc, { type, payload: op.about.example }, testContext());
      if ("problem" in r) continue;
      const after = ids(r.doc);
      if ([...ids(doc)].some((id) => !after.has(id))) takesOut.push(type);
    }
    expect(takesOut.filter((t) => !TAKES_CLIPS_OUT.has(t))).toEqual([]);
    for (const t of TAKES_CLIPS_OUT) {
      expect(operationTypes(), t).toContain(t);
      expect(REBASE[t], t).not.toBe("frameless");
    }
    // the internal ones that take clips out, by hand
    for (const t of ["replaceClips", "replaceDocument", "removeTrack", "restoreRemoved"])
      expect(TAKES_CLIPS_OUT.has(t), t).toBe(true);
  });

  it("a moved clip's move back takes the place a move to that frame would (review I3)", () => {
    const shifts = new Map([["c2", 10]]);
    const back: OperationCall = {
      type: "moveClip",
      payload: { clip: "c2", from: 60, track: "t1", index: 1 },
    };
    expect(rebaseCalls([back], shifts)).toEqual([
      { type: "moveClip", payload: { clip: "c2", from: 70, track: "t1" } },
    ]);
    const put: OperationCall = {
      type: "replaceClips",
      payload: { remove: [], put: [{ track: "t1", index: 0, clip: { id: "c2", from: 60 } }] },
    };
    expect(rebaseCalls([put], shifts)).toEqual([
      {
        type: "replaceClips",
        payload: { remove: [], put: [{ track: "t1", clip: { id: "c2", from: 70 } }] },
      },
    ]);
    // unmoved: the same calls, index and all
    expect(rebaseCalls([back, put], new Map([["c1", 5]]))).toEqual([back, put]);
  });

  it("movesOnly and moveStartsBy: a clip's own moves follow its start", () => {
    const back: OperationCall = { type: "moveClip", payload: { clip: "c2", from: 60, index: 0 } };
    const val: OperationCall = {
      type: "restoreValue",
      payload: { clip: "c2", path: ["props", "size"], value: 1 },
    };
    expect(movesOnly([back], "c2")).toBe(true);
    expect(movesOnly([back, val], "c2")).toBe(false);
    expect(movesOnly([val], "c1")).toBe(true);
    expect(moveStartsBy([back, val], new Map([["c2", -5]]))).toEqual([
      { type: "moveClip", payload: { clip: "c2", from: 55 } },
      val,
    ]);
  });

  /**
   * moveClips (the Timeline's multi-move) follows a move as moveClip does: its `by` and `tracks`
   * are relative, so they commute with a later move of a clip; its `indexes` are places for the
   * old starts, so they go (each clip takes the place a move there takes), as moveClip's index
   * does (review I3).
   */
  it("moveClips: a moved clip's undo keeps its relative by and drops the places", () => {
    const back: OperationCall = {
      type: "moveClips",
      payload: { clips: ["c1", "c2"], by: -10, tracks: -1, indexes: [0, 1] },
    };
    expect(rebaseCalls([back], new Map([["c2", 7]]))).toEqual([
      { type: "moveClips", payload: { clips: ["c1", "c2"], by: -10, tracks: -1 } },
    ]);
    // no clip of it moved: the same call, places and all
    expect(rebaseCalls([back], new Map([["c3", 7]]))).toEqual([back]);
    expect(unfollowableClips([back])).toEqual(new Set());
    // its calls only move its clips: they follow a start changed under them
    expect(movesOnly([back], "c2")).toBe(true);
    expect(movesOnly([back], "c1")).toBe(true);
    expect(moveStartsBy([back], new Map([["c1", 5]]))).toEqual([
      { type: "moveClips", payload: { clips: ["c1", "c2"], by: -10, tracks: -1 } },
    ]);
    expect(moveStartsBy([back], new Map([["c3", 5]]))).toEqual([back]);
    // it names each clip's place: a clip moved to another track since goes back, so it asks
    expect(undoReach([back])).toEqual([
      { clip: "c1", path: ["#place"] },
      { clip: "c2", path: ["#place"] },
    ]);
  });

  it("startShifts: each clip's start change, whatever else changed", () => {
    const d = editingDoc();
    const trimmed = run(d, [
      { type: "trimClip", payload: { clip: "c2", edge: "start", frame: 65 } },
    ]);
    expect(startShifts(d, trimmed.doc)).toEqual(new Map([["c2", 5]]));
    expect(startShifts(d, run(d, [moveC2(100)]).doc)).toEqual(new Map([["c2", 40]]));
  });

  it("no moves: the same calls", () => {
    const calls: OperationCall[] = [{ type: "replaceDocument", payload: { doc: {} } }];
    expect(rebaseCalls(calls, new Map())).toEqual(calls);
  });

  it("a call that can't follow: null", () => {
    const shifts = new Map([["c2", 10]]);
    expect(rebaseCalls([{ type: "replaceDocument", payload: { doc: {} } }], shifts)).toBeNull();
    expect(rebaseCalls([{ type: "removeClip", payload: { clip: "c2" } }], shifts)).toBeNull();
    expect(
      rebaseCalls([{ type: "replaceClips", payload: { remove: ["c2"], put: [] } }], shifts),
    ).toBeNull();
    // one that names another clip is left as it is
    const other: OperationCall = { type: "removeClip", payload: { clip: "c1" } };
    expect(rebaseCalls([other], shifts)).toEqual([other]);
  });

  it("restoreRemoved follows a move by its call's own rule; the checks it puts back stay", () => {
    const shifts = new Map([["c2", 10]]);
    const checks = [{ name: "checks", value: { muted: [] }, index: 0 }];
    const wrap = (call: OperationCall): OperationCall => ({
      type: "restoreRemoved",
      payload: { call, checks },
    });
    const clip = { id: "c2", type: "Text", from: 60, duration: 30, props: {} };
    const add: OperationCall = { type: "addClip", payload: { track: "t1", clip } };
    const moved = (rebaseCalls([add], shifts) ?? [])[0] as OperationCall;
    expect((moved.payload as { clip: { from: number } }).clip.from).toBe(70);
    expect(rebaseCalls([wrap(add)], shifts)).toEqual([wrap(moved)]);
    // its call takes the moved clip out, or names it in a whole track: never followed
    const out: OperationCall = { type: "replaceClips", payload: { remove: ["c2"], put: [] } };
    expect(rebaseCalls([wrap(out)], shifts)).toBeNull();
    const track = { id: "t9", kind: "visual", clips: [clip] };
    expect(
      rebaseCalls([wrap({ type: "addTrack", payload: { track, index: 0 } })], shifts),
    ).toBeNull();
    // another clip's: as it is
    const other = wrap({ type: "addClip", payload: { track: "t1", clip: { ...clip, id: "c9" } } });
    expect(rebaseCalls([other], shifts)).toEqual([other]);
  });

  it("shiftValueAt moves what a move moves, and nothing else", () => {
    const keyed = { keyframes: [kf("k1", 60, 0), kf("k2", 89, 10)] };
    const moved = { keyframes: [kf("k1", 70, 0), kf("k2", 99, 10)] };
    expect(shiftValueAt(["props", "size"], keyed, 10)).toEqual(moved);
    expect(shiftValueAt(["props"], { size: keyed, w: 1 }, 10)).toEqual({ size: moved, w: 1 });
    expect(shiftValueAt(["from"], 60, 10)).toBe(70);
    expect(shiftValueAt(["duration"], 60, 10)).toBe(60);
    expect(shiftValueAt(["props", "size", "keyframes", "k1", "frame"], 60, 10)).toBe(70);
    expect(shiftValueAt(["props", "size", "keyframes", "k1"], kf("k1", 60, 0), 10)).toEqual(
      kf("k1", 70, 0),
    );
    expect(shiftValueAt(["props", "size", "keyframes", "k1", "value"], 60, 10)).toBe(60);
    expect(shiftValueAt(["props", "size"], 5, 10)).toBe(5);
    const mod = { id: "m1", type: "Shadow", props: { x: keyed } };
    expect(shiftValueAt(["modifiers", "m1"], mod, 10)).toEqual({ ...mod, props: { x: moved } });
    expect(shiftValueAt(["modifiers"], [mod], 10)).toEqual([{ ...mod, props: { x: moved } }]);
    expect(shiftValueAt(["modifiers", "m1", "props", "x"], keyed, 10)).toEqual(moved);
  });

  /**
   * The property the follow rests on: undoing a change after a whole-clip move, with its calls
   * rebased, gives exactly the move of the document from before the change. Each change's own
   * undo calls (any type the operations make), and the value-by-value undo of an agent's save.
   */
  it("undo after a move, rebased, equals the move of the document before the change", () => {
    const changes: OperationCall[][] = [
      [
        {
          type: "setKeyframe",
          payload: { clip: "c2", path: ["props", "size"], key: "k1", frame: 60, value: 7 },
        },
      ],
      [
        {
          type: "setKeyframe",
          payload: { clip: "c2", path: ["props", "size"], key: "k2", frame: 80, value: 7 },
        },
      ],
      [
        {
          type: "setKeyframe",
          payload: { clip: "c2", path: ["props", "size"], frame: 75, value: 3 },
        },
      ],
      [{ type: "removeKeyframe", payload: { clip: "c2", path: ["props", "size"], key: "k2" } }],
      [
        {
          type: "setAnimated",
          payload: { clip: "c2", path: ["props", "size"], animated: false, frame: 60 },
        },
      ],
      [{ type: "trimClip", payload: { clip: "c2", edge: "start", frame: 65 } }],
      [{ type: "trimClip", payload: { clip: "c2", edge: "end", frame: 80 } }],
      [{ type: "splitClip", payload: { clip: "c2", at: 70 } }],
      [{ type: "removeModifier", payload: { clip: "c2", modifier: "m1" } }],
      [
        {
          type: "addModifier",
          payload: {
            clip: "c2",
            modifier: {
              type: "Shadow",
              props: { x: { keyframes: [kf("kx", 62, 1), kf("ky", 70, 3)] } },
            },
          },
        },
      ],
      [{ type: "removeModifier", payload: { clip: "c2", modifier: "m2" } }],
      [{ type: "setModifierEnabled", payload: { clip: "c2", modifier: "m1", enabled: false } }],
      [{ type: "setClipMeta", payload: { clip: "c2", name: "Moved" } }],
      [moveC2(70)],
      [{ type: "moveClips", payload: { clips: ["c1", "c2"], by: 5 } }],
      [{ type: "moveClips", payload: { clips: ["c2"], by: -3 } }],
    ];
    for (const d0 of [0, 1]) {
      const doc = editingDoc();
      // a second key-holding modifier so removing one puts keys back
      if (d0 === 1) {
        const c = c2Of(doc);
        (c.modifiers as Record<string, unknown>[])[0] = {
          id: "m1",
          type: "Shadow",
          props: { x: { keyframes: [kf("km", 61, 1), kf("kn", 75, 4)] } },
        };
      }
      for (const change of changes) {
        const r = run(doc, change);
        const undo = [...r.inverse].reverse();
        // the agent's save of the same change: undone value by value
        const valueUndo = [valueUndoCall(doc, r.doc)];
        for (const [kind, calls] of [
          ["own", undo],
          ["value", valueUndo],
        ] as const) {
          for (const d of [40, -20]) {
            const later = run(r.doc, [moveC2(Number(c2Of(r.doc).from) + d)]);
            const shifts = shiftsOf(touchedValues(r.doc, later.doc));
            expect(shifts, `${kind} ${JSON.stringify(change)}`).toEqual(new Map([["c2", d]]));
            const rebased = rebaseCalls(calls, shifts);
            const label = `${kind} ${d} ${JSON.stringify(change)}`;
            if (rebased === null) {
              // only a whole document refuses here: an agent's save that added a clip (the split)
              expect(
                calls.map((c) => c.type),
                label,
              ).toEqual(["replaceDocument"]);
              continue;
            }
            let got = later.doc;
            for (const c of rebased) {
              const x = applyOperation(got, c, testContext());
              if ("problem" in x) throw new Error(`${label}: ${x.problem}`);
              got = x.doc;
            }
            const want = run(doc, [moveC2(Number(c2Of(doc).from) + d)]).doc;
            expect(got, label).toEqual(want);
          }
        }
      }
    }
  });

  /**
   * The same rebase moves a forward edit over a later move (#248's replay of a draft will use it):
   * the edit rebased after the move equals the move after the edit.
   */
  it("a forward edit rebased over a move equals the move after the edit", () => {
    const edits: OperationCall[] = [
      {
        type: "setKeyframe",
        payload: { clip: "c2", path: ["props", "size"], key: "k1", frame: 62, value: 7 },
      },
      {
        type: "setKeyframe",
        payload: { clip: "c2", path: ["props", "size"], frame: 75, value: 3 },
      },
      { type: "removeKeyframe", payload: { clip: "c2", path: ["props", "size"], key: "k2" } },
      {
        type: "setAnimated",
        payload: { clip: "c2", path: ["props", "size"], animated: false, frame: 70 },
      },
      { type: "splitClip", payload: { clip: "c2", at: 70 } },
      { type: "trimClip", payload: { clip: "c2", edge: "start", frame: 65 } },
      { type: "trimClip", payload: { clip: "c2", edge: "end", frame: 80 } },
      { type: "setClipMeta", payload: { clip: "c2", name: "Moved" } },
    ];
    for (const edit of edits)
      for (const d of [40, -20]) {
        const doc = editingDoc();
        const label = `${d} ${JSON.stringify(edit)}`;
        const moved = run(doc, [moveC2(60 + d)]).doc;
        const rebased = rebaseCalls([edit], new Map([["c2", d]]));
        if (!rebased) throw new Error(`refused: ${label}`);
        const got = run(moved, rebased).doc;
        const edited = run(doc, [edit]).doc;
        const want = run(edited, [moveC2(Number(c2Of(edited).from) + d)]).doc;
        // a split's second half is a new clip the move of c2 didn't take: move it too
        if (edit.type === "splitClip") {
          const second = (want as unknown as Clips).tracks[0]?.clips.find(
            (c) => c.id !== "c1" && c.id !== "c2",
          );
          const g = (got as unknown as Clips).tracks[0]?.clips.find(
            (c) => c.id !== "c1" && c.id !== "c2",
          );
          expect(g?.from, label).toBe(Number(second?.from) + d);
          continue;
        }
        expect(got, label).toEqual(want);
      }
  });
});

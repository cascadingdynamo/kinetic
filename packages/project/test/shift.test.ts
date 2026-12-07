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
  mergeTouched,
  type OperationCall,
  operationTypes,
  type ProjectDoc,
  REBASE,
  rebaseCalls,
  SHIFT,
  shiftsOf,
  shiftValueAt,
  type Touched,
  touchedValues,
  undoReach,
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
    expect(clashesWith([{ clip: "c2", path: [] }], move)).toBe(false);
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

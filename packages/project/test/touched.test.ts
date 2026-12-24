/**
 * The values a change touched (`touched.ts`, plan Task 18): what the history compares to tell
 * whether two changes on different tracks met the same value. Clips are named by id wherever
 * they sit; lists with ids are matched by id; a list without ids is one value.
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  applyOperation,
  createOperationContext,
  FRAME_FIELD_PATHS,
  getOperation,
  type OperationCall,
  operationTypes,
  type ProjectDoc,
  SHIFT,
  sameDocument,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoReach,
} from "../src/index.js";
import { clip, editingDoc, minimal, registry } from "./fixtures.js";
import { testContext } from "./operation-kit.js";
import { randomCall, seeded } from "./random-edits.js";

const doc = (): ProjectDoc => {
  const d = minimal();
  (d.tracks as { clips: unknown[] }[])[0]?.clips.push(clip("c2", 40, 20, { props: { size: 9 } }));
  (d.tracks as unknown[]).push({ id: "t2", name: "Two", kind: "visual", clips: [] });
  return d;
};
const run = (d: ProjectDoc, calls: OperationCall[]): ProjectDoc => {
  const r = applyBatch(d, calls, createOperationContext(registry));
  if ("problem" in r) throw new Error(r.problem);
  return r.doc;
};
const sorted = (t: Touched[]) => [...t].map((x) => JSON.stringify(x)).sort();

describe("touchedValues", () => {
  it("nothing changed: nothing touched (a no-op)", () => {
    const d = doc();
    expect(touchedValues(d, d)).toEqual([]);
    expect(touchedValues(d, structuredClone(d))).toEqual([]);
  });

  it("distinguishes -0 from 0 in a number and inside a list without ids (#264)", () => {
    const before = { prefs: { n: -0, list: [{ x: -0 }] } };
    const after = { prefs: { n: 0, list: [{ x: 0 }] } };
    const paths = [{ path: ["prefs", "n"] }, { path: ["prefs", "list"] }];
    expect(touchedValues(before, after)).toEqual(paths);
    expect(touchedValues(after, before)).toEqual(paths);
    expect(touchedValues(before, structuredClone(before))).toEqual([]);
  });

  it("a prop names its clip and the path inside it", () => {
    const d = doc();
    const after = run(d, [
      { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 7 } },
    ]);
    expect(touchedValues(d, after)).toEqual([{ clip: "c1", path: ["props", "size"] }]);
  });

  it("a move in time touches the clip's from, and names the whole-clip move (#282)", () => {
    const d = doc();
    const after = run(d, [{ type: "moveClip", payload: { clip: "c2", from: 50 } }]);
    expect(touchedValues(d, after)).toEqual([
      { clip: "c2", path: ["from"] },
      { clip: "c2", path: [SHIFT, "10"] },
    ]);
  });

  it("a move to another track touches the clip's place (and both tracks' clips), not its values", () => {
    const d = doc();
    const after = run(d, [{ type: "moveClip", payload: { clip: "c2", track: "t2" } }]);
    const from = (d.tracks as { id: string; clips: { id: string }[] }[]).find((t) =>
      t.clips.some((c) => c.id === "c2"),
    )?.id as string;
    expect(sorted(touchedValues(d, after))).toEqual(
      sorted([
        { clip: "c2", path: ["#place"] },
        { path: ["tracks", from, "clips", "c2"] },
        { path: ["tracks", "t2", "clips", "c2"] },
      ]),
    );
  });

  it("an added or removed clip touches the whole clip", () => {
    const d = doc();
    const after = run(d, [{ type: "removeClip", payload: { clip: "c2" } }]);
    const t = (d.tracks as { id: string; clips: { id: string }[] }[]).find((x) =>
      x.clips.some((c) => c.id === "c2"),
    )?.id as string;
    // and its track's clips, by its id: the track's own path holds it
    const both = [{ clip: "c2", path: [] }, { path: ["tracks", t, "clips", "c2"] }];
    expect(touchedValues(d, after)).toEqual(both);
    expect(touchedValues(after, d)).toEqual(both);
  });

  it("settings and prefs are named by their path", () => {
    const d = doc();
    const after = run(d, [
      { type: "setProjectPref", payload: { id: "test.prefs.a", value: 1 } },
      { type: "updateSettings", payload: { width: 1280 } },
    ]);
    expect(sorted(touchedValues(d, after))).toEqual(
      sorted([{ path: ["prefs"] }, { path: ["settings", "width"] }]),
    );
  });

  it("a key order change is a change (a no-op leaves the order too)", () => {
    const a = { schemaVersion: 2, settings: { fps: 30, width: 10 } };
    const b = { schemaVersion: 2, settings: { width: 10, fps: 30 } };
    expect(touchedValues(a, b)).toEqual([{ path: ["settings", "#order"] }]);
  });

  it("very many values collapse to the whole project", () => {
    const a: ProjectDoc = { settings: {} };
    const b: ProjectDoc = {
      settings: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i])),
    };
    expect(touchedValues(a, b)).toEqual([{ path: [] }]);
  });
});

describe("touchesOverlap", () => {
  it("the same value, or one inside the other, overlaps; neighbours don't", () => {
    const size = { clip: "c1", path: ["props", "size"] };
    expect(touchesOverlap([size], [{ clip: "c1", path: ["props", "size"] }])).toBe(true);
    expect(touchesOverlap([size], [{ clip: "c1", path: [] }])).toBe(true);
    expect(touchesOverlap([size], [{ clip: "c1", path: ["props", "fill"] }])).toBe(false);
    expect(touchesOverlap([size], [{ clip: "c2", path: ["props", "size"] }])).toBe(false);
    expect(touchesOverlap([size], [{ path: ["props", "size"] }])).toBe(false);
  });

  it("the whole project overlaps everything", () => {
    expect(touchesOverlap([{ path: [] }], [{ clip: "c1", path: ["from"] }])).toBe(true);
    expect(touchesOverlap([{ clip: "c9", path: ["x"] }], [{ path: [] }])).toBe(true);
  });

  it("a file overlaps only the same file", () => {
    expect(touchesOverlap([{ file: "components/A.tsx" }], [{ file: "components/A.tsx" }])).toBe(
      true,
    );
    expect(touchesOverlap([{ file: "components/A.tsx" }], [{ file: "components/B.tsx" }])).toBe(
      false,
    );
    expect(touchesOverlap([{ file: "components/A.tsx" }], [{ path: [] }])).toBe(false);
  });
});

describe("touchedValues over random edits", () => {
  it("nothing touched exactly when the document is the same, key order included", () => {
    for (let seed = 1; seed <= 4; seed++) {
      const rnd = seeded(seed);
      let d: ProjectDoc = editingDoc();
      for (let n = 0; n < 60; n++) {
        const call = randomCall(d, rnd, n);
        if (!call) continue;
        const r = applyOperation(d, call, testContext());
        if ("problem" in r) continue;
        const t = touchedValues(d, r.doc);
        expect(t.length === 0, JSON.stringify(call)).toBe(sameDocument(d, r.doc));
        // the undo touches what the change touched (a whole-clip move back the other way)
        const back = applyOperation(r.doc, r.inverse, testContext());
        if ("problem" in back) throw new Error(back.problem);
        const reversed = t.map((x) =>
          "clip" in x && x.path[0] === SHIFT
            ? { ...x, path: [SHIFT, String(-Number(x.path[1]))] }
            : x,
        );
        expect(sorted(touchedValues(r.doc, back.doc))).toEqual(sorted(reversed));
        d = r.doc;
      }
    }
  });
});

describe("undoReach: what undo calls put back whole (Task 18 fix round 1)", () => {
  // review r3 C1: an internal restore with no reach let an fps change's undo take back another
  // track's later work without asking. Every internal operation is here, with what it puts back
  const INTERNAL_REACH: Record<string, { payload: unknown; reach: unknown[] }> = {
    replaceDocument: { payload: { doc: {} }, reach: [{ path: [] }] },
    restoreValue: {
      payload: { clip: "X", path: ["props", "w"], value: 1, index: 0 },
      reach: [{ clip: "X", path: ["props", "w"] }],
    },
    replaceClips: { payload: { remove: ["X"], put: [] }, reach: [{ clip: "X", path: [] }] },
    restoreRemoved: {
      payload: {
        call: {
          type: "replaceClips",
          payload: { remove: [], put: [{ track: "t", index: 0, clip: { id: "X" } }] },
        },
        checks: [{ name: "checks", value: {}, index: 4 }],
      },
      reach: [{ clip: "X", path: [] }, { path: ["checks"] }],
    },
    restoreMembers: {
      payload: {
        restore: [{ target: "settings", members: [{ name: "fps", value: 30, index: 0 }] }],
      },
      reach: [{ path: ["settings", "fps"] }],
    },
    restorePref: {
      payload: { id: "acme.a.b", value: 1, index: 0 },
      reach: [{ path: ["prefs", "acme.a.b"] }],
    },
    restoreTiming: {
      payload: {
        values: [
          { path: ["settings", "fps"], value: 30 },
          { clip: "X", path: ["from"] },
        ],
      },
      // every frame value of the project, not only the ones it puts back (R-I1): see below
      reach: [
        { path: ["settings", "fps"] },
        { clip: "X", path: ["from"] },
        ...undoReach([{ type: "restoreTiming", payload: { values: [] } }]),
      ],
    },
    restoreValues: {
      payload: {
        values: [
          { clip: "X", path: ["props", "w"], value: 1 },
          { path: ["settings", "background"], value: "#000000" },
        ],
      },
      reach: [{ clip: "X", path: ["props", "w"] }, { path: ["settings", "background"] }],
    },
    restoreAsset: {
      payload: { assets: [{ asset: { id: "logo", type: "image", path: "a.png" }, index: 0 }] },
      reach: [{ path: ["assets", "logo"] }],
    },
  };

  it("every internal operation reaches what it puts back (a guard: a new one needs a case)", () => {
    const internal = operationTypes().filter((t) => getOperation(t)?.internal === true);
    expect(internal.sort()).toEqual(Object.keys(INTERNAL_REACH).sort());
    for (const [type, { payload, reach }] of Object.entries(INTERNAL_REACH))
      expect(undoReach([{ type, payload }]), type).toEqual(reach);
  });

  /**
   * A frame rate change's undo or redo (`restoreTiming`) changes the meaning of every frame value
   * of the project (review r3 R-I1, controller ruling), so it reaches each one, whatever values
   * it names: a later change to any of them, by anyone, makes the history ask first. The frame
   * values come from the schema's marks (`FRAME_FIELD_PATHS`), so a new marked member is in
   * reach with no change here; a component's or modifier's props may count frames (#269).
   */
  it("a frame rate change's restore reaches every frame value of the project", () => {
    const reach = undoReach([{ type: "restoreTiming", payload: { values: [] } }]);
    const at = (dotted: string): Touched => {
      const parts = dotted.split(".").map((k) => (k === "*" ? "k_1" : k));
      if (parts[0] !== "tracks") return { path: parts };
      // tracks.*.clips.*.<in the clip>: named by the clip's id
      expect(parts.slice(0, 4)).toEqual(["tracks", "k_1", "clips", "k_1"]);
      return { clip: "c9", path: parts.slice(4) };
    };
    for (const f of FRAME_FIELD_PATHS) expect(touchesOverlap(reach, [at(f)]), f).toBe(true);
    for (const t of [
      { path: ["settings", "fps"] },
      { clip: "c9", path: [] },
      { path: ["tracks", "t9", "clips", "c9"] },
      { path: ["tracks", "t9"] },
      { clip: "c9", path: ["props", "exitFrames"] },
      { clip: "c9", path: ["modifiers", "m1", "props", "periodFrames"] },
    ])
      expect(touchesOverlap(reach, [t]), JSON.stringify(t)).toBe(true);
    for (const t of [
      { path: ["settings", "background"] },
      { path: ["tracks", "t9", "name"] },
      { path: ["tracks", "#order"] },
      { clip: "c9", path: ["name"] },
      { clip: "c9", path: ["#place"] },
      { path: ["assets", "a1"] },
      { path: ["prefs", "acme.a.b"] },
    ])
      expect(touchesOverlap(reach, [t]), JSON.stringify(t)).toBe(false);
  });

  it("a restored pref reaches its pref, as a set one does (#261)", () => {
    expect(
      undoReach([{ type: "restorePref", payload: { id: "acme.a.b", value: 1, index: 0 } }]),
    ).toEqual(undoReach([{ type: "setProjectPref", payload: { id: "acme.a.b", value: 1 } }]));
  });
  it("a restored value reaches its whole path, every key of an animated prop", () => {
    expect(
      undoReach([
        { type: "restoreValue", payload: { clip: "X", path: ["props", "w"], value: 1, index: 0 } },
      ]),
    ).toEqual([{ clip: "X", path: ["props", "w"] }]);
  });
  it("replaced clips reach each clip taken out or put in, whole", () => {
    expect(
      undoReach([
        {
          type: "replaceClips",
          payload: { remove: ["X_b"], put: [{ track: "t1", index: 0, clip: { id: "X" } }] },
        },
      ]),
    ).toEqual([
      { clip: "X_b", path: [] },
      { clip: "X", path: [] },
    ]);
  });
  it("restored members reach each member where touchedValues names it", () => {
    expect(
      undoReach([
        {
          type: "restoreMembers",
          payload: {
            restore: [
              { target: { clip: "X" }, members: [{ name: "name", index: 0 }] },
              { target: { clip: "X", modifier: "m" }, members: [{ name: "enabled", index: 0 }] },
              { target: { track: "t1" }, members: [{ name: "locked", index: 0 }] },
              { target: { asset: "logo" }, members: [{ name: "path", index: 0 }] },
              { target: "settings", members: [{ name: "fps", index: 0 }] },
              { target: "project", members: [{ name: "checks", index: 0 }] },
            ],
          },
        },
      ]),
    ).toEqual([
      { clip: "X", path: ["name"] },
      { clip: "X", path: ["modifiers", "m", "enabled"] },
      { path: ["tracks", "t1", "locked"] },
      { path: ["assets", "logo", "path"] },
      { path: ["settings", "fps"] },
      { path: ["checks"] },
    ]);
  });
  it("a whole document reaches the whole project; a public call adds nothing", () => {
    expect(undoReach([{ type: "replaceDocument", payload: { doc: {} } }])).toEqual([{ path: [] }]);
    expect(undoReach([{ type: "moveClip", payload: { clip: "X", from: 1 } }])).toEqual([]);
  });
});

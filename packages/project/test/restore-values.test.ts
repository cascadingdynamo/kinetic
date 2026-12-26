/**
 * The undo of an agent's save from another process (#282): `valueUndoCall` works it out from the
 * documents before and after, value by value (`restoreValues`), so a later change to another value
 * stays; a rate change keeps `restoreTiming`, and anything a value-by-value put-back can't give
 * back exactly puts the whole document back.
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  applyOperation,
  type OperationCall,
  type ProjectDoc,
  restoreValues,
  valueUndoCall,
} from "../src/index.js";
import { editingDoc } from "./fixtures.js";
import { describeOperation, testContext } from "./operation-kit.js";

const run = (d: ProjectDoc, calls: OperationCall[]) => {
  const r = applyBatch(d, calls, testContext());
  if ("problem" in r) throw new Error(r.problem);
  return r.doc;
};
const changed = () =>
  run(editingDoc(), [
    {
      type: "setKeyframe",
      payload: { clip: "c2", path: ["props", "size"], key: "k1", frame: 60, value: 7 },
    },
    { type: "setClipMeta", payload: { clip: "c1", name: "Other" } },
  ]);

describeOperation(restoreValues, {
  applies: [
    {
      name: "each value the save changed back as it was",
      doc: changed,
      payload: valueUndoCall(editingDoc(), changed()).payload,
      check: (after) => expect(after).toEqual(editingDoc()),
    },
  ],
  refuses: [
    {
      name: "a clip that is gone",
      doc: changed,
      payload: { values: [{ clip: "zz", path: ["name"], value: "x" }] },
      problem: /zz/,
    },
    {
      name: "a place or an order is not a value",
      doc: changed,
      payload: { values: [{ clip: "c1", path: ["#place"] }] },
      problem: /not a value/,
    },
  ],
});

describe("valueUndoCall", () => {
  const undoOf = (calls: OperationCall[]) => {
    const before = editingDoc();
    const after = run(before, calls);
    const call = valueUndoCall(before, after);
    const back = applyOperation(after, call, testContext());
    if ("problem" in back) throw new Error(back.problem);
    expect(back.doc).toEqual(before);
    return call.type;
  };

  it("values, a key added or removed (its list put back whole), a modifier added: value by value", () => {
    expect(
      undoOf([{ type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 9 } }]),
    ).toBe("restoreValues");
    expect(
      undoOf([
        {
          type: "setKeyframe",
          payload: { clip: "c2", path: ["props", "size"], frame: 70, value: 3 },
        },
      ]),
    ).toBe("restoreValues");
    expect(
      undoOf([
        { type: "removeKeyframe", payload: { clip: "c2", path: ["props", "size"], key: "k2" } },
      ]),
    ).toBe("restoreValues");
    expect(
      undoOf([{ type: "addModifier", payload: { clip: "c1", modifier: { type: "Blur" } } }]),
    ).toBe("restoreValues");
  });

  it("a rate change: restoreTiming; a clip added or moved to another track: the whole document", () => {
    expect(undoOf([{ type: "updateSettings", payload: { fps: 60 } }])).toBe("restoreTiming");
    expect(undoOf([{ type: "splitClip", payload: { clip: "c2", at: 70 } }])).toBe(
      "replaceDocument",
    );
    expect(undoOf([{ type: "removeClip", payload: { clip: "c1" } }])).toBe("replaceDocument");
  });

  it.each(["/media/p.png", "./pics/p.png", "pics//p.png"])(
    "a hand-written asset path (%s) comes back beside a later change (#206)",
    (path) => {
      const before = editingDoc();
      (before.assets as { id: string; path: string }[]).push({
        ...{ id: "mine", type: "image" },
        path,
      });
      const relink = { type: "setAssetPath", payload: { asset: "mine", path: "new.png" } };
      const later = { type: "setClipMeta", payload: { clip: "c1", name: "Later" } };
      for (const calls of [
        [relink],
        [{ type: "removeAsset", payload: { asset: "mine" } }],
        [relink, { type: "updateSettings", payload: { fps: 60 } }],
      ]) {
        const after = run(before, calls);
        const undo = valueUndoCall(before, after);
        const r = applyBatch(run(after, [later]), [undo], testContext(), { judgedBy: before });
        if ("problem" in r) throw new Error(`${undo.type}: ${r.problem}`);
        expect(r.doc).toEqual(run(before, [later]));
      }
    },
  );
});

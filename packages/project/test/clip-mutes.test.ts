/**
 * Muted checks follow their clips (#15, review I2): every change that takes a clip out of the
 * project (removeClip, removeTrack, replaceClips) takes the clip's muted checks out in the same
 * change, and its undo puts both back. So no muted entry is left naming a clip that is gone, and a
 * later clip given the same id is never muted without anyone choosing it.
 */
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  type OperationCall,
  type ProjectDoc,
  removeClip,
  removeTrack,
  replaceClips,
  restoreRemoved,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { clip, editingDoc } from "./fixtures.js";
import { describeOperation, noNewIds, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;
const mutedOf = (d: ProjectDoc) => (d.checks as { muted?: Obj[] } | undefined)?.muted;

/** editingDoc with a second muted check on c1 and one on c2. */
function twoMutes(): ProjectDoc {
  const d = editingDoc();
  mutedOf(d)?.push(
    { check: "tiny-text", clip: "c1", reason: "a credit" },
    { check: "offscreen", clip: "c2", reason: "flies in" },
  );
  return d;
}

function run(doc: ProjectDoc, call: OperationCall) {
  const r = applyOperation(doc, call, testContext());
  if ("problem" in r) throw new Error(r.problem);
  return r;
}

describe("muted checks follow their clips", () => {
  it("removing a muted clip takes its muted checks out; undo puts the clip and them back", () => {
    const before = twoMutes();
    const r = run(before, { type: "removeClip", payload: { clip: "c1" } });
    expect(mutedOf(r.doc)).toEqual([{ check: "offscreen", clip: "c2", reason: "flies in" }]);
    expect(r.inverse.type).toBe("restoreRemoved");
    const back = applyOperation(r.doc, r.inverse, noNewIds());
    if ("problem" in back) throw new Error(back.problem);
    expect(sameDocument(back.doc, before)).toBe(true);
    // redo takes them out again, exactly
    const again = applyOperation(back.doc, back.inverse, noNewIds());
    if ("problem" in again) throw new Error(again.problem);
    expect(sameDocument(again.doc, r.doc)).toBe(true);
  });

  it("the last muted check going takes checks out, as unmuting it would", () => {
    const r = run(editingDoc(), { type: "removeClip", payload: { clip: "c1" } });
    expect(r.doc).not.toHaveProperty("checks");
  });

  it("a clip with no muted check keeps the plain undo", () => {
    const r = run(editingDoc(), { type: "removeClip", payload: { clip: "c2" } });
    expect(mutedOf(r.doc)).toEqual(mutedOf(editingDoc()));
    expect(r.inverse.type).toBe("addClip");
  });

  it("removing a track takes the muted checks of every clip on it", () => {
    const r = run(twoMutes(), { type: "removeTrack", payload: { track: "t1" } });
    expect(r.doc).not.toHaveProperty("checks");
    expect(r.inverse.type).toBe("restoreRemoved");
  });

  it("replaceClips takes out only the clips it doesn't put back", () => {
    const kept = run(twoMutes(), {
      type: "replaceClips",
      payload: { remove: [], put: [{ track: "t1", index: 0, clip: clip("c1", 0, 10) }] },
    });
    expect(mutedOf(kept.doc)).toHaveLength(3);
    const gone = run(twoMutes(), { type: "replaceClips", payload: { remove: ["c1"], put: [] } });
    expect(mutedOf(gone.doc)?.map((m) => m.clip)).toEqual(["c2"]);
  });

  it("a later clip with the old id is not muted", () => {
    const removed = run(editingDoc(), { type: "removeClip", payload: { clip: "c1" } }).doc;
    const added = run(removed, {
      type: "addClip",
      payload: { track: "t1", clip: clip("c1", 0, 10) },
    }).doc;
    expect(added).not.toHaveProperty("checks");
  });

  it("an entry whose clip was already gone (a hand edit) is left for the user to unmute", () => {
    const d = twoMutes();
    mutedOf(d)?.push({ check: "offscreen", clip: "gone", reason: "x" });
    const r = run(d, { type: "removeClip", payload: { clip: "c2" } });
    expect(mutedOf(r.doc)?.map((m) => m.clip)).toEqual(["c1", "c1", "gone"]);
  });
});

describeOperation(removeClip, {
  applies: [
    {
      name: "a clip with two muted checks (both go; undo puts them back)",
      doc: twoMutes,
      payload: { clip: "c1" },
      check: (a) => expect(mutedOf(a)?.map((m) => m.clip)).toEqual(["c2"]),
    },
  ],
  refuses: [
    { name: "an unknown clip", doc: twoMutes, payload: { clip: "zz" }, problem: /clip "zz"/ },
  ],
});

describeOperation(removeTrack, {
  applies: [
    {
      name: "a track whose clips have muted checks",
      doc: twoMutes,
      payload: { track: "t1" },
      check: (a) => expect(a).not.toHaveProperty("checks"),
    },
  ],
  refuses: [
    { name: "an unknown track", doc: twoMutes, payload: { track: "zz" }, problem: /track "zz"/ },
  ],
});

describeOperation(replaceClips, {
  applies: [
    {
      name: "a muted clip taken out",
      doc: twoMutes,
      payload: { remove: ["c2"], put: [] },
      check: (a) => expect(mutedOf(a)?.map((m) => m.clip)).toEqual(["c1", "c1"]),
    },
  ],
  refuses: [
    {
      name: "an unknown clip",
      doc: twoMutes,
      payload: { remove: ["zz"], put: [] },
      problem: /clip "zz"/,
    },
  ],
});

describeOperation(restoreRemoved, {
  applies: [
    {
      name: "a clip and its muted check back",
      doc: () => run(editingDoc(), { type: "removeClip", payload: { clip: "c1" } }).doc,
      payload: run(editingDoc(), { type: "removeClip", payload: { clip: "c1" } }).inverse.payload,
      check: (a) => expect(mutedOf(a)).toEqual(mutedOf(editingDoc())),
    },
  ],
  refuses: [
    {
      name: "a call that doesn't put clips back",
      doc: editingDoc,
      payload: { call: { type: "removeClip", payload: { clip: "c1" } }, checks: [] },
      problem: /addClip, addTrack or replaceClips/,
    },
    {
      name: "a put back its own operation refuses",
      doc: editingDoc,
      payload: {
        call: { type: "addClip", payload: { track: "t1", clip: clip("c1", 0, 10) } },
        checks: [],
      },
      problem: /c1/,
    },
  ],
});

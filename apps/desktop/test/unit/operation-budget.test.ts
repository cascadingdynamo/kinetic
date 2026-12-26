/**
 * The spec's edit budgets (§4, "Budgets") on a 500-clip project: every public operation, and the
 * undo of each, applied in the store under 16 ms, and written by main (the text diff, the minimal
 * edits and the self-check) under 50 ms; and the selection prune that runs with every one, in
 * the same frame budget. Measured against a calibration loop in the same process (helpers/relative-time.ts,
 * issue #160), so a busy machine slows both halves alike; each run logs its figure.
 */
import {
  applyOperation,
  applyOperationToText,
  createOperationContext,
  type OperationCall,
  type ProjectDoc,
  publicOperationTypes,
} from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { EMPTY_SELECTION, pruneSelection } from "../../src/shared/selection.js";
import {
  CALIBRATION_DECK_MS,
  RELATIVE_COST_HANG_MS,
  relativeCost,
} from "./helpers/relative-time.js";

/** The spec's 16 ms and 50 ms on a Steam Deck, in calibration loops (helpers/relative-time.ts). */
const STORE_BUDGET_LOOPS = 16 / CALIBRATION_DECK_MS;
const WRITE_BUDGET_LOOPS = 50 / CALIBRATION_DECK_MS;

/** 5 visual tracks of 100 Rect clips each, every clip with a keyed transform and a modifier;
    an empty track and an audio track with one clip. */
function project500(): ProjectDoc {
  let k = 0;
  const tracks = Array.from({ length: 5 }, (_, t) => ({
    id: `t${t}`,
    name: `Track ${t}`,
    kind: "visual",
    clips: Array.from({ length: 100 }, (_, i) => ({
      id: `c${t}_${i}`,
      component: "Rect",
      from: i * 20,
      duration: 15,
      props: { w: 100 + i, h: 50, fill: "#336699" },
      transform: {
        x: {
          keyframes: [
            { id: `k${k++}`, frame: i * 20, value: 0 },
            { id: `k${k++}`, frame: i * 20 + 14, value: 200, easing: "easeInOutCubic" },
          ],
        },
      },
      modifiers: [{ id: `m${t}_${i}`, type: "Shadow", props: { x: 4 } }],
    })),
  }));
  // a second modifier to move, and an empty track to remove
  const c250 = tracks[2]?.clips[50] as { modifiers: unknown[] };
  c250.modifiers.push({ id: "m2_50b", type: "Shadow", props: { x: 1 } });
  return {
    schemaVersion: 3,
    settings: { width: 1920, height: 1080, fps: 30, durationFrames: 2100, background: "#000000" },
    assets: [
      { id: "a0", type: "image", path: "a.png" },
      { id: "snd", type: "audio", path: "a.wav" },
    ],
    tracks: [
      ...tracks,
      { id: "t5", name: "Empty", kind: "visual", clips: [] },
      {
        id: "t6",
        name: "Music",
        kind: "audio",
        clips: [{ id: "s0", asset: "snd", from: 0, duration: 2000 }],
      },
    ],
    markers: [{ id: "mk_a", frame: 400 }],
    checks: { muted: [{ clip: "c0_0", check: "x", reason: "r" }] },
  };
}

/** One call of every public operation, each on the middle track's clip c2_50 where it can. */
const CALLS: Record<string, OperationCall["payload"]> = {
  addAsset: { asset: { id: "a9", type: "image", path: "b.png" } },
  addClip: { track: "t2", clip: { component: "Rect", from: 1015, duration: 5, props: {} } },
  addMarker: { marker: { name: "Goal", frame: 500 } },
  addModifier: { clip: "c2_50", modifier: { type: "Shadow", props: { x: 2 } } },
  addTrack: { track: { id: "t9", name: "New", kind: "visual", clips: [] } },
  moveClip: { clip: "c2_50", from: 1001 },
  moveClips: { clips: ["c2_50", "c2_51"], by: 1 },
  moveMarker: { marker: "mk_a", frame: 501 },
  moveModifier: { clip: "c2_50", modifier: "m2_50b", index: 0 },
  muteCheck: { clip: "c2_50", check: "y", reason: "r" },
  removeAsset: { asset: "a0" },
  removeClip: { clip: "c2_50" },
  removeKeyframe: { clip: "c2_50", path: ["transform", "x"], key: "k501" },
  removeMarker: { marker: "mk_a" },
  removeModifier: { clip: "c2_50", modifier: "m2_50" },
  removeTrack: { track: "t5" },
  reorderTracks: { order: ["t6", "t5", "t4", "t3", "t2", "t1", "t0"] },
  setAnimated: { clip: "c2_50", path: ["props", "w"], animated: true, frame: 1001 },
  setAssetPath: { asset: "a0", path: "b.png" },
  setClipGroup: { clips: ["c2_50", "c2_51"], group: "g" },
  setClipMeta: { clip: "c2_50", name: "Hi" },
  setAudioClip: { clip: "s0", volume: 0.5 },
  setKeyframe: { clip: "c2_50", path: ["transform", "x"], frame: 1005, value: 9 },
  setMarkerName: { marker: "mk_a", name: "End" },
  setModifierEnabled: { clip: "c2_50", modifier: "m2_50", enabled: false },
  setProjectPref: { id: "acme.budget.a", value: 1 },
  setProp: { clip: "c2_50", path: ["props", "w"], value: 77 },
  setTrackMeta: { track: "t2", name: "Q" },
  splitClip: { clip: "c2_50", at: 1005 },
  trimClip: { clip: "c2_50", edge: "end", frame: 1012 },
  unmuteCheck: { clip: "c0_0", check: "x" },
  updateSettings: { background: "#111111" },
};

describe("edit budgets on a 500-clip project (spec §4)", { timeout: RELATIVE_COST_HANG_MS }, () => {
  const doc = project500();
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  const ctx = () => createOperationContext(null);

  it("the project is what the budget is about, and the table names every public operation", () => {
    expect(
      (doc.tracks as { clips: unknown[] }[]).flatMap((t) => t.clips).length,
    ).toBeGreaterThanOrEqual(500);
    expect(Object.keys(CALLS).sort()).toEqual([...publicOperationTypes()].sort());
  });

  it("pruning a selection with keyframes, as every gesture move does: under 16 ms", () => {
    // keys of the last clip (the walk's worst case: it stops only once every one is found) and
    // one that is gone, so the whole project is walked and a new selection is built
    const selected = { ...EMPTY_SELECTION, clips: ["c4_99"], keyframes: ["k998", "k999", "gone"] };
    const pruned = pruneSelection(selected, doc);
    expect(pruned.keyframes).toEqual(["k998", "k999"]);
    const cost = relativeCost(
      () => selected,
      (s) => pruneSelection(s, doc),
    );
    console.log(`selection prune    ${cost.toFixed(2)} (budget ${STORE_BUDGET_LOOPS.toFixed(2)})`);
    expect(cost).toBeLessThan(STORE_BUDGET_LOOPS);
  });

  for (const [type, payload] of Object.entries(CALLS)) {
    const call: OperationCall = { type, payload };
    it(`${type} and its undo: store under 16 ms, main's write under 50 ms`, () => {
      const done = applyOperation(doc, call, ctx());
      if ("problem" in done) throw new Error(done.problem);
      const written = applyOperationToText(text, call, ctx());
      if ("problem" in written) throw new Error(written.problem);
      const undo = done.inverse;
      // each run makes its own ids: the text's undo is the one its own run gave
      const undoText = written.inverse;
      expect(applyOperation(done.doc, undo, ctx())).not.toHaveProperty("problem");
      expect(applyOperationToText(written.text, undoText, ctx())).not.toHaveProperty("problem");
      const costs = {
        store: relativeCost(ctx, (c) => applyOperation(doc, call, c)),
        write: relativeCost(ctx, (c) => applyOperationToText(text, call, c)),
        undoStore: relativeCost(ctx, (c) => applyOperation(done.doc, undo, c)),
        undoWrite: relativeCost(ctx, (c) => applyOperationToText(written.text, undoText, c)),
      };
      console.log(
        `${type.padEnd(18)} store ${costs.store.toFixed(2)} / undo ${costs.undoStore.toFixed(2)} (budget ${STORE_BUDGET_LOOPS.toFixed(2)}); write ${costs.write.toFixed(2)} / undo ${costs.undoWrite.toFixed(2)} (budget ${WRITE_BUDGET_LOOPS.toFixed(2)})`,
      );
      expect(costs.store, "store").toBeLessThan(STORE_BUDGET_LOOPS);
      expect(costs.undoStore, `store, undo (${undo.type})`).toBeLessThan(STORE_BUDGET_LOOPS);
      expect(costs.write, "write").toBeLessThan(WRITE_BUDGET_LOOPS);
      expect(costs.undoWrite, `write, undo (${undo.type})`).toBeLessThan(WRITE_BUDGET_LOOPS);
    });
  }
});

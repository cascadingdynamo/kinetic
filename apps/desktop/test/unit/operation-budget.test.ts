/**
 * The spec's edit budgets (§4, "Budgets") on a 500-clip project: an operation applied in the
 * store under 16 ms, and written by main (the text diff, the minimal edits and the self-check)
 * under 50 ms. Measured against a calibration loop in the same process (helpers/relative-time.ts,
 * issue #160), so a busy machine slows both halves alike; each run logs its figure.
 */
import {
  applyOperation,
  applyOperationToText,
  createOperationContext,
  type OperationCall,
  type ProjectDoc,
} from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { relativeCost } from "./helpers/relative-time.js";

/**
 * The calibration loop takes about 15 ms on a Steam Deck (helpers/relative-time.ts), so the
 * spec's 16 ms is about 1.07 loops and 50 ms about 3.33.
 */
const LOOP_MS = 15;
const STORE_BUDGET_LOOPS = 16 / LOOP_MS;
const WRITE_BUDGET_LOOPS = 50 / LOOP_MS;

/** 5 visual tracks of 100 Rect clips each, every clip with a keyed transform and a modifier. */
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
  return {
    schemaVersion: 2,
    settings: { width: 1920, height: 1080, fps: 30, durationFrames: 2100, background: "#000000" },
    assets: [],
    tracks,
  };
}

/** The drag's write: one clip of the middle track moved by one frame. */
const MOVE: OperationCall = { type: "moveClip", payload: { clip: "c2_50", from: 1001 } };

describe("edit budgets on a 500-clip project (spec §4)", () => {
  const doc = project500();
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  const ctx = () => createOperationContext(null);

  it("the project is what the budget is about: 500 clips, and the move is accepted", () => {
    expect((doc.tracks as { clips: unknown[] }[]).flatMap((t) => t.clips)).toHaveLength(500);
    expect(applyOperation(doc, MOVE, ctx())).not.toHaveProperty("problem");
    expect(applyOperationToText(text, MOVE, ctx())).not.toHaveProperty("problem");
  });

  it("applies an operation in the store within 16 ms", () => {
    const cost = relativeCost(ctx, (c) => applyOperation(doc, MOVE, c));
    console.log(
      `store apply, 500 clips: ${cost.toFixed(2)} calibration loops (budget ${STORE_BUDGET_LOOPS.toFixed(2)})`,
    );
    expect(cost, `${cost.toFixed(2)} calibration loops`).toBeLessThan(STORE_BUDGET_LOOPS);
  });

  it("writes an operation into project.json within 50 ms", () => {
    const cost = relativeCost(ctx, (c) => applyOperationToText(text, MOVE, c));
    console.log(
      `main write, 500 clips: ${cost.toFixed(2)} calibration loops (budget ${WRITE_BUDGET_LOOPS.toFixed(2)})`,
    );
    expect(cost, `${cost.toFixed(2)} calibration loops`).toBeLessThan(WRITE_BUDGET_LOOPS);
  });
});

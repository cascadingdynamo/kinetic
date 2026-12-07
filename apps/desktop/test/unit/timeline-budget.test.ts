/**
 * The Timeline model's budgets (spec §4, "Budgets": a Timeline drag holds 60 fps). Building the
 * model runs once per document change, inside the edit's 16 ms; a drag's pointer move (what is
 * visible, what is under the pointer, where the move snaps and lands) runs every frame and must
 * leave the frame almost all of its time for drawing, so it gets a tenth of it. Measured against
 * the calibration loop (helpers/relative-time.ts, issue #160); each run logs its figure and the
 * budget it is held to. That windowing is sub-linear is a counted claim, in
 * timeline-geometry.test.ts; a drag's legality is linear in its track, so it has a one-track row.
 */
import { applyOperation, createOperationContext } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { moveDrag, prepareMove } from "../../src/ui/panels/timeline/model/edits.js";
import { visibleFrames } from "../../src/ui/panels/timeline/model/frames.js";
import { hitTest } from "../../src/ui/panels/timeline/model/hit-test.js";
import { lanesInY, layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import {
  buildTimeline,
  updateTimeline,
  visibleClips,
} from "../../src/ui/panels/timeline/model/model.js";
import { RELATIVE_COST_HANG_MS, relativeCost } from "./helpers/relative-time.js";
import { bigProject } from "./helpers/timeline-doc.js";

/** The calibration loop is about 15 ms on a Steam Deck (helpers/relative-time.ts). */
const LOOP_MS = 15;
const STORE_BUDGET_LOOPS = 16 / LOOP_MS;
/** A tenth of a 60 fps frame for the model's part of a pointer move. */
const MOVE_BUDGET_LOOPS = 1.6 / LOOP_MS;
/** Half a 60 fps frame for a drag's pointer-down, which reads the dragged clips' tracks once. */
const DOWN_BUDGET_LOOPS = 8 / LOOP_MS;

const dims = { laneHeight: 40, rowHeight: 20 };
const view = { scale: 3, offset: { x: -3000, y: 0 } };
const snap = { magnet: true, thresholdPx: 8, scale: 3, playhead: 1200 };

describe("Timeline model budgets", { timeout: RELATIVE_COST_HANG_MS }, () => {
  for (const n of [500, 5000]) {
    const doc = bigProject(5, n / 5);
    const m = buildTimeline(doc);
    const lanes = layoutLanes(m, dims);

    // the spec's project (500 clips) fits an edit's 16 ms; ten times its clips is held to ten
    // times that, a guard that building grows no worse than linearly, not a claim it fits a frame
    const buildBudget = STORE_BUDGET_LOOPS * (n / 500);
    const buildTitle =
      n === 500
        ? `${n} clips: building the model fits an edit's 16 ms`
        : `${n} clips: building the model grows no worse than linearly (${n / 500}× the 500-clip budget)`;
    it(buildTitle, () => {
      expect(m.clips.size).toBe(n);
      // a copy: the model reuses a clip's box while its object is unchanged, and this is the cold build
      const cost = relativeCost(
        () => structuredClone(doc),
        (d) => buildTimeline(d),
      );
      console.log(`timeline build ${n}  ${cost.toFixed(3)} (budget ${buildBudget.toFixed(2)})`);
      expect(cost).toBeLessThan(buildBudget);
    });

    it(`${n} clips: a drag's pointer move takes a tenth of a 60 fps frame`, () => {
      const move = (x: number) => {
        const shown = visibleClips(
          m,
          visibleFrames(view, 1280),
          lanesInY(lanes, 0, 400) ?? { first: 0, last: 0 },
        );
        const hit = hitTest(m, lanes, dims, view, { x, y: 50 }, { edgePx: 8, keyPx: 6 });
        const drag = moveDrag(m, { clip: "c1_60", from: (x - view.offset.x) / 3, lane: 2 }, snap);
        return [shown.length, hit.kind, drag?.from];
      };
      expect(move(600)[0]).toBeGreaterThan(0);
      let x = 0;
      const cost = relativeCost(
        () => (x = (x + 37) % 1280),
        (px) => move(px),
      );
      console.log(
        `timeline move ${n}   ${cost.toFixed(4)} (budget ${MOVE_BUDGET_LOOPS.toFixed(3)})`,
      );
      expect(cost).toBeLessThan(MOVE_BUDGET_LOOPS);
    });
  }

  it("5000 clips on five tracks: a one-clip edit's model update fits the edit's 16 ms", () => {
    const before = bigProject(5, 1000);
    const prev = buildTimeline(before);
    let n = 0;
    const cost = relativeCost(
      () => {
        const r = applyOperation(
          before,
          { type: "moveClip", payload: { clip: "c2_500", from: 20_000 + 20 * n++ } },
          createOperationContext(null),
        );
        if (!("doc" in r)) throw new Error("the edit was refused");
        return r.doc;
      },
      (after) => updateTimeline(prev, before, after),
    );
    console.log(
      `timeline update 5×1000 ${cost.toFixed(4)} (budget ${STORE_BUDGET_LOOPS.toFixed(3)})`,
    );
    expect(cost).toBeLessThan(STORE_BUDGET_LOOPS);
  });

  it("5000 clips on one track: a one-clip edit's model update fits the edit's 16 ms", () => {
    // the update's worst case: the edited track is rebuilt whole (its 5000 boxes reused, but its
    // sort, reach and marks made again), and the marks merge is linear in all of them
    const before = bigProject(1, 5000);
    const prev = buildTimeline(before);
    let n = 0;
    const cost = relativeCost(
      () => {
        const r = applyOperation(
          before,
          { type: "moveClip", payload: { clip: "c0_2500", from: 1_000_000 + 20 * n++ } },
          createOperationContext(null),
        );
        if (!("doc" in r)) throw new Error("the edit was refused");
        return r.doc;
      },
      (after) => updateTimeline(prev, before, after),
    );
    console.log(
      `timeline update 1×5000 ${cost.toFixed(4)} (budget ${STORE_BUDGET_LOOPS.toFixed(3)})`,
    );
    expect(cost).toBeLessThan(STORE_BUDGET_LOOPS);
  });

  it("5000 clips on one track: a drag's pointer-down reads the track within half a frame", () => {
    // the cold part of a drag, once per drag (prepareMove): a copy of the model has no rule yet
    const m = buildTimeline(bigProject(1, 5000));
    const cost = relativeCost(
      () => ({ ...m }),
      (mm) => prepareMove(mm, { clip: "c0_2500" }),
    );
    console.log(`timeline down 1×5000 ${cost.toFixed(4)} (budget ${DOWN_BUDGET_LOOPS.toFixed(3)})`);
    expect(cost).toBeLessThan(DOWN_BUDGET_LOOPS);
  });

  it("5000 clips on one track: a drag's pointer move still takes a tenth of a frame", () => {
    // the worst case for a drag's legality, which is linear in the track it lands on
    const m = buildTimeline(bigProject(1, 5000));
    prepareMove(m, { clip: "c0_2500" });
    let x = 0;
    const cost = relativeCost(
      () => (x = (x + 37) % 1280),
      (px) => moveDrag(m, { clip: "c0_2500", from: (px - view.offset.x) / 3, lane: 0 }, snap)?.from,
    );
    console.log(`timeline move 1×5000 ${cost.toFixed(4)} (budget ${MOVE_BUDGET_LOOPS.toFixed(3)})`);
    expect(cost).toBeLessThan(MOVE_BUDGET_LOOPS);
  });
});

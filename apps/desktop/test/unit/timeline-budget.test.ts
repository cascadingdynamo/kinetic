/**
 * The Timeline model's budgets (spec §4, "Budgets": a Timeline drag holds 60 fps). Building the
 * model runs once per document change, inside the edit's 16 ms; a drag's pointer move (what is
 * visible, what is under the pointer, where the move snaps and lands) runs every frame and must
 * leave the frame almost all of its time for drawing, so it gets a tenth of it. Measured against
 * the calibration loop (helpers/relative-time.ts, issue #160); each run logs its figure. That the
 * queries are sub-linear is a counted claim, in timeline-geometry.test.ts (windowing).
 */
import { describe, expect, it } from "vitest";
import { moveDrag } from "../../src/ui/panels/timeline/model/edits.js";
import { visibleFrames } from "../../src/ui/panels/timeline/model/frames.js";
import { hitTest } from "../../src/ui/panels/timeline/model/hit-test.js";
import { lanesInY, layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { buildTimeline, visibleClips } from "../../src/ui/panels/timeline/model/model.js";
import { RELATIVE_COST_HANG_MS, relativeCost } from "./helpers/relative-time.js";
import { bigProject } from "./helpers/timeline-doc.js";

/** The calibration loop is about 15 ms on a Steam Deck (helpers/relative-time.ts). */
const LOOP_MS = 15;
const STORE_BUDGET_LOOPS = 16 / LOOP_MS;
/** A tenth of a 60 fps frame for the model's part of a pointer move. */
const MOVE_BUDGET_LOOPS = 1.6 / LOOP_MS;

const dims = { laneHeight: 40, rowHeight: 20 };
const view = { scale: 3, offset: { x: -3000, y: 0 } };
const snap = { magnet: true, thresholdPx: 8, scale: 3, playhead: 1200 };

describe("Timeline model budgets", { timeout: RELATIVE_COST_HANG_MS }, () => {
  for (const n of [500, 5000]) {
    const doc = bigProject(5, n / 5);
    const m = buildTimeline(doc);
    const lanes = layoutLanes(m, dims);

    it(`${n} clips: building the model fits an edit's 16 ms`, () => {
      expect(m.clips.size).toBe(n);
      const cost = relativeCost(
        () => doc,
        (d) => buildTimeline(d),
      );
      console.log(
        `timeline build ${n}  ${cost.toFixed(3)} (budget ${STORE_BUDGET_LOOPS.toFixed(2)})`,
      );
      // 5000 clips is ten times the spec's project: it gets ten times the budget
      expect(cost).toBeLessThan(STORE_BUDGET_LOOPS * (n / 500));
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
});

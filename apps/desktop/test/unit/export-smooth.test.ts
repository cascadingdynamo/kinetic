/** The parts of `npm run measure:export-smooth` that need no window. */
import { expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { askedRun } from "../../../../scripts/export-smooth.mjs";
import { median, percentile, report, type Stretch, verdict } from "../helpers/smooth-report.js";

it("takes a project and a number of rounds, and refuses others", () => {
  expect(askedRun([])).toEqual({ project: "light", rounds: 6 });
  expect(askedRun(["--project", "heavy", "--rounds", "2"])).toEqual({
    project: "heavy",
    rounds: 2,
  });
  for (const wrong of [["--project", "x"], ["--rounds", "0"], ["--rounds", "1.5"], ["--fast"]])
    expect(() => askedRun(wrong)).toThrow();
});

it("reads percentiles without changing the numbers", () => {
  const values = [30, 10, 20];
  expect([median(values), percentile(values, 0.95), values]).toEqual([20, 30, [30, 10, 20]]);
  expect(median([4, 1, 2, 3])).toBe(2.5);
  expect(median([])).toBeNaN();
});

it("calls a difference worse only when the noise doesn't cover it", () => {
  const without = [17, 17, 18];
  expect(verdict(without, [17, 19, 18], 25)).toBe("ok");
  expect(verdict(without, [17, 19, 40], 25)).toBe("ok");
  expect(verdict(without, [40, 41, 42], 25)).toBe("worse");
  expect(verdict([17, 17, 45], [40, 41, 42], 25)).toBe("unclear");
  expect(verdict(without, [18, 18, 18, 40, 41], 25)).toBe("unclear");
});

it("reports each kind against its limit, and the long frames of all of them", () => {
  const stretch = (exporting: boolean, gap: number): Stretch => ({
    ...{
      round: 1,
      kind: "play",
      exporting,
      gaps: Array(10).fill(gap),
      inputs: [5],
      pictures: Array(10).fill(34),
    },
    ...{ mainLag: 6, painted: Array(10).fill(17), exported: 100, load: 3 },
    sound: exporting ? ["ok", "late", "held"] : ["ok"],
  });
  const typed = { ...stretch(true, 18), kind: "type", pictures: [900] };
  const text = report([
    stretch(false, 18),
    stretch(true, 120),
    { ...typed, exporting: false },
    typed,
  ]);
  expect(text).toContain(
    "| play | frame p95 | 18.0 (18.0–18.0) | 120.0 (120.0–120.0) | 27.0 | worse |",
  );
  expect(text).toContain(
    "| play | picture p95 | 34.0 (34.0–34.0) | 34.0 (34.0–34.0) | 66.7 | ok |",
  );
  expect(text).not.toContain("input p95");
  expect(text).toContain("With export: 10 frames over 100 ms (play, play,");
  expect(text).toContain("Without export: 0 frames over 100 ms in");
  // painted only on a change: typing has no such number
  expect(text).toContain("| play | paint p95 |");
  expect(text).not.toContain("| type | paint p95 |");
  expect(text).toContain(
    "3 blocks of sound, 1 late, 1 after a gap. Longest wait for a new Preview picture while playing or scrubbing: 34.0 ms.",
  );
});

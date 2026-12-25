/** The parts of `npm run measure:export-long` that need no window. */
import { resolve } from "node:path";
import { SOUND_RATE } from "@kinetic/engine";
import { expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { askedRun, runEnv } from "../../../../scripts/export-long.mjs";
// @ts-expect-error plain .mjs script
import { buildMode } from "../../build-defines.mjs";
import { around, beats, findBeats } from "../helpers/beats.js";
import { type LongRun, type LongStretch, longReport } from "../helpers/long-report.js";
import type { TimedLook } from "../helpers/memory-watch.js";

it("takes lengths in whole minutes, and refuses others", () => {
  expect(askedRun([])).toEqual({ minutes: [10, 30] });
  expect(askedRun(["--minutes", "1", "--out", "a.json"])).toEqual({
    minutes: [1],
    out: resolve("a.json"),
  });
  for (const wrong of ["0", "1.5", "10,", "x"])
    expect(() => askedRun(["--minutes", wrong]), wrong).toThrow("--minutes");
  expect(() => askedRun(["--rounds", "2"])).toThrow();
});

it("measures the build that ships, whatever the shell asks for", () => {
  for (const shell of [{}, { KINETIC_PACKAGE_BUILD: "0", NODE_ENV: "development" }]) {
    const env = runEnv({ minutes: [30] }, { PATH: "/bin", ...shell });
    expect(buildMode(env)).toEqual({ nodeEnv: "production", strictStrings: false });
    expect(env).toMatchObject({ PATH: "/bin", KINETIC_EXPORT_LONG: '{"minutes":[30]}' });
  }
});

it("finds a beat that is late or quiet, also over a tone", () => {
  const { file, ...beat } = beats(2, SOUND_RATE, 1, 0.1);
  expect(file).toHaveLength(44 + 4 * SOUND_RATE);
  const project = {
    schemaVersion: 3,
    settings: { width: 64, height: 64, fps: 30, durationFrames: 60, background: "#000000" },
    assets: [{ id: "beat", type: "audio", path: "beat.wav" }],
    tracks: [
      {
        ...{ id: "t", name: "t", kind: "audio" },
        clips: [{ id: "c", asset: "beat", from: 0, duration: 60 }],
      },
    ],
  };
  /** Decoded: the file's own samples, `late` samples later. */
  const found = (late: number, loud: number) => {
    const [from, length] = around(SOUND_RATE);
    const side = Array.from(
      { length },
      (_, i) => loud * (beat.samples[(from + i - late) % SOUND_RATE] ?? 0),
    );
    return findBeats(project, { beat }, 0, [SOUND_RATE], [[side, side]]);
  };
  expect(found(0, 1).map((b) => [b.side, b.off, b.level.toFixed(3)])).toEqual([
    [0, 0, "1.000"],
    [1, 0, "1.000"],
  ]);
  expect(found(-7, 1)[0]?.off).toBe(-7);
  expect(found(110, 0.5)[1]).toMatchObject({ off: 110, level: expect.closeTo(0.5, 3) });
});

const PARTS = [undefined, "start", "drawing", "check"] as const;
const stretch = (part: LongStretch["part"], kind: string, gap = 19): LongStretch => ({
  ...{ round: PARTS.indexOf(part), kind, exporting: !!part, at: part === "drawing" ? 0.257 : 1 },
  ...(part ? { part } : {}),
  ...{ gaps: Array(100).fill(gap), inputs: [], pictures: [33], sound: [], painted: [] },
  ...{ mainLag: 7, exported: 240, load: 3 },
});
/** `mb`: of the page; the render host has 200 beside it while the export runs. */
const look = (at: number, mb: number): TimedLook => ({
  at,
  processes: [
    { pid: 1, kind: "page", mb, mostMb: mb },
    { pid: 2, kind: "renderHost", mb: at < 1000 || at > 9000 ? 0 : 200, mostMb: 260 },
  ],
  totalMb: mb + 200,
});
const looks = (mb: (i: number) => number) =>
  Array.from({ length: 21 }, (_, i) => look(i * 500, mb(i)));
/** An export from 1,000 to 9,000 ms, with a look every 500 ms. */
const run = (more: Partial<LongRun> = {}): LongRun => ({
  ...{ frames: 1800, fps: 30 },
  stretches: PARTS.flatMap((part) => ["play", "type"].map((kind) => stretch(part, kind))),
  looks: looks(() => 500),
  times: { pressed: 1000, drawing: 1500, checking: 8500, saved: 9000 },
  file: {
    ...{ bytes: 5e6, estimate: 46e6, pictures: 1800, pictureSeconds: 60, soundSeconds: 60.02 },
    beats: [
      { off: 0, level: 1 },
      { off: -1, level: 0.98 },
    ],
    sound: { cut: 0, broken: 0, silent: false, wronglySilent: false, unlike: 0 },
    failedClips: 0,
  },
  ...more,
});

it("holds an export to every limit, and says so", () => {
  const { text, over } = longReport(run());
  expect(over).toEqual([]);
  expect(text).toContain("Every limit holds.");
  expect(text).toContain("8.0 s from start to saved");
  expect(text).toContain("5.0 MB; the app reckons with 46.0 MB");
  expect(text).toContain("| type | 19.0 | 19.0 | 19.0 | 19.0 | 19.0 | 28.5 |");
  expect(text).toContain("| Page and its worker | 500 | 500 | 500 | 0 | 500 | 0 | 500 |");
  // what the export added, by kind of process and without the page
  expect(text).toContain("| Render host | 0 | 200 | 200 | 0 | 200 | 200 | 0 |");
  expect(text).toContain("| Total without the page | 200 | 200 | 200 | 0 | 200 | 0 | 200 |");
  // how far the export was in each round
  expect(text).toContain("| 2 | drawing, 25% | 19.0 | 19.0 | 19.0 | 7.0 | 3.0 |");
});

it("compares the last quarter of the export with the first, whatever comes before and after", () => {
  // before it, the last look counts: the page grows while it is edited
  const grown = looks((i) => [900, 100][i] ?? (i > 18 ? 2000 : i >= 14 ? 601 : 500));
  const { text, over } = longReport(run({ looks: grown }));
  expect(over).toEqual(["memory, last quarter against the first"]);
  expect(text).toContain("| Total | 300 | 700 | 801 | 101 | 801 | 501 | 2200 |");
  expect(text).toContain("Over: memory, last quarter against the first.");
});

const over = (more: Partial<LongRun>) => longReport(run(more)).over;
const beside = (...more: LongStretch[]) => over({ stretches: [...run().stretches, ...more] });
const file = (more: Partial<LongRun["file"]>) => over({ file: { ...run().file, ...more } });

it("finds each limit that an export is over", () => {
  expect(over({ looks: looks(() => 1400) })).toEqual(["memory, highest"]);
  // in a part of its own, not hidden among the many of the whole export
  const many = Array.from({ length: 30 }, () => stretch("drawing", "type"));
  expect(beside(...many, stretch("check", "type", 40))).toEqual(["slow frames, type"]);
  expect(beside(stretch("drawing", "play", 101))).toContain("frames over 100 ms");
  expect(beside({ ...stretch("start", "play"), mainLag: 50 })).toEqual(["main's lag"]);
  // an export that stood still, or a Preview that did, says nothing about the two together
  expect(beside({ ...stretch("drawing", "type"), exported: 0 })).toEqual([
    "frames the export drew a second",
  ]);
  expect(beside({ ...stretch("check", "type"), exported: 0 })).toEqual([]);
  expect(beside({ ...stretch("drawing", "play"), pictures: [] })).toEqual([
    "new pictures, playing and scrubbing",
  ]);
  expect(over({ stretches: run().stretches.filter((s) => s.part !== "check") })).toEqual([
    "stretches beside start, drawing and check",
  ]);
  expect(file({ pictures: 1799 })).toEqual(["frames in the file"]);
  expect(file({ pictureSeconds: 59.9 })).toContain("length of the picture");
  expect(file({ soundSeconds: 59.9 })).toEqual(["length of the sound"]);
  expect(file({ beats: [{ off: 2, level: 1 }] })).toEqual(["first and last beat"]);
  expect(file({ beats: [{ off: 0, level: 0.8 }] })).toEqual(["first and last beat"]);
  expect(file({ beats: [] })).toEqual(["first and last beat"]);
  const { sound } = run().file;
  for (const wrong of [{ unlike: 1 }, { unlike: null }, { broken: 1 }, { silent: true }])
    expect(file({ sound: sound && { ...sound, ...wrong } })).toEqual(["sound as mixed"]);
  expect(file({ sound: null })).toEqual(["sound as mixed"]);
  expect(file({ failedClips: 1 })).toEqual(["clips that failed"]);
});

it("leaves out a look at a process that was just ending", () => {
  const some = run().looks.map((l, i) => (i === 5 ? { ...l, totalMb: Number.NaN } : l));
  expect(over({ looks: some })).toEqual([]);
});

/** The parts of `npm run measure:import-memory` that need no window. */
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as script from "../../../../scripts/import-memory.mjs";
import { copyPicture, makePicture, pictureSize } from "../helpers/large-pictures.js";
import { type CaseResult, markdown, median, notExported } from "../helpers/memory-report.js";
import {
  appProcesses,
  type Look,
  MemoryWatch,
  memoryOf,
  peakOf,
  readFootprint,
  readVmStat,
} from "../helpers/memory-watch.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const { parseArgs, isInside } = script as {
  parseArgs: (argv: string[]) => Record<string, unknown>;
  isInside: (root: string, path: string) => boolean;
};
const mac = process.platform === "darwin";
const MB = 2 ** 20;

const dirs: string[] = [];
const temp = () => {
  const dir = realTempDir("kinetic-memory-test-");
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the arguments", () => {
  it("measure everything without any, and only what they name with some", () => {
    expect(parseArgs([])).toMatchObject({ sizes: [12, 24, 48, "max"], counts: [1, 10], repeat: 3 });
    expect(
      parseArgs(["--sizes", "12,max", "--formats", "png", "--counts", "1,20", "--repeat", "2"]),
    ).toMatchObject({ sizes: [12, "max"], formats: ["png"], counts: [1, 20], repeat: 2 });
  });
  it.each([
    ["--size", "12"],
    ["--sizes"],
    ["--sizes", "big"],
    ["--sizes", "12,"],
    ["--formats", "gif"],
    ["--counts", "1.5"],
    ["--repeat", "1,2"],
    ["--min-free-gb", "0"],
  ])("refuse %s %s", (...argv) => {
    expect(() => parseArgs(argv)).toThrow();
  });
  it("keep the result out of the repository", () => {
    const root = join("/", "a", "repo");
    expect(isInside(root, join(root, "out"))).toBe(true);
    expect(isInside(root, root)).toBe(true);
    expect(isInside(root, join("/", "a", "repo-results"))).toBe(false);
    expect(isInside(root, join(root, "..results"))).toBe(true);
  });
});

describe("the pictures", () => {
  it("have the size asked for, and the largest is just under what Chromium decodes", () => {
    for (const mp of [12, 24, 48]) {
      const { width, height } = pictureSize(mp);
      expect((width * height) / 1e6).toBeCloseTo(mp, 1);
    }
    const { width } = pictureSize("max");
    expect(width * width * 4).toBeLessThan(2 ** 31);
    expect((width + 1) ** 2 * 4).toBeGreaterThan(2 ** 31);
  });

  it("are whole PNGs whose copies differ", async () => {
    const dir = temp();
    const [first, second] = [join(dir, "a.png"), join(dir, "b.png")];
    await makePicture(first, "png", { width: 90, height: 70 });
    await copyPicture(first, second, "png", "photo 1");
    const read = (file: string) => {
      const b = readFileSync(file);
      const parts: { type: string; data: Buffer }[] = [];
      for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at))
        parts.push({
          type: b.toString("latin1", at + 4, at + 8),
          data: b.subarray(at + 8, at + 8 + b.readUInt32BE(at)),
        });
      const data = parts.filter((p) => p.type === "IDAT").map((p) => p.data);
      return { types: parts.map((p) => p.type), pixels: inflateSync(Buffer.concat(data)) };
    };
    const [one, two] = [read(first), read(second)];
    expect(one.pixels).toHaveLength(70 * (1 + 90 * 3));
    expect(new Set(one.pixels).size).toBeGreaterThan(20); // not flat
    expect(two.types).toEqual(["IHDR", "tEXt", ...one.types.slice(1)]);
    expect(two.pixels.equals(one.pixels)).toBe(true);
  });

  it.runIf(mac)("are JPEGs whose copies differ", async () => {
    const dir = temp();
    const [first, second] = [join(dir, "a.jpeg"), join(dir, "b.jpeg")];
    await makePicture(first, "jpeg", { width: 96, height: 72 });
    await copyPicture(first, second, "jpeg", "photo 1");
    const [one, two] = [readFileSync(first), readFileSync(second)];
    expect(one.toString("hex", 0, 3)).toBe("ffd8ff");
    expect(two.toString("hex", 0, 4)).toBe("ffd8fffe");
    expect(two.subarray(-(one.length - 2)).equals(one.subarray(2))).toBe(true);
  });
});

describe("the memory", () => {
  it("tells the kinds of process apart, and leaves other programs out", () => {
    const ps = [
      "    1     0 /sbin/launchd",
      "   50     1 /x/node test",
      "   60    50 /x/Electron driver.cjs",
      "   61    60 /x/Electron Helper (GPU) --type=gpu-process --a",
      "   62    60 /x/Electron Helper (Renderer) --type=renderer",
      "   63    60 /x/Electron Helper (Renderer) --type=renderer",
      "   64    60 /x/Electron Helper --type=utility --b",
      "   65    64 /x/esbuild",
      "   70    50 ps -axwwo",
      "   80     1 /x/Electron another app",
    ].join("\n");
    const kinds = appProcesses(ps, 50, "/x/Electron", 62).map((p) => [p.pid, p.kind]);
    expect(kinds).toEqual([
      [60, "main"],
      [61, "gpu"],
      [62, "page"],
      [63, "renderHost"],
      [64, "other"],
      [65, "other"],
    ]);
  });

  it("takes footprint's own total, which counts shared memory once", () => {
    const json = JSON.stringify({
      processes: [
        { pid: 1, footprint: 100 * MB, auxiliary: { phys_footprint_peak: 150 * MB } },
        { pid: 2, footprint: 50 * MB },
      ],
      "total footprint": 120 * MB,
    });
    const look = readFootprint(json, [
      { pid: 1, kind: "page" },
      { pid: 2, kind: "gpu" },
      { pid: 3, kind: "other" },
    ]);
    expect(memoryOf(look)).toEqual({
      main: 0,
      page: 100,
      renderHost: 0,
      gpu: 50,
      other: 0,
      total: 120,
    });
    expect(look.processes[0]?.mostMb).toBe(150);
  });

  it("finds a peak between two looks, but not one from before", () => {
    const look = (mb: number, mostMb: number): Look => ({
      processes: [{ pid: 1, kind: "page", mb, mostMb }],
      totalMb: mb,
    });
    expect(peakOf([look(100, 900), look(300, 900)])).toMatchObject({ page: 300, total: 300 });
    expect(peakOf([look(100, 200), look(300, 900)])).toMatchObject({ page: 900, total: 300 });
  });

  it("keeps the peak of a process that ends during a look, which then has no figure for it", () => {
    const looks = [100, 300, Number.NaN].map((mb) => ({
      processes: [{ pid: 1, kind: "renderHost" as const, mb, mostMb: mb }],
      totalMb: mb,
    }));
    expect(peakOf(looks)).toMatchObject({ renderHost: 300, total: 300 });
    // seen only then, it has no peak: not a small one
    expect(peakOf(looks.slice(2)).renderHost).toBeNaN();
  });

  it("reads what the computer has left", () => {
    const text = [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages free:                                    64000.",
      "Pages purgeable:                                6400.",
      "File-backed pages:                            128000.",
      "Swapouts:                                      12800.",
    ].join("\n");
    expect(readVmStat(text)).toEqual({ availableMb: 3100, swappedOutMb: 200 });
    expect(() => readVmStat("nothing")).toThrow("Pages free");
  });

  /** A program that holds 80 MB, started by this process as the harness starts the app. */
  const hungry = () =>
    spawn(process.execPath, ["-e", "const b=Buffer.alloc(80*2**20,1);setInterval(()=>b,1e3)"], {
      stdio: "ignore",
    });

  /** For the tests that start a real program: a busy Mac takes its time. */
  const PATIENT = { timeout: 30_000 };

  it.runIf(mac)("watches a program that runs", PATIENT, async () => {
    const child = hungry();
    const watch = new MemoryWatch({ program: process.execPath, minFreeMb: 1, dir: temp() });
    try {
      let mb = 0;
      while (mb < 80) mb = memoryOf(await watch.more(1)).main;
      expect(peakOf(watch.looks).total).toBeGreaterThanOrEqual(80);
      const ended = new Promise((r) => child.once("exit", (_, signal) => r(signal)));
      await watch.kill();
      expect(await ended).toBe("SIGKILL");
    } finally {
      child.kill("SIGKILL");
      await watch.end();
    }
  });

  it.runIf(mac)("ends the program when the computer has too little left", PATIENT, async () => {
    const child = hungry();
    const ended = new Promise((r) => child.once("exit", (_, signal) => r(signal)));
    const watch = new MemoryWatch({ program: process.execPath, minFreeMb: 1e9, dir: temp() });
    try {
      await expect(watch.more(1e6)).rejects.toThrow(/MB of memory left/);
      expect(await ended).toBe("SIGKILL");
    } finally {
      child.kill("SIGKILL");
      await watch.end();
    }
  });
});

describe("the report", () => {
  it("gives medians and spreads, and says which phases went wrong", () => {
    expect([median([3, 1, 2]), median([4, 1])]).toEqual([2, 2.5]);
    const memory = (total: number) => ({
      main: 1,
      page: 2,
      renderHost: 0,
      gpu: 3,
      other: 4,
      total,
    });
    const good = (seconds: number, peak: number) => ({
      phase: "import" as const,
      result: "ok",
      seconds,
      before: memory(10),
      peak: memory(peak),
      settled: memory(20),
    });
    const bad = { phase: "preview" as const, result: "out of time after 5 min", peak: memory(77) };
    const runs: CaseResult["runs"] = [
      { load: 1, phases: [good(1, 100), bad] },
      { load: 1, phases: [good(3, 300), bad] },
    ];
    const text = markdown({
      computer: "A Mac",
      started: "now",
      options: {},
      cases: [{ name: "1 × 12 MP PNG", width: 4000, height: 3000, runs }],
    });
    expect(text).toContain("| 1 × 12 MP PNG | import | 2 of 2 ok | 2.0 (1.0–3.0) |");
    expect(text).toContain("| 10 / **200 (100–300)** / 20 |");
    expect(text).toContain("| preview | 0 of 2 ok: out of time after 5 min | – |");
    expect(text).toContain("**77 (77–77)**");
  });

  it("leaves out a figure a run lacks, and shows a dash when every run lacks it", () => {
    const run = (page: number, total: number): CaseResult["runs"][number] => {
      const peak = { main: Number.NaN, page, renderHost: 5, gpu: 3, other: 4, total };
      return { load: 1, phases: [{ phase: "export", result: "ok", peak }] };
    };
    const runs = [run(Number.NaN, 100), run(200, 300), run(400, Number.NaN)];
    const cases = [{ name: "1 × 12 MP PNG", width: 4000, height: 3000, runs }];
    const text = markdown({ computer: "A Mac", started: "now", options: {}, cases });
    expect(text).toContain(
      "| – / **–** / – | – / **300** / – | – / **5** / – | – / **3** / – | – / **4** / – | – / **200 (100–300)** / – |",
    );
    // saved as JSON, a figure that isn't there is null
    const saved = JSON.parse(JSON.stringify({ computer: "A Mac", started: "now", cases }));
    expect(markdown(saved)).toBe(text);
  });

  it("tells an export from the app from one with it closed, and says when it was none", () => {
    const memory = (renderHost: number, total: number) => ({
      ...{ main: 1, page: 2, renderHost, gpu: 3, other: 4, total },
    });
    const run = (result: string, total: number): CaseResult["runs"][number] => ({
      load: 1,
      phases: [
        { phase: "export from the app", result, peak: memory(50, total) },
        { phase: "export", result: "ok", peak: memory(60, 70) },
      ],
    });
    const runs = [run("ok", 900), run("the export's process was never seen", 5), run("ok", 700)];
    const cases = [{ name: "1 × 12 MP PNG", width: 4000, height: 3000, runs }];
    const text = markdown({ computer: "A Mac", started: "now", options: {}, cases });
    const rows = text.split("\n").filter((l) => l.startsWith("| 1 × 12 MP PNG |"));
    expect(rows.map((r) => r.split(" | ")[1])).toEqual([
      ...["import", "idle editing", "preview", "export from the app", "export"],
    ]);
    // the failed run's small number isn't in the median
    expect(rows[3]).toContain("| 2 of 3 ok: the export's process was never seen |");
    expect(rows[3]).toContain("| – / **800 (700–900)** / – |");
    expect(rows[4]).toContain("| 3 of 3 ok |");
  });

  it("takes only a saved export with every picture, whose process was seen", () => {
    const look = (...pids: number[]): Look => ({
      processes: pids.map((pid) => ({
        pid,
        kind: pid > 5 ? "renderHost" : "page",
        mb: 9,
        mostMb: 9,
      })),
      totalMb: 9,
    });
    const about = { id: 1, name: "a.mp4", project: "p" };
    const done = {
      ...{ ...about, state: "done" as const, frames: 30, fps: 30, width: 2, height: 2, bytes: 9 },
      ...{ warnings: [], notes: [], failedClips: 0, unlikeFrames: 0, sound: null },
    };
    const seen = [look(1), look(1, 6), look(1)];
    expect(notExported(done, seen)).toBeUndefined();
    expect(notExported({ ...done, failedClips: 2 }, seen)).toMatch(/2 clips/);
    expect(notExported(done, [look(1), look(1)])).toMatch(/never seen/);
    // seen only in the look during which it ended, without a figure
    const ended = readFootprint('{"processes":[{"pid":6}]}', [{ pid: 6, kind: "renderHost" }]);
    expect(notExported(done, [look(1), ended, look(1)])).toMatch(/never seen/);
    // one that was there before belongs to something else
    expect(notExported(done, [look(1, 6), look(1, 6)])).toMatch(/never seen/);
    expect(notExported(null, seen)).toMatch(/no export was saved/);
    const problem = { code: "export.failed", message: "The disk is full." };
    expect(notExported({ ...about, state: "failed", problem }, seen)).toMatch(/disk is full/);
  });
});

/** `kinetic export --from --to`: which frames it hands on, what it says about them and what it refuses.
    The rules of a range: mcp-check.test.ts. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";

const at = vi.hoisted(() => ({ dir: "" }));
const exportMp4 = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ app: { getPath: () => at.dir } }));
vi.mock("../../src/main/render-host.js", () => {
  class NothingToExportError extends Error {
    said = "nothing to export";
  }
  return {
    RenderHost: { start: async () => ({ gaveUp: false, close: async () => {}, exportMp4 }) },
    RenderBlockedError: class extends Error {},
    NothingToExportError,
  };
});
const { NothingToExportError, RenderBlockedError } = await import("../../src/main/render-host.js");
const { runCli } = await import("../../src/main/cli.js");
const { noSpace, whyNotSaved } = await import("../../src/main/export-checks.js");

let printed = "";
beforeEach(() => {
  at.dir = mkdtempSync(join(tmpdir(), "kinetic-export-range-"));
  printed = "";
  exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] });
  const keep = (text: unknown, done?: unknown) => {
    printed += String(text);
    if (typeof done === "function") done();
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep as typeof process.stdout.write);
  vi.spyOn(process.stderr, "write").mockImplementation(keep as typeof process.stderr.write);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(at.dir, { recursive: true, force: true });
});

function run(
  more: string[],
  { fps = 24, durationFrames = 48 as number | "fit", tracks = [] as object[] } = {},
) {
  printed = "";
  const settings = { width: 64, height: 64, fps, durationFrames, background: "#000000" };
  const project = { schemaVersion: 3, settings, assets: [], tracks };
  writeFileSync(join(at.dir, "project.json"), JSON.stringify(project));
  const diagnostics = { log: () => {} } as unknown as Diagnostics;
  return runCli(["export", at.dir, "--out", join(at.dir, "a.mp4"), ...more], diagnostics);
}

it.each([
  [["--from", "12", "--to", "23"], 24, 12, 23, 0.5],
  [["--from", "47"], 24, 47, 47, 1 / 24],
  [["--to", "0"], 60, 0, 0, 1 / 60],
  [["--from", "0", "--to", "29"], 60, 0, 29, 0.5],
])("exports %j at %i fps", async (given, fps, first, last, seconds) => {
  expect(await run(given, { fps })).toBe(0);
  expect(exportMp4.mock.calls[0]?.[6]).toEqual({ first, last });
  const what = first === last ? `frame ${first}` : `frames ${first} to ${last}`;
  expect(printed).toContain(`(${Math.round(seconds * 1000) / 1000} s of video)`);
  expect(printed).toContain(`${what} of the project: frame 0 of the file is frame ${first}.`);
  await run([...given, "--json"], { fps });
  expect(JSON.parse(printed.trim())).toMatchObject({ fromFrame: first, toFrame: last, seconds });
});

it("says and hands on nothing new without a range", async () => {
  expect(await run(["--json"])).toBe(0);
  expect(exportMp4.mock.calls[0]?.[6]).toBeUndefined();
  const done = JSON.parse(printed.trim());
  expect(done).toMatchObject({ seconds: 2 });
  expect(Object.keys(done)).not.toContain("fromFrame");
});

it.each([
  [["--from", "9", "--to", "3"], 1, "--from 9 is after --to 3: give the earlier frame first."],
  [["--from", "48"], 1, "There is no frame 48: give frames from 0 to 47."],
  [["--to", "48"], 1, "from 0 to 47"],
  [["--from", "-1"], 2, "--from must be a whole number"],
  [["--to", "1.5"], 2, "--to must be a whole number"],
])("refuses %j before it renders", async (given, code, words) => {
  expect(await run(given)).toBe(code);
  expect(printed).toContain(words);
  expect(printed).not.toContain("from_frame");
  expect(await run([...given, "--json"])).toBe(code);
  const told = JSON.parse(printed.trim());
  expect(told).toMatchObject({ ok: false });
  if (code === 1) expect(told).toMatchObject({ refused: { code: "export.badRange" } });
  expect(exportMp4).not.toHaveBeenCalled();
});

it("says what went into the sound, in text and in --json, and warns where a clip breaks", async () => {
  expect(await run([])).toBe(0);
  expect(printed).toContain("\nIt has no sound track");
  await run(["--json"]);
  expect(JSON.parse(printed.trim())).toMatchObject({ ok: true, sound: null, warnings: [] });
  const broken = [{ clipId: "c", asset: "a", frame: 7 }];
  exportMp4.mockResolvedValue({
    problems: [],
    clipErrors: [],
    sound: {
      ...{ clips: 3, cut: 12, broken },
      heard: { silent: false, wronglySilent: false, unlike: [{ first: 5, last: 9 }] },
    },
  });
  expect(await run([])).toBe(0);
  expect(printed).toContain("\nIt has the sound of 3 audio clips. 12 samples were too loud");
  expect(printed).toMatch(/\nwarning: Audio clip "c" is silent .* frame 7 on/);
  expect(printed).toMatch(/\nwarning: The video's sound isn't what was mixed .* frame 5/);
  expect(printed).not.toContain("nothing unlike");
  expect(await run(["--json"])).toBe(0);
  expect(JSON.parse(printed.trim())).toMatchObject({
    ok: true,
    sound: {
      clips: 3,
      cut_samples: 12,
      silent: false,
      unlike_mix: [{ from_frame: 5, to_frame: 9 }],
    },
    warnings: [expect.stringContaining("frame 5"), expect.stringContaining("frame 7")],
  });
});

it("hands on Ctrl+C, and says that no file was written", async () => {
  const before = process.listenerCount("SIGINT");
  exportMp4.mockImplementation(async (...given: unknown[]) => {
    process.emit("SIGINT");
    (given[3] as AbortSignal | undefined)?.throwIfAborted();
    return { problems: [], clipErrors: [] };
  });
  expect(await run([])).toBe(130);
  expect(printed).toContain("export stopped by SIGINT; no file was written");
  expect(process.listenerCount("SIGINT")).toBe(before);
});

it("says why an export has no room or no encoder, as every refusal", async () => {
  exportMp4.mockRejectedValue(noSpace(312e6, "before"));
  expect(await run([])).toBe(1);
  expect(printed).toContain("312 MB free");
  expect(printed).toContain("--out");
  expect(printed).not.toContain("out_file");
  expect(printed.match(/Nothing was written/g)).toHaveLength(1);
  expect(await run(["--json"])).toBe(1);
  expect(JSON.parse(printed.trim())).toMatchObject({
    type: "error",
    refused: { code: "export.noSpace", field: "--out" },
  });
});

it("says that the drive is gone, and not that nothing was written", async () => {
  const out = join(at.dir, "gone", "a.mp4");
  const failed = Object.assign(new Error("EIO"), { code: "EIO", syscall: "write" });
  exportMp4.mockRejectedValue(await whyNotSaved(out, 1, failed));
  expect(await run([])).toBe(1);
  expect(printed).toMatch(/the folder for --out is gone.*connect the drive again/s);
  expect(printed).not.toMatch(/out_file|Nothing was written/);
  await run(["--json"]);
  expect(JSON.parse(printed.trim())).toMatchObject({
    type: "error",
    refused: { code: "export.cannotWrite", field: "--out" },
  });
});

it("warns when room was short, and when the graphics hardware was left out", async () => {
  const space = { free: 520e6, estimate: 46e6 };
  exportMp4.mockResolvedValue({ problems: [], clipErrors: [], space });
  expect(await run([])).toBe(0);
  expect(printed).toContain("warning: Space was short: the drive had 520 MB free");
  await run(["--json"]);
  expect(JSON.parse(printed.trim()).warnings).toHaveLength(1);
  exportMp4.mockResolvedValue({ problems: [], clipErrors: [], software: true });
  await run([]);
  expect(printed).toContain("warning: The graphics hardware");
  exportMp4.mockResolvedValue({ problems: [], clipErrors: [], soundUnchecked: true });
  expect(await run([])).toBe(0);
  expect(printed).toContain("warning: The video's sound wasn't checked");
});

it("says an empty project has nothing to export, not that the range is wrong", async () => {
  exportMp4.mockRejectedValue(new NothingToExportError());
  expect(await run(["--from", "5"], { durationFrames: "fit" })).toBe(1);
  expect(printed).toContain("nothing to export");
  expect(printed).not.toContain("range");
});

it("names every sound that stops it, and doesn't say the project can't be drawn", async () => {
  const problems = ["a", "b"].map((name) => ({
    severity: "error",
    code: "unreadable-asset-file",
    message: `Sound ${name} is slow`,
    path: [],
  }));
  const stopped = Object.assign(new (RenderBlockedError as unknown as new () => Error)(), {
    problems,
  });
  exportMp4.mockRejectedValue(stopped);
  expect(await run([])).toBe(1);
  expect(printed).toContain("The project cannot be rendered:");
  Object.assign(stopped, { sounds: true });
  expect(await run([])).toBe(1);
  expect(printed).toMatch(/can't use.*\n[\s\S]*Sound a is slow[\s\S]*Sound b is slow/);
  expect(printed).not.toContain("cannot be rendered");
  await run(["--json"]);
  expect(JSON.parse(printed.trim())).toMatchObject({ type: "error", ok: false, problems });
});

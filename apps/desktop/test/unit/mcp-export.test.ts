/** `export` as an agent calls it: the second yes, its progress and its answer (the file it may
    write: mcp-powers.test.ts). */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { quoted, type Sentence, say } from "@kinetic/engine";
import { exampleProject } from "@kinetic/project";
import { PNG } from "pngjs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { type Box, layoutOf, stripOf } from "../../src/main/frame-strip.js";
import {
  MAX_ANSWER,
  MAX_COMPARISON_BYTES,
  MAX_COMPARISONS,
  MAX_EXPORT_FILE,
  sizeOf,
} from "../../src/main/mcp/budgets.js";
import { type PowerHost, powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { resolveProject } from "../../src/main/mcp/projects.js";
import { type CallContext, runTool } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import { exportTool } from "../../src/main/mcp/tools/export.js";
import { input as contactSheet, look } from "../../src/main/mcp/tools/look.js";
import type { LoadedProject } from "../../src/main/project-folder.js";
import { revisionOf } from "../../src/main/revision-of.js";
import { wayOut } from "../../src/main/way-out.js";
import { agentAccess } from "../../src/shared/agent-access.js";
import type { StripPicture } from "../../src/worker/protocol.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { McpAgent } from "./helpers/mcp-agent.js";

let base: string;
let dir: string;
beforeEach(() => {
  base = realTempDir("kinetic-mcp-export-");
  dir = join(base, "project");
  mkdirSync(dir);
  writeFileSync(join(dir, "project.json"), JSON.stringify(exampleProject()));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const log = vi.fn();
const NO_SETTINGS = { userDataDir: "/none", settings: [], diagnostics: { log } };
const exportMp4 = vi.fn<PowerHost["exportMp4"]>();
const checkExport = vi.fn<PowerHost["checkExport"]>(async () => ({ software: false }));
beforeEach(() => {
  log.mockClear();
  exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] });
});

function context(
  stored: Record<string, string> = {},
  projects = [dir],
  seen = new SeenProjects(projects.length > 1),
): CallContext {
  const powers = powersOf(projects, async () => ({ exportMp4, checkExport }), seen, NO_SETTINGS);
  return {
    project: (given) => resolveProject(projects, given),
    isOutside: async (of, file) => (await wayOut(of, file)) !== null,
    reads: (of) => seen.of(of),
    agent: "agent:Test",
    signal: new AbortController().signal,
    settings: settingsReader(NO_SETTINGS),
    renderer: () => Promise.reject(new Error("not here")),
    gate: async (asked) => agentAccess(asked, { values: stored }),
    powers: (asked) => powers("agent:Test", asked),
    report: (e) => {
      throw e;
    },
  };
}

async function call(
  input: object,
  stored: Record<string, string> = {},
  o: Partial<CallContext> = {},
) {
  const answer = await runTool(exportTool, input, { ...context(stored), ...o });
  const [first] = answer.content;
  return { text: first && "text" in first ? first.text : "", data: answer.structuredContent };
}
const EXPORTS = "kinetic.agents.exporting";
const OUTSIDE = "kinetic.agents.outsideFiles";

it("keeps the export answer and shows the captured frames even when the project has changed", async () => {
  const server = context();
  const png = Uint8Array.of(3, 1, 4);
  exportMp4.mockResolvedValue({
    comparison: png,
    problems: [{ severity: "warning", code: "odd-size", path: [], message: say`Dim.` }],
    clipErrors: [
      { clipId: "title", frame: 2, component: "Text", kind: "draw-threw", message: say`No ink.` },
    ],
  });
  const plain = await runTool(exportTool, { out_file: "a.mp4" }, server);
  expect(plain.structuredContent).not.toHaveProperty("comparison_id");
  expect(exportMp4.mock.calls[0]?.[5]).toBeUndefined();
  const frames = [0, 60, 299];
  const saved = await runTool(exportTool, { out_file: "a.mp4", compare_frames: frames }, server);
  expect(saved.structuredContent).toEqual({
    ...plain.structuredContent,
    comparison_id: expect.stringMatching(/^cmp_/),
    note: expect.stringContaining("look"),
  });
  expect(saved.content).toHaveLength(1);
  expect(exportMp4.mock.calls[1]?.[5]).toEqual(frames);
  const loaded = exportMp4.mock.calls[1]?.[0];
  const input = { comparison_id: saved.structuredContent?.comparison_id };
  expect(contactSheet.safeParse(input).success).toBe(false);
  writeFileSync(join(dir, "project.json"), "{");
  const answer = await runTool(look, input, server);
  expect(answer.structuredContent).toBeUndefined();
  expect(answer.content[0]).toEqual({ type: "image", mimeType: "image/png", data: "AwEE" });
  const text = answer.content[1];
  const told = JSON.parse(text?.type === "text" ? text.text : "{}");
  expect(told).toMatchObject({
    frames: [
      { at_frame: 0, seconds: 0 },
      { at_frame: 60, seconds: 2 },
      { at_frame: 299, seconds: 9.97 },
    ],
    component_code: revisionOf(Buffer.from(loaded?.componentCode ?? "")).slice(0, 8),
    export: {
      project_revision: revisionOf(loaded?.bytes ?? Buffer.alloc(0)),
      clip_errors: 1,
      problems: 1,
    },
    note: expect.stringMatching(/drawn.*decoded.*MP4/),
  });
  expect(told).not.toHaveProperty("read_id");
  expect(exportMp4).toHaveBeenCalledTimes(2);
});

const gray = (png: PNG, x: number, y: number, level: number) =>
  png.data.writeUInt32BE(level * 0x01010100 + 255, (y * png.width + x) * 4);

/** Draws a strip as the render window does: each cell's part of its picture, made smaller by averages. */
function paint({ width, height, crop, cells }: StripPicture): Uint8Array {
  const out = new PNG({ width, height });
  const read = new Map<Uint8Array, PNG>();
  for (const cell of cells) {
    const from = read.get(cell.png) ?? PNG.sync.read(Buffer.from(cell.png));
    read.set(cell.png, from);
    const part = cell.crop ?? crop;
    for (let y = 0; y < cell.height; y++)
      for (let x = 0; x < cell.width; x++) {
        const [x0, x1] = [x, x + 1].map((n) => Math.floor((n * part.width) / cell.width));
        const [y0, y1] = [y, y + 1].map((n) => Math.floor((n * part.height) / cell.height));
        let [sum, n] = [0, 0];
        for (let v = y0 as number; v < (y1 as number); v++)
          for (let u = x0 as number; u < (x1 as number); u++, n++)
            sum += from.data[((part.y + v) * from.width + part.x + u) * 4] as number;
        gray(out, cell.x + x, cell.y + y, Math.round(sum / n));
      }
  }
  return PNG.sync.write(out);
}

/** A comparison of flat gray frames whose decoded side has fine blocks of damage at 400, 800. */
function damaged(frames: number[]) {
  const size = { width: 1080, height: 1920 };
  const picture = (off: number) => {
    const png = new PNG(size);
    for (let at = 0; at < png.data.length; at += 4) png.data.writeUInt32BE(0x808080ff, at);
    for (let y = 800; y < 1000; y++)
      for (let x = 400; x < 600; x++) gray(png, x, y, 128 + ((x + y) % 2 ? off : -off));
    return PNG.sync.write(png);
  };
  const [drawn, decoded] = [picture(0), picture(24)];
  const pairs = frames.map(() => ({ drawn, decoded }));
  const cells = frames.flatMap((f) => [
    { png: drawn, label: `${f}` },
    { png: decoded, label: `${f}` },
  ]);
  const { scale: _, ...small } = stripOf(cells, { x: 0, y: 0, ...size }, { together: 2 });
  return { comparison: paint(small), full: { ...size, pairs }, problems: [], clipErrors: [] };
}

/** The largest difference between the two sides of each pair in a picture. */
function differs(png: Uint8Array, cells: readonly Box[]): number {
  const { data, width } = PNG.sync.read(Buffer.from(png));
  let most = 0;
  for (let i = 0; i < cells.length; i += 2) {
    const [a, b] = [cells[i] as Box, cells[i + 1] as Box];
    for (let y = 0; y < a.height; y++)
      for (let x = 0; x < a.width; x++) {
        const at = (c: Box) => data[((c.y + y) * width + c.x + x) * 4] as number;
        most = Math.max(most, Math.abs(at(a) - at(b)));
      }
  }
  return most;
}

/** A comparison of 1080 × 1920 without real pictures: what is refused depends on the size alone. */
function blank(frames: number[]): ReturnType<typeof damaged> {
  const png = Buffer.of(1);
  const pairs = frames.map(() => ({ drawn: png, decoded: png }));
  const full = { width: 1080, height: 1920, pairs };
  return { comparison: png, full, problems: [], clipErrors: [] };
}

/** A server whose exports give `made` frames, and `look` on it. */
async function compared(frames: number[], { seen = new SeenProjects(), made = blank } = {}) {
  const strip = vi.fn(async (_: unknown, picture: StripPicture) =>
    made === blank ? Uint8Array.of(1) : paint(picture),
  );
  const server = { ...context({}, [dir], seen), renderer: async () => ({ strip }) as never };
  exportMp4.mockResolvedValue(made(frames));
  const saved = await runTool(exportTool, { out_file: "a.mp4", compare_frames: frames }, server);
  const comparison_id = saved.structuredContent?.comparison_id;
  const view = async (more: object) => {
    const { content, isError } = await runTool(look, { comparison_id, ...more }, server);
    const [first, second] = content;
    const png = first?.type === "image" ? Buffer.from(first.data, "base64") : Buffer.alloc(0);
    const text = isError ? first : second;
    return { png, text: text?.type === "text" ? text.text : "" };
  };
  return { view, strip, server, saved: saved.structuredContent };
}

it("shows damage in a crop at full size that the smaller pair hides, also after the file was replaced", async () => {
  const { view, strip, saved } = await compared([0, 60, 299], { made: damaged });
  expect(saved?.note).toContain("crop");
  const whole = { width: 1080, height: 1920 };
  const small = await view({});
  expect(strip).not.toHaveBeenCalled();
  expect(differs(small.png, layoutOf(6, whole, 2).cells)).toBeLessThanOrEqual(6);

  writeFileSync(join(dir, "a.mp4"), "another video");
  writeFileSync(join(dir, "project.json"), "{");
  const crop = { x: 380, y: 790, width: 200, height: 160 };
  const seen = await view({ crop, frames: [60] });
  const { cells, scale } = layoutOf(2, crop, 2);
  expect(scale).toBe(1);
  expect(differs(seen.png, cells)).toBe(24);
  // pixel for pixel: the damage starts 20 pixels in and 10 down
  const { data, width } = PNG.sync.read(seen.png);
  const cell = cells[1] as Box;
  const at = (x: number, y: number) => data[((cell.y + y) * width + cell.x + x) * 4];
  expect([at(19, 10), at(20, 9), at(20, 10), at(21, 10), at(20, 11)]).toEqual([
    128, 128, 104, 152, 152,
  ]);
  const told = JSON.parse(seen.text);
  expect(told.frames).toEqual([{ at_frame: 60, seconds: 2 }]);
  for (const words of [
    "x 380, y 790, 200 by 160 pixels of the 1080 by 1920 frame",
    "at full size",
    "as they were then",
    "doesn't judge",
  ])
    expect(told.note).toContain(words);
  expect(JSON.parse((await view({ crop })).text).frames).toHaveLength(3);
});

it("refuses a crop it can't show at full size and says what fits", async () => {
  const { view, strip } = await compared([0, 60, 299]);
  const crop = { x: 0, y: 0, width: 700, height: 700 };
  const outside = await view({ crop: { ...crop, x: 381 } });
  expect(outside.text).toContain("look.badCrop");
  expect(outside.text).toContain("1080 by 1920");
  const none = await view({ crop, frames: [0, 61] });
  expect(none.text).toContain("look.badFrame");
  expect(none.text).toMatch(/no frame 61.*0, 60, 299/);
  expect((await view({ frames: [0] })).text).toContain("look.comparisonAlone");
  const large = await view({ crop });
  expect(large.text).toContain("look.cropTooLarge");
  expect(strip).not.toHaveBeenCalled();
  // both ways out work
  expect(large.text).toContain("alone: that fits");
  expect((await view({ crop, frames: [0] })).png.length).toBeGreaterThan(0);
  const followed = async (text: string, frames?: number[]) => {
    const [, width, height] = /at most (\d+) by (\d+)/.exec(text) ?? [];
    const less = { x: 0, y: 0, width: Number(width), height: Number(height) };
    expect((await view({ crop: less, ...(frames ? { frames } : {}) })).png.length).toBeGreaterThan(
      0,
    );
  };
  await followed(large.text);
  // the whole frame doesn't fit with one pair either: only a smaller crop is a way out
  const whole = { x: 0, y: 0, width: 1080, height: 1920 };
  for (const frames of [undefined, [60]]) {
    const { text } = await view({ crop: whole, ...(frames ? { frames } : {}) });
    expect(text).toContain("look.cropTooLarge");
    expect(text).not.toContain("alone");
    await followed(text, frames);
  }
});

it.each([
  ["large", [0, 60, 299], [0, 60]],
  ["large", [0], []],
  ["busy", [0], [0]],
  ["lost", [0, 60], [0, 60]],
] as const)(
  "gives a way to a crop that works when the pairs aren't kept: %s, %j",
  async (why, frames, again) => {
    const { view, server } = await compared([...frames]);
    const { full: _, ...rest } = blank([...frames]);
    exportMp4.mockResolvedValueOnce({ ...rest, full: { why, again: [...again] } });
    const again2 = { out_file: "b.mp4", compare_frames: [...frames] };
    const saved = (await runTool(exportTool, again2, server)).structuredContent;
    const { comparison_id } = saved ?? {};
    const crop = { x: 0, y: 0, width: 50, height: 50 };
    const { text } = await view({ comparison_id, crop });
    expect(text).toContain("look.noFullSize");
    // the smaller pairs are always a way out
    expect((await view({ comparison_id })).png.length).toBeGreaterThan(0);
    for (const told of [text, String(saved?.note)]) {
      const list = /compare_frames`? (\[[^\]]*\])/.exec(told)?.[1];
      if (!again.length) {
        expect(told).not.toContain("export again");
        continue;
      }
      expect(told.includes("fewer")).toBe(why === "large");
      const compare_frames = JSON.parse(list ?? "null");
      expect(compare_frames).toEqual(again);
      exportMp4.mockResolvedValueOnce(blank(compare_frames));
      const next = await runTool(exportTool, { out_file: "c.mp4", compare_frames }, server);
      const id = next.structuredContent?.comparison_id;
      expect((await view({ comparison_id: id, crop })).png.length).toBeGreaterThan(0);
    }
  },
);

it("names the exported range where it says to export again", async () => {
  const { view, server } = await compared([60]);
  exportMp4.mockResolvedValueOnce({ ...blank([60]), full: { why: "lost", again: [60] } });
  const range = { from_frame: 60, to_frame: 119 };
  const input = { out_file: "b.mp4", compare_frames: [60], ...range };
  const saved = (await runTool(exportTool, input, server)).structuredContent;
  const same = "export again with `from_frame` 60, `to_frame` 119 and `compare_frames` [60]";
  expect(saved?.note).toContain(same);
  const { comparison_id } = saved ?? {};
  const crop = { x: 0, y: 0, width: 50, height: 50 };
  expect((await view({ comparison_id, crop })).text).toContain(same);
  // followed, it is the same part again
  await runTool(exportTool, { ...input, out_file: "c.mp4" }, server);
  expect(exportMp4.mock.calls.at(-1)?.[6]).toEqual({ first: 60, last: 119 });
  exportMp4.mockResolvedValueOnce({ problems: [], clipErrors: [], compareAgain: true });
  const none = await runTool(exportTool, { ...input, out_file: "d.mp4" }, server);
  expect(none.structuredContent?.note).toContain("compare_frames and the same range may");
});

it("keeps the pairs at full size for the server's latest comparison only", async () => {
  const seen = new SeenProjects();
  const { view } = await compared([0], { seen });
  const crop = { x: 0, y: 0, width: 50, height: 50 };
  const next = {
    png: Uint8Array.of(1),
    frames: [0],
    fps: 30,
    projectRevision: "r",
    componentCode: null,
    clipErrors: 0,
    problems: 0,
    loaded: {} as LoadedProject,
    full: { why: "lost" as const, again: [0] },
  };
  // one without them takes nothing away
  seen.keepComparison(join(base, "small"), next);
  expect((await view({ crop })).png.length).toBeGreaterThan(0);
  seen.keepComparison(join(base, "other"), { ...next, full: blank([0]).full });
  const { text } = await view({ crop });
  expect(text).toContain("look.noFullSize");
  expect(text).toMatch(/newer one was made.*export again with `compare_frames` \[0\]/s);
  expect((await view({})).png.length).toBeGreaterThan(0);
});

it.each([
  ["look.comparisonGone", {}],
  ["look.comparisonAlone", { frames: [0] }],
  ["arguments.unknown", { unknown: true }],
] as const)("hears an earlier server's comparison before refusing %s", async (code, more) => {
  const agent = new McpAgent(dir);
  await agent.find({ item: "title", response_format: "detailed" });
  exportMp4.mockResolvedValue({ comparison: Uint8Array.of(1), problems: [], clipErrors: [] });
  const input = { out_file: "a.mp4", compare_frames: [0] };
  const saved = await runTool(exportTool, input, context({}, [dir], agent.seen));
  const comparison_id = saved.structuredContent?.comparison_id;
  expect.assert(typeof comparison_id === "string");
  const change = {
    type: "setProp",
    payload: { clip: "title", path: ["props", "text"], value: "agent" },
  };
  expect(await agent.refused(comparison_id, change)).toMatchObject({ code: "read.expired" });
  agent.save((doc) => {
    doc.tracks[1].clips[0].props.text = "changed";
  });
  agent.restart();
  const prior = await agent.find({ kind: "track" });
  const given = { comparison_id, ...more };
  const answer = await runTool(look, given, {
    ...context({}, [dir], agent.seen),
    reads: agent.seen.hear(given, [dir]),
  });
  expect(answer.content[0]).toMatchObject({ text: expect.stringContaining(code) });
  for (const id of [prior, await agent.find({ kind: "track" })])
    expect(await agent.refused(id, change)).toMatchObject({ code: "read.refresh" });
  const shown = await agent.find({ item: "title", response_format: "detailed" });
  expect(await agent.edit(shown, change)).toMatchObject({ ok: true, written: true });
});

it("refuses an expired comparison, a different project, or a mix of captured and live frames", async () => {
  const other = join(base, "other");
  mkdirSync(other);
  const projects = [dir, other];
  const seen = new SeenProjects(true);
  const server = context({}, projects, seen);
  exportMp4.mockResolvedValue({ comparison: Uint8Array.of(1), problems: [], clipErrors: [] });
  const given = { project: dir, out_file: "a.mp4", compare_frames: [2] };
  const save = async () =>
    (await runTool(exportTool, given, server)).structuredContent?.comparison_id;
  const comparison_id = await save();
  expect(comparison_id).toEqual(expect.any(String));
  const input = { comparison_id, project: dir };
  for (const more of [
    { frames: [0] },
    { before: "x" },
    { from_frame: 0 },
    { hide_clips: ["title"] },
  ]) {
    expect((await runTool(look, { ...input, ...more }, server)).isError).toBe(true);
  }
  const wrong = { comparison_id, project: other };
  const view = (args: object) =>
    runTool(look, args, { ...server, reads: seen.hear(args, projects) });
  expect((await view(wrong)).isError).toBe(true);
  expect((await runTool(look, { comparison_id }, server)).isError).toBe(true);
  expect((await runTool(look, input, context())).isError).toBe(true);
  expect((await runTool(look, input, server)).content[0]?.type).toBe("image");
  const next = await save();
  expect(next).not.toEqual(comparison_id);
  expect((await view(input)).isError).toBe(true);
  expect(projects.map((p) => seen.of(p).doubted)).toEqual([false, false]);
  const fresh = new SeenProjects(true);
  fresh.hear(input, projects);
  expect(projects.map((p) => fresh.of(p).doubted)).toEqual([true, false]);
  expect((await runTool(look, { ...input, comparison_id: next }, server)).content[0]?.type).toBe(
    "image",
  );
});

it("limits both the size and number of pictures one server keeps", async () => {
  const projects = Array.from({ length: MAX_COMPARISONS + 1 }, (_, i) => join(base, String(i)));
  const server = context({}, projects);
  exportMp4.mockResolvedValue({
    comparison: new Uint8Array(MAX_COMPARISON_BYTES),
    problems: [],
    clipErrors: [],
  });
  const saved = [];
  for (const project of projects) {
    mkdirSync(project);
    writeFileSync(join(project, "project.json"), JSON.stringify(exampleProject()));
    const input = { project, out_file: "a.mp4", compare_frames: [0] };
    const answer = await runTool(exportTool, input, server);
    const comparison_id = answer.structuredContent?.comparison_id;
    expect(comparison_id).toEqual(expect.any(String));
    saved.push({ project, comparison_id });
  }
  expect((await runTool(look, saved[0], server)).isError).toBe(true);
  expect((await runTool(look, saved[1], server)).content[0]?.type).toBe("image");
});

it("marks a missing or oversized picture as unavailable without losing a successful export", async () => {
  const oversized = new Uint8Array(MAX_COMPARISON_BYTES + 1);
  for (const [comparison, compareAgain, words] of [
    [null, true, /unavailable.*may give one/],
    [null, false, /unavailable.*unlikely/],
    [oversized, undefined, /unavailable.*unlikely/],
  ] as const) {
    const again = compareAgain === undefined ? {} : { compareAgain };
    exportMp4.mockResolvedValue({ comparison, ...again, problems: [], clipErrors: [] });
    const saved = await call({ out_file: "a.mp4", compare_frames: [0] });
    expect(saved.data).toMatchObject({
      file: "a.mp4",
      comparison_id: null,
      note: expect.stringMatching(words),
    });
  }
  expect(log).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith("warn", "export comparison not kept", expect.anything());
});

it("asks for a file outside the project beside the export itself, in one refusal", async () => {
  expect((await call({ out_file: "a.mp4" })).data).toMatchObject({ file: "a.mp4" });
  const one = await call({ out_file: "../a.mp4" });
  expect(one.text).toContain("agentAccess.ask");
  expect(one.text).toContain('"Files Outside the Project"');
  expect(one.text).not.toContain("Agent Exports");
  const both = await call({ out_file: join(base, "a.mp4") }, { [EXPORTS]: "ask" });
  expect(both.text).toContain('"Agent Exports" and "Files Outside the Project"');
  expect((await call({ out_file: "../a.mp4" }, { [EXPORTS]: "blocked" })).text).toContain(
    "agentAccess.blocked",
  );
  expect(exportMp4).toHaveBeenCalledTimes(1);
  const allowed = await call({ out_file: "../a.mp4" }, { [OUTSIDE]: "readAndSave" });
  expect(allowed.data).toMatchObject({ file: "../a.mp4" });
});

it("refuses a name with a NUL for what it is, and asks for nothing outside", async () => {
  expect((await call({ out_file: "a\0.mp4" })).text).toContain("export.badName");
});

it("refuses a name too long to report before checking the path or saving a video", async () => {
  exportMp4.mockResolvedValue({ comparison: Uint8Array.of(1), problems: [], clipErrors: [] });
  const out_file = `${"./".repeat(3900)}a.mp4`;
  const answer = await call({ out_file, compare_frames: [0] });
  expect(answer.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
  expect(answer.text).toContain("export.badName");
  const isOutside = vi.fn(async () => true);
  const plain = await call({ out_file: `../${out_file}` }, {}, { isOutside });
  expect(plain.text).toContain("export.badName");
  expect(isOutside).not.toHaveBeenCalled();
  expect(exportMp4).not.toHaveBeenCalled();
});

it("counts the escaped file name and leaves room for the comparison and omitted errors", async () => {
  const message = say`Could not draw.`;
  // every number as long as it can be
  const most = Number.MAX_SAFE_INTEGER;
  const last = (n: number) => Array.from({ length: n }, (_, i) => most - n + i);
  const doc = exampleProject();
  const tracks = doc.tracks as { kind: string; clips: object[] }[];
  const [sound] = tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips);
  const clips = Array.from({ length: 1000 }, (_, i) => ({
    ...sound,
    id: `s${i}`,
    from: most - 1000 + i,
    duration: 1,
  }));
  const settings = { ...(doc.settings as object), durationFrames: most };
  const many = [...tracks, { id: "many", name: "Many", kind: "audio", clips }];
  writeFileSync(join(dir, "project.json"), JSON.stringify({ ...doc, settings, tracks: many }));
  exportMp4.mockResolvedValue({
    comparison: Uint8Array.of(1),
    space: { free: most, estimate: most },
    software: true,
    // the longest note
    full: { why: "busy", again: last(8) },
    video: { width: most, height: most, fps: 240, total: most, bytes: most },
    unlikeFrames: last(1000),
    problems: Array.from({ length: 200 }, (_, i) => ({
      severity: i < 100 ? "warning" : "suggestion",
      code: "odd-size",
      message,
      path: [],
    })),
    clipErrors: Array.from({ length: 100 }, () => ({
      clipId: "title",
      component: "Text",
      frame: 0,
      kind: "draw-threw",
      message,
    })),
  });
  const name = "a\u0085\u2028\u2029.mp4";
  const out_file = "".padEnd(MAX_EXPORT_FILE - sizeOf(name), "./") + name;
  expect(sizeOf(out_file)).toBe(MAX_EXPORT_FILE);
  const range = { from_frame: 1e15, to_frame: most - 1 };
  const saved = await call({ out_file, compare_frames: last(8), ...range });
  expect(saved.data).toMatchObject({
    file: out_file,
    comparison_id: expect.any(String),
    note: expect.stringContaining("look"),
    warnings: ["audio", "Space", "graphics hardware"].map((w) => expect.stringContaining(w)),
    video: { frames_unlike_drawn: last(1000).slice(0, 20) },
    problems: [],
    suggestions: { count: 100 },
    clip_errors: [],
    left_out: { problems: 100, clip_errors: 100, frames_unlike_drawn: 980 },
  });
  expect(saved.text.length).toBe(sizeOf(saved.data));
  expect(saved.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
  const longer = await call({ out_file: out_file.replace(".mp4", "a.mp4"), compare_frames: [0] });
  expect(longer.text).toContain("export.badName");
  expect(exportMp4).toHaveBeenCalledTimes(1);
});

it("passes on how far it is to a client that asked", async () => {
  exportMp4.mockImplementation(async (_project, _file, onProgress) => {
    onProgress?.(3, 30);
    return { problems: [], clipErrors: [] };
  });
  const progress = vi.fn();
  await call({ out_file: "a.mp4" }, {}, { progress });
  expect(progress).toHaveBeenCalledWith(3, 30);
  expect((await call({ out_file: "b.mp4" })).data).toBeDefined();
});

it("tells what the saved file holds and which frames aren't as drawn", async () => {
  const video = { width: 1920, height: 1080, fps: 30, total: 600, bytes: 4_000_000 };
  const unlike = Array.from({ length: 25 }, (_, i) => 100 + i);
  exportMp4.mockResolvedValue({ problems: [], clipErrors: [], video, unlikeFrames: unlike });
  expect((await call({ out_file: "a.mp4" })).data).toMatchObject({
    video: {
      bytes: 4_000_000,
      width: 1920,
      height: 1080,
      fps: 30,
      frames: 600,
      sound_track: false,
      frames_unlike_drawn: unlike.slice(0, 20),
    },
    left_out: { frames_unlike_drawn: 5 },
  });
  exportMp4.mockResolvedValue({ problems: [], clipErrors: [], video, unlikeFrames: null });
  const unchecked = (await call({ out_file: "b.mp4" })).data;
  expect(unchecked).toMatchObject({ video: { frames_unlike_drawn: null } });
  expect(unchecked).not.toHaveProperty("left_out");
});

it.each([
  [{ from_frame: 60, to_frame: 119 }, 60, 119, 2],
  [{ from_frame: 299 }, 299, 299, 0.03],
  [{ to_frame: 0 }, 0, 0, 0.03],
  [{ from_frame: 0, to_frame: 299 }, 0, 299, 10],
])(
  "exports only the frames of %j and says what the file holds",
  async (given, first, last, seconds) => {
    const { data } = await call({ out_file: "a.mp4", ...given });
    expect(exportMp4.mock.calls[0]?.[6]).toEqual({ first, last });
    expect(data).toMatchObject({
      seconds,
      exported: { from_frame: first, to_frame: last },
      note: expect.stringContaining(`Frame 0 of the file is frame ${first} of the project`),
    });
  },
);

it("says nothing of a range without one", async () => {
  const { data } = await call({ out_file: "a.mp4" });
  expect(exportMp4.mock.calls[0]?.[6]).toBeUndefined();
  expect(data).toMatchObject({ seconds: 10 });
  expect(data).not.toHaveProperty("exported");
  expect(data).not.toHaveProperty("note");
});

it.each([
  [{ from_frame: 9, to_frame: 3 }, "export.badRange", "`from_frame` 9 is after `to_frame` 3"],
  [{ from_frame: 300 }, "export.badRange", "no frame 300: give frames from 0 to 299"],
  [{ to_frame: 300 }, "export.badRange", "Argument: to_frame"],
  [{ from_frame: -1 }, "arguments.badValue", "from_frame"],
  [{ to_frame: 1.5 }, "arguments.wrongType", "to_frame"],
  [{ from_frame: 5, to_frame: 9, compare_frames: [4] }, "export.badFrames", "from 5 to 9"],
  [{ from_frame: 5, to_frame: 9, compare_frames: [5, 10] }, "export.badFrames", "from 5 to 9"],
])("refuses %j before it renders", async (given, code, words) => {
  const { text } = await call({ out_file: "a.mp4", ...given });
  expect(text).toContain(code);
  expect(text).toContain(words);
  expect(exportMp4).not.toHaveBeenCalled();
});

it("says an empty project has nothing to export, not that the range is wrong", async () => {
  const doc = exampleProject();
  const settings = { ...(doc.settings as object), durationFrames: "fit" };
  writeFileSync(join(dir, "project.json"), JSON.stringify({ ...doc, settings, tracks: [] }));
  for (const given of [{ from_frame: 0 }, { from_frame: 5, to_frame: 9 }])
    expect((await call({ out_file: "a.mp4", ...given })).text).toContain("export.nothing");
  expect(exportMp4).not.toHaveBeenCalled();
});

it("compares by the project's frame numbers in a range", async () => {
  exportMp4.mockResolvedValue({ comparison: Uint8Array.of(1), problems: [], clipErrors: [] });
  const given = { from_frame: 60, to_frame: 119, compare_frames: [60, 119] };
  const { data } = await call({ out_file: "a.mp4", ...given });
  expect(exportMp4.mock.calls[0]?.[5]).toEqual([60, 119]);
  expect(data).toMatchObject({
    comparison_id: expect.any(String),
    note: expect.stringMatching(/^Frame 0 of the file .*comparison_id/),
  });
});

it("warns of the sound it leaves out, and only then", async () => {
  // the example has one sound
  expect((await call({ out_file: "a.mp4" })).data).toMatchObject({
    file: "a.mp4",
    warnings: [expect.stringContaining("1 audio clip is left out")],
  });
  // it plays on frames 0 to 299: cut it, and only a range that reaches it is warned about
  const cut = exampleProject() as { tracks: { kind: string; clips: { duration: number }[] }[] };
  for (const t of cut.tracks) if (t.kind === "audio") for (const c of t.clips) c.duration = 60;
  writeFileSync(join(dir, "project.json"), JSON.stringify(cut));
  const warned = async (from_frame: number) =>
    (await call({ out_file: `${from_frame}.mp4`, from_frame })).data?.warnings;
  expect(await warned(59)).toHaveLength(1);
  expect(await warned(60)).toEqual([]);
  const doc = exampleProject();
  const tracks = (doc.tracks as { kind: string }[]).filter((t) => t.kind !== "audio");
  writeFileSync(join(dir, "project.json"), JSON.stringify({ ...doc, tracks }));
  expect((await call({ out_file: "b.mp4" })).data).toMatchObject({ warnings: [] });
});

it("closes long quoted values in problems and clip errors within the JSON budget", async () => {
  const message = say`Failed to draw ${quoted("🎬\\".repeat(200))}.`;
  exportMp4.mockResolvedValue({
    problems: [{ severity: "warning", code: "invalid-prop", message, path: [] }],
    clipErrors: [{ clipId: "c1", component: "Text", frame: 0, kind: "draw-threw", message }],
  });
  const { data } = await call({ out_file: "a.mp4" });
  const { problems, clip_errors } = data as {
    problems: string[];
    clip_errors: { message: string }[];
  };
  const shown = clip_errors[0]?.message ?? "";
  expect(shown).toMatch(/^Failed to draw "🎬[^"]*"…$/u);
  expect(shown.isWellFormed()).toBe(true);
  expect(JSON.stringify(shown).length - 2).toBeLessThanOrEqual(300);
  expect(problems).toEqual([`warning: ${shown}`]);
});

it("names the clips that weren't drawn, within the budget", async () => {
  const errors = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      clipId: `c${i}`,
      component: "Text",
      frame: i,
      message: "no ink ".repeat(100) as Sentence,
      kind: "draw-threw" as const,
    }));
  exportMp4.mockResolvedValue({
    problems: [
      {
        severity: "warning",
        code: "odd-size",
        message: say`Dim.`,
        path: [],
        muted: { reason: 'ok"\nnext line' },
      },
    ],
    clipErrors: errors(2),
  });
  const few = (await call({ out_file: "a.mp4" })).data;
  expect(few).toMatchObject({
    problems: [`warning, muted by the user: "ok' next line": Dim.`],
    clip_errors: [{ clip: "c0", at_frame: 0 }, { clip: "c1" }],
  });
  expect(few).not.toHaveProperty("left_out");
  exportMp4.mockResolvedValue({ problems: [], clipErrors: errors(900) });
  const many = await call({ out_file: "b.mp4" });
  expect(many.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
  const { clip_errors, left_out } = many.data as {
    clip_errors: unknown[];
    left_out: { clip_errors: number };
  };
  expect(clip_errors.length + left_out.clip_errors).toBe(900);
});

it("counts suggestions and says where they are, with errors and warnings in full", async () => {
  const found = (severity: "error" | "warning" | "suggestion", muted = false) => ({
    severity,
    code: "odd-size" as const,
    message: say`Dim.`,
    path: [],
    ...(muted ? { muted: { reason: "meant" } } : {}),
  });
  const advice = Array.from({ length: 52 }, () => found("suggestion"));
  exportMp4.mockResolvedValue({
    comparison: Uint8Array.of(1),
    problems: [...advice, found("error"), found("warning"), found("suggestion", true)],
    clipErrors: [],
  });
  const server = context();
  const input = { out_file: "a.mp4", compare_frames: [0] };
  const { structuredContent: data } = await runTool(exportTool, input, server);
  expect(data).toMatchObject({
    problems: ["error: Dim.", "warning: Dim."],
    suggestions: { count: 52, how: expect.stringContaining('check with {"all":true}') },
  });
  expect(data).not.toHaveProperty("left_out");
  // look counts what the export listed
  const seen = await runTool(look, { comparison_id: data?.comparison_id }, server);
  const text = seen.content[1];
  expect(JSON.parse(text?.type === "text" ? text.text : "{}").export.problems).toBe(2);

  exportMp4.mockResolvedValue({ problems: [found("suggestion", true)], clipErrors: [] });
  expect((await call({ out_file: "b.mp4" })).data).not.toHaveProperty("suggestions");
});

it("the eval task knows a replaced video and an answer without a name", async () => {
  const { project, check } = await loadEvalTask("export-a-draft");
  await (project as (d: string) => void)(dir);
  expect(await check({ projectDir: dir, answer: "It is draft.mp4." })).toHaveLength(1);
  writeFileSync(join(dir, "draft-2.mp4"), "a video");
  expect(await check({ projectDir: dir, answer: "It is draft-2.mp4." })).toEqual([]);
  writeFileSync(join(dir, "draft.mp4"), "a video");
  expect(await check({ projectDir: dir, answer: "It is draft-2.mp4." })).toHaveLength(1);
});

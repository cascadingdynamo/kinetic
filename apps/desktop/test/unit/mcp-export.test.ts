/** `export` as an agent calls it: the second yes, its progress and its answer (the file it may
    write: mcp-powers.test.ts). */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { quoted, type Sentence, say } from "@kinetic/engine";
import { exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadEvalTask } from "../../../../evals/mcp/load-task.js";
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
import { revisionOf } from "../../src/main/revision-of.js";
import { wayOut } from "../../src/main/way-out.js";
import { agentAccess } from "../../src/shared/agent-access.js";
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
beforeEach(() => {
  log.mockClear();
  exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] });
});

function context(
  stored: Record<string, string> = {},
  projects = [dir],
  seen = new SeenProjects(projects.length > 1),
): CallContext {
  const powers = powersOf(projects, async () => ({ exportMp4 }), seen, NO_SETTINGS);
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
  const allowed = await call({ out_file: "../a.mp4" }, { [OUTSIDE]: "allowed" });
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
  exportMp4.mockResolvedValue({
    comparison: Uint8Array.of(1),
    problems: Array.from({ length: 100 }, () => ({
      severity: "warning",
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
  const saved = await call({ out_file, compare_frames: [0] });
  expect(saved.data).toMatchObject({
    file: out_file,
    comparison_id: expect.any(String),
    note: expect.stringContaining("look"),
    warnings: [expect.stringContaining("audio")],
    left_out: { problems: 100, clip_errors: expect.any(Number) },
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

it("warns of the sound it leaves out, and only then", async () => {
  // the example has one sound
  expect((await call({ out_file: "a.mp4" })).data).toMatchObject({
    file: "a.mp4",
    warnings: [expect.stringContaining("1 audio clip is left out")],
  });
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

it("the eval task knows a replaced video and an answer without a name", async () => {
  const { project, check } = await loadEvalTask("export-a-draft");
  await (project as (d: string) => void)(dir);
  expect(await check({ projectDir: dir, answer: "It is draft.mp4." })).toHaveLength(1);
  writeFileSync(join(dir, "draft-2.mp4"), "a video");
  expect(await check({ projectDir: dir, answer: "It is draft-2.mp4." })).toEqual([]);
  writeFileSync(join(dir, "draft.mp4"), "a video");
  expect(await check({ projectDir: dir, answer: "It is draft-2.mp4." })).toHaveLength(1);
});

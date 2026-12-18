/** `export` as an agent calls it: the second yes, its progress and its answer (the file it may
    write: mcp-powers.test.ts). */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { quoted, type Sentence, say } from "@kinetic/engine";
import { exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { type PowerHost, powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { type CallContext, runTool } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import { exportTool } from "../../src/main/mcp/tools/export.js";
import { wayOut } from "../../src/main/way-out.js";
import { agentAccess } from "../../src/shared/agent-access.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let base: string;
let dir: string;
beforeEach(() => {
  base = realTempDir("kinetic-mcp-export-");
  dir = join(base, "project");
  mkdirSync(dir);
  writeFileSync(join(dir, "project.json"), JSON.stringify(exampleProject()));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const NO_SETTINGS = { userDataDir: "/none", settings: [] };
const exportMp4 = vi.fn<PowerHost["exportMp4"]>();
beforeEach(() => {
  exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] });
});

async function call(
  input: object,
  stored: Record<string, string> = {},
  o: Partial<CallContext> = {},
) {
  const powers = powersOf([dir], async () => ({ exportMp4 }), new SeenProjects(), NO_SETTINGS);
  const answer = await runTool(exportTool, input, {
    project: async () => dir,
    isOutside: async (of, file) => (await wayOut(of, file)) !== null,
    reads: () => Promise.reject(new Error("not here")) as never,
    agent: "agent:Test",
    signal: new AbortController().signal,
    settings: settingsReader(NO_SETTINGS),
    renderer: () => Promise.reject(new Error("not here")),
    gate: async (asked) => agentAccess(asked, { values: stored }),
    powers: (asked) => powers("agent:Test", asked),
    report: (e) => {
      throw e;
    },
    ...o,
  });
  const [first] = answer.content;
  return { text: first && "text" in first ? first.text : "", data: answer.structuredContent };
}
const EXPORTS = "kinetic.agents.exporting";
const OUTSIDE = "kinetic.agents.outsideFiles";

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

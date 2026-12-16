/**
 * The evals' whole path without a model: Kinetic's own server, and the stand-in in the AI app's
 * place, making for each task the calls that should pass it.
 */
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KNOWN_GOOD } from "../../../../evals/mcp/known-good.js";
import { evalTaskNames, loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { CLAUDE, runTask, STAND_IN } from "../../../../evals/mcp/run.js";
import { scoreOf } from "../../../../evals/mcp/score.js";
import { listTools } from "../../src/main/mcp/registry.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { buildOnce } from "./electron-harness.js";

let base: string;
beforeAll(() => {
  buildOnce();
  base = realTempDir("kinetic-evals-");
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const tools = new Set(listTools().map((t) => t.name));
const playable = evalTaskNames().filter(
  (name) =>
    // its export is five minutes of video: `npm run eval:mcp -- --dry export-a-draft` plays it
    name !== "export-a-draft" && KNOWN_GOOD[name]?.calls.every(([tool]) => tools.has(tool)),
);

it.each(playable)("%s can be passed", async (name) => {
  // never the real app: it costs money
  expect(STAND_IN.command).not.toBe(CLAUDE.command);
  const task = await loadEvalTask(name);
  const { transcript, projectDir } = await runTask(STAND_IN, base, name, task, 1);
  expect(await scoreOf(name, task, transcript, projectDir)).toMatchObject({
    faults: [],
    passed: true,
    cost_usd: 0.01,
  });
});

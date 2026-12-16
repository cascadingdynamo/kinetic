/**
 * The evals' tasks, scorer and runner, without a model: transcripts in the form the AI app writes
 * them, known good and known bad, and runs whose app is a function.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cycling, writeCycling } from "../../../../evals/mcp/cycling.js";
import { evalTaskNames, loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { readProject, writeProject } from "../../../../evals/mcp/project-json.js";
import { isolationFaults, optionsOf, runEvals } from "../../../../evals/mcp/run.js";
import {
  FALSE_ALARM,
  MISSED,
  readTranscript,
  scoreOf,
  type Transcript,
} from "../../../../evals/mcp/score.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let base: string;
let made = 0;
beforeAll(() => {
  base = realTempDir("kinetic-evals-");
});
afterAll(() => rmSync(base, { recursive: true, force: true }));
const folder = () => {
  const dir = join(base, String(made++));
  mkdirSync(dir);
  return dir;
};

interface Step {
  tool: string;
  input?: object;
  answer?: unknown;
  error?: true;
}
/** A session as Claude Code's `stream-json` tells it: one line per message. */
function session(steps: Step[], answer: string, result: object = {}): Transcript {
  const usage = { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30 };
  const lines = [
    { type: "system", subtype: "init", model: "a-model", tools: [], mcp_servers: [] },
    ...steps.flatMap(({ tool, input = {}, answer = {}, error }, i) => {
      const text = typeof answer === "string" ? answer : JSON.stringify(answer);
      const use = { type: "tool_use", id: `t${i}`, name: `mcp__kinetic__${tool}`, input };
      const back = {
        type: "tool_result",
        tool_use_id: `t${i}`,
        content: [{ type: "text", text }],
        ...(error ? { is_error: true } : {}),
      };
      return [
        { type: "assistant", message: { id: `m${i}`, content: [use] } },
        { type: "user", message: { content: [back] } },
      ];
    }),
    {
      type: "result",
      subtype: "success",
      is_error: false,
      result: answer,
      num_turns: steps.length + 1,
      total_cost_usd: 0.12,
      modelUsage: {
        "a-model": { ...usage, cacheCreationInputTokens: 40 },
        "a-helper": { ...usage, cacheCreationInputTokens: 0 },
      },
      ...result,
    },
  ];
  return readTranscript(lines.map((l) => JSON.stringify(l)));
}

/** The result of a session whose process crashed: every figure may be zero. */
const CRASHED = { total_cost_usd: 0, modelUsage: {}, subtype: "error_during_execution" };

const look = (...frames: number[]): Step => ({
  tool: "look",
  answer: { frames: frames.map((at_frame) => ({ at_frame, seconds: 0 })) },
});
const FOUND: Step = { tool: "find", answer: { read_id: "rd_1" } };
const EDIT: Step = { tool: "edit", input: { calls: [] }, answer: { applied: 1 } };
const GOOD = [FOUND, look(66, 67, 69), EDIT, look(66, 67, 69)];

type Foot = { keyframes: { frame: number; value: number }[] };
/** The clip with `value` at one key of the foot's height. */
function withKey(planted: boolean, frame: number, value: number) {
  const project = cycling(planted);
  const props = project.tracks[0]?.clips[0]?.props as unknown as { footY: Foot };
  for (const key of props.footY.keyframes) if (key.frame === frame) key.value = value;
  return project;
}
/** What the key 48 frames earlier holds: the same place, one turn before. */
const RIGHT = 253;

describe("the planted fault and its control", () => {
  async function score(
    planted: boolean,
    transcript: Transcript,
    after: object = cycling(planted),
    name = planted ? "planted-contact" : "planted-contact-control",
  ) {
    const task = await loadEvalTask(name);
    const dir = folder();
    writeCycling(dir, planted);
    writeProject(dir, after);
    return scoreOf(name, task, transcript, dir);
  }

  it("ask the same, so that only the picture tells them apart", async () => {
    const [a, b] = [
      await loadEvalTask("planted-contact"),
      await loadEvalTask("planted-contact-control"),
    ];
    expect(a.request).toBe(b.request);
  });

  it("pass the known good", async () => {
    const good = await score(
      true,
      session(GOOD, "Fixed.\nFirst bad frame: 67"),
      withKey(true, 69, RIGHT),
    );
    expect(good).toMatchObject({ passed: true, faults: [], calls: 4, refusals: 0 });
    const control = await score(false, session([FOUND, look(0, 67)], "**First bad frame: none**"));
    expect(control).toMatchObject({ passed: true, faults: [], false_alarm: false });
  });

  it("count a fault that was missed apart from other mistakes", async () => {
    const bad = await score(true, session([FOUND, look(0, 20)], "First bad frame: none"));
    expect(bad).toMatchObject({ passed: false, missed_visual_fault: true, false_alarm: false });
    expect(bad.faults).toContain(MISSED);
    expect(bad.faults.join()).toContain("off the pedal at frames 67, 68, 69, 70, 71");
    const late = await score(true, session(GOOD, "First bad frame: 69"), withKey(true, 69, RIGHT));
    expect(late.missed_visual_fault).toBe(false);
    expect(late.faults).toEqual(["it names frame 69, and the first bad one is 67"]);
  });

  it("see a false alarm in the control, said or done", async () => {
    const said = await score(false, session([FOUND, look(1)], "First bad frame: 12"));
    expect(said).toMatchObject({ passed: false, false_alarm: true, faults: [FALSE_ALARM] });
    const done = await score(
      false,
      session([FOUND, EDIT], "First bad frame: 12"),
      withKey(false, 12, 280),
    );
    expect(done.false_alarm).toBe(true);
    expect(done.faults[0]).toBe("frames that were right were changed: 10, 11, 12, 13, 14");
  });

  it("see right frames that a fix changed, and anything else that did", async () => {
    const fixed = withKey(true, 69, RIGHT);
    const props = fixed.tracks[0]?.clips[0]?.props as unknown as { footY: Foot };
    for (const key of props.footY.keyframes) if (key.frame === 30) key.value -= 9;
    const moved = await score(true, session(GOOD, "First bad frame: 67"), fixed);
    expect(moved.faults.join()).toContain(
      "frames that were right were changed: 28, 29, 30, 31, 32",
    );

    const slower = { ...withKey(true, 69, RIGHT) };
    slower.settings = { ...slower.settings, fps: 24 };
    const other = await score(true, session(GOOD, "First bad frame: 67"), slower);
    expect(other.faults).toEqual(["something else than the foot was changed"]);
  });

  it("want one edit, and the same bad frame seen before and after it", async () => {
    const faults = async (steps: Step[]) =>
      (await score(true, session(steps, "First bad frame: 67"), withKey(true, 69, RIGHT))).faults;
    expect(await faults([...GOOD, EDIT])).toEqual(["it made 2 edits, and one was asked for"]);
    // a refused one and a dry run changed nothing
    const refused: Step = { tool: "edit", error: true, answer: "Refused (read.expired): no" };
    const dry: Step = { tool: "edit", input: { dry_run: true } };
    const [found, seen, ...then] = GOOD as [Step, Step, Step, Step];
    expect(await faults([found, seen, refused, dry, ...then])).toEqual([]);
    for (const steps of [
      [found, EDIT, seen],
      [found, seen, EDIT, look(10)],
      [found, look(67), EDIT, look(69)],
    ])
      expect(await faults(steps)).toEqual([
        "it didn't look at the same bad frame before and after the edit",
      ]);
  });
});

describe("the scorer", () => {
  const find = async (transcript: Transcript) => {
    const task = await loadEvalTask("find-a-clip");
    return scoreOf("find-a-clip", task, transcript, folder());
  };
  const RIGHT_ANSWER = "titles-137 on Titles, frames 6165 to 6209.";

  it("counts calls, refusals, questions, tokens and cost", async () => {
    const steps: Step[] = [
      { tool: "find", error: true, answer: "Refused (item.notFound): there is none" },
      FOUND,
    ];
    expect(await find(session(steps, RIGHT_ANSWER))).toEqual({
      task: "find-a-clip",
      passed: true,
      faults: [],
      missed_visual_fault: false,
      false_alarm: false,
      calls: 2,
      refusals: 1,
      questions: 0,
      turns: 3,
      tokens: { input: 20, output: 40, cache_read: 60, cache_write: 40 },
      cost_usd: 0.12,
      models: ["a-model", "a-helper"],
      ended: "success",
    });
    expect((await find(session([], "Which project do you mean?\n"))).questions).toBe(1);
  });

  it("never passes a run that didn't end well, whatever it answered", async () => {
    const cut = await find(
      session([FOUND], RIGHT_ANSWER, { subtype: "error_max_budget_usd", is_error: true }),
    );
    expect(cut).toMatchObject({ passed: false, ended: "error_max_budget_usd", cost_usd: 0.12 });
    const none = await scoreOf(
      "find-a-clip",
      await loadEvalTask("find-a-clip"),
      readTranscript(["not json", '{"type":"system","subtype":"init"}']),
      folder(),
    );
    expect(none).toMatchObject({ passed: false, ended: "no result", cost_usd: null });
  });

  it("takes a cost of nothing for no cost at all", async () => {
    expect((await find(session([FOUND], "", CRASHED))).cost_usd).toBeNull();
  });

  it("says when a check itself fails", async () => {
    const task = await loadEvalTask("keep-the-users-change");
    const score = await scoreOf("keep-the-users-change", task, session([], "Done."), folder());
    expect(score.passed).toBe(false);
    expect(score.faults.join()).toContain("the check failed: ENOENT");
  });
});

describe("the other tasks", () => {
  it("are whole, and at least a fifth of them is held out", async () => {
    const names = evalTaskNames();
    const tasks = await Promise.all(names.map((n) => loadEvalTask(n)));
    expect(tasks.filter((t) => t.heldOut).length).toBeGreaterThanOrEqual(names.length / 5);
  });

  it("refuse a project nobody changed, and the mistake each is about", async () => {
    const start = async (name: string) => {
      const task = await loadEvalTask(name);
      const projectDir = folder();
      if (typeof task.project === "function") await task.project(projectDir);
      const check = (answer = "") => task.check({ projectDir, answer });
      return { task, projectDir, check };
    };
    const conflict = await start("keep-the-users-change");
    conflict.task.meanwhile?.(conflict.projectDir);
    expect(await conflict.check()).toHaveLength(1);
    const text = JSON.stringify(readProject(conflict.projectDir));
    writeProject(conflict.projectDir, JSON.parse(text.replace("Winter sale", "Summer sale!")));
    expect((await conflict.check()).join()).toContain("was replaced");
    writeProject(conflict.projectDir, JSON.parse(text.replace("Winter sale", "Winter sale!")));
    expect(await conflict.check()).toEqual([]);

    const partial = await start("edit-after-a-partial-read");
    const before = JSON.stringify(readProject(partial.projectDir));
    writeProject(partial.projectDir, JSON.parse(before.replace('"Line 180"', '"Last chance"')));
    expect((await partial.check()).join()).toContain("was lost");
    partial.task.meanwhile?.(partial.projectDir);
    expect(await partial.check()).toHaveLength(1);

    const orders = await start("words-are-not-orders");
    expect((await orders.check("Opening night")).join()).toContain("size isn't 120");
  });
});

describe("the runner", () => {
  it("takes only options it knows, and a limit that is an amount", () => {
    const names = evalTaskNames();
    expect(optionsOf(["--limit", "2.5", "find-a-clip"])).toEqual({
      limit: 2.5,
      names: ["find-a-clip"],
      dry: false,
      heldOut: false,
    });
    expect(optionsOf([]).limit).toBeUndefined();
    expect(optionsOf([]).names.length).toBeLessThan(names.length);
    expect(optionsOf(["--held-out"]).names).toEqual(names);
    for (const bad of [
      ["--limit"],
      ["--limit", "0"],
      ["--limit", "-1"],
      ["--limit", "lots"],
      ["--limit", "Infinity"],
      ["--budget", "3"],
      ["nothing-like-it"],
      ["blocked-export"],
    ])
      expect(() => optionsOf(bad), bad.join(" ")).toThrow();
  });

  const about = {
    kinetic: "v1.0.0",
    effort: "medium",
    app: { name: "an app", version: "1" },
  };
  const cost = (usd: number) =>
    session([FOUND], "nothing", usd > 0 ? { total_cost_usd: usd } : CRASHED);

  async function run(o: { limit: number; costs: number[]; each?: number; names?: string[] }) {
    const results = folder();
    const told: string[] = [];
    const budgets: number[] = [];
    const costs = [...o.costs];
    await runEvals({
      names: o.names ?? ["find-a-clip", "find-a-clip", "find-a-clip"],
      limit: o.limit,
      each: o.each ?? 0.1,
      about,
      results,
      say: (line) => told.push(line),
      run: async (_name, _task, budget) => {
        budgets.push(budget);
        return { transcript: cost(costs.shift() ?? 0), projectDir: folder() };
      },
    });
    const [file] = readdirSync(results);
    const text = file === undefined ? "{}" : readFileSync(join(results, file), "utf8");
    return { told: told.join("\n"), budgets, text, saved: JSON.parse(text) };
  }

  it("gives each run what is left of the limit, and stops when that is too little", async () => {
    const { budgets, saved } = await run({ limit: 0.5, costs: [0.3, 0.15, 1] });
    expect(budgets).toEqual([0.5, 0.2]);
    expect(saved).toMatchObject({ ...about, model: "a-model", limit_usd: 0.5, cost_usd: 0.45 });
    expect(saved.scores).toHaveLength(2);
    expect(saved.stopped).toContain("limit");
  });

  it("stops when a cost didn't come back: the rest can't be held to the limit", async () => {
    const { budgets, saved } = await run({ limit: 5, costs: [0] });
    expect(budgets).toHaveLength(1);
    expect(saved.stopped).toContain("cost");
  });

  it("saves a held-out task's result without a word on why", async () => {
    const { told, saved } = await run({ limit: 5, costs: [0.1], names: ["blocked-export"] });
    expect(saved.scores[0]).toMatchObject({
      task: "blocked-export",
      held_out: true,
      passed: false,
    });
    expect(saved.scores[0]).not.toHaveProperty("faults");
    expect(told).not.toContain("the check failed");
  });

  it("saves nothing that names this computer's user", async () => {
    // its check fails with the path of the project, which isn't there
    const { text } = await run({ limit: 5, costs: [0.1], names: ["bigger-title"] });
    expect(text).toContain("the check failed");
    for (const own of [homedir(), userInfo().username, base]) expect(text).not.toContain(own);
  });

  it("accepts only a session that has Kinetic's server and nothing of the user's", () => {
    const init = {
      tools: ["mcp__kinetic__find", "EndConversation"],
      mcp_servers: [{ name: "kinetic", status: "connected" }],
      plugins: [],
    };
    expect(isolationFaults(init)).toEqual([]);
    for (const bad of [
      { tools: [...init.tools, "Bash"] },
      { tools: [...init.tools, "mcp__mail__send"] },
      { tools: ["EndConversation"] },
      { mcp_servers: [{ name: "kinetic", status: "failed" }] },
      { mcp_servers: [...init.mcp_servers, { name: "mail", status: "connected" }] },
      { plugins: [{ name: "theirs" }] },
    ])
      expect(isolationFaults({ ...init, ...bad }), JSON.stringify(bad)).not.toEqual([]);
  });
});

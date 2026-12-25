/**
 * Runs the eval tasks through an AI app: `npm run eval:mcp`. It costs money, so without `--limit` it
 * starts nothing. `--dry` runs the same path, Kinetic's server included, with a stand-in for the app
 * (stand-in.ts) that has no model. Guide: docs/guide/ax.md, Measured.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  BASELINE,
  compare,
  definitionOf,
  MAX_TASK_USD,
  RESULTS,
  type Saved,
  savedRounds,
} from "./baseline.js";
import { type EvalTask, evalTaskNames, loadEvalTask, REPO, type ToolCall } from "./load-task.js";
import { costOf, type Init, readTranscript, scoreOf, type Transcript } from "./score.js";

const MODEL = "claude-opus-5-5";
const EFFORT = "medium";
/** What one task costs, in US dollars, until a saved result says better: worked out from list
    prices and the size of the tools' texts, never measured. */
const GUESS_USD = 0.35;
const STAND_IN_USD = 0.01;
/** In milliseconds: a run is ended when it hasn't said within `start` what it has, and after `run`
    at the latest. Asked to end, the app gets `end` to say what it cost. */
const WAITS = { start: 90_000, run: 20 * 60_000, end: 5_000 };
const USAGE = "npm run eval:mcp -- --limit <US dollars> [--held-out] [task...], or -- --dry";

const HELD_OUT = new Set<string>();
const WRITES_FILES = new Set<string>();
for (const name of evalTaskNames()) {
  const { heldOut, writesFiles } = await loadEvalTask(name);
  if (heldOut) HELD_OUT.add(name);
  if (writesFiles) WRITES_FILES.add(name);
}

export function optionsOf(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      limit: { type: "string" },
      dry: { type: "boolean", default: false },
      "held-out": { type: "boolean", default: false },
    },
  });
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && !(limit > 0 && Number.isFinite(limit)))
    throw new Error(`--limit must be an amount in US dollars above 0, not "${values.limit}"`);
  const heldOut = values["held-out"];
  const all = evalTaskNames().filter(
    (name) => !WRITES_FILES.has(name) && (heldOut || !HELD_OUT.has(name)),
  );
  for (const name of positionals)
    if (!all.includes(name))
      throw new Error(
        WRITES_FILES.has(name)
          ? `${name} needs an agent that can write files, and this one can't`
          : HELD_OUT.has(name)
            ? `${name} is held out: --held-out runs it, to measure and never to tune`
            : `there is no task ${name}: ${all.join(", ")}`,
      );
  return { limit, dry: values.dry, heldOut, names: positionals.length > 0 ? positionals : all };
}

const round = (usd: number) => Math.round(usd * 10_000) / 10_000;

/** What a task costs on average in the results of this model and effort: its own runs that ended
    well, else all runs of all tasks. */
export function expectedUsd(rounds: readonly Saved[], name: string): number | undefined {
  const scores = rounds
    .filter((s) => s.model === MODEL && s.effort === EFFORT)
    .flatMap((s) => s.scores);
  const own = scores.filter((s) => s.task === name && s.ended === "success");
  const costs = (own.length > 0 ? own : scores).flatMap((s) => s.cost_usd ?? []);
  return costs.length === 0 ? undefined : costs.reduce((a, b) => a + b) / costs.length;
}

/** Without what names this computer's user: a fault can quote a path. */
export const impersonal = (text: string, projectDir = "<project>") =>
  text
    .replaceAll(projectDir, "<project>")
    .replaceAll(realpathSync(tmpdir()), "<temp>")
    .replaceAll(homedir(), "~")
    .replaceAll(userInfo().username, "<user>");

/** One run of a task. */
export interface Run {
  transcript: Transcript;
  /** In a folder of this run's own. */
  projectDir: string;
  /** Why it was ended before its time: then it says nothing about the task. */
  ended?: string;
}

export interface RunOptions {
  names: readonly string[];
  /** In US dollars, for all of them together. */
  limit: number;
  /** What a task is expected to cost: it doesn't start with less than this left. */
  each(name: string): number;
  about: Pick<Saved, "kinetic" | "effort" | "app">;
  /** What the round is held against at its end. With it, a task that fails is run twice more. */
  baseline?: readonly Saved[];
  /** The folder the results are saved in. */
  results: string;
  say(line: string): void;
  run(name: string, task: EvalTask, budget: number): Promise<Run>;
}

/** Runs the tasks one by one and saves after each, so that a run cut short keeps what it paid for. */
export async function runEvals(options: RunOptions) {
  const { names, limit, each, about, baseline, results, say, run } = options;
  const at = new Date().toISOString();
  const saved: Saved = {
    at,
    ...about,
    model: undefined,
    limit_usd: limit,
    cost_usd: 0,
    scores: [],
  };
  mkdirSync(results, { recursive: true });
  const file = join(results, `${at.slice(0, 19).replaceAll(":", "-")}.json`);
  const save = () => writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
  const queue = [...names];
  const skipped = new Set<string>();
  for (const name of queue) {
    const left = round(limit - saved.cost_usd);
    const expected = each(name);
    if (left < expected) {
      skipped.add(`${name} costs about $${round(expected)}, and $${left} was left of the limit`);
      continue;
    }
    const budget = Math.min(left, MAX_TASK_USD);
    const task = await loadEvalTask(name);
    const definition = definitionOf(name, task);
    let ran: Run;
    try {
      ran = await run(name, task, budget);
    } catch (e) {
      const why = impersonal(e instanceof Error ? e.message : String(e));
      saved.stopped = `${name} broke off, and what it cost isn't known: ${why}`;
      break;
    }
    const { transcript, projectDir, ended } = ran;
    const { plugins } = transcript.init ?? {};
    if (plugins)
      saved.plugins ??= plugins
        .filter(isOwnPart)
        .map((p) => p.name)
        .sort();
    if (ended) {
      const cost = costOf(transcript);
      saved.cost_usd = round(saved.cost_usd + (cost ?? 0));
      const known = cost === null ? "isn't known" : `is $${cost}`;
      saved.stopped = `${name} was ended, and what it cost ${known}: ${ended}`;
      break;
    }
    const { faults, ...score } = await scoreOf(name, task, transcript, projectDir);
    // beside the project it left, also for a held-out task: to see whether the scorer is wrong
    writeFileSync(join(projectDir, "..", "faults.json"), JSON.stringify(faults, null, 2));
    const told = task.heldOut ? undefined : faults.map((f) => impersonal(f, projectDir));
    saved.model ??= transcript.init?.model;
    if (baseline && !score.passed && !saved.scores.some((s) => s.task === name && !s.passed))
      queue.push(name, name);
    saved.scores.push({
      ...score,
      definition,
      budget_usd: budget,
      ...(told ? { faults: told } : {}),
    });
    saved.cost_usd = round(saved.cost_usd + (score.cost_usd ?? 0));
    const { input, output, cache_read, cache_write } = score.tokens;
    const sum = saved.tokens ?? { input: 0, output: 0, cache_read: 0, cache_write: 0 };
    saved.tokens = {
      input: sum.input + input,
      output: sum.output + output,
      cache_read: sum.cache_read + cache_read,
      cache_write: sum.cache_write + cache_write,
    };
    say(
      `${score.passed ? "pass" : "FAIL"}  ${name}: ${score.calls} calls, ${score.refusals} refused, ${input + output + cache_read + cache_write} tokens, $${score.cost_usd ?? "?"}`,
    );
    for (const fault of told ?? []) say(`      ${fault}`);
    if (score.cost_usd === null) {
      saved.stopped = "no cost came back, so the rest can't be held to the limit";
      break;
    }
    save();
  }
  if (skipped.size > 0)
    saved.stopped = [...(saved.stopped ? [saved.stopped] : []), ...skipped].join("; ");
  save();
  if (saved.stopped) say(`Stopped: ${saved.stopped}.`);
  say(`$${saved.cost_usd} in all. Saved in ${file}`);
  const verdict = baseline && saved.scores.length > 0 ? compare(saved, baseline) : undefined;
  for (const line of verdict?.lines ?? []) say(line);
  // what isn't settled is no pass
  const bad = saved.stopped || verdict?.regressed || verdict?.unsettled;
  return { ...saved, exitCode: bad ? 1 : 0 };
}

/** Built-in tools Claude Code keeps when it is told to have none. */
const KEPT = ["EndConversation", "WaitForMcpServers"];

/** Whether Kinetic's server, and so its tools, isn't there yet: the app waits for it. */
const isWaiting = ({ mcp_servers = [] }: Init) =>
  mcp_servers.length === 1 &&
  mcp_servers[0]?.name === "kinetic" &&
  mcp_servers[0].status === "pending";

/** Whether a plugin is a part of Claude Code itself. */
const isOwnPart = ({ path }: { path?: string }) => path === "builtin";

/** Why a session isn't one with Kinetic's server alone, from what it says at its start. */
export function isolationFaults(init: Init): string[] {
  const { tools = [], mcp_servers = [] } = init;
  const plugins = (init.plugins ?? []).filter((p) => !isOwnPart(p));
  const own = tools.filter((t) => t.startsWith("mcp__kinetic__"));
  const other = tools.filter((t) => !own.includes(t) && !KEPT.includes(t));
  const servers = mcp_servers.map((s) => `${s.name} (${s.status})`);
  return [
    ...(own.length === 0 && !isWaiting(init) ? ["it has none of Kinetic's tools"] : []),
    ...(other.length > 0 ? [`it has other tools: ${other.join(", ")}`] : []),
    ...(servers.join() === "kinetic (connected)" || isWaiting(init)
      ? []
      : [`its servers are: ${servers.join(", ") || "none"}`]),
    ...(plugins.length > 0 ? [`it has plugins: ${plugins.map((p) => p.name).join(", ")}`] : []),
  ];
}

export interface App {
  command: string;
  args: readonly string[];
}

/** Claude Code with nothing of the user's but their sign-in. The request goes to its input. */
export const CLAUDE: App = {
  command: "claude",
  args: [
    ...["--print", "--output-format", "stream-json", "--verbose"],
    ...["--model", MODEL, "--effort", EFFORT],
    // no settings, plugins, hooks or code-running tools of the user's, and no built-in tool at all
    ...["--restricted", "--tools", "", "--disable-slash-commands", "--no-chrome"],
    ...["--strict-mcp-config", "--allowedTools", "mcp__kinetic__*"],
    ...["--permission-mode", "dontAsk", "--permission-prompts", "none"],
    "--no-session-persistence",
    // the folder's name goes into the first message: the tasks share what is cached before it
    "--exclude-dynamic-system-prompt-sections",
  ],
};
export const STAND_IN: App = {
  command: process.execPath,
  args: ["--import", import.meta.resolve("tsx"), join(import.meta.dirname, "stand-in.ts")],
};

/** The app's own variables. An API key isn't passed on: it would be billed instead of the sign-in. */
const appEnv = () => ({
  ...Object.fromEntries(
    ["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "TMPDIR", "USER", "CLAUDE_CODE_OAUTH_TOKEN"]
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]]),
  ),
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  // the server gets only what its setup block names, as from an app that passes on little
  CLAUDE_CODE_MCP_ALLOWLIST_ENV: "1",
  DISABLE_AUTOUPDATER: "1",
  ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  // how long it waits for Kinetic's server before it first asks the model
  MCP_TIMEOUT: "60000",
  // the tools are there from the first turn, so that a run measures them and not a search for them
  ENABLE_TOOL_SEARCH: "false",
});

/** One task in a new folder of its own inside `base`: the project's copy, Kinetic's profile, an
    empty folder to start in, and what the app wrote. */
export async function runTask(
  app: App,
  base: string,
  name: string,
  task: EvalTask,
  budget: number,
  waits = WAITS,
): Promise<Run> {
  // the agent is told where it is: a folder named after the task would give a control away
  const place = mkdtempSync(join(base, "run-"));
  const at = (folder: string) => join(place, folder);
  const projectDir = at("project");
  for (const folder of ["project", "profile", "empty"]) mkdirSync(at(folder));
  if (typeof task.project === "string")
    cpSync(join(REPO, task.project), projectDir, {
      recursive: true,
      filter: (from) => !from.endsWith(".kinetic"),
    });
  else await task.project(projectDir);
  const settings = { version: 2, values: task.settings ?? {} };
  writeFileSync(join(at("profile"), "settings.json"), JSON.stringify(settings));

  const own = {
    KINETIC_USER_DATA: at("profile"),
    KINETIC_DIAGNOSTICS_DIR: at("diagnostics"),
  };
  const block = JSON.parse(
    execFileSync(
      process.execPath,
      [join(REPO, "apps/desktop/bin/kinetic.mjs"), "mcp", projectDir, "--config"],
      { env: { ...process.env, ...own }, stdio: ["ignore", "pipe", "inherit"] },
    ).toString(),
  );
  Object.assign(block.mcpServers.kinetic, { env: { ...block.mcpServers.kinetic.env, ...own } });
  writeFileSync(at("mcp.json"), JSON.stringify(block));

  const child = spawn(
    app.command,
    [...app.args, "--mcp-config", at("mcp.json"), "--max-budget-usd", String(budget)],
    {
      cwd: at("empty"),
      env: { ...appEnv(), ...(app === STAND_IN ? { KINETIC_EVAL_TASK: name } : {}) },
      stdio: ["pipe", "pipe", "inherit"],
      // in a group of its own, so that all it started can be ended with it
      detached: true,
    },
  );
  const kill = () => {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      // nothing of it is left
    }
  };
  let ended: string | undefined;
  const endNow = (why: string) => {
    ended ??= why;
    kill();
  };
  // on SIGINT, and not on SIGTERM, it still says what it cost
  const end = (why: string) => {
    if (ended) return kill();
    ended = why;
    child.kill("SIGINT");
    timers.push(setTimeout(kill, waits.end));
  };
  const onSignal = (signal: NodeJS.Signals) => end(`the runner got ${signal}`);
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, onSignal);
  process.on("exit", kill);

  const lines: string[] = [];
  let init: Init | undefined;
  const UNSAID = "it didn't say at its start what it has";
  const timers = [
    setTimeout(() => {
      if (!init) endNow(UNSAID);
    }, waits.start),
    setTimeout(() => end(`it took more than ${waits.run / 60_000} minutes`), waits.run),
  ];
  let { meanwhile } = task;
  try {
    const closed = new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      // what it left running would keep its output open
      child.on("exit", kill);
      child.on("close", () => resolve());
    });
    child.stdin.on("error", () => {});
    child.stdin.end(task.request);
    const reading = (async () => {
      for await (const line of createInterface({ input: child.stdout })) {
        lines.push(line);
        const so = readTranscript(lines);
        init = so.init;
        const faults = init ? isolationFaults(init) : [];
        if (faults.length > 0) endNow(`it wasn't isolated: ${faults.join("; ")}`);
        if (!init && so.began) endNow(UNSAID);
        const { after, change } = meanwhile ?? {};
        const shows = (c: ToolCall) =>
          c.tool === "find" && !c.refused && after !== undefined && c.answer.includes(after);
        if (change && so.calls.some(shows)) {
          change(projectDir);
          meanwhile = undefined;
        }
      }
    })();
    await Promise.all([closed, reading]);
  } finally {
    for (const timer of timers) clearTimeout(timer);
    kill();
    for (const signal of signals) process.off(signal, onSignal);
    process.off("exit", kill);
    writeFileSync(join(base, `${basename(place)} ${name}.jsonl`), lines.join("\n"));
  }
  const transcript = readTranscript(lines);
  if (!transcript.init) ended ??= UNSAID;
  else if (isWaiting(transcript.init) && transcript.calls.every((c) => KEPT.includes(c.tool)))
    ended ??= "Kinetic's server never got ready";
  return { transcript, projectDir, ...(ended ? { ended } : {}) };
}

/** Why `app` may not run on this system, if so. Windows has no signal that asks a program to end, and
    no group to end what it started: a stopped run could go on, and cost money. */
export const whyNotHere = (app: App, platform = process.platform): string | undefined =>
  platform === "win32" && app !== STAND_IN
    ? "Nothing was started: on Windows a stopped run could go on and cost money. Use macOS or Linux, or --dry."
    : undefined;

/** What the options come to: the app, the limit, and what a task is expected to cost. */
export function planOf(argv: string[]) {
  const { limit, dry, names } = optionsOf(argv);
  const rounds = dry ? [] : savedRounds();
  const measured = (name: string) => expectedUsd(rounds, name);
  return {
    names,
    app: dry ? STAND_IN : CLAUDE,
    limit: limit ?? (dry ? 1 : undefined),
    each: (name: string) => measured(name) ?? (dry ? STAND_IN_USD : GUESS_USD),
    basis: dry
      ? "made up by the stand-in"
      : names.some(measured)
        ? "as in the saved results"
        : "a guess",
    /** Whether the results are kept with the repository. */
    saved: !dry,
  };
}

async function main() {
  const { names, app, limit, each, basis, saved } = planOf(process.argv.slice(2));
  const all = names.reduce((sum, name) => sum + each(name), 0);
  console.log(
    `${names.length} tasks, about $${round(all)} in all, ${basis}. None gets more than $${MAX_TASK_USD}.`,
  );
  if (limit === undefined) {
    console.error(`Nothing was started: give a limit.\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  const no = whyNotHere(app);
  if (no) {
    console.error(no);
    process.exitCode = 2;
    return;
  }
  console.log(`It stops at $${limit}; the last answer before that can go a little past it.`);
  const git = ["describe", "--tags", "--always", "--dirty"];
  const version = execFileSync(app.command, [
    ...(app === STAND_IN ? app.args : []),
    "--version",
  ]).toString();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "kinetic-")));
  const { exitCode } = await runEvals({
    names,
    limit,
    each,
    about: {
      kinetic: execFileSync("git", git, { cwd: REPO }).toString().trim(),
      effort: EFFORT,
      app: {
        name: app === STAND_IN ? "stand-in" : "Claude Code",
        version: version.trim().split(" ")[0] ?? "",
      },
    },
    baseline: BASELINE,
    results: saved ? RESULTS : join(base, "results"),
    say: console.log,
    run: (name, task, budget) => runTask(app, base, name, task, budget),
  });
  console.log(`What each run wrote and left is in ${base}. It can name you: don't share it.`);
  process.exitCode = exitCode;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });

/**
 * The round the next ones are held against, and what a difference means. The rule is the owner's:
 * docs/guide/ax.md, Measured. Started by itself it says whether agent tools changed since the last
 * measured round; the release preview does that.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type EvalTask, REPO } from "./load-task.js";
import type { Score } from "./score.js";

/** What one task may cost, in US dollars: one that goes astray doesn't spend the whole limit. */
export const MAX_TASK_USD = 1;

/** What a saved file says. */
export interface Saved {
  at: string;
  /** Tag, commits since and commit: `git describe`. */
  kinetic: string;
  model: string | undefined;
  effort: string;
  app: { name: string; version: string };
  /** The app's own parts that it lists as plugins: two setups of one version can differ. */
  plugins?: string[];
  limit_usd: number;
  cost_usd: number;
  /** All runs' tokens. Missing in records made before it was added. */
  tokens?: Score["tokens"];
  stopped?: string;
  /** `definition`: see `definitionOf`. `budget_usd`: what the run was given at most. Missing in
      records made before it was kept. */
  scores: (Omit<Score, "faults"> & {
    definition: string;
    budget_usd?: number;
    faults?: string[];
  })[];
}

export const RESULTS = join(import.meta.dirname, "results");
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
/** Three rounds under the same conditions, as they were saved. */
export const BASELINE: readonly Saved[] = read(join(import.meta.dirname, "baseline.json"));

/** The baseline's rounds and every other saved one. */
export const savedRounds = (): Saved[] => [
  ...BASELINE,
  ...(existsSync(RESULTS) ? readdirSync(RESULTS) : [])
    .filter((f) => f.endsWith(".json"))
    .map((f) => read(join(RESULTS, f))),
];

/** The files here that neither make a task nor score it. */
const RUNNER = ["baseline", "known-good", "run", "stand-in"].map((f) => `evals/mcp/${f}.ts`);

/** Stands for what a task is and how it is scored: its file, its project and what the tasks share.
    Two results of a task are comparable only when it is the same. */
export function definitionOf(name: string, task: EvalTask): string {
  const project = typeof task.project === "string" ? [task.project] : [];
  const list = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--"];
  const files = execFileSync("git", [...list, "evals/mcp", ...project], { cwd: REPO })
    .toString()
    .split("\0")
    .filter(
      (f) =>
        f === `evals/mcp/tasks/${name}.ts` ||
        (/^evals\/mcp\/[^/]+\.ts$/.test(f) && !RUNNER.includes(f)) ||
        project.some((folder) => f.startsWith(`${folder}/`)),
    );
  const hash = createHash("sha256");
  for (const file of files.sort()) hash.update(`${file}\0`).update(readFileSync(join(REPO, file)));
  return hash.digest("hex").slice(0, 12);
}

/** This much more text than the baseline's is worth a look. It is no regression. */
const LOOK_INTO = 1.15;

const tokensOf = ({ tokens: t }: Pick<Score, "tokens">) =>
  t.input + t.output + t.cache_read + t.cache_write;
const conditionsOf = (r: Saved) => [
  `${r.model} at ${r.effort} effort`,
  `${r.app.name} ${r.app.version}`,
  `a limit of $${r.limit_usd}`,
];

/** Whether what was left of the round's limit ended a run, and not the task's own cap: then it says
    nothing about the task. */
const cutOff = ({ ended, budget_usd = MAX_TASK_USD }: Saved["scores"][number]) =>
  ended === "error_max_budget_usd" && budget_usd < MAX_TASK_USD;

/** Holds a round against the baseline. A task that failed is judged by the runs of it that follow. */
export function compare(
  round: Saved,
  baseline: readonly Saved[],
): { lines: string[]; regressed: boolean; unsettled: boolean } {
  const lines: string[] = [];
  const changed: string[] = [];
  const unknown: string[] = [];
  let regressed = false;
  let unsettled = false;
  let failed = 0;
  let now = 0;
  let was = 0;
  let same = 0;
  // only tasks where both records counted model turns: an old one lacks them
  const turns = { now: 0, was: 0, same: 0 };
  const tasks = Map.groupBy(round.scores, (s) => s.task);
  for (const [task, runs] of tasks) {
    const at = runs.findIndex((s) => !s.passed);
    if (at >= 0) {
      failed++;
      const repeats = runs.slice(at + 1).filter((s) => !cutOff(s));
      const again = repeats.filter((s) => !s.passed).length;
      if (again > 0) {
        regressed = true;
        lines.push(`REGRESSION  ${task}: it failed, and again in ${again} of ${repeats.length}.`);
      } else if (repeats.length < 2) {
        unsettled = true;
        const why = runs.some(cutOff) ? ": the round's limit cut a run off" : "";
        lines.push(
          `Not settled  ${task}: it failed and wasn't repeated twice${why}. Run it again.`,
        );
      } else lines.push(`${task} failed once and passed both repeats: no regression.`);
    }
    const [first] = runs;
    const known = baseline.flatMap((r) => r.scores.filter((s) => s.task === task));
    const like = known.filter((s) => s.definition === first?.definition);
    if (known.length === 0) unknown.push(task);
    else if (like.length === 0) changed.push(task);
    else if (first) {
      same++;
      now += tokensOf(first);
      was += like.reduce((sum, s) => sum + tokensOf(s), 0) / like.length;
      const counted = like.flatMap((s) => s.model_turns ?? []);
      if (first.model_turns !== undefined && counted.length > 0) {
        turns.same++;
        turns.now += first.model_turns;
        turns.was += counted.reduce((a, b) => a + b) / counted.length;
      }
    }
  }
  if (failed === 0) lines.push(`No task failed, of the ${tasks.size} that ran.`);
  if (same > 0) {
    const percent = Math.round((now / was - 1) * 1000) / 10;
    const figures = `${now} tokens, the baseline ${Math.round(was)} for the same ${same} tasks (${percent > 0 ? "+" : ""}${percent}%)`;
    lines.push(
      now > was * LOOK_INTO
        ? `Look into it: ${figures}. That is no regression by itself: more text can be worth it when it is more useful or clearer, or more gets done.`
        : `${figures}.`,
    );
  }
  if (turns.same > 0)
    lines.push(
      `${turns.now} model turns, the baseline ${Math.round(turns.was)} for the same ${turns.same} tasks.`,
    );
  if (changed.length > 0)
    lines.push(
      `New baseline needed for ${changed.join(", ")}: the task, its project or the scorer changed.`,
    );
  if (unknown.length > 0) lines.push(`Not in the baseline: ${unknown.join(", ")}.`);
  const [first] = baseline;
  const before = first ? conditionsOf(first) : [];
  const differ = conditionsOf(round).flatMap((is, i) =>
    is === before[i] ? [] : `${is}, the baseline ${before[i]}`,
  );
  if (differ.length > 0)
    lines.push(
      `Conditions differ: ${differ.join("; ")}. When that needs a new baseline: docs/guide/ax.md, Measured.`,
    );
  return { lines, regressed, unsettled };
}

// shortcut: not every file an answer comes from (the engine's words for components, the drawing of
// frames); add one here when a change to it did matter to agents
const AGENT_TOOLS = ["apps/desktop/src/main/mcp", "packages/project/src/operations"];
const toolsChangedSince = (version: string) =>
  execFileSync("git", ["diff", "--name-only", version, "--", ...AGENT_TOOLS], {
    cwd: REPO,
    stdio: ["ignore", "pipe", "ignore"],
  }).toString();

/** What to say before a release when agent tools changed since the last whole round, if they did. */
export function unmeasured(
  rounds: readonly Saved[],
  changedSince = toolsChangedSince,
): string | undefined {
  const tasks = BASELINE[0]?.scores.map((s) => s.task) ?? [];
  const last = rounds
    .filter((r) => !r.stopped && tasks.every((task) => r.scores.some((s) => s.task === task)))
    .sort((a, b) => a.at.localeCompare(b.at))
    .at(-1);
  const version = last?.kinetic.replace(/-dirty$/, "") ?? "";
  const todo = "Run the agent evals before this release: `docs/guide/ax.md`, Measured.";
  try {
    if (changedSince(version).trim() === "") return undefined;
  } catch {
    return `Git can't tell whether agent tools changed since the last measured round (${version}). ${todo}`;
  }
  return `**Agent tools changed since the last measured round** (${version}). ${todo}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const line = unmeasured(savedRounds());
  if (line) console.log(line);
}

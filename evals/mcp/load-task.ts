/**
 * The eval tasks of the agent tools: what an unfamiliar agent is asked, and how a program tells
 * whether it worked. Each is the default export of `evals/mcp/tasks/<name>.ts`
 * (`export default { … } satisfies EvalTask`), and a tool names its own in `evals`. Loading one
 * runs no model.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface EvalTask {
  /** The project it starts from: a folder with a project.json, from the repository's root, or a
      function that writes one into the empty folder it is given. */
  project: string | ((dir: string) => void | Promise<void>);
  /** What the user asks, in their words. */
  request: string;
  /** Why the result is wrong, one reason per fault; none when it is right. */
  check(result: EvalResult): string[] | Promise<string[]>;
  /** The user's own Kinetic settings while it runs, by id. */
  settings?: Record<string, unknown>;
  /** What the user changes in the project themselves, right after a `find` first showed the agent
      the words `after`. */
  meanwhile?: { after: string; change(projectDir: string): void };
  /** Never tune a tool or its texts against this one: the runner leaves it out unless asked for, and
      then says only whether it passed. */
  heldOut?: true;
  /** The agent has to write files in the project itself. No tool of Kinetic's does that and the
      runner gives none, so it never runs this one: nobody could pass it, and it would cost money. */
  writesFiles?: true;
}

/** One call of a tool, as the agent made it. */
export interface ToolCall {
  tool: string;
  input: Record<string, unknown>;
  /** The text it got back. */
  answer: string;
  refused: boolean;
}

/** Whether it is an edit that changed the project. */
export const isApplied = (call: ToolCall): boolean =>
  call.tool === "edit" && !call.refused && call.input.dry_run !== true;

/** What is there once the agent is done. */
export interface EvalResult {
  /** The agent's copy of the project. */
  projectDir: string;
  /** The agent's last message. */
  answer: string;
  /** Its calls in order; left out where only the project and the answer count. */
  calls?: readonly ToolCall[];
}

export const REPO = resolve(import.meta.dirname, "../..");
const TASKS = join(import.meta.dirname, "tasks");

/** Every task's name. */
export const evalTaskNames = (): string[] =>
  readdirSync(TASKS)
    .map((f) => f.replace(/\.ts$/, ""))
    .sort();

/** The task `name` in `dir`. Throws with what to change when it is missing or incomplete. */
export async function loadEvalTask(name: string, dir = TASKS): Promise<EvalTask> {
  const file = join(dir, `${name}.ts`);
  const fail = (why: string) => new Error(`Eval task "${name}" (${file}): ${why}`);
  if (!existsSync(file))
    throw fail("there is no such file: write it, or correct the name in evals");
  const { default: task } = (await import(pathToFileURL(file).href)) as {
    default?: Partial<EvalTask>;
  };
  if (typeof task !== "object" || task === null)
    throw fail("it has no default export: export a project, a request and a check");
  const { project, request, check } = task;
  const there =
    typeof project === "function" ||
    (typeof project === "string" && existsSync(join(REPO, project, "project.json")));
  if (!there)
    throw fail(
      `project "${project}" is not a project folder: give one with a project.json, from the repository's root, or a function that writes one`,
    );
  if (typeof request !== "string" || request.trim() === "")
    throw fail("request is empty: say what the user asks");
  if (typeof check !== "function")
    throw fail("check is missing: give a function that says why a result is wrong");
  return task as EvalTask;
}

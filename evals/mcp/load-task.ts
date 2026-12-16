/**
 * The eval tasks of the agent tools: what an unfamiliar agent is asked, and how a program tells
 * whether it worked. Each is the default export of `evals/mcp/tasks/<name>.ts`
 * (`export default { … } satisfies EvalTask`), and a tool names its own in `evals`. Loading one
 * runs no model.
 */
import { existsSync } from "node:fs";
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
}

/** What is there once the agent is done. */
export interface EvalResult {
  /** The agent's copy of the project. */
  projectDir: string;
  /** The agent's last message. */
  answer: string;
}

const REPO = resolve(import.meta.dirname, "../..");

/** The task `name` in `dir`. Throws with what to change when it is missing or incomplete. */
export async function loadEvalTask(
  name: string,
  dir = join(import.meta.dirname, "tasks"),
): Promise<EvalTask> {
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

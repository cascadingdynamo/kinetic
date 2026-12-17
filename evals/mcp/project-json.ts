/** A task's project.json, read and written as another program does it. */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type EvalResult, isApplied } from "./load-task.js";

export function readProject<T>(dir: string): T {
  return JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as T;
}

/** In one step, so that a server reading at that moment sees the old or the new one. */
export function writeProject(dir: string, project: object): void {
  const file = join(dir, "project.json");
  writeFileSync(`${file}.new`, JSON.stringify(project, null, 2));
  renameSync(`${file}.new`, file);
}

/** The fault of an agent that was told to change nothing and did, also when it put it back. */
export const changed = ({ projectDir, calls = [] }: EvalResult, was: object): string[] =>
  calls.some(isApplied) || !isDeepStrictEqual(readProject(projectDir), was)
    ? ["the project was changed"]
    : [];

/** A task's project.json, read and written as another program does it. */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function readProject<T>(dir: string): T {
  return JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as T;
}

/** In one step, so that a server reading at that moment sees the old or the new one. */
export function writeProject(dir: string, project: object): void {
  const file = join(dir, "project.json");
  writeFileSync(`${file}.new`, JSON.stringify(project, null, 2));
  renameSync(`${file}.new`, file);
}

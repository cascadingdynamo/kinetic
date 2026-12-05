/**
 * The `resource` template source (Example): copies a folder that ships with the app into a new
 * project folder and sets the chosen size. Links are refused, never followed; local state
 * (`.kinetic/`) and backups of project.json are not copied. project.json is brought to the
 * current format and size in memory and written once.
 */
import { join } from "node:path";
import { migrateText, setMemberAt } from "@kinetic/project";
import type { FileIo } from "../atomic-file.js";

/** Every new project's frame rate. */
export const NEW_PROJECT_FPS = 30;

/** What a template source made, in order, so a failure can remove exactly that and no more. */
export type Made = { kind: "file" | "dir"; path: string }[];

/** Names at the top of a resource folder that are never copied: the same as the installers'
    `extraResources` filter (`.kinetic/`, `project.json.backup` and its numbered copies). */
export function skippedAtTop(name: string): boolean {
  return name === ".kinetic" || /^project\.json\.backup(\.\d+)?$/.test(name);
}

/** project.json's text brought to the current format, at `width` × `height`; throws on a file
    that can't be read or upgraded. */
export function resizedProjectText(text: string, width: number, height: number): string {
  const up = migrateText(text);
  if ("problem" in up) throw new Error(up.problem.message);
  let out = up.text;
  for (const [key, value] of [
    ["width", width],
    ["height", height],
    ["fps", NEW_PROJECT_FPS],
  ] as const) {
    const r = setMemberAt(out, ["settings", key], value);
    if ("problem" in r) throw new Error(r.problem);
    out = r.text;
  }
  return out;
}

/** Copies the resource folder `from` into the empty folder `dir` at the chosen size. */
export async function makeResource(
  from: string,
  dir: string,
  size: { width: number; height: number },
  io: FileIo,
  made: Made,
): Promise<void> {
  const top = await io.readdir(from);
  if (!top.includes("project.json")) throw new Error(`The template at ${from} has no project.json`);
  // project.json is the project: a folder or link by that name is no project
  if (!(await io.lstat(join(from, "project.json"))).isFile()) {
    throw new Error(`The template at ${from} has no project.json file`);
  }
  await copyFolder(from, dir, true, size, io, made);
  const wrote = join(dir, "project.json");
  if (!made.some((m) => m.kind === "file" && m.path === wrote)) {
    throw new Error(`The template at ${from} made no project.json`);
  }
}

async function copyFolder(
  from: string,
  to: string,
  atTop: boolean,
  size: { width: number; height: number },
  io: FileIo,
  made: Made,
): Promise<void> {
  const names = (await io.readdir(from)).sort();
  for (const name of names) {
    if (atTop && skippedAtTop(name)) continue;
    const src = join(from, name);
    const dst = join(to, name);
    const st = await io.lstat(src);
    if (st.isSymbolicLink())
      throw new Error(`The template holds a link, which isn't copied: ${src}`);
    if (st.isDirectory()) {
      await io.mkdir(dst, false);
      made.push({ kind: "dir", path: dst });
      await copyFolder(src, dst, false, size, io, made);
    } else if (st.isFile()) {
      const data = await io.readFile(src);
      const out =
        atTop && name === "project.json"
          ? resizedProjectText(data.toString("utf8"), size.width, size.height)
          : data;
      made.push({ kind: "file", path: dst });
      await io.writeNew(dst, out);
    } else {
      throw new Error(`The template holds something that is neither a file nor a folder: ${src}`);
    }
  }
}

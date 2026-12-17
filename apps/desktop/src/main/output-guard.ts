/**
 * Keeps a picture or a video from replacing a file the project is made of (#446), by whatever name
 * it is given: another spelling, a link to it or a hard link. An asset outside the project, which
 * the project can't use, is known by its name only. Asked before anything is drawn, and again right
 * before the output is written.
 */
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseProjectText } from "@kinetic/project";
import { CODE_FOLDER } from "../shared/code-files.js";
import { LOCAL_DIR } from "./local-folder.js";
import { assetEntries, type LoadedProject } from "./project-folder.js";
import { readlinkOnce, wayOut } from "./way-out.js";

const PROJECT_FILE = /^project\.json(\.backup(\.\d+)?)?$/i;
/** Never a picture or a video: a component may import one from anywhere in the project. */
const CODE = /\.([cm]?[jt]sx?|json)$/i;

type Project = Pick<LoadedProject, "dir" | "json">;

interface Place {
  dev: bigint;
  ino: bigint;
  real: string;
}
/** What is at `path`, links followed; null when nothing is. */
async function placeOf(path: string): Promise<Place | null> {
  const found = await stat(path, { bigint: true }).catch(() => null);
  if (!found) return null;
  const real = await realpath(path).catch(() => resolve(path));
  return { dev: found.dev, ino: found.ino, real };
}
/** By id, which also knows a hard link. Some drives on Windows give no id (0) or change it, so by
    real path too: there it has the disk's own spelling. */
const same = (a: Place, b: Place | null) =>
  b !== null && ((a.ino !== 0n && a.dev === b.dev && a.ino === b.ino) || a.real === b.real);

/** Whether `folder`, or a folder it is in, is the one at `outer`. */
async function within(folder: string, outer: string): Promise<boolean> {
  const wanted = await placeOf(outer);
  if (!wanted) return false;
  for (let at = folder; ; at = dirname(at)) {
    if (same(wanted, await placeOf(at))) return true;
    if (at === dirname(at)) return false;
  }
}

/** One spelling for names a disk may hold to be one: without case, accents in one form. */
const folded = (name: string) => name.normalize("NFC").toLowerCase();

/** Where the project's assets are, or belong when they are missing. */
async function assetPaths({ dir, json }: Project): Promise<string[]> {
  // as it is now too: an asset may have been added since `json` was read
  const text = await readFile(join(dir, "project.json"), "utf8").catch(() => "");
  const now = parseProjectText(text);
  return [...assetEntries(json), ...assetEntries("json" in now ? now.json : null)].map((a) =>
    resolve(dir, a.path),
  );
}

/** Tells where a file of the project's leaves it, if it does (`wayOut`). The project can't use such a
    file (`loadProjectFolder`), so it is known only by that name and never looked at. */
async function leaving({ dir }: Project): Promise<(path: string) => Promise<string | null>> {
  const also = resolve(dir);
  const root = await realpath(dir).catch(() => also);
  const readlink = readlinkOnce();
  return (path) => wayOut(root, path, { also, readlink });
}

/** The files in a folder and its folders; a link isn't gone into, it may lead round in a circle. */
async function filesIn(folder: string): Promise<string[]> {
  const files: string[] = [];
  const folders = [folder];
  for (const at of folders)
    for (const f of await readdir(at, { withFileTypes: true }).catch(() => []))
      (f.isDirectory() ? folders : files).push(join(at, f.name));
  return files;
}

/** The files of the project that are there under a fixed name, and its assets. */
async function ownFiles(project: Project): Promise<string[]> {
  const { dir } = project;
  const top = await readdir(dir).catch(() => []);
  const folders = [CODE_FOLDER, "techniques", LOCAL_DIR].map((f) => filesIn(join(dir, f)));
  return [
    ...["project.json", ...top.filter((name) => PROJECT_FILE.test(name))].map((f) => join(dir, f)),
    ...(await assetPaths(project)),
    ...(await Promise.all(folders)).flat(),
  ];
}

/** Why an output may not be written to `file`, as the message for the user; null when it may. */
export async function whyNotWrite(file: string, project: Project): Promise<string | null> {
  const no = (why: string) => `cannot write ${file}: ${why}. Choose another name for the output.`;
  const there = await placeOf(file);
  const folder = there ? dirname(there.real) : (await placeOf(dirname(file)))?.real;
  // without its folder it can't be written anyway
  if (folder === undefined) return null;
  if (await within(folder, join(project.dir, LOCAL_DIR)))
    return no(`Kinetic keeps its own files in the project's ${LOCAL_DIR} folder`);
  const leaves = await leaving(project);
  if (!there) {
    if ((await lstat(file).catch(() => null))?.isSymbolicLink())
      return no("it is a link to a file that isn't there");
    // a missing file has no id, so by path: it would silently become the asset
    const names = [resolve(file), join(folder, basename(file))].map(folded);
    for (const path of await assetPaths(project)) {
      const out = await leaves(path);
      const real = out === null ? (await placeOf(dirname(path)))?.real : dirname(out);
      if (real && names.includes(folded(join(real, basename(out ?? path)))))
        return no("the project has an asset of that name, whose file is missing");
    }
    return null;
  }
  const own = no("the project needs the file that is there");
  if (CODE.test(basename(there.real)) && (await within(folder, project.dir))) return own;
  // by where it is too, as given and in fact: a link may lead out of them, or a folder in them
  // not be readable
  for (const name of [CODE_FOLDER, "techniques"])
    for (const at of [dirname(resolve(file)), folder])
      if (await within(at, join(project.dir, name))) return own;
  const names = [resolve(file), there.real].map(folded);
  for (const path of await ownFiles(project)) {
    const out = await leaves(path);
    if (out === null ? same(there, await placeOf(path)) : names.includes(folded(out))) return own;
  }
  return null;
}

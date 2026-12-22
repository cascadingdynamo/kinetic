/**
 * Keeps a picture or a video from replacing a file the project is made of (#446), by whatever name
 * it is given: another spelling, a link to it or a hard link. An asset outside the project, which
 * the project can't use, is known by its name only. Asked before anything is drawn, and again right
 * before the output is written.
 */
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileNamed, type Sentence, say } from "@kinetic/engine";
import { parseProjectText } from "@kinetic/project";
import { CODE_FOLDER } from "../shared/code-files.js";
import { isInside } from "./library.js";
import { LOCAL_DIR } from "./local-folder.js";
import { assetEntries, type LoadedProject } from "./project-folder.js";
import {
  AsarPathError,
  LinkReadError,
  readlinkOnce,
  refuseAsarFile,
  traceLinks,
  wayOut,
} from "./way-out.js";

const PROJECT_FILE = /^project\.json(\.backup(\.\d+)?)?$/i;
/** Never a picture or a video: a component may import one from anywhere in the project. */
const CODE = /\.([cm]?[jt]sx?|json)$/i;

type Project = Pick<LoadedProject, "dir" | "json">;

/** Only a confirmed absence can leave a name free. A failed check stops this output. */
class Unverified extends Error {
  constructor(readonly why: Sentence) {
    super(why);
  }
}
function unavailable(): never {
  throw new Unverified(say`Kinetic cannot check whether the project needs this file`);
}
export function isAbsent(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}
function absent(error: unknown): null {
  return isAbsent(error) ? null : unavailable();
}
/** A file of the project that Kinetic can't use because of its name: nothing looks at it. */
function unusable(error: unknown): "asar" {
  if (error instanceof AsarPathError) return "asar";
  throw error;
}

interface Place {
  dev: bigint;
  ino: bigint;
  real: string;
}
/** What is at `path`, links followed; null when nothing is. */
async function placeOf(path: string): Promise<Place | null> {
  const found = await stat(path, { bigint: true }).catch(absent);
  if (!found) return null;
  const real = await realpath(path).catch(unavailable);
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
  const text = await readFile(join(dir, "project.json"), "utf8").catch(absent);
  const now = text === null ? { json: null } : parseProjectText(text);
  if ("problem" in now) return unavailable();
  return [...assetEntries(json), ...assetEntries(now.json)].map((a) => resolve(dir, a.path));
}

/** The files in a folder and its folders; a link isn't gone into, it may lead round in a circle. */
async function filesIn(folder: string): Promise<string[]> {
  const files: string[] = [];
  const folders = [folder];
  for (const at of folders)
    for (const f of (await readdir(at, { withFileTypes: true }).catch(absent)) ?? [])
      (f.isDirectory() ? folders : files).push(join(at, f.name));
  return files;
}

/** The files of the project that are there under a fixed name, and its assets. */
async function ownFiles(project: Project): Promise<string[]> {
  const { dir } = project;
  const top = await readdir(dir).catch(unavailable);
  const [assets, ...folders] = await Promise.all([
    assetPaths(project),
    ...[CODE_FOLDER, "techniques", LOCAL_DIR].map((f) => filesIn(join(dir, f))),
  ]);
  return [
    ...["project.json", ...top.filter((name) => PROJECT_FILE.test(name))].map((f) => join(dir, f)),
    ...assets,
    ...folders.flat(),
  ];
}

export const CHECK_OUTPUT_FOLDERS = say`Check the project and output folders, then try again.`;

/** For a `catch`: the message for an output to `file` through an archive. */
const asarOutput =
  (file: string) =>
  (error: unknown): Sentence => {
    if (!(error instanceof AsarPathError)) throw error;
    return say`cannot write ${fileNamed(file)}: ${error.why}`;
  };

/** `whyNotWrite` for a name ending in .asar only: asked before anything looks at `file`'s folder. */
export async function whyNotThrough(file: string, dir: string): Promise<Sentence | null> {
  const also = resolve(dir);
  const target = resolve(file);
  const root = await realpath(also).catch(() => also);
  try {
    await wayOut(root, target, { also });
    refuseAsarFile(target);
    return null;
  } catch (error) {
    return asarOutput(file)(error);
  }
}

/** Why an output may not be written to a file. `used`: the project needs the file of that name, so
    another name will do. `retry`: a check failed, so any name may be refused. */
interface OutputProblem {
  why: Sentence;
  used: boolean;
  retry: boolean;
}

/** Why an output may not be written to `file`, as the message for the user; null when it may. */
export const whyNotWrite = async (file: string, project: Project): Promise<Sentence | null> =>
  (await outputRefusal(file, project))?.why ?? null;

/** `outputProblem` with `whyNotWrite`'s message as its `why`. */
export async function outputRefusal(file: string, project: Project): Promise<OutputProblem | null> {
  let problem: Awaited<ReturnType<typeof outputProblem>>;
  try {
    problem = await outputProblem(file, project);
  } catch (error) {
    return { why: asarOutput(file)(error), used: false, retry: false };
  }
  if (!problem) return null;
  const other = problem.used
    ? say`Choose another name for the output.`
    : say`Choose another name or folder for the output.`;
  const fix = problem.retry ? CHECK_OUTPUT_FOLDERS : other;
  return { ...problem, why: say`cannot write ${fileNamed(file)}: ${problem.why}. ${fix}` };
}

/** Keep the reason free of paths. A failed check needs a retry with the same name. Throws
    `AsarPathError` for a file, or a project.json, that goes through an archive. */
export async function outputProblem(file: string, project: Project): Promise<OutputProblem | null> {
  try {
    const why = await outputConflict(file, project);
    return why === null ? null : { why, used: why === OWN || why === MISSING, retry: false };
  } catch (error) {
    let why: Sentence;
    if (error instanceof LinkReadError) why = say`Kinetic cannot check a project link`;
    else if (error instanceof Unverified) why = error.why;
    else throw error;
    return { why, used: false, retry: true };
  }
}

const OWN = say`the project needs the file that is there`;
const MISSING = say`the project has an asset of that name, whose file is missing`;

async function outputConflict(file: string, project: Project): Promise<Sentence | null> {
  const also = resolve(project.dir);
  const root = await realpath(also).catch(() => null);
  if (!root) throw new Unverified(say`Kinetic cannot check the project folder`);
  const links = { also, readlink: readlinkOnce() };
  const outside = (path: string) => wayOut(root, resolve(path), links);
  const target = resolve(file);
  if ((isInside(also, target) || isInside(root, target)) && (await outside(target)) !== null)
    return say`a link leads outside the project folder`;
  refuseAsarFile(target);
  if ((await outside(join(also, "project.json"))) !== null)
    throw new Unverified(
      say`Kinetic cannot check the project's assets because project.json links outside the folder`,
    );
  const there = await placeOf(file);
  const folder = there ? dirname(there.real) : (await placeOf(dirname(file)))?.real;
  // without its folder it can't be written anyway
  if (folder === undefined) return null;
  const local = join(also, LOCAL_DIR);
  const beyond = await outside(local);
  const names = [target, there?.real ?? join(folder, basename(file))].map(folded);
  if (
    beyond === null
      ? await within(folder, local)
      : names.some((name) => isInside(folded(beyond), name))
  )
    return say`Kinetic keeps its own files in the project's ${LOCAL_DIR} folder`;
  if (!there) {
    if ((await lstat(file).catch(absent))?.isSymbolicLink())
      return say`it is a link to a file that isn't there`;
    // a missing file has no id, so by path: it would silently become the asset
    for (const path of await assetPaths(project)) {
      const asset = await traceLinks(root, path, links).catch(unusable);
      if (asset === "asar") continue; // no output goes there either
      const at = asset.outside ? undefined : (await placeOf(dirname(asset.path)))?.real;
      if (names.includes(folded(at ? join(at, basename(asset.path)) : asset.path))) return MISSING;
    }
    return null;
  }
  // A link that leads out could name the same file another way. Never overwrite on a guess.
  const uncertain = say`a project link prevents checking whether this file is safe to replace`;
  if (beyond !== null) return uncertain;
  if (CODE.test(basename(there.real)) && (await within(folder, project.dir))) return OWN;
  // by where it is too, as given and in fact: a link may lead out of them, or a folder in them
  // not be readable
  for (const name of [CODE_FOLDER, "techniques"]) {
    const source = join(also, name);
    if ((await outside(source)) !== null) return uncertain;
    for (const at of [dirname(target), folder]) if (await within(at, source)) return OWN;
  }
  for (const path of await ownFiles(project)) {
    const leads = isInside(also, path) ? await outside(path).catch(unusable) : "asar";
    if (leads === "asar") {
      // The project cannot use it, by its name alone. Keep protecting the name.
      if (names.includes(folded(path))) return OWN;
    } else if (leads !== null) return uncertain;
    else if (same(there, await placeOf(path))) return OWN;
  }
  return null;
}

/**
 * The technique folder format (#350) remains provisional after the trial (#415). It may change
 * or go away, so all of it is in this file and nothing else may be built on it. A
 * technique is a folder in the project's `techniques` folder with a SKILL.md, laid out as Agent
 * Skills are (agentskills.io): a head with `name` and `description`, then text.
 *
 * They are other people's files. Only plain files are read, as text, and up to a size: no link is
 * followed, wherever it leads, and nothing is run.
 */
import { constants, type Dirent } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { type Sentence, say } from "@kinetic/engine";
import { isAsarName } from "../shared/asar-name.js";

const FOLDER = "techniques";
const MAIN = "SKILL.md" as const;
export const MAX_FILE_BYTES = 200_000;
export const MAX_TECHNIQUES = 50;
/** Files listed for one technique, how deep in it, and how long their path may be. */
export const MAX_FILES = 40;
const MAX_DEPTH = 3;
const MAX_PATH = 100;
/** What the list of one technique's files takes as JSON, at most: it comes with the first page. */
const MAX_LIST = 3000;
/** A name with one of these could pass for a line of Kinetic's own. */
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const ODD_NAME = say`has a line break or a control character in its name`;
const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, " ");

export interface Technique {
  /** Its folder's name: what it is asked for by. */
  folder: string;
  title: string;
  summary: string;
  /** Its files beside SKILL.md. */
  files: { file: string; bytes: number }[];
  /** It holds more than is listed. */
  more?: true;
}

/** `left`: the techniques beyond `MAX_TECHNIQUES`. */
export interface Techniques {
  found: Technique[];
  skipped: { folder: string; why: Sentence }[];
  left: number;
}

type Text = { text: string } | { why: Sentence };

/** The plain file at `path`, a real path (no link in it), as text. */
export async function readText(path: string): Promise<Text> {
  // not through a link that took the file's place, and without waiting on a pipe (neither flag is
  // there on Windows)
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(path, flags).catch(() => null);
  if (!handle) return { why: say`can't be opened` };
  try {
    const own = await handle.stat({ bigint: true });
    if (!own.isFile()) return { why: say`is not a plain file` };
    // a folder on the way may have become a link since it was listed, and a folder again by now.
    // shortcut: a program that keeps swapping the two at the right moments still gets by, rarely
    // (it could copy the outside file in as well); the system's own check, open() without any link
    // on the way, isn't there on Windows
    const there = await lstat(path, { bigint: true });
    if ((await realpath(path)) !== path || there.dev !== own.dev || there.ino !== own.ino)
      return { why: say`changed while it was opened` };
    const size = Number(own.size);
    if (size > MAX_FILE_BYTES)
      return { why: say`is too large: ${size} bytes, at most ${MAX_FILE_BYTES}` };
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await handle.readFile());
    return text.includes("\0") ? { why: say`is not text` } : { text };
  } catch (e) {
    return { why: e instanceof TypeError ? say`is not text` : say`can't be read` };
  } finally {
    await handle.close();
  }
}

const byName = (a: Dirent, b: Dirent) => (a.name < b.name ? -1 : 1);
const entriesOf = async (dir: string) =>
  (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort(byName);

/** The plain files under `dir`; links and whatever else is there are left out. */
async function filesOf(dir: string): Promise<Pick<Technique, "files" | "more">> {
  const files: Technique["files"] = [];
  let more = false;
  let listed = 0;
  let full = false;
  const walk = async (at: string, depth: number) => {
    for (const entry of await entriesOf(join(dir, at))) {
      if (full) return;
      const file = at === "" ? entry.name : `${at}/${entry.name}`;
      if (isAsarName(entry.name)) more = true;
      else if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(file, depth + 1);
        else more = true;
      } else if (entry.isFile() && file !== MAIN) {
        full = files.length === MAX_FILES;
        if (full || file.length > MAX_PATH || CONTROL.test(file)) {
          more = true;
          continue;
        }
        const { size: bytes } = await lstat(join(dir, file)).catch(() => ({ size: 0 }));
        listed += JSON.stringify({ file, bytes }).length + 1;
        full = listed > MAX_LIST;
        if (full) more = true;
        else files.push({ file, bytes });
      }
    }
  };
  await walk("", 1);
  return { files, ...(more ? { more } : {}) };
}

/** SKILL.md's head and text. shortcut: reads `name` and `description` only, each as one value on one
    or more lines, not all of YAML; take a YAML parser if the format stays and needs more. */
function parse(text: string): { title: string; summary: string; body: string } | null {
  const [whole, head = ""] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text) ?? [];
  if (whole === undefined) return null;
  const field = (name: string) => {
    const value =
      new RegExp(`^${name}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, "m").exec(head)?.[1] ?? "";
    return value
      .replace(/^[>|][+-]?\s/, "")
      .replace(/[\s\p{Cc}]+/gu, " ")
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
  };
  const [title, summary] = [field("name"), field("description")];
  if (title === "" || summary === "") return null;
  return { title, summary, body: text.slice(whole.length).replace(/^(\r?\n)+/, "") };
}

/** The folders in `techniques`, or why it isn't gone into. */
async function foldersOf(project: string): Promise<Dirent[] | Sentence> {
  const kind = await lstat(join(project, FOLDER)).catch(() => null);
  if (kind === null) return [];
  if (kind.isSymbolicLink()) return say`is a link: links aren't followed`;
  if (!kind.isDirectory()) return say`is not a folder`;
  return (await entriesOf(join(project, FOLDER))).filter(
    (e) => e.isDirectory() || e.isSymbolicLink(),
  );
}

async function readOne(
  project: string,
  entry: Dirent,
): Promise<{ why: Sentence } | (Omit<Technique, "folder"> & { body: string })> {
  if (CONTROL.test(entry.name)) return { why: ODD_NAME };
  if (isAsarName(entry.name))
    return { why: say`has a name ending in ".asar", which Kinetic can't use: rename it` };
  if (entry.isSymbolicLink()) return { why: say`is a link: links aren't followed` };
  const dir = join(project, FOLDER, entry.name);
  const main = (await entriesOf(dir)).find((e) => e.name === MAIN);
  if (!main) return { why: say`has no ${MAIN}` };
  if (!main.isFile()) return { why: say`${MAIN} is not a plain file` };
  const read = await readText(join(dir, MAIN));
  if ("why" in read) return { why: say`${MAIN} ${read.why}` };
  const parsed = parse(read.text);
  if (!parsed)
    return { why: say`${MAIN} must start with a name and a description between two "---"` };
  return { ...parsed, ...(await filesOf(dir)) };
}

/** The techniques of the project in `project` (its real path), and which folders aren't one. */
export async function techniquesOf(project: string): Promise<Techniques> {
  const folders = await foldersOf(project);
  if (typeof folders === "string")
    return { found: [], skipped: [{ folder: FOLDER, why: folders }], left: 0 };
  const out: Techniques = {
    found: [],
    skipped: [],
    left: Math.max(0, folders.length - MAX_TECHNIQUES),
  };
  for (const entry of folders.slice(0, MAX_TECHNIQUES)) {
    const one = await readOne(project, entry);
    if ("why" in one) out.skipped.push({ folder: oneLine(entry.name), why: one.why });
    else {
      const { body: _, ...rest } = one;
      out.found.push({ folder: entry.name, ...rest });
    }
  }
  return out;
}

/** One file of the technique in `folder`, or SKILL.md's text without its head; else why not. Both
    names must be ones that `techniquesOf` gives: no path is built from anything else. */
export async function techniqueFile(project: string, folder: string, file?: string): Promise<Text> {
  const folders = await foldersOf(project);
  const entry = typeof folders === "string" ? undefined : folders.find((e) => e.name === folder);
  if (!entry) return { why: say`there is no technique with that name` };
  const one = await readOne(project, entry);
  if ("why" in one) return one;
  if (file === undefined) return { text: one.body };
  if (!one.files.some((f) => f.file === file))
    return { why: say`there is no file with that name in the technique's list` };
  return readText(join(project, FOLDER, folder, file));
}

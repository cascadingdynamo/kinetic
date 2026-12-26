/** Where a path leaves the project folder, told without a look at anything outside it: on Windows a
    look at a network path can send the user's login to that computer. */
import { statSync } from "node:fs";
import { readlink } from "node:fs/promises";
import path from "node:path";
import { quoted, type Sentence, say } from "@kinetic/engine";
import { asarRefusal, isAsarName } from "../shared/asar-name.js";
import { isInside } from "./library.js";

type Readlink = (p: string) => Promise<string>;
interface LinkOptions {
  path?: typeof path.posix;
  readlink?: Readlink;
  also?: string;
}

const codeOf = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code;
/** The disk says that nothing is at a path. Any other error leaves open what is there. */
export const isAbsent = (e: unknown) => codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR";
/** The system refused read access to an asset, at load time or later. */
export const readDenied = (code: string | undefined) => code === "EACCES" || code === "EPERM";

/** The disk didn't say whether `item` is a link, or where it leads. Keep the errno on the cause so
    a busy check isn't mistaken for a busy unlink and retried as one. */
export class LinkReadError extends Error {
  readonly why: Sentence;
  constructor(
    readonly item: string,
    cause: unknown,
  ) {
    const tooLong = codeOf(cause) === "ENAMETOOLONG" ? say`: its path is too long` : "";
    const why = say`Kinetic can't check where ${quoted(item)} leads${tooLong}`;
    super(why, { cause });
    this.name = "LinkReadError";
    this.why = why;
  }
}

/** A path goes through `item`, which Electron would open as an archive (`isAsarName`). */
export class AsarPathError extends Error {
  readonly why: Sentence;
  constructor(readonly item: string) {
    const why = asarRefusal(item);
    super(why);
    this.name = "AsarPathError";
    this.why = why;
  }
}

/** Whether something other than a folder is at `path`, as the disk has it. */
function isFileOnDisk(path: string): boolean {
  const before = process.noAsar;
  process.noAsar = true; // or Electron calls an archive a folder
  try {
    return !statSync(path).isDirectory();
  } catch {
    return false; // nothing there: whoever uses the path says so
  } finally {
    process.noAsar = before;
  }
}

/** Refuses a path the user gave (a project's folder, an output) that goes through an archive.
    Electron reads a real folder named so as a folder, so a project in one works. */
export function refuseAsarFile(given: string): void {
  for (let at = path.resolve(given); at !== path.dirname(at); at = path.dirname(at))
    if (isAsarName(path.basename(at)) && isFileOnDisk(at)) throw new AsarPathError(at);
}

/** Whether `text`, read from `link`, is the name the disk follows. Bytes that aren't UTF-8 (on
    Windows, half a character) read as U+FFFD, and the text then names another place. */
async function isExact(link: string, text: string): Promise<boolean> {
  if (!text.includes("\u{fffd}")) return true;
  const bytes = await readlink(link, "buffer").catch(() => null);
  return bytes?.equals(Buffer.from(text)) ?? false;
}

/** `readlink` that asks the disk once for each path: for many files in the same folders. */
export function readlinkOnce(read: Readlink = readlink): Readlink {
  const asked = new Map<string, Promise<string>>();
  return (p) => {
    const answer = asked.get(p) ?? read(p);
    asked.set(p, answer);
    return answer;
  };
}

/**
 * Where `given` (from `root`, or in full) leaves the project folder `root`, a real path; null when it
 * stays inside. Links without an end, or more than 40, give `given` itself, in full: no caller may
 * let it pass. The path goes on only past what the disk says is no link or isn't there; any other
 * answer throws `LinkReadError`. A way through a name that Electron takes for an archive throws
 * `AsarPathError`, before anything looks at it. A link whose text isn't valid UTF-8 leads to an
 * unknown place: it counts as outside, and the folder above the project stands for it. Only
 * a link's own text is read, and the rest of the path is added to it. `also` is another name of the
 * folder: the path it was opened by.
 * shortcut: a full path by a third name of the folder (through a link above it) counts as outside; to
 * know it, the disk would have to be asked about places outside.
 */
export async function wayOut(root: string, given: string, o?: LinkOptions): Promise<string | null> {
  const reached = await traceLinks(root, given, o);
  return reached.outside ? reached.path : null;
}

/** Also give the name reached inside: even a missing asset can be named through links. */
export async function traceLinks(
  root: string,
  given: string,
  o: LinkOptions = {},
): Promise<{ path: string; outside: boolean }> {
  const { path: paths = path, readlink: read = readlink, also = root } = o;
  const { basename, dirname, isAbsolute, join, relative, resolve, sep } = paths;
  refuseAsarFile(root);
  const parts = (p: string) => p.split(sep === "\\" ? /[\\/]/ : sep);
  const full = resolve(root, given);
  const from = [root, also].find((name) => isInside(name, full, paths));
  if (from === undefined) return { path: full, outside: true };
  const rest = parts(relative(from, full));
  let at = root;
  // as many links as Linux follows
  for (let links = 0; rest.length > 0; ) {
    const next = join(at, rest.shift() as string);
    if (next !== root && !isInside(root, next, paths))
      return { path: join(next, ...rest), outside: true };
    if (next !== root && isAsarName(basename(next)))
      throw new AsarPathError(parts(relative(root, next)).join("/"));
    let to: string;
    try {
      to = await read(next);
    } catch (error) {
      // EINVAL: no link. EISDIR: a Windows drive that can't hold links (exFAT)
      const code = codeOf(error);
      if (code !== "EINVAL" && !(code === "EISDIR" && sep === "\\") && !isAbsent(error))
        throw new LinkReadError(parts(relative(root, next)).join("/"), error);
      at = next;
      continue;
    }
    // never `full`: callers take that for links without an end
    if (!(await isExact(next, to))) return { path: dirname(root), outside: true };
    if (++links > 40) return { path: full, outside: true };
    if (!isAbsolute(to)) rest.unshift(...parts(to));
    else {
      const name = [root, also].find(
        (n) => relative(n, to.slice(0, n.length)) === "" && parts(to.slice(n.length))[0] === "",
      );
      if (name === undefined) return { path: join(to, ...rest), outside: true };
      // its `..` stay: the disk follows a link before them
      rest.unshift(...parts(to.slice(name.length)).slice(1));
      at = root;
    }
  }
  return { path: at, outside: false };
}

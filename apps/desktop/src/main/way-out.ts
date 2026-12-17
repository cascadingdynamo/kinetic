/** Where a path leaves the project folder, told without a look at anything outside it: on Windows a
    look at a network path can send the user's login to that computer. */
import { readlink } from "node:fs/promises";
import path from "node:path";
import { isInside } from "./library.js";

type Readlink = (p: string) => Promise<string>;

/** `readlink` that asks the disk once for each path: for many files in the same folders. */
export function readlinkOnce(): Readlink {
  const asked = new Map<string, Promise<string>>();
  return (p) => {
    const answer = asked.get(p) ?? readlink(p);
    asked.set(p, answer);
    return answer;
  };
}

/**
 * Where `given` (from `root`, or in full) leaves the project folder `root`, a real path; null when it
 * stays inside. Links that never end give `given` itself, in full. Nothing outside is looked at: only
 * a link's own text is read, and the rest of the path is added to it. `also` is another name of the
 * folder: the path it was opened by.
 * shortcut: a full path by a third name of the folder (through a link above it) counts as outside; to
 * know it, the disk would have to be asked about places outside.
 */
export async function wayOut(
  root: string,
  given: string,
  o: { path?: typeof path.posix; readlink?: Readlink; also?: string } = {},
): Promise<string | null> {
  const { path: paths = path, readlink: read = readlink, also = root } = o;
  const { isAbsolute, join, relative, resolve, sep } = paths;
  const parts = (p: string) => p.split(sep === "\\" ? /[\\/]/ : sep);
  const full = resolve(root, given);
  const from = [root, also].find((name) => isInside(name, full, paths));
  if (from === undefined) return full;
  const rest = parts(relative(from, full));
  let at = root;
  // as many links as Linux follows
  for (let links = 0; rest.length > 0; ) {
    const next = join(at, rest.shift() as string);
    if (next !== root && !isInside(root, next, paths)) return join(next, ...rest);
    const to = await read(next).catch(() => null);
    if (to === null) at = next;
    else if (++links > 40) return full;
    else if (!isAbsolute(to)) rest.unshift(...parts(to));
    else {
      const name = [root, also].find(
        (n) => relative(n, to.slice(0, n.length)) === "" && parts(to.slice(n.length))[0] === "",
      );
      if (name === undefined) return join(to, ...rest);
      // its `..` stay: the disk follows a link before them
      rest.unshift(...parts(to.slice(name.length)).slice(1));
      at = root;
    }
  }
  return null;
}

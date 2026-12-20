/**
 * Revisions (#248): the revision an agent read is the first 16 hex digits of SHA-256 of
 * project.json's bytes. `kinetic inspect` keeps those bytes in `.kinetic/revisions/<rev>.json`
 * (the newest 32) so a later write can be checked against what the agent saw, and `kinetic apply`
 * those before and after each write, so an open project can tell several apart (agent-write.ts).
 * A revision that was pruned or never kept only refuses a write based on it
 * (`conflict.baseUnknown`), or makes that run one outside edit; it never lets a write through.
 *
 * A revision can't tell two reads of the same bytes apart, nor which came first, so an agent is
 * given a read id: the revision, when it was read and a few random digits (`newReadId`, #399). The
 * file is named by the revision alone: reads of the same bytes share it.
 *
 * Nothing is read or written through a link a shared project brings: `.kinetic` and `revisions`
 * must be plain folders, a revision file that is a link reads as none, and a write replaces a
 * link at the name instead of following it.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { type FileIo, ioOf, writeTextAtomic } from "./atomic-file.js";
import { ensureLocalFolder, ensurePlainFolder, kindOf, LOCAL_DIR } from "./project-local.js";
import { hashOf, revisionOf } from "./revision-of.js";

export const REVISIONS_DIR = "revisions";
/** How many revisions are kept; older ones are pruned (a write based on one is refused). */
export const KEPT_REVISIONS = 32;

/** A revision's form: what `revisionOf` gives. */
export const REVISION = /^[0-9a-f]{16}$/;
const FILE = /^([0-9a-f]{16})\.json$/;
const BASE = /^([0-9a-f]{16})(?:-([0-9a-f]{11})[0-9a-f]{4})?$/;

export { hashOf, revisionOf };

/** An id of its own for one read of `revision`, begun at `at` (ms): `<revision>-<15 hex>`, the time
    in the first 11 (enough until the year 2527). */
export function newReadId(revision: string, at = Date.now()): string {
  return `${revision}-${at.toString(16).padStart(11, "0")}${randomBytes(2).toString("hex")}`;
}

/** What an agent gives as its base: a read id (`read`: when it was read, ms), or a bare revision
    (no `read`); null for neither. */
export function parseBase(text: string): { revision: string; read?: number } | null {
  const [, revision, read] = BASE.exec(text) ?? [];
  if (revision === undefined) return null;
  return read === undefined ? { revision } : { revision, read: Number.parseInt(read, 16) };
}

/** Keeps `bytes` as a revision of `<dir>/project.json` and returns it (rejects when it can't). */
export async function keepRevision(
  dir: string,
  bytes: Uint8Array,
  ioPart: Partial<FileIo> = {},
): Promise<string> {
  const io = ioOf(ioPart);
  const rev = revisionOf(bytes);
  const local = join(dir, LOCAL_DIR);
  const folder = join(local, REVISIONS_DIR);
  await ensureLocalFolder(io, local);
  await ensurePlainFolder(io, folder);
  // written again when kept again: its time makes it the newest
  await writeTextAtomic(join(folder, `${rev}.json`), bytes, io, { follow: false });
  // the one just kept always stays, however the file times of the others compare
  const others = (await io.readdir(folder)).filter((n) => FILE.test(n) && n !== `${rev}.json`);
  if (others.length < KEPT_REVISIONS) return rev;
  const timeOf = (name: string) =>
    io.lstat(join(folder, name)).then(
      ({ mtimeMs = 0 }) => mtimeMs,
      () => 0,
    );
  // one from clearly later than the one just kept is from before the clock was set back: the oldest.
  // By the files' own times, as the drive's clock may not be this computer's
  const latest = ((await timeOf(`${rev}.json`)) || Number.POSITIVE_INFINITY) + 60_000;
  const timed = await Promise.all(
    others.map(async (name) => {
      const at = await timeOf(name);
      return { name, at: at > latest ? 0 : at };
    }),
  );
  timed.sort((a, b) => b.at - a.at);
  for (const { name } of timed.slice(KEPT_REVISIONS - 1))
    await io.unlink(join(folder, name)).catch(() => {}); // gone meanwhile (another prune)
  return rev;
}

/** The bytes of every revision kept, in no order (one's file time can be newer than the state);
    null for each that can't be read. */
export async function keptRevisions(dir: string): Promise<(Buffer | null)[]> {
  const local = join(dir, LOCAL_DIR);
  const folder = join(local, REVISIONS_DIR);
  const plain = (path: string) =>
    kindOf({}, path).then(
      (kind) => kind === "dir",
      () => false,
    );
  if (!(await plain(local)) || !(await plain(folder))) return [null];
  const names = await ioOf({})
    .readdir(folder)
    .catch(() => null);
  if (names === null) return [null];
  const all = names.flatMap((n) => FILE.exec(n)?.[1] ?? []).map((rev) => readRevision(dir, rev));
  return Promise.all(all);
}

/** The bytes kept as revision `rev`, or null when there are none (or `rev` isn't one). */
export async function readRevision(
  dir: string,
  rev: string,
  ioPart: Partial<FileIo> = {},
): Promise<Buffer | null> {
  if (!REVISION.test(rev)) return null;
  const local = join(dir, LOCAL_DIR);
  const folder = join(local, REVISIONS_DIR);
  const file = join(folder, `${rev}.json`);
  try {
    if ((await kindOf(ioPart, local)) !== "dir" || (await kindOf(ioPart, folder)) !== "dir")
      return null;
    if ((await kindOf(ioPart, file)) !== "file") return null;
    return await ioOf(ioPart).readFile(file);
  } catch {
    return null; // gone meanwhile, or unreadable: the caller must take it as unknown, never as absent
  }
}

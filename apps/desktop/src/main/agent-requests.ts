/**
 * Request ledgers (#248, spec 2026-12-15-overlapping-edits §4): `kinetic apply --request <id>`
 * keeps, per agent and request, the revision its last step left (`last`) and what others changed
 * from the request's read up to it (`theirs`), so a later step is checked against everything
 * others changed since that read (`changedSince`) without counting the request's own writes.
 * Preflight and dry runs may read outside the project's write lock. A write checks the ledger
 * under the lock. A dry run rechecks both ledger and project there before saving its check.
 *
 * Agent names and request ids allow "..", ":" and spaces, so neither is ever a path part as
 * given: `.kinetic/requests/<hex of the agent>/<hex of the id>.json` holds the raw agent and id
 * beside the ledger. Nothing is read or written through a link a shared project brings.
 */
import { join } from "node:path";
import type { Touched } from "@kinetic/project";
import { AGENT_NAME } from "../shared/change-by.js";
import {
  entryGuard,
  type FileIo,
  ioOf,
  parseJsonText,
  unlinkWithRetry,
  writeTextAtomic,
} from "./atomic-file.js";
import { ensureLocalFolder, ensurePlainFolder, kindOf, LOCAL_DIR } from "./project-local.js";
import { parseBase, REVISION } from "./revisions.js";

export const REQUESTS_DIR = "requests";
/** Ledgers not written for this long are pruned when another is written. */
export const REQUEST_KEPT_MS = 7 * 24 * 3600 * 1000;
const PENDING = ".pending";

export interface RequestLedger {
  /** The revision its last step left. Null while the outcome is unknown, never a base. */
  last: string | null;
  /** What others changed since the agent's read, up to `last`: theirs until it reads again. */
  theirs: Touched[];
  /** The read ids and bare revisions its steps were given as `--base` or gave back: one of them
      given as `--base` is no sign of a new read. */
  known: string[];
  /** The revision a step of it was last refused at, since `last`: a bare revision equal to it, as
      `--base`, is a read again, which starts the request over (`cli-apply.ts`). */
  refusedAt?: string;
  /** When the request last wrote the project, or began the newest read it started from (ms): a read
      from before is no new read. Absent in one from before read ids. */
  time?: number;
}

const hex = (s: string) => Buffer.from(s, "utf8").toString("hex");
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");
export const isTouched = (t: unknown): t is Touched =>
  isObj(t) &&
  (typeof t.file === "string" ||
    (isStrings(t.path) && (t.clip === undefined || typeof t.clip === "string")));

export const validRequest = (agent: string, id: string) =>
  typeof agent === "string" &&
  typeof id === "string" &&
  AGENT_NAME.test(agent) &&
  AGENT_NAME.test(id);

/** The ledger's folder and file; throws for an agent or id that isn't one (`AGENT_NAME`). */
function placeOf(dir: string, agent: string, id: string) {
  if (!validRequest(agent, id))
    throw new Error(`not an agent name and request id: ${JSON.stringify([agent, id])}`);
  const local = join(dir, LOCAL_DIR);
  const requests = join(local, REQUESTS_DIR);
  const folder = join(requests, hex(agent));
  const file = join(folder, `${hex(id)}.json`);
  return { agent, id, local, requests, folder, file, pending: file + PENDING };
}

/** A marker records no proposed revision. Only a read newer than a refusal under the write
    lock can start the request again after an interruption. */
const interrupted = (): RequestLedger => ({ last: null, known: [], theirs: [] });

/** The ledger of `agent`'s request `id`, or null when there is none (or it isn't one). */
export async function readRequest(
  dir: string,
  agent: string,
  id: string,
  io: Partial<FileIo> = {},
): Promise<RequestLedger | null> {
  try {
    const p = placeOf(dir, agent, id);
    for (const f of [p.local, p.requests, p.folder])
      if ((await kindOf(io, f)) !== "dir") return null;
    const marker = await kindOf(io, p.pending);
    if (marker !== "missing") {
      const blocked = interrupted();
      if (marker === "file") {
        const time = await ioOf(io)
          .readFile(p.pending)
          .then(parseJsonText)
          .catch(() => null);
        if (typeof time === "number") blocked.time = time;
      }
      return blocked;
    }
    if ((await kindOf(io, p.file)) !== "file") return null;
    const l = parseJsonText(await ioOf(io).readFile(p.file));
    if (!isObj(l) || l.agent !== agent || l.id !== id) return null;
    const { last, theirs, known, refusedAt, time } = l;
    if (typeof last !== "string" || !REVISION.test(last)) return null;
    if (!Array.isArray(theirs) || !theirs.every(isTouched)) return null;
    if (!isStrings(known) || !known.every((r) => parseBase(r) !== null)) return null;
    if (refusedAt !== undefined && (typeof refusedAt !== "string" || !REVISION.test(refusedAt)))
      return null;
    if (time !== undefined && typeof time !== "number") return null;
    // Older versions staged a proposed revision in the ledger itself.
    if (time === Number.MAX_SAFE_INTEGER) return interrupted();
    return {
      last,
      theirs,
      known,
      ...(refusedAt === undefined ? {} : { refusedAt }),
      ...(time === undefined ? {} : { time }),
    };
  } catch (error) {
    // A missing or malformed record starts over. An I/O error could hide a pending marker,
    // so even a supplied base needs a new read before it can be used.
    const code = (error as NodeJS.ErrnoException)?.code;
    return code && code !== "ENOENT" ? interrupted() : null;
  }
}

type Place = ReturnType<typeof placeOf>;

/** The lock excludes other Kinetic writes. Check the marker and its parents again before
    removing it, including on a busy-file retry. No file read or free disk space required. */
async function markerRemoval(p: Place, io: FileIo) {
  const check = entryGuard(io, await io.lstat(p.pending));
  return () =>
    unlinkWithRetry(io, p.pending, async (path) => {
      for (const f of [p.local, p.requests, p.folder]) if ((await kindOf(io, f)) !== "dir") return;
      await check(path);
      await io.unlink(path);
    });
}

/** Keeps `l` as the ledger of `agent`'s request `id`, pruning stale ones (rejects when it can't). */
export async function recordRequest(
  dir: string,
  agent: string,
  id: string,
  l: RequestLedger,
  ioPart: Partial<FileIo> = {},
): Promise<void> {
  return save(placeOf(dir, agent, id), l, ioOf(ioPart));
}

async function save(p: Place, l: RequestLedger, io: FileIo, discard?: () => Promise<void>) {
  await ensureLocalFolder(io, p.local);
  await ensurePlainFolder(io, p.requests);
  await ensurePlainFolder(io, p.folder);
  if (l.last === null) {
    // Under the write lock only a refusal may date an existing marker. A new attempt
    // would unlink it on failure and expose the interrupted step's stale ledger.
    if (l.time === undefined && (await kindOf(io, p.pending)) !== "missing")
      throw new Error("An earlier request step is still pending. Read the project again.");
    await writeTextAtomic(p.pending, `${l.time ?? null}\n`, io, { follow: false });
    return;
  }
  // A step uses the marker it staged. A new read after interruption clears the old marker.
  const clear =
    discard ?? ((await kindOf(io, p.pending)) === "file" ? await markerRemoval(p, io) : undefined);
  const body = { agent: p.agent, id: p.id, ...l };
  await writeTextAtomic(p.file, `${JSON.stringify(body)}\n`, io, { follow: false });
  await clear?.();
  await prune(p.requests, io).catch(() => {}); // a prune that fails only keeps stale ledgers
}

/**
 * Keep the checked ledger intact until the project replace succeeds. A failed attempt only
 * needs to unlink its marker (#397). A crash, failed stamp or failed cleanup leaves the
 * request blocked. Finish under the original lock to keep a dry run from dating it early (#427).
 */
export async function stageRequestStep(
  dir: string,
  agent: string,
  id: string,
  next: RequestLedger,
  ioPart: Partial<FileIo>,
): Promise<(written: boolean) => Promise<void>> {
  const io = ioOf(ioPart);
  const p = placeOf(dir, agent, id);
  await save(p, interrupted(), io);
  const discard = await markerRemoval(p, io);
  return async (written) => {
    if (written) await save(p, { ...next, time: Date.now() }, io, discard);
    else await discard();
  };
}

/** Deletes ledgers not written for `REQUEST_KEPT_MS`, in plain agent folders only. */
async function prune(requests: string, io: FileIo): Promise<void> {
  const before = Date.now() - REQUEST_KEPT_MS;
  for (const a of await io.readdir(requests)) {
    const folder = join(requests, a);
    if ((await kindOf(io, folder)) !== "dir") continue;
    for (const name of await io.readdir(folder)) {
      const marker = name.endsWith(`.json${PENDING}`);
      if (!name.endsWith(".json") && !marker) continue;
      const path = join(folder, name);
      const s = await io.lstat(path).catch(() => null);
      if (!s || s.isSymbolicLink() || (s.mtimeMs ?? before) >= before) continue;
      // A failed prune must never uncover the ledger this marker protects.
      if (marker && (await kindOf(io, path.slice(0, -PENDING.length))) !== "missing") continue;
      await io.unlink(path).catch(() => {});
    }
  }
}

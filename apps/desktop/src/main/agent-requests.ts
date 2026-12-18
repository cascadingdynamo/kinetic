/**
 * Request ledgers (#248, spec 2026-12-15-overlapping-edits §4): `kinetic apply --request <id>`
 * keeps, per agent and request, the revision its last step left (`last`) and what others changed
 * from the request's read up to it (`theirs`), so a later step is checked against everything
 * others changed since that read (`changedSince`) without counting the request's own writes. Read
 * and written under the project's write lock (`cli-apply.ts`).
 *
 * Agent names and request ids allow "..", ":" and spaces, so neither is ever a path part as
 * given: `.kinetic/requests/<hex of the agent>/<hex of the id>.json` holds the raw agent and id
 * beside the ledger. Nothing is read or written through a link a shared project brings.
 */
import { join } from "node:path";
import type { Touched } from "@kinetic/project";
import { AGENT_NAME } from "../shared/change-by.js";
import { type FileIo, ioOf, parseJsonText, writeTextAtomic } from "./atomic-file.js";
import { ensureLocalFolder, ensurePlainFolder, kindOf, LOCAL_DIR } from "./project-local.js";
import { parseBase, REVISION } from "./revisions.js";

export const REQUESTS_DIR = "requests";
/** Ledgers not written for this long are pruned when another is written. */
export const REQUEST_KEPT_MS = 7 * 24 * 3600 * 1000;

export interface RequestLedger {
  /** The revision its last step left. */
  last: string;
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
const isTouched = (t: unknown): t is Touched =>
  isObj(t) &&
  (typeof t.file === "string" ||
    (isStrings(t.path) && (t.clip === undefined || typeof t.clip === "string")));

/** The ledger's folder and file; throws for an agent or id that isn't one (`AGENT_NAME`). */
function placeOf(dir: string, agent: string, id: string) {
  if (!AGENT_NAME.test(agent) || !AGENT_NAME.test(id))
    throw new Error(`not an agent name and request id: ${JSON.stringify([agent, id])}`);
  const local = join(dir, LOCAL_DIR);
  const requests = join(local, REQUESTS_DIR);
  const folder = join(requests, hex(agent));
  return { local, requests, folder, file: join(folder, `${hex(id)}.json`) };
}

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
    return {
      last,
      theirs,
      known,
      ...(refusedAt === undefined ? {} : { refusedAt }),
      ...(time === undefined ? {} : { time }),
    };
  } catch {
    return null; // a bad name, gone meanwhile or unreadable: none, which only starts over
  }
}

/** Keeps `l` as the ledger of `agent`'s request `id`, pruning stale ones (rejects when it can't). */
export async function recordRequest(
  dir: string,
  agent: string,
  id: string,
  l: RequestLedger,
  ioPart: Partial<FileIo> = {},
): Promise<void> {
  const io = ioOf(ioPart);
  const p = placeOf(dir, agent, id);
  await ensureLocalFolder(io, p.local);
  await ensurePlainFolder(io, p.requests);
  await ensurePlainFolder(io, p.folder);
  const body = { agent, id, ...l };
  await writeTextAtomic(p.file, `${JSON.stringify(body)}\n`, io, { follow: false });
  await prune(p.requests, io).catch(() => {}); // a prune that fails only keeps stale ledgers
}

/**
 * Stage a step under the project's write lock. Until the replace finishes, no read can count as
 * newer than it. A crash leaves that conservative time in place. On a known failure, put back
 * the ledger after the check, or remove the provisional first step (#397). Finish before giving
 * up the lock, so another command can't save an earlier time in the gap (#427).
 */
export async function stageRequestStep(
  dir: string,
  agent: string,
  id: string,
  next: RequestLedger,
  previous: RequestLedger | null,
  io: Partial<FileIo>,
): Promise<(written: boolean) => Promise<void>> {
  const pending = { ...next, time: Number.MAX_SAFE_INTEGER };
  await recordRequest(dir, agent, id, pending, io);
  return async (written) => {
    // Only replace our own provisional entry. A missing or unreadable one proves nothing.
    const current = await readRequest(dir, agent, id, io);
    if (JSON.stringify(current) !== JSON.stringify(pending)) return;
    const settled = written ? { ...next, time: Date.now() } : previous;
    if (settled === null) await ioOf(io).unlink(placeOf(dir, agent, id).file);
    else await recordRequest(dir, agent, id, settled, io);
  };
}

/** Deletes ledgers not written for `REQUEST_KEPT_MS`, in plain agent folders only. */
async function prune(requests: string, io: FileIo): Promise<void> {
  const before = Date.now() - REQUEST_KEPT_MS;
  for (const a of await io.readdir(requests)) {
    const folder = join(requests, a);
    if ((await kindOf(io, folder)) !== "dir") continue;
    for (const name of await io.readdir(folder)) {
      if (!name.endsWith(".json")) continue;
      const s = await io.lstat(join(folder, name)).catch(() => null);
      if (s && !s.isSymbolicLink() && (s.mtimeMs ?? before) < before)
        await io.unlink(join(folder, name)).catch(() => {});
    }
  }
}

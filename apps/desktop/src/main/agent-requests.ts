/**
 * Request ledgers (#248, spec 2026-12-15-overlapping-edits §4): `kinetic apply --request <id>`
 * keeps, per agent and request, the revision the request started from (`base`), the revision of
 * its last write (`last`) and the values that are its own (`own`, kept with `nextOwn`), so a later
 * write of the request is checked against its base without counting its own changes. Read and
 * written under the project's write lock (`cli-apply.ts`).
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
import { REVISION } from "./revisions.js";

export const REQUESTS_DIR = "requests";
/** Ledgers not written for this long are pruned when another is written. */
export const REQUEST_KEPT_MS = 7 * 24 * 3600 * 1000;

export interface RequestLedger {
  /** The revision the request started from (the `--base` it was given, or its first read). */
  base: string;
  /** The revision its last write wrote. */
  last: string;
  /** The values it changed that no one changed since. */
  own: Touched[];
  /** The revision a step of it was last refused at, since its last write: a `--base` equal to it
      is a read again, which starts the request over (`cli-apply.ts`). */
  refusedAt?: string;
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
    const { base, last, own, refusedAt } = l;
    if (typeof base !== "string" || !REVISION.test(base)) return null;
    if (typeof last !== "string" || !REVISION.test(last)) return null;
    if (!Array.isArray(own) || !own.every(isTouched)) return null;
    if (refusedAt !== undefined && (typeof refusedAt !== "string" || !REVISION.test(refusedAt)))
      return null;
    return { base, last, own, ...(refusedAt === undefined ? {} : { refusedAt }) };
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
  const body = { agent, id, base: l.base, last: l.last, own: l.own, refusedAt: l.refusedAt };
  await writeTextAtomic(p.file, `${JSON.stringify(body)}\n`, io, { follow: false });
  await prune(p.requests, io).catch(() => {}); // a prune that fails only keeps stale ledgers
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

/**
 * Which agent wrote project.json from another process (Task 47): `kinetic apply` notes each write
 * in `<project>/.kinetic/agent-write.json` just before its rename: a fresh id, the hashes of the
 * bytes it replaces (`before`) and of the bytes it writes (`after`), its `by` (`agent:<name>`) and
 * the batch's label. The open project's session tells a save as that agent's change only when it
 * went from exactly the bytes the session kept to exactly the bytes the agent wrote, and only once
 * per note. Anything else stays an outside edit, the safe direction: a save by another program
 * the session hadn't told yet, then the agent's (the change holds both); two agents before the
 * session looked; an old state restored later (a checkout). A note that can't be written or read
 * only loses the name.
 */
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { AGENT_NAME, CHANGE_BY } from "../shared/change-by.js";
import { type FileIo, ioOf, parseJsonText, writeTextAtomic } from "./atomic-file.js";
import { ensureLocalFolder, LOCAL_DIR } from "./project-local.js";

export const AGENT_WRITE = "agent-write.json";

/** At most this many characters of a label are kept. */
export const MAX_LABEL = 200;

export interface AgentWrite {
  by: `agent:${string}`;
  label?: string;
  /** The agent's request this write belongs to (`kinetic apply --request`; same form as a name). */
  request?: string;
}

/** A note as read: which write (`id`), from which bytes to which, by whom. */
export interface AgentNote extends AgentWrite {
  id: string;
  before: string;
  after: string;
}

const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Notes that `by` is about to replace the bytes `w.before` of `<dir>/project.json` with `w.next`
 * (rejects when it can't).
 */
export async function noteAgentWrite(
  dir: string,
  w: { before: Uint8Array; next: Uint8Array },
  by: `agent:${string}`,
  about: { label?: string | undefined; request?: string | undefined },
  ioPart: Partial<FileIo> = {},
): Promise<void> {
  const io = ioOf(ioPart);
  const folder = join(dir, LOCAL_DIR);
  await ensureLocalFolder(io, folder);
  const body = {
    id: randomUUID(),
    before: hashOf(w.before),
    after: hashOf(w.next),
    by,
    ...(about.label ? { label: about.label.slice(0, MAX_LABEL) } : {}),
    ...(about.request ? { request: about.request } : {}),
  };
  // never through a link planted in .kinetic: the note goes in the folder itself
  await writeTextAtomic(join(folder, AGENT_WRITE), `${JSON.stringify(body)}\n`, io, {
    follow: false,
  });
}

/** The note in `<dir>/.kinetic`, or null when there is none or it is not one. */
export async function readAgentNote(
  dir: string,
  ioPart: Partial<FileIo> = {},
): Promise<AgentNote | null> {
  let note: unknown;
  try {
    note = parseJsonText(await ioOf(ioPart).readFile(join(dir, LOCAL_DIR, AGENT_WRITE)));
  } catch {
    return null;
  }
  if (typeof note !== "object" || note === null) return null;
  const { id, before, after, by, label, request } = note as Record<string, unknown>;
  if (typeof id !== "string" || typeof before !== "string" || typeof after !== "string")
    return null;
  if (typeof by !== "string" || !by.startsWith("agent:") || !CHANGE_BY.test(by)) return null;
  return {
    id,
    before,
    after,
    by: by as `agent:${string}`,
    ...(typeof label === "string" && label !== "" ? { label: label.slice(0, MAX_LABEL) } : {}),
    ...(typeof request === "string" && AGENT_NAME.test(request) ? { request } : {}),
  };
}

/** The agent whose note says it changed exactly `was` into `bytes`, or null. */
export function agentOfChange(
  note: AgentNote | null,
  was: Uint8Array,
  bytes: Uint8Array,
): AgentWrite | null {
  if (!note || note.before !== hashOf(was) || note.after !== hashOf(bytes)) return null;
  return {
    by: note.by,
    ...(note.label ? { label: note.label } : {}),
    ...(note.request ? { request: note.request } : {}),
  };
}

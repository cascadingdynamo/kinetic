/**
 * Which agent wrote project.json from another process (Task 47): `kinetic apply` notes each write
 * in `<project>/.kinetic/agent-write.json` just before its rename: the hash of the bytes it is
 * about to write, its `by` (`agent:<name>`) and the batch's label. The open project's session,
 * finding those exact bytes as another program's save, tells it as that agent's change, so the
 * History names the agent instead of "another program". Told by content, as the session tells
 * its own writes from others': a later save by anything else has other bytes and stays an outside
 * edit, and a note that can't be written or read only loses the name.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { CHANGE_BY } from "../shared/change-by.js";
import { type FileIo, ioOf, parseJsonText, writeTextAtomic } from "./atomic-file.js";
import { ensureLocalFolder, LOCAL_DIR } from "./project-local.js";

export const AGENT_WRITE = "agent-write.json";

/** At most this many characters of a label are kept. */
export const MAX_LABEL = 200;

export interface AgentWrite {
  by: `agent:${string}`;
  label?: string;
}

const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Notes that `by` is about to write `next` to `<dir>/project.json` (rejects when it can't). */
export async function noteAgentWrite(
  dir: string,
  next: Uint8Array,
  by: `agent:${string}`,
  label: string | undefined,
  ioPart: Partial<FileIo> = {},
): Promise<void> {
  const io = ioOf(ioPart);
  const folder = join(dir, LOCAL_DIR);
  await ensureLocalFolder(io, folder);
  const body = { after: hashOf(next), by, ...(label ? { label: label.slice(0, MAX_LABEL) } : {}) };
  // never through a link planted in .kinetic: the note goes in the folder itself
  await writeTextAtomic(join(folder, AGENT_WRITE), `${JSON.stringify(body)}\n`, io, {
    follow: false,
  });
}

/** The agent that noted it wrote exactly `bytes` to `<dir>/project.json`, or null. */
export async function agentWriteOf(
  dir: string,
  bytes: Uint8Array,
  ioPart: Partial<FileIo> = {},
): Promise<AgentWrite | null> {
  let note: unknown;
  try {
    note = parseJsonText(await ioOf(ioPart).readFile(join(dir, LOCAL_DIR, AGENT_WRITE)));
  } catch {
    return null;
  }
  if (typeof note !== "object" || note === null) return null;
  const { after, by, label } = note as { after?: unknown; by?: unknown; label?: unknown };
  if (after !== hashOf(bytes)) return null;
  if (typeof by !== "string" || !by.startsWith("agent:") || !CHANGE_BY.test(by)) return null;
  return {
    by: by as `agent:${string}`,
    ...(typeof label === "string" && label !== "" ? { label: label.slice(0, MAX_LABEL) } : {}),
  };
}

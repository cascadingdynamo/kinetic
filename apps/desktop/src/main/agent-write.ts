/**
 * Which agent wrote project.json from another process (Task 47): `kinetic apply` notes each write
 * in `<project>/.kinetic/agent-write.json` just before its rename: a fresh id, the hashes of the
 * bytes it replaces (`before`) and of the bytes it writes (`after`), its `by` (`agent:<name>`), the
 * batch's label and the request. The file holds the newest `KEPT_NOTES`, oldest first (#398), and
 * the bytes at both ends are kept as revisions, so several writes between two looks of an open
 * project are told one by one (`agentSteps`): when the notes lead from exactly the bytes the
 * session kept to exactly the bytes it read, and each note only once. Anything else stays one
 * outside edit, the safe direction: another program's save among them, a missing note or revision,
 * an old state restored later (a checkout). A note that can't be written or read only loses the
 * name.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { AGENT_NAME, CHANGE_BY } from "../shared/change-by.js";
import {
  type FileIo,
  ioOf,
  MAX_SETTINGS_FILE_BYTES,
  parseJsonText,
  writeTextAtomic,
} from "./atomic-file.js";
import { readWithRetry } from "./keyed-file.js";
import { ensureLocalFolder, kindOf, LOCAL_DIR } from "./project-local.js";
import { hashOf, KEPT_REVISIONS, keepRevision, readRevision } from "./revisions.js";

export const AGENT_WRITE = "agent-write.json";

/** How many notes are kept: as many as the revisions between them (`KEPT_REVISIONS`). */
export const KEPT_NOTES = KEPT_REVISIONS;

/** At most this many characters of a label are kept. */
export const MAX_LABEL = 200;

export interface AgentWrite {
  by: `agent:${string}`;
  label?: string;
  /** The agent's request this write belongs to (`kinetic apply --request`; same form as a name). */
  request?: string;
}

/** One agent's write among several: the bytes before and after it. */
export interface AgentStep extends AgentWrite {
  before: Buffer;
  after: Buffer;
}

/** A note as read: which write (`id`), from which bytes to which, by whom. */
export interface AgentNote extends AgentWrite {
  id: string;
  before: string;
  after: string;
}

/**
 * Notes that `by` is about to replace the bytes `w.before` of `<dir>/project.json` with `w.next`,
 * after the notes there, and keeps both as revisions; gives the note's id (rejects when it can't
 * note). Call it under the project's write lock: it adds to the file.
 */
export async function noteAgentWrite(
  dir: string,
  w: { before: Uint8Array; next: Uint8Array },
  by: `agent:${string}`,
  about: { label?: string | undefined; request?: string | undefined },
  ioPart: Partial<FileIo> = {},
): Promise<string> {
  const io = ioOf(ioPart);
  await ensureLocalFolder(io, join(dir, LOCAL_DIR));
  // one that can't be kept only makes the run one outside edit
  for (const bytes of [w.before, w.next]) await keepRevision(dir, bytes, io).catch(() => {});
  const note = {
    id: randomUUID(),
    before: hashOf(w.before),
    after: hashOf(w.next),
    by,
    ...(about.label ? { label: about.label.slice(0, MAX_LABEL) } : {}),
    ...(about.request ? { request: about.request } : {}),
  };
  const notes = await notesForUpdate(dir, io);
  await writeNotes(dir, [...notes, note].slice(-KEPT_NOTES), io);
  return note.id;
}

/** Drops the notes `ids` of writes that never landed, so whoever saves the same bytes later is not
    taken for the agent. Call it under the project's write lock. */
export async function dropAgentNotes(
  dir: string,
  ids: readonly string[],
  ioPart: Partial<FileIo> = {},
): Promise<void> {
  const drop = async (io: FileIo) => {
    const notes = await notesForUpdate(dir, io);
    const kept = notes.filter((n) => !ids.includes(n.id));
    if (kept.length !== notes.length) await writeNotes(dir, kept, io);
  };
  // Retry a failed cleanup once, always from the current file. Don't restart the
  // scanner wait if readWithRetry or writeTextAtomic already retried the file step.
  const io = ioOf(ioPart);
  let failedReads = 0;
  let renames = 0;
  try {
    await drop({
      ...io,
      async readFile(...args) {
        ++failedReads;
        const bytes = await io.readFile(...args);
        failedReads = 0;
        return bytes;
      },
      rename(...args) {
        ++renames;
        return io.rename(...args);
      },
    });
  } catch (e) {
    if (e instanceof SyntaxError || failedReads > 1 || renames > 1) throw e;
    await drop(io);
  }
}

/** Only a missing file starts a new list. An observer's fallback must never reach disk (#428). */
async function notesForUpdate(dir: string, io: FileIo): Promise<AgentNote[]> {
  const path = join(dir, LOCAL_DIR, AGENT_WRITE);
  if ((await kindOf(io, path)) === "missing") return [];
  return notesOf(await readWithRetry(io, path));
}

/** Never through a link planted in .kinetic: the file goes in the folder itself. */
const writeNotes = (dir: string, notes: readonly AgentNote[], io: FileIo) =>
  writeTextAtomic(join(dir, LOCAL_DIR, AGENT_WRITE), `${JSON.stringify(notes)}\n`, io, {
    follow: false,
  });

/** The notes in `<dir>/.kinetic`, oldest first; none when the file isn't there or can't be read.
    One that is no note is left out. A file from before #398 holds a single note. */
export async function readAgentNotes(
  dir: string,
  ioPart: Partial<FileIo> = {},
): Promise<AgentNote[]> {
  try {
    const io = ioOf(ioPart);
    const folder = join(dir, LOCAL_DIR);
    const file = join(folder, AGENT_WRITE);
    if ((await kindOf(io, folder)) !== "dir" || (await kindOf(io, file)) !== "file") return [];
    return notesOf(await io.readFile(file, MAX_SETTINGS_FILE_BYTES));
  } catch {
    return [];
  }
}

function notesOf(bytes: Buffer): AgentNote[] {
  const file = parseJsonText(bytes);
  return (Array.isArray(file) ? file : [file]).map(noteOf).filter((n) => n !== null);
}

function noteOf(note: unknown): AgentNote | null {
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

/**
 * The agents' writes that led from `was` to `bytes`, in order, or null when `notes` (oldest first)
 * don't lead there or the bytes between two of them are no longer kept. A note of a write that
 * never landed is passed over.
 */
export async function agentSteps(
  dir: string,
  notes: readonly AgentNote[],
  was: Buffer,
  bytes: Buffer,
  io: Partial<FileIo> = {},
): Promise<AgentStep[] | null> {
  const start = hashOf(was);
  let at = hashOf(bytes);
  const run: AgentNote[] = [];
  // from the newest back: each write starts where the one before it ended
  for (const note of [...notes].reverse()) {
    if (at === start) break;
    if (note.after !== at) continue;
    run.unshift(note);
    at = note.before;
  }
  if (at !== start) return null;
  const steps: AgentStep[] = [];
  let before = was;
  for (const note of run) {
    // a revision is the start of the same hash
    const after =
      note === run.at(-1) ? bytes : await readRevision(dir, note.after.slice(0, 16), io);
    if (after === null || hashOf(after) !== note.after) return null;
    const { by, label, request } = note;
    steps.push({ before, after, by, ...(label ? { label } : {}), ...(request ? { request } : {}) });
    before = after;
  }
  return steps;
}

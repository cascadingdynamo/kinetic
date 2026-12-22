/** Pending proposals (#401) live apart from the pruned request ledgers and revisions.
 * A project can supply these bytes. They never confer permission or carry review choices. */
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { jsonBytes, type Sentence, say } from "@kinetic/engine";
import {
  isWritableJson,
  type OperationCall,
  type ProjectDoc,
  prefCallOf,
  projectSchema,
  setMemberAt,
  type Touched,
} from "@kinetic/project";
import { z } from "zod";
import { isTouched, validRequest } from "./agent-requests.js";
import {
  entryGuard,
  type FileIo,
  ioOf,
  parseJsonText,
  syncFolder,
  TargetChanged,
  unlinkWithRetry,
} from "./atomic-file.js";
import { readCalls } from "./cli-apply.js";
import { ensurePlainFolder, kindOf, LOCAL_DIR } from "./local-folder.js";
import { hashOf } from "./revision-of.js";
import { createStagedFile, replaceStagedFile, singleFile } from "./staged-file.js";
import { traceLinks } from "./way-out.js";
import { withWriteLock } from "./write-lock.js";

/** Space for the original document and edits, at most 64 MiB of pending work per project. */
export const MAX_DRAFTS = 8;
export const MAX_DRAFT_BYTES = 8 * 1024 * 1024;

// The proposal may already fill its slot. Allow only the exact extra bytes of two hashes.
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const interruption = z.strictObject({ before: digest, after: digest });
const MARK_BYTES = Buffer.byteLength(',"interrupted":{"before":"","after":""}') + 2 * 64;
interface Version {
  revision: string;
  interrupted?: z.infer<typeof interruption>;
}

export interface DraftKey {
  agent: string;
  /** The same scoped request id as in the ledger. */
  id: string;
}
export interface Draft {
  base: ProjectDoc;
  steps: readonly { call: OperationCall; ids?: readonly string[] }[];
  observed: readonly Touched[];
}

export class DraftError extends Error {
  constructor(
    readonly code:
      | "invalid"
      | "notStorable"
      | "badProject"
      | "unreadable"
      | "oversize"
      | "missing"
      | "changed"
      | "denied"
      | "full"
      | "linked"
      | "interrupted"
      | Ending,
  ) {
    super(`Draft ${code}`);
  }
}

/** What an agent is told when its draft can't take an edit. Nothing was changed in any of them. */
export function draftRefusal(code: DraftError["code"]): {
  code: string;
  message: Sentence;
  fix: Sentence;
} {
  const said = {
    invalid: [
      say`This request's draft holds a change that isn't valid, so Kinetic can't show the draft or add to it. The project isn't the cause.`,
      say`Tell the user: the draft is in Kinetic under Edit > Review Agent Drafts, and what happens to it is their choice. Use a new request_id for more changes.`,
    ],
    notStorable: [
      say`This edit can't be stored in a draft, so nothing was added. If this request already has a draft, it is unchanged.`,
      say`If a value you send is nested many levels deep, nest it less deeply. Otherwise send the calls one at a time to find the one at fault.`,
    ],
    badProject: [
      say`project.json can't be read as a project, so Kinetic can't use a draft with it.`,
      say`Call check without request_id: it says what is wrong. Correct project.json, or tell the user.`,
    ],
    unreadable: [
      say`This request's draft can't be read, so Kinetic won't edit for it, not even directly.`,
      say`Tell the user. Use a new request_id for more changes.`,
    ],
    oversize: [
      say`The draft would be larger than ${MAX_DRAFT_BYTES / 1024 / 1024} MiB.`,
      say`Send fewer or smaller calls, or use a new request_id.`,
    ],
    missing: [say`This request's draft is gone.`, say`Call find, then send the edit again.`],
    changed: [
      say`The project or this draft changed while the edit was prepared.`,
      say`Send the edit again.`,
    ],
    denied: [say`The user's settings no longer let this edit through.`, say`Tell the user.`],
    full: [
      say`This project already has ${MAX_DRAFTS} drafts waiting for the user.`,
      say`Tell the user to review them in Kinetic: Edit > Review Agent Drafts. Or add to one of your drafts with its request_id.`,
    ],
    linked: [
      say`project.json has a second name on disk (a hard link), so Kinetic can't use a draft with it.`,
      say`Tell the user: any change they make to the project in Kinetic gives project.json a file of its own, and the other name keeps the old version. Send this call again after that.`,
    ],
    interrupted: [
      say`Accepting this draft was interrupted: only the user can review it now.`,
      say`Tell the user. Use a new request_id for more changes.`,
    ],
    accepted: [
      say`The user accepted this request's draft, all or in part: the request has ended.`,
      say`Call find without request_id to see the project. Use a new request_id for more changes.`,
    ],
    discarded: [
      say`The user discarded this request's draft: the request has ended.`,
      say`Ask the user what to change before you use a new request_id.`,
    ],
    applied: [
      say`The user accepted this request's draft and the project has it, but Kinetic stopped before adding it to History, so Undo can't take it back: the request has ended.`,
      say`Tell the user. Call find without request_id to see the project. Use a new request_id for more changes.`,
    ],
    maybeApplied: [
      say`The user ended this request's draft after an accept that Kinetic stopped in the middle of, and the project changed since: the draft's changes may already be in the project, without an Undo step. The request has ended.`,
      say`Call find without request_id and check the project. Tell the user. Use a new request_id for more changes.`,
    ],
  } satisfies Record<DraftError["code"], [Sentence, Sentence]>;
  const [message, fix] = said[code];
  return { code: `draft.${code}`, message, fix };
}

function nameOf({ agent, id }: DraftKey) {
  if (!validRequest(agent, id)) throw new DraftError("invalid");
  return `${hashOf(Buffer.from(JSON.stringify([agent, id])))}.json`;
}

// Stop at the first malformed member. A compact file can hold millions of bad entries.
const step = z.strictObject({
  call: z.strictObject({ type: z.string(), payload: z.unknown() }),
  ids: z.custom((v) => Array.isArray(v) && v.every((id) => typeof id === "string")).optional(),
});
const record = z.strictObject({
  version: z.literal(1),
  // A discarded request recreated with identical proposals is still a different review.
  generation: z.uuid(),
  agent: z.string(),
  id: z.string(),
  interrupted: interruption.optional(),
  draft: z.strictObject({
    base: z.custom<ProjectDoc>((v) => projectSchema.safeParse(v).success),
    steps: z.custom<Draft["steps"]>(
      (v) => Array.isArray(v) && v.length !== 0 && v.every((s) => step.safeParse(s).success),
    ),
    observed: z.custom<Draft["observed"]>(
      (v) =>
        Array.isArray(v) &&
        v.every(
          (t) =>
            isTouched(t) &&
            Object.keys(t).every((k) =>
              "file" in t ? k === "file" : k === "clip" || k === "path",
            ),
        ),
    ),
  }),
});

/** Validate shape and public payloads here. Replay checks ids and meaning against the project. */
function decode(bytes: Buffer, name: string) {
  const raw = parseJsonText(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  const { agent, id, draft, interrupted } = record.parse(raw);
  if (!interrupted && bytes.length > MAX_DRAFT_BYTES) throw new DraftError("oversize");
  if (nameOf({ agent, id }) !== name || !isWritableJson(raw)) throw new DraftError("invalid");
  const calls = readCalls(draft.steps.map(({ call }) => call));
  if ("refusal" in calls || calls.calls.some(prefCallOf)) throw new DraftError("invalid");
  const version: Version = { revision: hashOf(bytes), ...(interrupted && { interrupted }) };
  return { agent, id, draft, version };
}

function encode(
  { agent, id }: DraftKey,
  name: string,
  draft: Draft,
  interrupted?: Version["interrupted"],
) {
  // with a mark it is the stored draft again, else a new edit
  const bad = interrupted ? "invalid" : "notStorable";
  if (jsonBytes(draft, MAX_DRAFT_BYTES) > MAX_DRAFT_BYTES) throw new DraftError("oversize");
  // The project writer preserves negative zero even in an operation's payload.
  const head = JSON.stringify({ version: 1, generation: randomUUID(), agent, id, interrupted });
  const result = setMemberAt(head, ["draft"], draft);
  if ("problem" in result) throw new DraftError(bad);
  const bytes = Buffer.from(result.text);
  if (bytes.length > MAX_DRAFT_BYTES + (interrupted ? MARK_BYTES : 0))
    throw new DraftError("oversize");
  try {
    decode(bytes, name);
  } catch {
    throw new DraftError(bad);
  }
  return bytes;
}

const folderOf = (dir: string) => join(dir, LOCAL_DIR, "drafts");

async function available(folder: string, io: FileIo) {
  const local = dirname(folder);
  for (const path of [dirname(local), local, folder]) {
    const kind = await kindOf(io, path);
    if (kind === "missing") return false;
    if (kind !== "dir") throw new DraftError("unreadable");
  }
  return true;
}

async function requireFolder(folder: string, io: FileIo) {
  if (!(await available(folder, io))) throw new TargetChanged();
}

async function draftFiles(folder: string, io: FileIo) {
  return (await io.readdir(folder)).filter((s) => /^[a-f0-9]{64}\.json$/i.test(s)).sort();
}

async function names(folder: string, io: FileIo) {
  const files = await draftFiles(folder, io);
  if (files.length > MAX_DRAFTS) throw new DraftError("full");
  return files;
}

async function requireRoom(folder: string, io: FileIo) {
  if ((await names(folder, io)).length >= MAX_DRAFTS) throw new DraftError("full");
}

// The shared writer guards the file itself. Check the project folders too, including
// on retries and cleanup, since a folder can become a link while a draft is staged.
function stagedIo(folder: string, io: FileIo): FileIo {
  return {
    ...io,
    async writeNew(path, bytes) {
      await requireFolder(folder, io);
      return io.writeNew(path, bytes);
    },
    async lstat(path) {
      await requireFolder(folder, io);
      return io.lstat(path);
    },
  };
}

async function inspect(path: string, io: FileIo) {
  const folder = dirname(path);
  if (!(await available(folder, io))) return null;
  const file = await singleFile(io, path).catch((e) => {
    if (e?.code !== "ENOENT") throw e;
    return null;
  });
  if (!file) return null;
  const limit = MAX_DRAFT_BYTES + (file.entry.size > MAX_DRAFT_BYTES ? MARK_BYTES : 0);
  if (file.entry.size > limit) throw new DraftError("oversize");
  const bytes = await io.readFile(path, limit);
  if (bytes.length > limit) throw new DraftError("oversize");
  await requireFolder(folder, io);
  await file.check(path);
  return { bytes, saved: file.entry.mtimeMs ?? 0, check: file.check };
}

async function open(folder: string, name: string, io: FileIo) {
  let file: Awaited<ReturnType<typeof inspect>> | undefined;
  try {
    file = await inspect(join(folder, name), io);
    return file && { ...decode(file.bytes, name), ...file };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "EFBIG" || code === "oversize" || (file && file.bytes.length > MAX_DRAFT_BYTES))
      throw new DraftError("oversize");
    throw new DraftError("unreadable");
  }
}

/** Also usable while the project writer already holds the lock for review. A request whose
    draft the creator accepted or discarded is refused with that, so it never starts again. */
export async function readDraft(dir: string, key: DraftKey, io: Partial<FileIo> = {}) {
  const folder = folderOf(dir);
  const name = nameOf(key);
  const d = await open(folder, name, ioOf(io));
  if (!d) {
    const ended = await endingOf(folder, name, ioOf(io));
    if (ended) throw new DraftError(ended);
  }
  return d && { draft: d.draft, ...d.version };
}

/** How the creator ended a request's draft (#401). */
export type Ending = "accepted" | "discarded" | "applied" | "maybeApplied";
const ENDINGS: readonly Ending[] = ["accepted", "discarded", "applied", "maybeApplied"];
/** Ended requests remembered per project. shortcut: an older one is forgotten, and its id could
    start a new draft or a direct edit; upgrade to a ledger if agents reuse ids that long. */
export const MAX_ENDED = 64;
const endingName = (name: string, ending: Ending) => `${name.slice(0, -".json".length)}.${ending}`;

async function endingOf(folder: string, name: string, io: FileIo): Promise<Ending | null> {
  if (!(await available(folder, io))) return null;
  for (const ending of ENDINGS) {
    const found = await io.lstat(join(folder, endingName(name, ending))).catch((e) => {
      if (e?.code === "ENOENT") return null;
      throw new DraftError("unreadable");
    });
    if (found?.isFile()) return ending;
    if (found) throw new DraftError("unreadable");
  }
  return null;
}

/** Marks `key`'s request as ended (an empty file beside its draft), or clears that with null.
    Written before the draft goes, so a crash in between never frees the request id. */
export function endDraft(
  dir: string,
  key: DraftKey,
  ending: Ending | null,
  part: Partial<FileIo> = {},
) {
  return endByName(folderOf(dir), nameOf(key), ending, ioOf(part));
}

async function endByName(folder: string, name: string, ending: Ending | null, io: FileIo) {
  if (ending) await ensurePlainFolder(io, folder);
  else if (!(await available(folder, io))) return;
  await requireFolder(folder, io);
  for (const other of ENDINGS)
    if (other !== ending) await io.rm(join(folder, endingName(name, other)));
  if (!ending) return;
  await io.writeNew(join(folder, endingName(name, ending)), "").catch((e) => {
    if (e?.code !== "EEXIST") throw e;
  });
  const ended = (await io.readdir(folder)).filter((s) =>
    /^[a-f0-9]{64}\.(accepted|discarded|applied|maybeApplied)$/.test(s),
  );
  if (ended.length <= MAX_ENDED) return;
  const aged = await Promise.all(
    ended.map(async (s) => ({ s, at: (await io.stat(join(folder, s))).mtimeMs })),
  );
  aged.sort((a, b) => a.at - b.at || a.s.localeCompare(b.s));
  for (const { s } of aged.slice(0, ended.length - MAX_ENDED)) await io.rm(join(folder, s));
}

/** The files of the drafts that wait, readable or not, without reading any: for a count. */
export async function waitingDrafts(dir: string, part: Partial<FileIo> = {}): Promise<string[]> {
  const io = ioOf(part);
  const folder = folderOf(dir);
  return (await available(folder, io)) ? draftFiles(folder, io) : [];
}

export async function listDrafts(dir: string, part: Partial<FileIo> = {}) {
  const io = ioOf(part);
  const folder = folderOf(dir);
  const list: (
    | (DraftKey & Version & { saved: number })
    | { problem: DraftError["code"]; file: string }
  )[] = [];
  if (!(await available(folder, io))) return list;
  for (const name of await names(folder, io)) {
    try {
      const d = await open(folder, name, io);
      if (d) list.push({ agent: d.agent, id: d.id, ...d.version, saved: d.saved });
    } catch (e) {
      if (!(e instanceof DraftError)) throw e;
      list.push({ problem: e.code, file: name });
    }
  }
  return list;
}

/** Check a preview without creating a folder or reserving a slot. */
export async function validateDraftRecord(
  dir: string,
  key: DraftKey,
  draft: Draft,
  expected: string | null,
  io: FileIo,
) {
  encode(key, nameOf(key), draft);
  const folder = folderOf(dir);
  if (expected === null && (await available(folder, io))) await requireRoom(folder, io);
}

export async function saveDraft(
  dir: string,
  key: DraftKey,
  draft: Draft,
  expected: string | null,
  part: Partial<FileIo> = {},
  recheck?: () => Promise<void>,
): Promise<string> {
  const name = nameOf(key);
  const bytes = encode(key, name, draft);
  await change(dir, name, expected, bytes, ioOf(part), recheck);
  return hashOf(bytes);
}

export function discardDraft(
  dir: string,
  key: DraftKey,
  expected: string,
  part: Partial<FileIo> = {},
) {
  return change(dir, nameOf(key), expected, null, ioOf(part));
}

/** Discards a draft Kinetic can't read, for the creator (#401): named only by its file in this
    project's drafts folder, never a path. One that reads again is refused `changed` (review it);
    its request is marked discarded, as its key can't be read. */
export async function discardUnreadableDraft(
  dir: string,
  name: unknown,
  part: Partial<FileIo> = {},
) {
  if (typeof name !== "string" || !/^[a-f0-9]{64}\.json$/i.test(name))
    throw new DraftError("invalid");
  const io = ioOf(part);
  const folder = folderOf(dir);
  if (!(await available(folder, io))) throw new DraftError("missing");
  await withWriteLock(
    dir,
    async () => {
      const readable = await open(folder, name, io).then(
        (d) => (d ? "changed" : "missing"),
        (e) => {
          if (e instanceof DraftError && (e.code === "unreadable" || e.code === "oversize")) return;
          throw e;
        },
      );
      if (readable) throw new DraftError(readable);
      await endByName(folder, name, "discarded", io);
      try {
        await unlinkWithRetry(io, join(folder, name), async (path) => {
          await requireFolder(folder, io);
          await io.unlink(path);
        });
      } catch (e) {
        await endByName(folder, name, null, io).catch(() => {});
        throw e;
      }
      await syncFolder(folder);
    },
    { io },
  );
}

async function change(
  dir: string,
  name: string,
  expected: string | null,
  next: Buffer | null,
  io: FileIo,
  recheck?: () => Promise<void>,
) {
  const folder = folderOf(dir);
  const file = join(folder, name);
  try {
    // A link at the project root must stop us before the lock makes its own files.
    await available(folder, io);
    await withWriteLock(
      dir,
      async () => {
        const current = await open(folder, name, io);
        if (!current && expected !== null) throw new DraftError("missing");
        if (current && current.version.revision !== expected) throw new DraftError("changed");
        await recheck?.();
        if (!current) {
          if (!next) throw new DraftError("missing");
          await ensurePlainFolder(io, folder);
          const room = async () => {
            await requireFolder(folder, io);
            await requireRoom(folder, io);
            await recheck?.();
          };
          await room();
          return createStagedFile(file, next, stagedIo(folder, io), room);
        }
        if (next && current.version.interrupted) throw new DraftError("interrupted");
        return revise(file, current, next, io, recheck);
      },
      { io },
    );
  } catch (e) {
    if (e instanceof TargetChanged || (e as NodeJS.ErrnoException)?.code === "EEXIST")
      throw new DraftError("changed");
    throw e;
  }
}

async function revise(
  file: string,
  current: NonNullable<Awaited<ReturnType<typeof inspect>>>,
  next: Buffer | null,
  io: FileIo,
  checkProject?: () => Promise<void>,
) {
  const folder = dirname(file);
  let refused: { error: unknown } | undefined;
  const reread = async () => {
    try {
      await checkProject?.();
    } catch (error) {
      // The atomic writer retries failed reads. Revoked access or a changed
      // project must end this attempt, so report different bytes immediately.
      refused = { error };
      return Buffer.alloc(0); // A valid draft cannot be empty.
    }
    const found = await inspect(file, io);
    if (!found) throw new TargetChanged();
    // A matching revision may still be a different file. Changed bytes stop busy retries.
    if (found.bytes.equals(current.bytes)) await current.check(file);
    return found.bytes;
  };
  if (next) {
    return replaceStagedFile(file, current.bytes, next, stagedIo(folder, io), reread).catch((e) => {
      throw refused?.error ?? e;
    });
  }
  await unlinkWithRetry(io, file, async (path) => {
    if (!(await reread()).equals(current.bytes)) throw new TargetChanged();
    await io.unlink(path);
  });
  return syncFolder(folder);
}

/** The file project.json is, through links inside the project folder as an ordinary edit follows
    them. A link that leaves the folder isn't followed: `singleFile` refuses it. Throws
    `AsarPathError` for one through a name ending in .asar, before anything looks there. */
export async function projectFileOf(dir: string, part: Partial<FileIo> = {}) {
  const io = ioOf(part);
  const root = await io.realpath(dir).catch(() => resolve(dir));
  const at = await traceLinks(root, "project.json", { also: resolve(dir), readlink: io.readlink });
  return at.outside ? join(dir, "project.json") : at.path;
}

/** `singleFile` of project.json, for everything a draft does with it. A second hard link is the
    draft's own refusal `linked`: a write would split the two names without a word. A missing one
    is `badProject`. */
export async function singleProject(dir: string, io: FileIo) {
  const file = await projectFileOf(dir, io);
  const entry = await io.lstat(file).catch((e) => {
    throw e?.code === "ENOENT" ? new DraftError("badProject") : e;
  });
  if (entry.isFile() && "nlink" in entry && Number(entry.nlink) > 1) throw new DraftError("linked");
  return { file, ...(await singleFile(io, file)) };
}

/**
 * Use as trackWrite, under the writer's lock, after checking the creator's review and access.
 * Each attempt has its own generation. The hashes are evidence for comparing with disk only.
 * A crash or failed cleanup keeps the proposal marked until explicit review or discard.
 */
export async function stageDraftAcceptance(
  dir: string,
  key: DraftKey,
  review: { revision: string; project: Buffer; reviewedInterruption?: true },
  next: Buffer,
  part: Partial<FileIo> = {},
) {
  const io = ioOf(part);
  const folder = folderOf(dir);
  const name = nameOf(key);
  const file = join(folder, name);
  const current = await open(folder, name, io);
  if (!current) throw new DraftError("missing");
  if (current.version.revision !== review.revision) throw new DraftError("changed");
  if (current.version.interrupted && review.reviewedInterruption !== true)
    throw new DraftError("interrupted");

  const { file: project, ...original } = await singleProject(dir, io);
  const evidence = { before: hashOf(review.project), after: hashOf(next) };
  const unchanged = async () => {
    await requireFolder(folder, io);
    await original.check(project);
    const bytes = await io.readFile(project, review.project.length);
    await original.check(project);
    if (hashOf(bytes) !== evidence.before) throw new TargetChanged();
  };
  // The post-rename read must still name our own file, even if a copy has the same bytes.
  const marked = encode(key, name, current.draft, evidence);
  let ours: ReturnType<typeof entryGuard> | undefined;
  await revise(
    file,
    current,
    marked,
    {
      ...io,
      async writeNew(path, bytes) {
        await io.writeNew(path, bytes);
        await requireFolder(folder, io);
        ours = entryGuard(io, await io.lstat(path));
      },
    },
    unchanged,
  );
  const pending = await inspect(file, io);
  if (!ours || !pending?.bytes.equals(marked)) throw new TargetChanged();
  await ours(file);
  let settled = false;
  return async (written: boolean) => {
    if (settled) throw new TargetChanged();
    settled = true;
    // A failed rename can leave the outcome unknown. Restore the exact old review only
    // while the original project and our own marked file are both still in place.
    if (written) await revise(file, pending, null, io);
    else await revise(file, pending, current.bytes, io, unchanged);
  };
}

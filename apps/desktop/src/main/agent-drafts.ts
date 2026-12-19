/** Pending proposals (#401) live apart from the pruned request ledgers and revisions.
 * A project can supply these bytes. They never confer permission or carry review choices. */
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { jsonBytes } from "@kinetic/engine";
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
  writeTextAtomic,
} from "./atomic-file.js";
import { readCalls } from "./cli-apply.js";
import { ensurePlainFolder, kindOf, LOCAL_DIR } from "./local-folder.js";
import { hashOf } from "./revision-of.js";
import { withWriteLock } from "./write-lock.js";

/** Space for the original document and edits, at most 64 MiB of pending work per project. */
export const MAX_DRAFTS = 8;
export const MAX_DRAFT_BYTES = 8 * 1024 * 1024;

interface Key {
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
    readonly code: "invalid" | "unreadable" | "oversize" | "missing" | "changed" | "full",
  ) {
    super(`Draft ${code}`);
  }
}

function nameOf({ agent, id }: Key) {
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
  const { agent, id, draft } = record.parse(raw);
  if (nameOf({ agent, id }) !== name || !isWritableJson(raw)) throw new DraftError("invalid");
  const calls = readCalls(draft.steps.map(({ call }) => call));
  if ("refusal" in calls || calls.calls.some(prefCallOf)) throw new DraftError("invalid");
  return { agent, id, draft, revision: hashOf(bytes) };
}

function encode({ agent, id }: Key, name: string, draft: Draft) {
  if (jsonBytes(draft, MAX_DRAFT_BYTES) > MAX_DRAFT_BYTES) throw new DraftError("oversize");
  // The project writer preserves negative zero even in an operation's payload.
  const head = JSON.stringify({ version: 1, generation: randomUUID(), agent, id });
  const result = setMemberAt(head, ["draft"], draft);
  if ("problem" in result) throw new DraftError("invalid");
  const bytes = Buffer.from(result.text);
  if (bytes.length > MAX_DRAFT_BYTES) throw new DraftError("oversize");
  try {
    decode(bytes, name);
  } catch {
    throw new DraftError("invalid");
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

async function names(folder: string, io: FileIo) {
  const files = (await io.readdir(folder)).filter((s) => /^[a-f0-9]{64}\.json$/i.test(s));
  if (files.length > MAX_DRAFTS) throw new DraftError("full");
  return files.sort();
}

async function inspect(path: string, io: FileIo) {
  const folder = dirname(path);
  if (!(await available(folder, io))) return null;
  const stat = async (file: string) => {
    const entry = await io.lstat(file);
    if (!entry.isFile() || entry.isSymbolicLink() || ("nlink" in entry && entry.nlink !== 1))
      throw new TargetChanged();
    if (entry.size > MAX_DRAFT_BYTES) throw new DraftError("oversize");
    return entry;
  };
  const entry = await stat(path).catch((e) => {
    if (e?.code !== "ENOENT") throw e;
    return null;
  });
  if (!entry) return null;
  const check = entryGuard({ ...io, lstat: stat }, entry);
  const read = async () => {
    const bytes = await io.readFile(path, MAX_DRAFT_BYTES);
    if (bytes.length > MAX_DRAFT_BYTES) throw new DraftError("oversize");
    if (!(await available(folder, io))) throw new TargetChanged();
    await check(path);
    return bytes;
  };
  const bytes = await read();
  const unchanged = async () => {
    if (!(await available(folder, io))) throw new TargetChanged();
    await check(path);
    if (!(await read()).equals(bytes)) throw new TargetChanged();
  };
  return { bytes, unchanged, entry };
}

async function open(folder: string, name: string, io: FileIo) {
  try {
    const file = await inspect(join(folder, name), io);
    return file && { ...decode(file.bytes, name), unchanged: file.unchanged };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "EFBIG" || code === "oversize") throw new DraftError("oversize");
    throw new DraftError("unreadable");
  }
}

/** Also usable while the project writer already holds the lock for review. */
export async function readDraft(dir: string, key: Key, io: Partial<FileIo> = {}) {
  const d = await open(folderOf(dir), nameOf(key), ioOf(io));
  return d && { draft: d.draft, revision: d.revision };
}

export async function listDrafts(dir: string, part: Partial<FileIo> = {}) {
  const io = ioOf(part);
  const folder = folderOf(dir);
  const list: ((Key & { revision: string }) | { problem: DraftError["code"] })[] = [];
  if (!(await available(folder, io))) return list;
  for (const name of await names(folder, io)) {
    try {
      const d = await open(folder, name, io);
      if (d) list.push({ agent: d.agent, id: d.id, revision: d.revision });
    } catch (e) {
      if (!(e instanceof DraftError)) throw e;
      list.push({ problem: e.code });
    }
  }
  return list;
}

export async function saveDraft(
  dir: string,
  key: Key,
  draft: Draft,
  expected: string | null,
  part: Partial<FileIo> = {},
): Promise<string> {
  const name = nameOf(key);
  const bytes = encode(key, name, draft);
  await change(dir, name, expected, bytes, ioOf(part));
  return hashOf(bytes);
}

export function discardDraft(dir: string, key: Key, expected: string, part: Partial<FileIo> = {}) {
  return change(dir, nameOf(key), expected, null, ioOf(part));
}

async function write(file: string, next: Buffer, io: FileIo, unchanged?: () => Promise<void>) {
  const folder = dirname(file);
  // Claim the temporary name exclusively. A failed claim leaves nothing of ours to remove.
  let staged: ReturnType<typeof entryGuard> | undefined;
  const clean = async (tmp: string) => {
    const check = staged;
    if (!check) return;
    await unlinkWithRetry(io, tmp, async (path) => {
      if (!(await available(folder, io))) throw new DraftError("changed");
      await check(path);
      await io.unlink(path);
    });
  };
  await writeTextAtomic(
    file,
    next,
    {
      ...io,
      async writeFile(tmp, data) {
        if (!(await available(folder, io))) throw new TargetChanged();
        await io.writeNew(tmp, data);
        const made = await inspect(tmp, io);
        if (!made?.bytes.equals(next)) throw new TargetChanged();
        staged = entryGuard(io, made.entry);
      },
      rm: clean,
      async rename(tmp, to) {
        if (!staged || !(await available(folder, io))) throw new DraftError("changed");
        await staged(tmp);
        if (unchanged) {
          await unchanged();
          return io.rename(tmp, to);
        }
        try {
          await io.link(tmp, to);
        } catch (e) {
          // A rename after a name check could silently replace a competing writer.
          const code = (e as NodeJS.ErrnoException)?.code;
          if (!["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(code ?? "")) throw e;
          if (!(await available(folder, io))) throw new DraftError("changed");
          await io.writeNew(to, next);
        }
        // An extra hard link would make the record unreadable at the next open.
        await clean(tmp);
      },
    },
    { follow: false },
  );
}

async function change(
  dir: string,
  name: string,
  expected: string | null,
  next: Buffer | null,
  io: FileIo,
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
        if (current && current.revision !== expected) throw new DraftError("changed");
        if (!next) {
          if (!current) throw new DraftError("missing");
          await unlinkWithRetry(io, file, async (p) => {
            await current.unchanged();
            await io.unlink(p);
          });
          return syncFolder(folder);
        }
        if (!current) {
          await ensurePlainFolder(io, folder);
          if ((await names(folder, io)).length >= MAX_DRAFTS) throw new DraftError("full");
        }
        await write(file, next, io, current?.unchanged);
      },
      { io },
    );
  } catch (e) {
    if (e instanceof TargetChanged || (e as NodeJS.ErrnoException)?.code === "EEXIST")
      throw new DraftError("changed");
    throw e;
  }
}

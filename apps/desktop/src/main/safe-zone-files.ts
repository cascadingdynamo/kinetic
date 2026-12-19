/**
 * Editor file operations. Main chooses the library directory and both native dialog paths.
 * A page can only identify a listed file and can replace it only with its opening revision.
 */
import { createHmac, randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { DEVICES, readZoneSetFile, writeZoneSetFile, type ZoneSet } from "@kinetic/project";
import type { SafeZoneResult, SafeZoneSource } from "../shared/safe-zone-files.js";
import {
  entryGuard,
  type FileIo,
  REAL_IO,
  replaceIfUnchanged,
  syncFolder,
  TargetChanged,
  tempBeside,
} from "./atomic-file.js";
import { WriteQueue } from "./keyed-file.js";
import {
  isBareName,
  isSetName,
  parseSafeZoneBytes,
  readReason,
  SAFE_ZONES_FILE_MAX,
  SAFE_ZONES_FILES_MAX,
  safeZoneNames,
} from "./library.js";

const refuse = (reason: string) => ({ ok: false, reason }) as const;
const code = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;
const changed = () => refuse("The file changed or was removed. Reopen the set or export a copy.");
class LibraryProblem extends Error {}

function writeFailure(e: unknown) {
  if (e instanceof LibraryProblem) return refuse(e.message);
  const c = code(e);
  if (e instanceof TargetChanged || c === "ENOENT") return changed();
  if (c === "EACCES" || c === "EPERM" || c === "EROFS")
    return refuse(
      "Kinetic needs permission to write here. Allow writing or choose another folder.",
    );
  if (c === "ENOSPC" || c === "EDQUOT") return refuse("Free some disk space and try again.");
  if (c === "EEXIST") return refuse("A file already has this name. Choose another name.");
  return refuse(`The file couldn't be saved (${c ?? "unknown error"}). Try another folder.`);
}

function encode(set: ZoneSet): SafeZoneResult<{ bytes: Buffer }> {
  if (!set || typeof set !== "object" || Array.isArray(set))
    return refuse("Choose a safe-zone set to save.");
  const r = writeZoneSetFile(set, DEVICES);
  if (!r.ok) return r;
  // Keep hand-edited sets readable. Indentation alone must never put a set over the limit.
  let bytes = Buffer.from(`${JSON.stringify(r.file, null, 2)}\n`);
  if (bytes.length > SAFE_ZONES_FILE_MAX) bytes = Buffer.from(JSON.stringify(r.file));
  if (bytes.length > SAFE_ZONES_FILE_MAX)
    return refuse(`Reduce the set to ${SAFE_ZONES_FILE_MAX / 1024} KB or less and try again.`);
  return { ok: true, bytes };
}

function decode(bytes: Buffer): SafeZoneResult<{ set: ZoneSet }> {
  const parsed = parseSafeZoneBytes(bytes);
  if ("error" in parsed) return refuse(parsed.error);
  // Only the chooser assigns registry ids, once all file names are known.
  return readZoneSetFile(parsed.json, "draft", DEVICES);
}

/** Refuse a link at either library level, including before making a missing child. */
async function libraryNames(dir: string, create: boolean, io: FileIo) {
  for (const folder of [dirname(dir), dir]) {
    if (create) {
      await io.mkdir(folder, false).catch((e) => {
        if (code(e) !== "EEXIST") throw e;
      });
    }
    if (!(await io.lstat(folder)).isDirectory())
      throw new LibraryProblem(
        "Use regular folders for the safe zones library. Move any file or link in the way.",
      );
  }
  return safeZoneNames(await io.readdir(dir));
}

async function checkRoom(dir: string, io: FileIo, create: boolean) {
  if ((await libraryNames(dir, create, io)).length >= SAFE_ZONES_FILES_MAX)
    throw new LibraryProblem(
      `Kinetic reads up to ${SAFE_ZONES_FILES_MAX} files. Move a set out of the folder first.`,
    );
}

/** Bind the snapshot to this session, file and exact bytes without retaining open documents. */
const sessionKey = randomBytes(32);
async function snapshot(dir: string, file: string, io: FileIo) {
  if (typeof file !== "string" || !isBareName(file)) throw new TargetChanged();
  const names = await libraryNames(dir, false, io);
  if (!names.slice(0, SAFE_ZONES_FILES_MAX).includes(file)) throw new TargetChanged();
  const path = join(dir, file);
  const entry = await io.lstat(path);
  if (!entry.isFile()) throw new TargetChanged();
  const bytes = await io.readFile(path, SAFE_ZONES_FILE_MAX);
  await entryGuard(io, entry)(path);
  const revision = createHmac("sha256", sessionKey)
    .update(JSON.stringify([path, entry.dev, entry.ino]))
    .update(bytes)
    .digest("hex");
  return { path, bytes, revision };
}

export async function openSafeZoneSet(
  dir: string,
  file: string,
): Promise<SafeZoneResult<{ set: ZoneSet; source: SafeZoneSource }>> {
  try {
    const { bytes, revision } = await snapshot(dir, file, REAL_IO);
    const r = decode(bytes);
    return r.ok ? { ...r, source: { file, revision } } : r;
  } catch (e) {
    if (e instanceof LibraryProblem) return refuse(e.message);
    if (e instanceof TargetChanged || code(e) === "ENOENT")
      return refuse("Choose an existing file in the safe zones folder. Links can't be edited.");
    return refuse(readReason(e));
  }
}

/** A picked file is a draft. It never supplies a destination for a later save. */
export async function importSafeZoneSet(path: string): Promise<SafeZoneResult<{ set: ZoneSet }>> {
  try {
    if (!isAbsolute(path) || !(await REAL_IO.lstat(path)).isFile())
      return refuse("Choose a regular safe-zone file.");
    return decode(await REAL_IO.readFile(path, SAFE_ZONES_FILE_MAX));
  } catch (e) {
    return refuse(readReason(e));
  }
}

/** Publish the flushed copy in one step on volumes that support hard links. */
async function create(
  path: string,
  bytes: Buffer,
  io: FileIo,
  recheck?: () => Promise<void>,
): Promise<void> {
  const tmp = tempBeside(path, true);
  await io.writeNew(tmp, bytes);
  try {
    await recheck?.();
    try {
      await io.link(tmp, path);
    } catch (e) {
      // A check followed by rename could replace a file someone just saved.
      if (!["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(code(e) ?? "")) throw e;
      await recheck?.();
      await io.writeNew(path, bytes);
    }
  } finally {
    await io.rm(tmp).catch(() => {});
  }
  await syncFolder(dirname(path));
}

// One app instance owns the library. Serialize the count check and each revision check through
// publication so two windows cannot both use the last slot or replace the same opening revision.
const writes = new WriteQueue();

export function saveSafeZoneSet(
  dir: string,
  set: ZoneSet,
  source: SafeZoneSource | null,
  io: FileIo = REAL_IO,
): Promise<SafeZoneResult<{ file: string }>> {
  return writes.run(async () => {
    const encoded = encode(set);
    if (!encoded.ok) return encoded;
    try {
      if (source === null) {
        await checkRoom(dir, io, true);
        const file = `set-${randomBytes(8).toString("hex")}.json`;
        await create(join(dir, file), encoded.bytes, io, () => checkRoom(dir, io, false));
        return { ok: true, file };
      }
      if (!source || typeof source.revision !== "string") return changed();
      const { file, revision } = source;
      const current = async () => {
        const found = await snapshot(dir, file, io);
        if (found.revision !== revision) throw new TargetChanged();
        return found;
      };
      const before = await current();
      // Claim even the temporary name exclusively. A failed claim leaves no file of ours to remove.
      let staged: string | undefined;
      const result = await replaceIfUnchanged(
        before.path,
        before.bytes,
        encoded.bytes,
        {
          ...io,
          readFile: async () => (await current()).bytes,
          writeFile: async (path, bytes) => {
            await io.writeNew(path, bytes);
            staged = path;
          },
          rm: async (path) => {
            if (path === staged) await io.rm(path);
          },
        },
        (_step, e) => writeFailure(e),
      );
      if (result === "changed") return changed();
      return result === "written" ? { ok: true, file } : result;
    } catch (e) {
      return writeFailure(e);
    }
  });
}

export async function exportSafeZoneSet(
  dir: string,
  path: string,
  set: ZoneSet,
): Promise<SafeZoneResult> {
  const encoded = encode(set);
  if (!encoded.ok) return encoded;
  const file = basename(path);
  if (!isAbsolute(path) || !isSetName(file) || !isBareName(file) || file.includes(":"))
    return refuse("Choose a new file name ending in .json.");
  try {
    const folder = dirname(path);
    if (!(await REAL_IO.lstat(folder)).isDirectory())
      return refuse("Choose a folder to export to. Links can't be used.");
    const destination = await REAL_IO.realpath(folder);
    const library = await REAL_IO.realpath(dir).catch((e) => {
      if (code(e) !== "ENOENT") throw e;
      return undefined;
    });
    if (library && relative(library, destination) === "")
      return refuse("Use Save to add a set to the safe zones folder.");
    await create(join(destination, file), encoded.bytes, REAL_IO);
    return { ok: true };
  } catch (e) {
    return writeFailure(e);
  }
}

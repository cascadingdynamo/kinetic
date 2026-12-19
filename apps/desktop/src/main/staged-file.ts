/** Keep the temporary file ours through the destination checks and any busy retries. */
import { dirname } from "node:path";
import {
  entryGuard,
  type FileIo,
  replaceIfUnchanged,
  syncFolder,
  TargetChanged,
  tempBeside,
  unlinkWithRetry,
} from "./atomic-file.js";

type Entry = Awaited<ReturnType<FileIo["lstat"]>>;

function checkedTime(entry: Entry, allowLinks = false) {
  if (
    entry.dev === undefined ||
    !entry.ino ||
    entry.ino < 0 ||
    !entry.isFile() ||
    entry.isSymbolicLink() ||
    (!allowLinks && "nlink" in entry && entry.nlink !== 1)
  )
    throw new TargetChanged();
  return "ctimeMs" in entry && typeof entry.ctimeMs === "number" ? entry.ctimeMs : undefined;
}

// Keep identity through the entire save. Compare change times across each read,
// since our own chmod, link and unlink can change them between reads.
function readGuard(io: FileIo, original: Entry, allowLinks: boolean, since?: number) {
  let start = since;
  const lstat: FileIo["lstat"] = async (p) => {
    const entry = await io.lstat(p);
    const now = checkedTime(entry, allowLinks);
    if (start !== undefined && start !== now) throw new TargetChanged();
    start ??= now;
    return entry;
  };
  return entryGuard({ ...io, lstat }, original);
}

/** Editing a file with another name would silently split the two copies. */
export async function singleFile(io: FileIo, path: string) {
  const entry = await io.lstat(path);
  return { entry, check: readGuard(io, entry, false, checkedTime(entry)) };
}

/** Publication succeeded, but a second name still prevents editing the file. */
export class PublishedWithTemporaryLink extends Error {
  constructor(
    readonly file: string,
    readonly temporary: string,
  ) {
    super("The published file still has its temporary link");
  }
}

async function claim(tmp: string, bytes: Buffer, io: FileIo) {
  await io.writeNew(tmp, bytes);
  const made = await singleFile(io, tmp);
  if (made.entry.size !== bytes.length) throw new TargetChanged();

  async function check(path: string, beside?: () => Promise<void>, allowLinks = false) {
    const guard = readGuard(io, made.entry, allowLinks);
    // Size and mtime can survive a rewrite. A name can also change during the read.
    await guard(path);
    if (!(await io.readFile(path, bytes.length)).equals(bytes)) throw new TargetChanged();
    if (beside) await beside();
    await guard(path);
  }

  const remove = () =>
    unlinkWithRetry(io, tmp, async (path) => {
      // After a successful link both names point to our file.
      await check(path, undefined, true);
      await io.unlink(path);
    });
  async function linked(path: string) {
    // A failed unlink may also mean someone replaced the temporary name.
    try {
      await check(path, () => entryGuard(io, made.entry)(tmp), true);
      return true;
    } catch {
      return false;
    }
  }
  return { check, remove, linked };
}

/** Publish the flushed copy in one step on volumes that support hard links. */
export async function createStagedFile(
  path: string,
  bytes: Buffer,
  io: FileIo,
  recheck?: () => Promise<void>,
): Promise<void> {
  const tmp = tempBeside(path, true);
  const stage = await claim(tmp, bytes, io);
  let linked = false;
  let cleanupFailed = false;
  try {
    await stage.check(tmp, recheck);
    try {
      await io.link(tmp, path);
      linked = true;
    } catch (e) {
      // A check followed by rename could replace a file someone just saved.
      const code = (e as NodeJS.ErrnoException)?.code;
      if (!["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(code ?? "")) throw e;
      await recheck?.();
      await io.writeNew(path, bytes);
    }
  } finally {
    await stage.remove().catch(() => {
      cleanupFailed = true;
    });
  }
  await syncFolder(dirname(path));
  // A cleanup failure can leave a second name, which would prevent a later edit.
  if (linked) {
    if (cleanupFailed && (await stage.linked(path)))
      throw new PublishedWithTemporaryLink(path, tmp);
    await stage.check(path);
  }
}

/** The caller checks the destination's revision. Recheck our source on every rename. */
export async function replaceStagedFile(
  file: string,
  before: Buffer,
  next: Buffer,
  io: FileIo,
  current: () => Promise<Buffer>,
): Promise<void> {
  let stage: Awaited<ReturnType<typeof claim>> | undefined;
  let modeFailure: { error: unknown } | undefined;
  const destination = await singleFile(io, file);
  const result = await replaceIfUnchanged(
    file,
    before,
    next,
    {
      ...io,
      async writeFile(tmp) {
        stage = await claim(tmp, next, io);
      },
      async chmod(tmp, mode) {
        try {
          if (!stage) throw new TargetChanged();
          await stage.check(tmp);
          await io.chmod(tmp, mode);
        } catch (error) {
          // The atomic writer normally treats the original mode as best effort.
          modeFailure = { error };
        }
      },
      async readFile() {
        if (modeFailure) throw modeFailure.error;
        return current();
      },
      async rename(tmp, path) {
        if (!stage) throw new TargetChanged();
        // Check both names after both reads. The rename itself is a separate filesystem step.
        await stage.check(tmp, () => destination.check(path));
        await io.rename(tmp, path);
      },
      async rm() {
        await stage?.remove();
      },
    },
    (_step, error) => {
      throw error;
    },
  );
  if (result === "changed") throw new TargetChanged();
}

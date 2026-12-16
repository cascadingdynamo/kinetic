/**
 * The project's cache folder (plan Task 39): `<project>/.kinetic/cache/<name>`, view data the page
 * can make again at any time (a sound's waveform peaks, keyed by the file's hash). Never project
 * data: `.kinetic` is made with its `.gitignore` (`*`, `ensureLocalFolder`), nothing here is in
 * project.json or the history, and a lost or broken cache file only costs making it again.
 *
 * A name is one plain file name (letters, digits, `.`, `-`, `_`; no path part, not hidden).
 * Nothing is read or written through a link a shared project brings: `.kinetic` and `cache` must
 * be plain folders (`ensurePlainFolder`), a cache file that is a link reads as none, and a write
 * goes to a new file renamed over the name (a link there is replaced, never followed).
 */
import { join } from "node:path";
import { isWaveformCache, MAX_PEAK_BYTES } from "../shared/waveform-cache.js";
import { type FileIo, writeTextAtomic } from "./atomic-file.js";
import { ioOf } from "./keyed-file.js";
import { ensureLocalFolder, ensurePlainFolder, kindOf, LOCAL_DIR } from "./project-local.js";

export const CACHE_DIR = "cache";

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Refuses a name that isn't one plain file name. */
function checkName(name: unknown): string {
  if (typeof name !== "string" || !NAME.test(name) || name.includes(".."))
    throw new Error("A cache file's name is one plain file name");
  return name;
}

/** The cache file `name`'s bytes, or null when there is none (or it, or a folder on its way, isn't
    a plain file or folder). */
export async function readCache(
  io: Partial<FileIo>,
  projectDir: string,
  name: unknown,
): Promise<Uint8Array | null> {
  const file = checkName(name);
  const local = join(projectDir, LOCAL_DIR);
  const folder = join(local, CACHE_DIR);
  if ((await kindOf(io, local)) !== "dir" || (await kindOf(io, folder)) !== "dir") return null;
  const path = join(folder, file);
  const fs = ioOf(io);
  if (isWaveformCache(file)) {
    try {
      const st = await fs.lstat(path);
      if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_PEAK_BYTES) return null;
      // The file may have grown or been replaced. Bound the read itself, and
      // check what the injected reader handed back before copying it for IPC.
      const bytes = await fs.readFile(path, MAX_PEAK_BYTES);
      return bytes.length > MAX_PEAK_BYTES ? null : new Uint8Array(bytes);
    } catch {
      return null;
    }
  }
  if ((await kindOf(io, path)) !== "file") return null;
  try {
    return new Uint8Array(await fs.readFile(path));
  } catch {
    return null; // gone meanwhile
  }
}

/** Writes the cache file `name` (making `.kinetic` and `cache` if needed). */
export async function writeCache(
  io: Partial<FileIo>,
  projectDir: string,
  name: unknown,
  bytes: Uint8Array,
): Promise<void> {
  const file = checkName(name);
  const local = join(projectDir, LOCAL_DIR);
  const folder = join(local, CACHE_DIR);
  await ensureLocalFolder(io, local);
  await ensurePlainFolder(io, folder);

  const fs = ioOf(io);
  // Only the old writer used these names. Never sweep a live atomic writer's temp file.
  for (const name of await fs.readdir(folder).catch(() => [])) {
    if (/^\.partial-\d+-[a-f0-9]{8}$/.test(name))
      await fs.unlink(join(folder, name)).catch(() => {});
  }
  await writeTextAtomic(join(folder, file), bytes, fs, { follow: false });
}

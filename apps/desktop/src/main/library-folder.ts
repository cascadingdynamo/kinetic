/**
 * "Show Safe Zones Folder": opens the user's safe-zone library folder in the file manager, making
 * it first if it is missing. This is the only place the library code writes anything, and all it
 * writes is that one empty folder (and its missing parents) at the fixed path main chose
 * (`safeZonesDir(userData)`); the page passes no path. It never writes, moves or removes a file.
 * Reading stays in `library.ts`, which writes nothing.
 */
import * as fsp from "node:fs/promises";

const code = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;

/** Opens a folder in the file manager; resolves to "" or to a failure message (`shell.openPath`). */
export type OpenFolder = (dir: string) => Promise<string>;

/**
 * Makes `dir` if it is missing, then opens it with `reveal`. Rejects with one plain sentence, ready
 * for "Couldn't show the safe zones folder: <reason>".
 */
export async function showSafeZonesFolder(dir: string, reveal: OpenFolder): Promise<void> {
  try {
    await fsp.mkdir(dir, { recursive: true });
    const st = await fsp.stat(dir);
    if (!st.isDirectory()) throw Object.assign(new Error("not a folder"), { code: "ENOTDIR" });
  } catch (e) {
    const c = code(e);
    if (c === "EEXIST" || c === "ENOTDIR") throw new Error("It's a file, not a folder.");
    if (c === "EACCES" || c === "EPERM")
      throw new Error("Kinetic isn't allowed to make it (permission denied).");
    throw new Error(`It couldn't be made (${c ? `error ${c}` : "unknown error"}).`);
  }
  const failure = await reveal(dir);
  if (failure) throw new Error(`The file manager didn't start (${failure}).`);
}

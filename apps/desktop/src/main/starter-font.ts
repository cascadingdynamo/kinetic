/**
 * The starter font (Inter Bold) copied into a project that has none, for Add Text. It ships as a
 * resource with its licence, and both are copied: a shared project is a copy the licence covers
 * too. Never over a file that is there: the same bytes are used as they are, another file's name
 * is passed over (`Inter-Bold-2.ttf`), compared without case so a project works on every system.
 */
import { join, parse } from "node:path";
import type { StarterFontAnswer } from "../shared/bridge.js";
import type { FileIo } from "./atomic-file.js";
import { ensurePlainFolder, NotAFolderError } from "./local-folder.js";
import { createStagedFile, PublishedWithTemporaryLink } from "./staged-file.js";

const FONT = "Inter-Bold.ttf";

class ProjectClosed extends Error {}

/** Whether `path` is a plain file holding exactly `bytes`; one that can't be read isn't. */
async function holds(io: FileIo, path: string, bytes: Buffer): Promise<boolean> {
  try {
    const at = await io.lstat(path);
    return (
      at.isFile() &&
      at.size === bytes.length &&
      (await io.readFile(path, bytes.length)).equals(bytes)
    );
  } catch {
    return false;
  }
}

/** Puts `bytes` in `folder` under `name` or the next free one; the name it has there. */
async function place(
  io: FileIo,
  folder: string,
  name: string,
  bytes: Buffer,
  recheck: () => Promise<void>,
): Promise<string> {
  const there = new Map((await io.readdir(folder)).map((n) => [n.toLowerCase(), n]));
  const { name: stem, ext } = parse(name);
  for (let n = 1; ; n++) {
    const wanted = n === 1 ? name : `${stem}-${n}${ext}`;
    let taken = there.get(wanted.toLowerCase());
    if (taken === undefined) {
      try {
        await createStagedFile(join(folder, wanted), bytes, io, recheck);
        return wanted;
      } catch (e) {
        if (e instanceof PublishedWithTemporaryLink) return wanted; // in place all the same
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        taken = wanted; // saved there since the folder was read
      }
    }
    if (await holds(io, join(folder, taken), bytes)) return taken;
  }
}

/** Copies the font and its licence from `source` into the project at `dir` while `stillOpen`. */
export async function copyStarterFont(
  dir: string,
  source: string,
  io: FileIo,
  stillOpen: () => boolean,
): Promise<StarterFontAnswer> {
  const recheck = async () => {
    if (!stillOpen()) throw new ProjectClosed();
  };
  try {
    const font = await io.readFile(join(source, FONT));
    const licence = await io.readFile(join(source, "LICENSE.txt"));
    await recheck();
    const folder = join(dir, "assets", "fonts");
    await ensurePlainFolder(io, join(dir, "assets"));
    await ensurePlainFolder(io, folder);
    // the licence first: the font is never there without it
    await place(io, folder, "Inter-LICENSE.txt", licence, recheck);
    return { path: `assets/fonts/${await place(io, folder, FONT, font, recheck)}` };
  } catch (e) {
    if (e instanceof ProjectClosed) return { problem: "closed" };
    if (e instanceof NotAFolderError) return { problem: "notFolder" };
    const code = (e as NodeJS.ErrnoException).code ?? "unknown";
    if (code === "ENOSPC" || code === "EDQUOT") return { problem: "diskFull", code };
    if (code === "EROFS" || code === "EACCES" || code === "EPERM")
      return { problem: "readOnly", code };
    return { problem: "failed", code };
  }
}

/**
 * The starter fonts (shared/starter-fonts.ts) for the page, and the copying of one into a project (Add
 * Text, the Inspector's font list). Each ships as a resource with its licence, and both are copied:
 * a shared project is a copy the licence covers too. Never over a file that is there: the same
 * bytes are used as they are, another file's name is passed over (`Inter-Bold-2.ttf`), compared
 * without case so a project works on every system.
 */
import { basename, join, parse } from "node:path";
import type { StarterFontAnswer } from "../shared/bridge.js";
import { STARTER_FONTS, type StarterFont } from "../shared/starter-fonts.js";
import type { LoadAsset } from "../worker/protocol.js";
import type { FileIo } from "./atomic-file.js";
import { ensurePlainFolder, NotAFolderError } from "./local-folder.js";
import { hashOf } from "./revision-of.js";
import { createStagedFile, PublishedWithTemporaryLink } from "./staged-file.js";

/** The folder of a resource (`resourceFolder` for this app). */
export type ResourceFolder = (resource: string) => string;

/** The starter fonts' files for the page, each `id` its name. One that can't be read is left out,
    and told to `unread`: it couldn't be copied either. */
export async function readStarterFonts(
  folderOf: ResourceFolder,
  io: FileIo,
  unread: (font: string, error: unknown) => void,
): Promise<LoadAsset[]> {
  const read = STARTER_FONTS.map(async (f): Promise<LoadAsset[]> => {
    try {
      const bytes = new Uint8Array(await io.readFile(join(folderOf(f.resource), f.font)));
      return [{ id: f.name, kind: "font", bytes, contentHash: hashOf(bytes) }];
    } catch (e) {
      unread(f.name, e);
      return [];
    }
  });
  return (await Promise.all(read)).flat();
}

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

/** Copies `starter` and its licence into the project at `dir` while `stillOpen`. */
export async function copyStarterFont(
  dir: string,
  starter: StarterFont,
  folderOf: ResourceFolder,
  io: FileIo,
  stillOpen: () => boolean,
): Promise<StarterFontAnswer> {
  const recheck = async () => {
    if (!stillOpen()) throw new ProjectClosed();
  };
  try {
    const source = folderOf(starter.resource);
    const font = await io.readFile(join(source, starter.font));
    const licence = await io.readFile(join(source, starter.licence));
    await recheck();
    const folder = join(dir, "assets", "fonts");
    await ensurePlainFolder(io, join(dir, "assets"));
    await ensurePlainFolder(io, folder);
    const file = basename(starter.font);
    // the licence first, under the font's name (Inter-LICENSE.txt): the font is never without it
    const licenceFile = `${file.split("-")[0]}-${basename(starter.licence)}`;
    await place(io, folder, licenceFile, licence, recheck);
    return { path: `assets/fonts/${await place(io, folder, file, font, recheck)}` };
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

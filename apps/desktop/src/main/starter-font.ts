/**
 * The starter fonts (shared/starter-fonts.ts) for the page, and the copying of one into a project (Add
 * Text, the Inspector's font list). Each ships as a resource with its licence, and both are copied:
 * a shared project is a copy the licence covers too. Never over a file that is there: the same
 * bytes are used as they are, another file's name is passed over (`Inter-Bold-2.ttf`), compared
 * without case so a project works on every system.
 */
import { basename, extname, join, parse } from "node:path";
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

/** Puts `bytes` in `folder` under `name` or the next free one: the name it has there, and whether
    this `made` the file. */
async function place(
  io: FileIo,
  folder: string,
  name: string,
  bytes: Buffer,
  recheck?: () => Promise<void>,
): Promise<{ name: string; made: boolean }> {
  const there = new Map((await io.readdir(folder)).map((n) => [n.toLowerCase(), n]));
  const { name: stem, ext } = parse(name);
  for (let n = 1; ; n++) {
    const wanted = n === 1 ? name : `${stem}-${n}${ext}`;
    let taken = there.get(wanted.toLowerCase());
    if (taken === undefined) {
      try {
        await createStagedFile(join(folder, wanted), bytes, io, recheck);
        return { name: wanted, made: true };
      } catch (e) {
        // in place all the same
        if (e instanceof PublishedWithTemporaryLink) return { name: wanted, made: true };
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        taken = wanted; // saved there since the folder was read
      }
    }
    if (await holds(io, join(folder, taken), bytes)) return { name: taken, made: false };
  }
}

/** Puts `starter`'s licence in `folder` under the font's own name (Inter-LICENSE.txt), unless it is
    there under its own, as in the Example. What takes it away again, if this made it: not while a
    font of that name is there, which needs it too. */
export async function placeLicence(
  folder: string,
  starter: StarterFont,
  folderOf: ResourceFolder,
  io: FileIo,
  recheck?: () => Promise<void>,
): Promise<() => Promise<void>> {
  const bytes = await io.readFile(join(folderOf(starter.resource), starter.licence));
  if (await holds(io, join(folder, basename(starter.licence)), bytes)) return async () => {};
  const family = `${basename(starter.font).split("-")[0]}-`;
  const { name, made } = await place(
    io,
    folder,
    family + basename(starter.licence),
    bytes,
    recheck,
  );
  return async () => {
    if (!made || !(await holds(io, join(folder, name), bytes))) return;
    const ofFamily = (n: string) => n.startsWith(family) && n.endsWith(extname(starter.font));
    if (!(await io.readdir(folder)).some(ofFamily)) await io.unlink(join(folder, name));
  };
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
    const font = await io.readFile(join(folderOf(starter.resource), starter.font));
    await recheck();
    const folder = join(dir, "assets", "fonts");
    await ensurePlainFolder(io, join(dir, "assets"));
    await ensurePlainFolder(io, folder);
    // the licence first: the font is never without it
    await placeLicence(folder, starter, folderOf, io, recheck);
    const { name } = await place(io, folder, basename(starter.font), font, recheck);
    return { path: `assets/fonts/${name}` };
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

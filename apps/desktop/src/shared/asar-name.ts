/**
 * Names that Electron's `node:fs` takes for an archive. Main opens `x.asar/a.png` as a file inside
 * the archive `x.asar`, not as the disk has it, so where such a path leads can't be told from the
 * disk. Project paths through such a name are refused (`main/way-out.ts`, `codeFileRefusal`).
 */
import { quoted, type Sentence, say } from "@kinetic/engine";
import { ownText } from "./strings/index.js";

/** Whether a file or folder called `name` counts as an archive: Electron asks for the ending `.asar`
    in any case. The dots and spaces after it are ones Windows drops from a name. */
export const isAsarName = (name: string): boolean => /\.asar[. ]*$/iu.test(name);

/** The first part of `path` (`/` between the parts) with such a name, as the path to it, or null. */
export function asarItem(path: string): string | null {
  const parts = path.split("/");
  const at = parts.findIndex(isAsarName);
  return at < 0 ? null : parts.slice(0, at + 1).join("/");
}

/** Why the project's file or folder `item` can't be used, and what to do about it. A long path is
    named by its end: that part is the one to rename. */
export function asarRefusal(item: string): Sentence {
  const shown = quoted(item.length > 60 ? `…${item.slice(-59)}` : item);
  return say`${ownText("project.asar.what")} ${ownText("project.asar.fix", { item: say`${shown}` })}`;
}

import { quoted, type Sentence, say } from "@kinetic/engine";
/**
 * The one rule for an asset's `path` in project.json: relative to the project folder, with "/"
 * between folders, so the same file opens on Windows and Linux and never points outside the
 * project. Every operation result that writes a new or changed asset path is held to it
 * (`operations/rules.ts`).
 */

/** Why `path` is not a safe asset path, in plain words, or null when it is. */
export function assetPathProblem(path: string): Sentence | null {
  const shown = quoted(path);
  if (path === "") return say`The asset path is empty: give the file's place in the project folder`;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds
  if (/[\u0000-\u001f\u007f]/.test(path))
    return say`The asset path ${shown} has a control character in it`;
  if (path.startsWith("/") || path.startsWith("\\\\") || /^[A-Za-z]:/.test(path))
    return say`The asset path ${shown} must be relative to the project folder, like "images/logo.png"`;
  if (path.includes("\\"))
    return say`The asset path ${shown} must use "/" between folders, like "images/logo.png"`;
  const parts = path.split("/");
  if (parts.includes(".."))
    return say`The asset path ${shown} can't go up a folder with "..": the file must be inside the project folder`;
  if (parts.includes(""))
    return say`The asset path ${shown} has an empty part (two "/" in a row, or a "/" at the end)`;
  // ".", ". " and ".. " name no file: the folder itself, or (trimmed by Windows) the one above
  if (parts.some((x) => /^[. ]+$/.test(x)))
    return say`The asset path ${shown} has a part made of only dots or spaces: each part must name a folder or the file`;
  return null;
}

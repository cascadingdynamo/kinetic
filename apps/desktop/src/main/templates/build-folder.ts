/**
 * The hidden folder a create builds in, `.<name>.creating-<random>`, and how the stale sweep
 * recognises one. One place for the shape (the random part's length and alphabet, the marker), so
 * what the create makes and what the sweep accepts cannot drift apart.
 */
import { randomBytes } from "node:crypto";
import { projectNameProblem } from "../../shared/templates/index.js";

const RANDOM_BYTES = 6;
/** The random part's length: two hex digits a byte. */
const RANDOM_LENGTH = RANDOM_BYTES * 2;
export const randomPart = (): string => randomBytes(RANDOM_BYTES).toString("hex");

/** A file the create writes first in its build folder and removes before the rename: the sweep
    removes only folders that hold it, so a user's folder with a lookalike name is never touched. */
export const BUILD_MARKER = ".kinetic-building";

const BUILD_MARK = ".creating-";
export const buildFolderName = (name: string, random: string): string =>
  `.${name}${BUILD_MARK}${random}`;
const BUILD_FOLDER = new RegExp(
  `^\\.(.+)${BUILD_MARK.replaceAll(".", "\\.")}[0-9a-f]{${RANDOM_LENGTH}}$`,
);

/** Whether `name` is exactly what `buildFolderName` makes: a name a project can have, then a
    random part of `randomPart`'s length and alphabet. */
export function isBuildFolderName(name: string): boolean {
  const m = BUILD_FOLDER.exec(name);
  return m !== null && projectNameProblem(m[1] ?? "") === null;
}

/**
 * The hidden folder a create builds in, `.<name>.creating-<random>`, and how the stale sweep
 * recognises one. The shape (marker, random part's length) is in `shared/templates/build-folder-name.ts`,
 * so what the create makes, what the sweep accepts and what the name check measures cannot drift.
 */
import { randomBytes } from "node:crypto";
import {
  BUILD_MARK,
  BUILD_RANDOM_LENGTH,
  projectNameRulesProblem,
} from "../../shared/templates/index.js";

export { buildFolderName } from "../../shared/templates/index.js";

/** Two hex digits a byte. */
const RANDOM_BYTES = BUILD_RANDOM_LENGTH / 2;
export const randomPart = (): string => randomBytes(RANDOM_BYTES).toString("hex");

/** A file the create writes first in its build folder and removes before the rename: the sweep
    removes only folders that hold it, so a user's folder with a lookalike name is never touched. */
export const BUILD_MARKER = ".kinetic-building";

const BUILD_FOLDER = new RegExp(
  `^\\.(.+)${BUILD_MARK.replaceAll(".", "\\.")}[0-9a-f]{${BUILD_RANDOM_LENGTH}}$`,
);

/** Whether `name` is exactly what `buildFolderName` makes: a name a project can have (by the
    rules before the byte rule, so an older version's folder counts too), then a random part of
    `randomPart`'s length and alphabet. */
export function isBuildFolderName(name: string): boolean {
  const m = BUILD_FOLDER.exec(name);
  return m !== null && projectNameRulesProblem(m[1] ?? "") === null;
}

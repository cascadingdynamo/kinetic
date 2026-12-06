/**
 * The one check of a new project's folder name, for the dialog and main alike. The Windows rules
 * apply on every OS, so a project can move between machines (design: Valid names); the length
 * rule is every OS's at once (`fileNameFits`).
 */
import { fileNameFits } from "../file-name.js";
import { BUILD_RANDOM_LENGTH, buildFolderName } from "./build-folder-name.js";

/** The most characters a name may have; fewer when its build folder would not fit (#215). */
export const NAME_MAX = 100;

/** What is wrong with a name; each has its words in the strings (`newProject.error.<problem>`). */
export type NameProblem = "empty" | "badChars" | "trailing" | "reserved" | "tooLong";

/** Characters Windows refuses in a file name: `< > : " / \ | ? *` and the control characters. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds
const BAD_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;
/** Windows' device names, with or without an extension (`nul.txt`); any case. */
const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(\..*)?$/i;

/** The first problem with `name` as a project folder's name, or null when it can be used. */
export function projectNameProblem(name: string): NameProblem | null {
  if (name.trim() === "") return "empty";
  if (BAD_CHARS.test(name)) return "badChars";
  if (/[. ]$/.test(name)) return "trailing";
  if (RESERVED.test(name)) return "reserved";
  if ([...name].length > NAME_MAX) return "tooLong";
  // the longest name the create makes from it: its build folder
  if (!fileNameFits(buildFolderName(name, "0".repeat(BUILD_RANDOM_LENGTH)))) return "tooLong";
  return null;
}

/**
 * `base`, or the first of "`base` 2", "`base` 3"… not in `taken`. Names compare ignoring case,
 * as Windows does, so "Untitled" is taken by a folder "untitled".
 */
export function freeName(base: string, taken: ReadonlySet<string>): string {
  const lower = new Set([...taken].map((n) => n.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const name = `${base} ${i}`;
    if (!lower.has(name.toLowerCase())) return name;
  }
}

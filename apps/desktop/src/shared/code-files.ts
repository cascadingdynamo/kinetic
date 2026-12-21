/**
 * The code files of a project (plan Task 48, spec §10): the files under `components/` the Code
 * Editor edits, and nothing else. Main's service (`main/code-files.ts`) reads and changes them;
 * the page asks through `window.kinetic.code`. Every refusal is the shared `Refusal` shape with a
 * `code.*` code, so the editor, the CLI and later the MCP tools share them.
 *
 * A code file is named by its path from the project folder with `/` between the parts
 * (`components/Title.ts`, `components/lib/ease.ts`). `codeFileRefusal` checks a name by its text
 * alone, the same on every OS, so a name that would mean something else on Windows (a drive, a
 * backslash, `CON`, a trailing dot) is refused on Linux too: projects move between machines.
 */
import { listed, named, type Quoted, quoted, type Sentence, say } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import { asarItem, asarRefusal } from "./asar-name.js";

/** The folder code files live in. `project.json` is never one: it is changed by operations. */
export const CODE_FOLDER = "components";

/** Only top-level TypeScript modules are component entries. Other code can be imported. */
export function isComponentEntry(file: string): boolean {
  return (
    file.startsWith(`${CODE_FOLDER}/`) &&
    !file.slice(CODE_FOLDER.length + 1).includes("/") &&
    file.endsWith(".ts") &&
    !file.endsWith(".d.ts")
  );
}

/** The most a code file may weigh (UTF-8 bytes): component sources are far smaller; a file this
    big is data, not code, and would make the editor and the history slow. */
export const MAX_CODE_BYTES = 1024 * 1024;

/** The most characters a code file's name may have, and one part of it. */
export const MAX_CODE_NAME = 1024;
const MAX_PART = 255;

/** Highlight existing source files in both code surfaces. The list of
    extensions allowed for creating files is a separate policy. */
export function codeLanguage(file: string): "typescript" | "javascript" {
  return /\.(ts|tsx|mts|cts)$/i.test(file) ? "typescript" : "javascript";
}

/** The kinds of file Kinetic makes or renames to (by extension, any case): code and text. A file
    of another kind that is already there can still be read, written and deleted when it is text. */
export const CODE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".css",
  ".txt",
  ".md",
] as const;

/** A SHA-256 of a file's bytes, as 64 lowercase hex digits. */
export const CODE_HASH = /^[0-9a-f]{64}$/;

/**
 * A change to the code files, all or nothing. `expect` is the hash of the file's bytes as the
 * asker read them (`CodeFile.hash`): when the file is no longer so, the change is refused
 * (`code.changed`), so another program's save is never written over unseen.
 */
export type CodeChange =
  | { kind: "write"; file: string; text: string; expect: string }
  | { kind: "create"; file: string; text: string }
  | { kind: "rename"; file: string; to: string; expect: string }
  | { kind: "delete"; file: string; expect: string };

/** A code file as read: its text and the hash of its bytes. */
export interface CodeFile {
  file: string;
  text: string;
  hash: string;
}

/**
 * A change made: `undo`, the change that takes it back (itself undone, it answers the redo);
 * `touched`, the files it changed (none: it changed nothing and wrote nothing); `hash`, the
 * hash of the file it wrote or renamed, for the next change's `expect` (absent after a delete).
 */
export interface CodeApplied {
  undo: CodeChange;
  touched: { file: string }[];
  hash?: string;
}

export type CodeAnswer = CodeApplied | { refusal: Refusal };

/** No project is open (or the one a change was asked in closed before it ran). */
export const NO_PROJECT_REFUSAL: Refusal = {
  code: "code.noProject",
  message: say`No project is open, so there are no code files. Open a project first.`,
};

const EXAMPLE = "components/Title.ts";
/** Characters Windows doesn't allow in a name (and `:`, a drive or a stream), and controls. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds
const BAD_CHAR = /[<>:"|?*\\\u0000-\u001f]/;
/** Names Windows keeps for devices, with any extension. */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** The most characters of a name a refusal shows (a name may have 1024): its start and its end. */
const SHOWN_NAME = 60;
/** `file` as a refusal names it: whole when short, else its start, "…" and its end (the file's
    own name), so every message stays within the refusal lint's length. */
export function shownName(file: string): Quoted {
  if (file.length <= SHOWN_NAME) return quoted(file);
  return quoted(`${file.slice(0, 20)}…${file.slice(file.length - (SHOWN_NAME - 21))}`);
}

const badPath = (file: Quoted, field: string, why: Sentence): Refusal => ({
  code: "code.badPath",
  message: say`${file} ${why}. Use a path like "${EXAMPLE}".`,
  field,
  accepted: EXAMPLE,
});

/** Why a code file can't be used: `item`, on the way to it, has a name Electron takes for an
    archive. */
export const asarNameRefusal = (item: string, field = "file"): Refusal => ({
  code: "code.asarName",
  message: asarRefusal(item),
  field,
});

/**
 * Why `file` can't name a code file, or null: not text, empty or too long, absolute (`/`, a
 * drive, UNC), with `\`, `.` or `..` parts, characters or device names Windows refuses, a part
 * ending in a dot or a space (Windows drops them) or in `.asar`, `project.json`, or outside
 * `components/`.
 * By the name's text alone; main still checks where links lead. `field`: the payload member.
 */
export function codeFileRefusal(file: unknown, field = "file"): Refusal | null {
  if (typeof file !== "string" || file === "")
    return {
      code: "code.badPath",
      message: say`${named(field)} must be a file's path from the project folder, like "${EXAMPLE}".`,
      field,
      accepted: EXAMPLE,
    };
  const shown = shownName(file);
  if (file.length > MAX_CODE_NAME)
    return badPath(shown, field, say`is longer than ${MAX_CODE_NAME} characters`);
  if (file === "project.json" || file === "./project.json")
    return {
      code: "code.projectJson",
      message: say`"project.json" isn't a code file: change it with operations (kinetic apply). Code files are inside "${CODE_FOLDER}/".`,
      field,
    };
  if (file.startsWith("/") || /^[A-Za-z]:/.test(file) || file.startsWith("\\\\"))
    return badPath(shown, field, say`is not a path from the project folder`);
  if (BAD_CHAR.test(file))
    return badPath(
      shown,
      field,
      say`has a character names can't have (\\ : * ? " < > | or a control character)`,
    );
  const parts = file.split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..")
      return badPath(shown, field, say`has an empty, "." or ".." part`);
    if (part.length > MAX_PART)
      return badPath(shown, field, say`has a part longer than ${MAX_PART} characters`);
    if (part.endsWith(".") || part.endsWith(" "))
      return badPath(shown, field, say`has a part ending in a dot or a space`);
    if (DEVICE.test(part))
      return badPath(shown, field, say`has ${quoted(part)}, a name Windows keeps`);
  }
  const asar = asarItem(file);
  if (asar !== null) return asarNameRefusal(asar, field);
  if (parts[0] !== CODE_FOLDER || parts.length < 2)
    return {
      code: "code.outsideComponents",
      message: say`${shown} is not inside "${CODE_FOLDER}/": only files there are code files. Use a path like "${EXAMPLE}".`,
      field,
      accepted: EXAMPLE,
    };
  return null;
}

/** Why Kinetic won't make a file named `file` (`codeFileRefusal`'s, or a kind that isn't code or
    text), or null. For a create and a rename's new name. */
export function newCodeFileRefusal(file: unknown, field = "file"): Refusal | null {
  const r = codeFileRefusal(file, field);
  if (r || typeof file !== "string") return r;
  const dot = file.lastIndexOf(".");
  const ext = dot > file.lastIndexOf("/") ? file.slice(dot).toLowerCase() : "";
  if ((CODE_EXTENSIONS as readonly string[]).includes(ext)) return null;
  return {
    code: "code.notCodeName",
    message: say`${shownName(file)} isn't a code or text file name. Use one of ${listed(CODE_EXTENSIONS, " ")}.`,
    field,
    accepted: CODE_EXTENSIONS,
  };
}

/**
 * Whether two code file names name the same file: equal, or, where names ignore case
 * (`caseInsensitive`: Windows, macOS), equal but for case. A rename between two such names only
 * changes the case.
 */
export function sameCodeName(a: string, b: string, caseInsensitive: boolean): boolean {
  if (a === b) return true;
  return caseInsensitive && a.toLowerCase() === b.toLowerCase();
}

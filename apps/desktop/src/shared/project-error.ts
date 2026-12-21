/**
 * Telling the user's own problems from Kinetic's. A `ProjectError` is an expected failure the
 * user can act on (a folder that is gone, a project.json that can't be read); anything else that
 * goes wrong is an application issue. Errors that cross Electron's IPC arrive as a plain `Error`
 * whose message is wrapped, so the class is lost. The marker below is the one place that decides
 * how a ProjectError survives: its message starts with `PROJECT_MARK`, and `ipcMessage` removes
 * both the wrapper and the marker, so people never see it. `unwrapIpc` is the one place that
 * removes the wrapper. No Node, no electron.
 */
import { codeOf, withoutCode } from "./coded-error.js";

export const PROJECT_MARK = "[project] ";

/** Electron's wrapper of a failed `invoke`: main sends the error's `toString()`, so the
    thrown class's own name follows it (`Error: `, `CodedError: `, `ProjectError: `…). Only a name
    ending in `Error` goes, so a thrown string ("Folder: gone") keeps its words; every error name
    in the source ends in `Error` (ipc-unwrap.test.ts guards it). */
const WRAPPER = /^Error invoking remote method '[^']*': (?:(?:[A-Za-z_$][\w$]*)?Error: )?/;

/** An expected, user-actionable failure. Its `message` carries `PROJECT_MARK`; show `ipcMessage`. */
export class ProjectError extends Error {
  /** Why a project didn't open, for the start screen's words (in main only: lost over IPC). */
  readonly openCause: OpenCause | undefined;
  constructor(
    message: string,
    openCause?: OpenCause,
    /** With the cause "asar": the file or folder to rename. */
    readonly item?: string,
  ) {
    super(PROJECT_MARK + message);
    this.name = "ProjectError";
    this.openCause = openCause;
  }
}

/** Why a project didn't open: the folder is gone, has no project.json, can't be read, its files
    have errors, its project.json leads through a name ending in .asar, or the open project is still
    saving, so it was kept. The start screen says it in the window's language (E16). */
export type OpenCause =
  | "missing"
  | "noProjectJson"
  | "unreadable"
  | "errors"
  | "asar"
  | "stillSaving";

/** A failure's message as main threw it: without Electron's wrapper and the thrown class's
    name (#322). Every reader of a failed call's message goes through it. */
export function unwrapIpc(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(WRAPPER, "");
}

/** True for a ProjectError, also after it crossed IPC and lost its class. */
export function isProjectError(e: unknown): boolean {
  return e instanceof ProjectError || unwrapIpc(e).startsWith(PROJECT_MARK);
}

/** A failed call's words from main, without Electron's wrapper, the marker or a `CodedError`'s
    code: English, for Output and logs (the window says a coded failure by its code, `ipcCode`). */
export function ipcMessage(e: unknown): string {
  const message = withoutCode(unwrapIpc(e));
  return message.startsWith(PROJECT_MARK) ? message.slice(PROJECT_MARK.length) : message;
}

/** The code and values of a `CodedError` from main, after IPC; null for any other failure. */
export function ipcCode(e: unknown): ReturnType<typeof codeOf> {
  return codeOf(unwrapIpc(e));
}

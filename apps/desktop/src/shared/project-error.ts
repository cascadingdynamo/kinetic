/**
 * Telling the user's own problems from Kinetic's. A `ProjectError` is an expected failure the
 * user can act on (a folder that is gone, a project.json that can't be read); anything else that
 * goes wrong is an application issue. Errors that cross Electron's IPC arrive as a plain `Error`
 * whose message is wrapped, so the class is lost. The marker below is the one place that decides
 * how a ProjectError survives: its message starts with `PROJECT_MARK`, and `ipcMessage` removes
 * both the wrapper and the marker, so people never see it. No Node, no electron.
 */
import { codeOf, withoutCode } from "./coded-error.js";

export const PROJECT_MARK = "[project] ";

const WRAPPER = /^Error invoking remote method '[^']*': (Error: )?/;

/** An expected, user-actionable failure. Its `message` carries `PROJECT_MARK`; show `ipcMessage`. */
export class ProjectError extends Error {
  /** Why a project didn't open, for the start screen's words (in main only: lost over IPC). */
  readonly openCause: OpenCause | undefined;
  constructor(message: string, openCause?: OpenCause) {
    super(PROJECT_MARK + message);
    this.name = "ProjectError";
    this.openCause = openCause;
  }
}

/** Why a project didn't open: the folder is gone, has no project.json, can't be read, or its
    files have errors. The start screen says it in the window's language (E16). */
export type OpenCause = "missing" | "noProjectJson" | "unreadable" | "errors";

const rawMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** True for a ProjectError, also after it crossed IPC and lost its class. */
export function isProjectError(e: unknown): boolean {
  return e instanceof ProjectError || rawMessage(e).replace(WRAPPER, "").startsWith(PROJECT_MARK);
}

/** A failed call's words from main, without Electron's wrapper, the marker or a `CodedError`'s
    code: English, for Output and logs (the window says a coded failure by its code, `ipcCode`). */
export function ipcMessage(e: unknown): string {
  const message = withoutCode(rawMessage(e).replace(WRAPPER, ""));
  return message.startsWith(PROJECT_MARK) ? message.slice(PROJECT_MARK.length) : message;
}

/** The code and values of a `CodedError` from main, after IPC; null for any other failure. */
export function ipcCode(e: unknown): ReturnType<typeof codeOf> {
  return codeOf(rawMessage(e).replace(WRAPPER, ""));
}

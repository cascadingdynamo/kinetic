/**
 * Telling the user's own problems from Kinetic's. A `ProjectError` is an expected failure the
 * user can act on (a folder that is gone, a project.json that can't be read); anything else that
 * goes wrong is an application issue. Errors that cross Electron's IPC arrive as a plain `Error`
 * whose message is wrapped, so the class is lost. The marker below is the one place that decides
 * how a ProjectError survives: its message starts with `PROJECT_MARK`, and `ipcMessage` removes
 * both the wrapper and the marker, so people never see it. No Node, no electron.
 */
export const PROJECT_MARK = "[project] ";

const WRAPPER = /^Error invoking remote method '[^']*': (Error: )?/;

/** An expected, user-actionable failure. Its `message` carries `PROJECT_MARK`; show `ipcMessage`. */
export class ProjectError extends Error {
  constructor(message: string) {
    super(PROJECT_MARK + message);
    this.name = "ProjectError";
  }
}

const rawMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** True for a ProjectError, also after it crossed IPC and lost its class. */
export function isProjectError(e: unknown): boolean {
  return e instanceof ProjectError || rawMessage(e).replace(WRAPPER, "").startsWith(PROJECT_MARK);
}

/** What the page shows for a failed call: main's own words, without Electron's wrapper or the marker. */
export function ipcMessage(e: unknown): string {
  const message = rawMessage(e).replace(WRAPPER, "");
  return message.startsWith(PROJECT_MARK) ? message.slice(PROJECT_MARK.length) : message;
}

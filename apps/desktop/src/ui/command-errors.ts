/**
 * Where a failed command is heard. Output is for the user's own code and project, so a
 * `ProjectError` (an expected failure they can act on) is written there. Anything else is an
 * application issue: it goes to the diagnostics log and one quiet toast, never to Output. Both
 * kinds are logged to diagnostics. A failed action is an event, not a state of the project, so it
 * is never a Problem.
 */
import { ipcMessage, isProjectError } from "../shared/project-error.js";
import { type Command, setCommandErrorReporter } from "./commands/registry.js";
import { sendDiag } from "./diagnostics.js";
import { appendOutput } from "./output/log.js";
import { useStore } from "./store.js";

const MAX = 200;

/** The toast for an application issue. */
export const INTERNAL_PROBLEM = "Kinetic hit an internal problem";

const firstLine = (e: unknown): string => ipcMessage(e).split(/\r?\n/, 1)[0]?.trim() ?? "";

/** `\u201c<title>\u201d didn't work: <reason>`, one line, at most 200 characters. */
export function commandErrorText(title: string, error: unknown): string {
  const text = `\u201c${title}\u201d didn't work: ${firstLine(error)}`;
  return text.length <= MAX ? text : `${text.slice(0, MAX - 1)}\u2026`;
}

/** The full message, plus the stack when the error has one. */
function detailOf(error: unknown): string {
  const message = ipcMessage(error);
  const stack = error instanceof Error ? error.stack : undefined;
  return stack && !stack.startsWith(message) ? `${message}\n${stack}` : (stack ?? message);
}

function internalProblemToast(): void {
  const { toasts, dismissToast, toast } = useStore.getState();
  // One toast, however many failures: the same words replace the old one (actions stop that by default).
  for (const t of toasts) if (t.text === INTERNAL_PROBLEM) dismissToast(t.id);
  toast(INTERNAL_PROBLEM, "warn", [
    {
      label: "Open diagnostics folder",
      run: () => {
        window.kinetic.diagnostics
          .openFolder()
          .catch(() => useStore.getState().toast("Couldn't open the folder", "bad"));
      },
    },
  ]);
}

/** Routes failing commands: project errors to Output, the rest to a toast; all to diagnostics. */
export function installCommandErrorReporter(): () => void {
  return setCommandErrorReporter((command: Command, error: unknown) => {
    sendDiag({
      type: "log",
      payload: {
        t: new Date().toISOString(),
        level: "error",
        proc: "ui",
        msg: "command failed",
        data: { command: command.id, message: firstLine(error) },
      },
    });
    if (isProjectError(error)) {
      appendOutput({
        level: "error",
        source: command.title,
        text: commandErrorText(command.title, error),
        detail: detailOf(error),
      });
    } else {
      internalProblemToast();
    }
  });
}

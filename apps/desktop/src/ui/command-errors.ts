/**
 * Where a failed command is heard. Output is for the user's own code and project, so a
 * `ProjectError` (an expected failure they can act on) is written there. Anything else is an
 * application issue: it goes to the diagnostics log and one quiet toast, never to Output. Both
 * kinds are logged to diagnostics. A failed action is an event, not a state of the project, so it
 * is never a Problem.
 */
import { oneLine } from "../shared/one-line.js";
import { ipcMessage, isProjectError } from "../shared/project-error.js";
import { t, type UiText } from "../shared/strings/index.js";
import { type Command, setCommandErrorReporter } from "./commands/registry.js";
import { sendDiag } from "./diagnostics.js";
import { appendOutput } from "./output/log.js";
import { useStore } from "./store.js";

const MAX = 200;

/** The toast's words for an application issue (E19), read when shown. */
export const internalErrorText = (): UiText<"toast"> =>
  t("app.error.toast", {
    what: t("app.internalError.what"),
    fix: t("app.internalError.fix"),
  });

const firstLine = (e: unknown): string => ipcMessage(e).split(/\r?\n/, 1)[0]?.trim() ?? "";

/** The reason, one line, at most 200 characters (Output's source column names the command). */
export function commandErrorText(error: unknown): string {
  return oneLine(firstLine(error), MAX);
}

/** The full message; for an unexpected error also its stack (without the first line, which repeats the message). */
function detailOf(error: unknown): string {
  const message = ipcMessage(error);
  if (isProjectError(error)) return message;
  const stack = error instanceof Error ? error.stack : undefined;
  const frames = stack
    ?.split("\n")
    .filter((l) => /^\s+at /.test(l))
    .join("\n");
  return frames ? `${message}\n${frames}` : message;
}

function internalErrorToast(): void {
  const { toasts, dismissToast, toast } = useStore.getState();
  // One toast, however many failures: the same words replace the old one (actions stop that by default).
  const text = internalErrorText();
  for (const each of toasts) if (each.text === text) dismissToast(each.id);
  toast(text, "warn", [
    {
      label: t("app.diagnostics.show"),
      run: () => {
        window.kinetic.diagnostics
          .openFolder()
          .catch(() => useStore.getState().toast(t("app.diagnostics.showFailed"), "bad"));
      },
    },
  ]);
}

/**
 * Reports a failed action: always to diagnostics; a project error to Output, anything else to
 * the internal-error toast.
 */
export function reportFailure(command: Pick<Command, "id" | "title">, error: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "error",
      proc: "ui",
      msg: "command failed",
      data: {
        command: command.id,
        // Whose command: "file" and the other built-ins are Kinetic's, anything else an extension's.
        owner: command.id.split(".", 1)[0] ?? command.id,
        message: firstLine(error),
      },
    },
  });
  if (isProjectError(error)) {
    appendOutput({
      level: "error",
      source: command.title,
      text: commandErrorText(error),
      detail: detailOf(error),
    });
  } else {
    internalErrorToast();
  }
}

/** Routes failing commands: project errors to Output, the rest to a toast; all to diagnostics. */
export function installCommandErrorReporter(): () => void {
  return setCommandErrorReporter(reportFailure);
}

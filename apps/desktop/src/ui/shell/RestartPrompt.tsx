/**
 * The restart prompt: shown when the Settings dialog closes with a changed setting that applies
 * after a restart (`promptAfterSettings`), or when the status bar's restart badge is clicked.
 * A small modal over the window (nothing behind it moves): which settings wait, that nothing is
 * lost, and Later or Restart Now. Later (also Esc and the X) leaves the restart to the user; the
 * badge stays while anything waits. Restart Now runs `app.restart`. Focus starts on Later, the
 * safe choice. Kinetic never restarts on its own.
 */
import { t, userText } from "../../shared/strings/index.js";
import { setOverlay } from "../commands/overlays.js";
import { runCommand } from "../commands/registry.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { pendingSentence, useRestartPending } from "../settings/restart.js";
import { useStore } from "../store.js";

export function RestartPrompt({ open }: { open: boolean }) {
  const pending = useRestartPending();
  const project = useStore((s) => s.project?.name ?? null);
  const close = () => setOverlay(null);
  return (
    <Dialog
      open={open}
      title={t("settings.restart.title")}
      onClose={close}
      footer={
        <>
          <Button onClick={close} data-autofocus data-restart-later>
            {t("settings.restart.later")}
          </Button>
          <Button
            variant="primary"
            data-restart-now
            onClick={() => {
              close();
              void runCommand("app.restart");
            }}
          >
            {t("settings.restart.now")}
          </Button>
        </>
      }
    >
      <div className="k-stack" data-restart-prompt>
        {pending.length > 0 && <p className="k-prompt-text">{pendingSentence(pending)}</p>}
        <p className="k-prompt-note">
          {project === null
            ? t("settings.restart.reopensNone")
            : t("settings.restart.reopens", { project: userText(project) })}
        </p>
      </div>
    </Dialog>
  );
}

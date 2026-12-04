/**
 * The restart prompt: shown when the Settings dialog closes with a changed setting that applies
 * after a restart (`promptAfterSettings`), or when the status bar's restart badge is clicked.
 * A small modal over the window (nothing behind it moves): which settings wait, that nothing is
 * lost, and Later or Restart Now. Later (also Esc and the X) leaves the restart to the user; the
 * badge stays while anything waits. Restart Now runs `app.restart`; while it saves the prompt
 * stays, busy (Saving…, both buttons disabled, Esc and the X do nothing) until the app exits, or closes
 * with a toast if saving failed. Focus starts on Later, the safe choice. Kinetic never restarts on
 * its own. Its parts (title, text, two buttons) are a confirmation's, so it can move onto the
 * kit's shared confirmation dialog when that lands.
 */
import { t, userText } from "../../shared/strings/index.js";
import { setOverlay } from "../commands/overlays.js";
import { runCommand } from "../commands/registry.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { pendingSentence, useRestarting, useRestartPending } from "../settings/restart.js";
import { useStore } from "../store.js";

export function RestartPrompt({ open }: { open: boolean }) {
  const pending = useRestartPending();
  const project = useStore((s) => s.project?.name ?? null);
  const saving = useRestarting();
  // Restart Now's two words (Restart Now, Saving…) both hold the button's room (k-swap), so the
  // change moves nothing; the hidden one is not read.
  const close = () => {
    if (!saving) setOverlay(null);
  };
  return (
    <Dialog
      open={open}
      title={t("settings.restart.title")}
      onClose={close}
      footer={
        <>
          <Button onClick={close} disabled={saving} data-autofocus data-restart-later>
            {t("settings.restart.later")}
          </Button>
          <Button
            variant="primary"
            data-restart-now
            disabled={saving}
            aria-busy={saving || undefined}
            onClick={() => void runCommand("app.restart")}
          >
            <span className="k-swap">
              <span className={saving ? "k-swap-word k-swap-word--off" : "k-swap-word"}>
                {t("settings.restart.now")}
              </span>
              <span className={saving ? "k-swap-word" : "k-swap-word k-swap-word--off"}>
                {t("settings.restart.saving")}
              </span>
            </span>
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

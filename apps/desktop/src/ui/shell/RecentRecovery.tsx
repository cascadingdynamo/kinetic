/** Resolve a failed recent from Start, the File menu or the palette. The stored
 * shortcut is the target of Retry and Remove even after an invalid replacement. */
import { useEffect, useId, useRef, useState } from "react";
import { t, type UiText } from "../../shared/strings/index.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import { getOverlay, setOverlay } from "../commands/overlays.js";
import { runCommand } from "../commands/registry.js";
import { ErrorIcon, FolderIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { holdClose } from "../look/kit/close-guard.js";
import { Dialog } from "../look/kit/Dialog.js";
import { Notice } from "../look/kit/Notice.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import {
  chooseAndOpenProject,
  failureWords,
  getStartFailure,
  openProjectFolder,
  subscribeStartFailure,
  useStartFailure,
} from "../project.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { useRemoveRecent } from "./use-remove-recent.js";

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    recentRecovery: true;
  }
}

function dismiss() {
  if (getOverlay(MAIN_WINDOW) === "recentRecovery") setOverlay(null, { in: MAIN_WINDOW });
}

export function registerRecentRecovery() {
  const off = registerOverlay({ id: "recentRecovery", component: RecentRecovery });
  const stop = subscribeStartFailure(() => {
    if (getStartFailure()?.slot === "recent") setOverlay("recentRecovery", { in: MAIN_WINDOW });
    else dismiss();
  });
  return () => {
    stop();
    off();
  };
}

function RecentRecovery({ open }: { open: boolean }) {
  const failure = useStartFailure();
  const dir = failure?.dir;
  const description = useId();
  const [busy, setBusy] = useState(false);
  const remove = useRemoveRecent(open);
  const [actionError, setActionError] = useState<UiText<"toast"> | null>(null);
  function report(message: UiText<"toast">) {
    setActionError(message);
    setRepeat((n) => n + 1);
  }
  const acted = useRef<HTMLButtonElement | null>(null);
  const [repeat, setRepeat] = useState(0);
  // The dialog's description already reads the initial failure. Announce only
  // subsequent failed attempts while the same sheet is open.
  useEffect(() => {
    if (open && !busy && acted.current) {
      acted.current.focus();
      acted.current = null;
    }
    if (!open) {
      acted.current = null;
      setRepeat(0);
      setActionError(null);
    }
  }, [open, busy]);
  async function act(button: HTMLButtonElement, run: () => Promise<unknown>) {
    const release = holdClose(() => button.focus(), { window: false, in: MAIN_WINDOW });
    acted.current = button;
    setBusy(true);
    setActionError(null);
    try {
      await run();
    } finally {
      release();
      setBusy(false);
      if (getStartFailure()?.slot !== "recent") dismiss();
      else if (getStartFailure() !== failure) setRepeat((n) => n + 1);
    }
  }
  return (
    <Dialog
      open={open && !!dir}
      title={t("start.recent.recovery")}
      describedBy={description}
      busy={busy}
      closeDisabled={busy}
      onClose={dismiss}
      footerWrap
      footer={
        dir && (
          <>
            <Button
              variant="ghost"
              data-recent-remove
              disabled={busy}
              onClick={(e) => void act(e.currentTarget, () => remove(dir, report))}
            >
              {t("start.recent.remove")}
            </Button>
            <Button
              data-recent-retry
              disabled={busy}
              onClick={(e) => void act(e.currentTarget, () => openProjectFolder(dir, "recent"))}
            >
              {t("start.recent.retry")}
            </Button>
            <Button
              data-recent-locate
              data-autofocus
              icon={<FolderIcon />}
              variant="primary"
              disabled={busy}
              onClick={(e) => void act(e.currentTarget, () => chooseAndOpenProject(dir, report))}
            >
              {t("start.recent.locate")}
            </Button>
          </>
        )
      }
    >
      {failure && dir && (
        <>
          <Announce urgent nth={repeat}>
            {busy ? "" : (actionError ?? (repeat ? failureWords(failure) : ""))}
          </Announce>
          <div data-recent-recovery className="k-recent-recovery" id={description}>
            {actionError ? (
              <Notice tone="warn" icon={<ErrorIcon />} text={actionError} live={false} />
            ) : (
              <Notice tone="bad" icon={<ErrorIcon />} text={failure.text} live={false} />
            )}
            {failure.attempted && (
              <>
                <span className="k-recent-path">{failure.attempted}</span>
                <span>{t("start.recent.original")}</span>
              </>
            )}
            <span data-recent-path className="k-recent-path">
              {dir}
            </span>
          </div>
          <div>
            <Button
              data-recent-output
              disabled={busy}
              onClick={() => {
                dismiss();
                void runCommand("window.show.output");
              }}
            >
              {t("start.recent.output")}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

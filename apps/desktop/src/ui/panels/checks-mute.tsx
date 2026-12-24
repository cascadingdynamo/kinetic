/**
 * Mute (#15): asks why a Live Checks result doesn't apply to its clip (or a suggestion to its
 * component file), then mutes it with that reason: the `muteCheck` operation, one undoable entry,
 * saved in project.json where agents read it. A reason is required (it is what an agent reads to
 * leave the clip alone; the operation refuses an empty one too). The title is the row button's
 * words without the ellipsis. No toast: the row leaving the list and the counts going down say it
 * happened; Undo takes it back.
 */
import type { MuteTarget } from "@kinetic/project";
import { useEffect, useId, useState } from "react";
import { t, userText } from "../../shared/strings/index.js";
import type { CheckEntry } from "../checks/registry.js";
import { applyOp } from "../history.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { type HostWindow, useHostWindow } from "../look/kit/host-window.js";
import { TextField } from "../look/kit/TextField.js";

/** The reason field takes the keyboard: on open (the dialog focuses its first control, Close),
    and after Mute without a reason, so typing it needs no click. In the window the dialog is
    drawn in (`win`): a popped-out Live Checks opens it in its own window. */
const focusReason = (win: HostWindow) =>
  win.requestAnimationFrame(() =>
    win.document.querySelector<HTMLInputElement>("[data-mute-check] input")?.focus(),
  );

/** The dialog's title: the row button's words (`muteWords`) without the ellipsis; `title` is the
    check's name. */
function titleOf(m: MuteTarget, title: string) {
  const check = userText(title);
  return "clip" in m
    ? t("checks.mute.titleClip", { check, clip: userText(m.clip) })
    : t("checks.mute.titleFile", { check, file: userText(m.file) });
}

export function MuteCheckDialog({
  entry,
  onClose,
  onMuted,
}: {
  /** The check to mute (open while set). */
  entry: CheckEntry | null;
  onClose: () => void;
  /** Told the change once it is asked for (the panel moves the keyboard when the row leaves). */
  onMuted: (change: Promise<boolean>) => void;
}) {
  const [reason, setReason] = useState("");
  const [empty, setEmpty] = useState(false);
  const messageId = useId();
  const win = useHostWindow();
  // the last entry stays shown while the sheet closes
  const [shown, setShown] = useState(entry);
  if (entry && entry !== shown) setShown(entry);

  useEffect(() => {
    if (!entry) return;
    focusReason(win);
    // Cleared as it closes: cleared after it opens, it would drop the first letters typed.
    return () => {
      setReason("");
      setEmpty(false);
    };
  }, [entry, win]);

  const mute = () => {
    const target = entry?.mute;
    if (!entry || !target) return;
    const why = reason.trim();
    if (!why) {
      setEmpty(true);
      focusReason(win);
      return;
    }
    onClose();
    // a refusal (the clip went meanwhile) is the history's one toast
    const change = applyOp({ type: "muteCheck", payload: { ...target, reason: why } }, "you");
    onMuted(change);
  };

  const target = shown?.mute;
  return (
    <Dialog
      open={entry !== null}
      title={target && shown?.title !== undefined ? titleOf(target, shown.title) : userText("")}
      onClose={onClose}
      describedBy={messageId}
      footer={
        <>
          <Button onClick={onClose}>{t("checks.mute.cancel")}</Button>
          <Button variant="primary" onClick={mute} data-mute-button>
            {t("checks.mute.mute")}
          </Button>
        </>
      }
    >
      <div data-mute-check>
        {/* the check, as its row says it: which result is being muted */}
        <p id={messageId} className="k-checks-mute-message">
          {shown?.message ?? ""}
        </p>
        <TextField
          label={t("checks.mute.reason")}
          value={reason}
          onChange={(v) => {
            setReason(v);
            setEmpty(false);
          }}
          hint={t("checks.mute.hint")}
          error={empty ? t("checks.mute.noReason") : undefined}
          reserveError
          maxLength={400}
          onEnter={mute}
        />
      </div>
    </Dialog>
  );
}

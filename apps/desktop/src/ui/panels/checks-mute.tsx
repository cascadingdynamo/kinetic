/**
 * Mute Check (#15): asks why a Live Checks result doesn't apply to its clip, then mutes it with
 * that reason: the `muteCheck` operation, one undoable entry, saved in project.json where agents
 * read it. A reason is required (it is what an agent reads to leave the clip alone). No toast:
 * the row leaving the list and the counts going down say it happened; Undo takes it back.
 */
import { canMute } from "@kinetic/project";
import { useEffect, useId, useState } from "react";
import { t, userText } from "../../shared/strings/index.js";
import type { CheckEntry } from "../checks/registry.js";
import { applyOp } from "../history.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { TextField } from "../look/kit/TextField.js";

/** The reason field takes the keyboard: on open (the dialog focuses its first control, Close),
    and after Mute without a reason, so typing it needs no click. */
const focusReason = () =>
  requestAnimationFrame(() =>
    document.querySelector<HTMLInputElement>("[data-mute-check] input")?.focus(),
  );

export function MuteCheckDialog({
  entry,
  onClose,
}: {
  /** The check to mute (open while set). */
  entry: CheckEntry | null;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [empty, setEmpty] = useState(false);
  const messageId = useId();
  // the last entry stays shown while the sheet closes
  const [shown, setShown] = useState(entry);
  if (entry && entry !== shown) setShown(entry);

  useEffect(() => {
    if (!entry) return;
    setReason("");
    setEmpty(false);
    focusReason();
  }, [entry]);

  const mute = () => {
    if (!entry || !canMute(entry)) return;
    const why = reason.trim();
    if (!why) {
      setEmpty(true);
      focusReason();
      return;
    }
    onClose();
    // a refusal (the clip went meanwhile) is the history's one toast
    void applyOp(
      { type: "muteCheck", payload: { check: entry.code, clip: entry.clip, reason: why } },
      "you",
    );
  };

  const clip = shown?.clip ?? "";
  return (
    <Dialog
      open={entry !== null}
      title={t("checks.mute.title", { clip: userText(clip) })}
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

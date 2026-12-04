/**
 * ConfirmDialog: the question a dialog asks before an action that changes a lot at once. A kit
 * `Dialog` with a title that asks (verb + object), one line saying what happens, and two buttons:
 * the action, named, and Cancel. Focus starts on Cancel, so a stray Enter or Space does nothing;
 * Escape, the X and Cancel all call `onCancel` and change nothing. Ask only where Undo is not
 * enough on its own (docs/guide/copy.md). Features ask with `confirm()` (./confirm.tsx), which
 * shows this and answers true or false.
 */
import { useId } from "react";
import { t } from "../../../shared/strings/index.js";
import { Button } from "./Button.js";
import { Checkbox } from "./Checkbox.js";
import { Dialog } from "./Dialog.js";
import type { Text } from "./text.js";
import { Announce } from "./VisuallyHidden.js";

export interface ConfirmDialogProps {
  open: boolean;
  /** The question, ending in "?". */
  title: Text<"confirm">;
  /** What happens if it is confirmed (the title alone may say it). */
  body?: Text<"description"> | undefined;
  /** The action's button, named. */
  action: Text<"button">;
  /** "danger" styles the action as the destructive one (as `Button`'s). */
  variant?: "primary" | "danger" | undefined;
  /** The dialog's one optional checkbox, under the words, unticked to start ("Don't ask again"
      from `confirmEdit`, a follow-up such as "Restart Kinetic Afterwards" from `confirm`'s
      `afterwards`). Disabled while busy. Absent, no room is kept for it. */
  option?:
    | { label: Text<"label">; checked: boolean; onChange: (checked: boolean) => void }
    | undefined;
  /** The safe button, focused first (default "Cancel"; a prompt may say "Later"). */
  cancel?: Text<"button"> | undefined;
  /** While an async action runs: the action is disabled and shows these words, Cancel, Escape
      and the X do nothing, and the dialog stays open. */
  busy?: Text<"button"> | undefined;
  /** Shown in place, open and not modal (the showcase). */
  inline?: boolean | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  body,
  action,
  variant = "primary",
  inline,
  option,
  cancel,
  busy,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const bodyId = useId();
  const stay = () => {};
  return (
    <Dialog
      open={open}
      title={title}
      // the sentence is the dialog's description: a screen reader hears it with the title
      {...(body !== undefined ? { describedBy: bodyId } : {})}
      onClose={busy ? stay : onCancel}
      closeDisabled={busy !== undefined}
      role="alertdialog"
      busy={busy !== undefined}
      inline={inline ?? false}
      footer={
        <>
          <Button
            onClick={onCancel}
            disabled={busy !== undefined}
            data-autofocus
            data-confirm-cancel
          >
            {cancel ?? t("kit.confirm.cancel")}
          </Button>
          <Button
            variant={variant}
            onClick={onConfirm}
            disabled={busy !== undefined}
            data-confirm-ok
          >
            {/* both words hold the button's room, so the busy words move nothing; the hidden one
                is not read */}
            <span className="k-confirm-swap">
              <span aria-hidden={busy !== undefined} data-off={busy !== undefined || undefined}>
                {action}
              </span>
              {busy !== undefined && <span className="k-confirm-swap-busy">{busy}</span>}
            </span>
          </Button>
        </>
      }
    >
      {body !== undefined && (
        <p id={bodyId} className="k-confirm-text">
          {body}
        </p>
      )}
      {/* the busy words, read once when the action starts (the disabled button is not) */}
      <Announce>{busy ?? ""}</Announce>
      {option && (
        // read when the action is chosen: changing it while that runs would mean nothing
        <Checkbox
          label={option.label}
          checked={option.checked}
          onChange={option.onChange}
          disabled={busy !== undefined}
        />
      )}
    </Dialog>
  );
}

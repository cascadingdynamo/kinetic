/**
 * ConfirmDialog: the question a dialog asks before an action that changes a lot at once. A kit
 * `Dialog` with a title that asks (verb + object), one line saying what happens, and two buttons:
 * the action, named, and Cancel. Focus starts on Cancel, so a stray Enter or Space does nothing;
 * Escape, the X and Cancel all call `onCancel` and change nothing (`onDismiss`, when given, hears
 * Escape and the X instead: for a question whose safe button is itself a choice). Ask only where Undo is not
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
  /** What happens if it is confirmed (the title alone may say it); a list shows one line each
      (the rewind question: each change it undoes, each that comes back). */
  body?: Text<"description"> | readonly Text<"description">[] | undefined;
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
  /** Every busy word the action may show while it is open (`busy` at each step): the button
      keeps room for the widest of these and the action from the start, so a busy word moves
      nothing. `busy` itself always counts. */
  busyWords?: readonly Text<"button">[] | undefined;
  /** Shown in place, open and not modal (the showcase). */
  inline?: boolean | undefined;
  onConfirm: () => void;
  onCancel: () => void;
  /** Escape and the X, when they mean "not now" rather than the safe button. Default `onCancel`. */
  onDismiss?: (() => void) | undefined;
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
  busyWords = [],
  onConfirm,
  onCancel,
  onDismiss,
}: ConfirmDialogProps) {
  // the action and every busy word, each once: all laid out in one grid cell, all but the one
  // shown hidden (not read), so the button is as wide as the widest from the start
  const shown = busy ?? action;
  const words = [...new Set([action, ...busyWords, ...(busy !== undefined ? [busy] : [])])];
  const bodyId = useId();
  const stay = () => {};
  return (
    <Dialog
      open={open}
      title={title}
      // the sentence is the dialog's description: a screen reader hears it with the title
      {...(body !== undefined ? { describedBy: bodyId } : {})}
      onClose={busy ? stay : (onDismiss ?? onCancel)}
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
            <span className="k-confirm-swap">
              {words.map((w) => (
                <span
                  key={w}
                  aria-hidden={w !== shown || undefined}
                  data-off={w !== shown || undefined}
                >
                  {w}
                </span>
              ))}
            </span>
          </Button>
        </>
      }
    >
      {typeof body === "string" ? (
        <p id={bodyId} className="k-confirm-text">
          {body}
        </p>
      ) : (
        body !== undefined && (
          <div id={bodyId} className="k-confirm-lines">
            {body.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: one dialog's lines, fixed while it is open; two lines may read alike
              <p key={i} className="k-confirm-text">
                {line}
              </p>
            ))}
          </div>
        )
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

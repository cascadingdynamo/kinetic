/**
 * The kit's questions. Ask only when something would be lost: an action that would discard what
 * the user set or made. Two entry points, so "Don't ask again" can't be offered where it must not:
 *
 * - `confirm({ title, body?, action, danger? })` answers true (the action's button) or false
 *   (Cancel, Escape, the X). For anything that is not an undoable edit (Reset All, an import,
 *   files, snapshots). It has no `askSetting`: it always asks (a type test pins that).
 * - `confirmEdit({ ..., edit, askSetting? })`: the confirmed thing is an edit that goes through
 *   the undo history, so Ctrl+Z takes it back. `edit` is the history's own `OperationCall`, which
 *   `confirmEdit` applies with `applyOp` when confirmed: nothing else can be passed, so an edit
 *   that bypasses the history can't be asked this way. Only it takes `askSetting` (below).
 *
 * Nothing needs mounting: the first call makes its own host in the page. One question at a time
 * (a second call waits for the first). Cancel has the focus first, so a stray Enter or Space does
 * nothing; Enter acts on the focused button only.
 *
 * "Don't ask again" appears only on `confirmEdit`, i.e. only for edits that Ctrl+Z can undo.
 * `askSetting` is the id of a user boolean setting made with `defineAskSetting`
 * (shared/settings/define.ts: "Ask before deleting several clips", default true) in the settings
 * section of the area that asks. While it is false the edit is applied at once and nothing is
 * shown; the box, unticked, sets it false when the action is chosen (never on Cancel), and the
 * user turns the question back on in Settings. No setting or command switches every question off
 * at once.
 */

import type { OperationCall } from "@kinetic/project";
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { isAskSettingId } from "../../../shared/settings/define.js";
import { applyOp, type ChangeBy } from "../../history.js";
import { saveSetting } from "../../settings/feedback.js";
import { getValue, listSettings } from "../../settings/registry.js";
import { ConfirmDialog, type ConfirmDialogProps } from "./ConfirmDialog.js";
import { holdClose } from "./close-guard.js";

export type ConfirmOptions = Pick<
  ConfirmDialogProps,
  "title" | "body" | "action" | "danger" | "cancel"
> & {
  /** An async action to run when the action is chosen: the dialog stays open, its action
      disabled and showing `busy`, until it resolves (then `confirm` answers true) or throws
      (the dialog closes and `confirm` rejects with the error). */
  run?: () => Promise<void>;
  busy?: ConfirmDialogProps["busy"];
};

export type ConfirmEditOptions = Omit<ConfirmOptions, "run" | "busy"> & {
  /** The edit to apply when confirmed: it goes through the undo history. */
  edit: OperationCall;
  by?: ChangeBy;
  /** The id of the `defineAskSetting` boolean that holds whether to ask (see above). */
  askSetting?: string;
};

let root: Root | null = null;
let last: Promise<unknown> = Promise.resolve();
/** Each question is a new one: its box starts unticked, whatever the last one left. */
let asked = 0;

function host(): Root {
  if (root) return root;
  const el = document.createElement("div");
  el.dataset.confirmHost = "";
  document.body.append(el);
  root = createRoot(el);
  return root;
}

/** The open question: it keeps its own box. */
function Question({
  options,
  withBox,
  open,
  onAnswer,
}: {
  options: ConfirmOptions;
  withBox: boolean;
  open: boolean;
  onAnswer: (yes: boolean, dontAsk: boolean, error?: unknown) => void;
}) {
  const [dontAsk, setDontAsk] = useState(false);
  const [running, setRunning] = useState(false);
  const { run, busy, ...shown } = options;
  const confirmed = async () => {
    if (!run) return onAnswer(true, dontAsk);
    setRunning(true);
    try {
      await run();
      onAnswer(true, dontAsk);
    } catch (error) {
      onAnswer(true, dontAsk, error ?? new Error("failed"));
    }
  };
  return (
    <ConfirmDialog
      open={open}
      {...shown}
      busy={running ? (busy ?? shown.action) : undefined}
      dontAsk={withBox ? { checked: dontAsk, onChange: setDontAsk } : undefined}
      onConfirm={() => void confirmed()}
      onCancel={() => onAnswer(false, false)}
    />
  );
}

/** Shows the question; resolves with the answer and whether the box was ticked. */
async function show(options: ConfirmOptions, withBox: boolean) {
  const r = host();
  const key = ++asked;
  // while it is open, whatever opened it can't close; a close attempt brings it forward
  const release = holdClose(() => {
    const host = document.querySelector("[data-confirm-host]");
    if (!host?.contains(document.activeElement))
      host?.querySelector<HTMLElement>("[data-confirm-cancel]")?.focus();
  });
  const answer = await new Promise<{ yes: boolean; dontAsk: boolean; error?: unknown }>(
    (resolve) => {
      r.render(
        <Question
          key={key}
          options={options}
          withBox={withBox}
          open
          onAnswer={(yes, dontAsk, error) => resolve({ yes, dontAsk, error })}
        />,
      );
    },
  );
  release();
  // closed, so the dialog gives the focus back before the caller acts
  r.render(
    <Question key={key} options={options} withBox={withBox} open={false} onAnswer={() => {}} />,
  );
  return answer;
}

/** One question at a time. */
function queued<T>(run: () => Promise<T>): Promise<T> {
  const mine = last.then(run);
  last = mine.catch(() => {});
  return mine;
}

/** Asks `options.title`; resolves true when the action is chosen, false for anything else. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return queued(async () => {
    const { yes, error } = await show(options, false);
    if (error !== undefined) throw error;
    return yes;
  });
}

/** Asks, then applies `edit` through the undo history when confirmed (at once, with no question,
    while its `askSetting` is off). Resolves true when the edit was applied. */
export function confirmEdit(options: ConfirmEditOptions): Promise<boolean> {
  const { edit, by = "you", askSetting: id, ...question } = options;
  return queued(async () => {
    const def = id === undefined ? undefined : listSettings().find((d) => d.id === id);
    if (id !== undefined) {
      if (!def || def.kind.type !== "boolean" || def.scope !== "user" || !isAskSettingId(id))
        throw new Error(`confirmEdit: "${id}" is not a registered defineAskSetting setting`);
      if (getValue(id) === false) return applyOp(edit, by);
    }
    const { yes, dontAsk } = await show(question, def !== undefined);
    if (!yes) return false;
    if (dontAsk && def) await saveSetting(def, false);
    return applyOp(edit, by);
  });
}

/**
 * The kit's questions. Ask only when something would be lost: an action that would discard what
 * the user set or made. Two entry points, so "Don't ask again" can't be offered where it must not:
 *
 * - `confirm({ title, body?, action, variant? })` answers true (the action's button) or false
 *   (Cancel, Escape, the X). For anything that is not an undoable edit (Reset All, an import,
 *   files, snapshots). It has no `askSetting`: it always asks (a type test pins that).
 * - `confirmEdit({ ..., edit, askSetting? })`: the confirmed thing is an edit that goes through
 *   the undo history, so Ctrl+Z takes it back. `edit` is the history's own `OperationCall`, which
 *   `confirmEdit` applies with `applyOp` when confirmed: nothing else can be passed, so an edit
 *   that bypasses the history can't be asked this way. Only it takes `askSetting` (below).
 *
 * `confirm` with `run` may offer one follow-up behind the dialog's checkbox (`afterwards`: the
 * settings import and Reset All offer "Restart Kinetic Afterwards" when they change a setting that
 * applies after a restart). It is unticked to start; ticked, it runs once the action has, with the
 * dialog still busy (`settledAnswer`).
 *
 * Nothing needs mounting: the first call makes its own host in the page. One question at a time
 * (a second call waits for the first). Cancel has the focus first, so a stray Enter or Space does
 * nothing; Enter acts on the focused button only.
 *
 * "Don't ask again" appears only on `confirmEdit`, i.e. only for edits that Ctrl+Z can undo.
 * `askSetting` is a user boolean setting made with `defineAskSetting`
 * (shared/settings/define.ts: "Ask before deleting several clips", default true) in the settings
 * section of the area that asks. While it is false the edit is applied at once and nothing is
 * shown; the box, unticked, sets it false when the action is chosen (never on Cancel), and the
 * user turns the question back on in Settings. No setting or command switches every question off
 * at once.
 */

import type { OperationCall } from "@kinetic/project";
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AskSetting } from "../../../shared/settings/define.js";
import { t } from "../../../shared/strings/index.js";
import { applyOp, type ChangeBy } from "../../history.js";
import { saveSetting } from "../../settings/feedback.js";
import { getValue } from "../../settings/registry.js";
import { ConfirmDialog, type ConfirmDialogProps } from "./ConfirmDialog.js";
import { holdClose } from "./close-guard.js";
import type { Text } from "./text.js";

/** A step the dialog's checkbox offers to run after the action (see above). */
export interface ConfirmAfterwards {
  /** The checkbox's label. */
  label: Text<"label">;
  /** The action button's words while it runs. */
  busy: NonNullable<ConfirmDialogProps["busy"]>;
  /** Runs after `run` when the box is ticked and `run` didn't answer false. It says its own
      failure and never rejects (a rejection is dropped: the action itself was done). */
  run: () => Promise<void>;
  /** Called after `run` when the box was left unticked: the user chose not to. */
  declined?: () => void;
}

export type ConfirmOptions = Pick<
  ConfirmDialogProps,
  "title" | "body" | "action" | "variant" | "cancel"
> &
  (
    | {
        /** An async action to run when the action is chosen: the dialog stays open, its action
            disabled and showing `busy`, until it resolves (then `confirm` answers true) or throws
            (the dialog closes and `confirm` rejects with the error). Given together with `busy`.
            Resolving to false says it changed nothing, so `afterwards` doesn't run. */
        run: () => Promise<unknown>;
        busy: NonNullable<ConfirmDialogProps["busy"]>;
        /** The checkbox's follow-up; absent, there is no checkbox (and no room kept for one). */
        afterwards?: ConfirmAfterwards | undefined;
      }
    | { run?: undefined; busy?: undefined; afterwards?: undefined }
  );

/**
 * What a chosen action does, in order: `run`, then `afterwards` if the box is ticked (else its
 * `declined`). `phase` says which of the two runs, for the busy words. Rejects only with `run`'s
 * error (nothing after it runs then).
 */
export async function settledAnswer(
  options: Pick<ConfirmOptions, "run" | "afterwards">,
  ticked: boolean,
  phase: (p: "run" | "afterwards") => void = () => {},
): Promise<void> {
  const { run, afterwards } = options;
  if (!run) return;
  phase("run");
  const done = await run();
  if (!afterwards || done === false) return;
  if (!ticked) {
    afterwards.declined?.();
    return;
  }
  phase("afterwards");
  await afterwards.run().catch(() => {});
}

export type ConfirmEditOptions = Omit<ConfirmOptions, "run" | "busy" | "afterwards"> & {
  /** The edit to apply when confirmed: it goes through the undo history. */
  edit: OperationCall;
  by?: ChangeBy;
  /** The `defineAskSetting` setting that holds whether to ask (see above). Only that function
      makes one, so there is nothing to check at run time. */
  askSetting?: AskSetting;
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
  optionLabel,
  open,
  onAnswer,
}: {
  options: ConfirmOptions;
  optionLabel: Text<"label"> | undefined;
  open: boolean;
  onAnswer: (yes: boolean, ticked: boolean, error?: unknown) => void;
}) {
  const [ticked, setTicked] = useState(false);
  const [phase, setPhase] = useState<"run" | "afterwards" | null>(null);
  const { run, busy, afterwards, ...shown } = options;
  const confirmed = async () => {
    if (!run) return onAnswer(true, ticked);
    try {
      await settledAnswer({ run, afterwards }, ticked, setPhase);
      onAnswer(true, ticked);
    } catch (error) {
      onAnswer(true, ticked, error ?? new Error("failed"));
    }
  };
  return (
    <ConfirmDialog
      open={open}
      {...shown}
      busy={
        phase === "afterwards"
          ? afterwards?.busy
          : phase === "run"
            ? (busy ?? shown.action)
            : undefined
      }
      option={
        optionLabel ? { label: optionLabel, checked: ticked, onChange: setTicked } : undefined
      }
      onConfirm={() => void confirmed()}
      onCancel={() => onAnswer(false, false)}
    />
  );
}

/** Shows the question; resolves with the answer and whether the box was ticked. */
async function show(options: ConfirmOptions, optionLabel?: Text<"label">) {
  const r = host();
  const key = ++asked;
  // while it is open, whatever opened it can't close; a close attempt brings it forward
  const release = holdClose(() => {
    const host = document.querySelector("[data-confirm-host]");
    if (!host?.contains(document.activeElement))
      host?.querySelector<HTMLElement>("[data-confirm-cancel]")?.focus();
  });
  const answer = await new Promise<{ yes: boolean; ticked: boolean; error?: unknown }>(
    (resolve) => {
      r.render(
        <Question
          key={key}
          options={options}
          optionLabel={optionLabel}
          open
          onAnswer={(yes, ticked, error) => resolve({ yes, ticked, error })}
        />,
      );
    },
  );
  release();
  // closed, so the dialog gives the focus back before the caller acts
  r.render(
    <Question
      key={key}
      options={options}
      optionLabel={optionLabel}
      open={false}
      onAnswer={() => {}}
    />,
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
    const { yes, error } = await show(options, options.afterwards?.label);
    if (error !== undefined) throw error;
    return yes;
  });
}

/** Asks, then applies `edit` through the undo history when confirmed (at once, with no question,
    while its `askSetting` is off). It applies the edit itself and answers nothing, so its answer
    can't gate something else. */
export function confirmEdit(options: ConfirmEditOptions): Promise<void> {
  const { edit, by = "you", askSetting: def, ...question } = options;
  return queued(async () => {
    if (def !== undefined && getValue(def.id) === false) {
      await applyOp(edit, by);
      return;
    }
    const { yes, ticked } = await show(
      question,
      def !== undefined ? t("kit.confirm.dontAsk") : undefined,
    );
    if (!yes) return;
    if (ticked && def) await saveSetting(def, false);
    await applyOp(edit, by);
  });
}

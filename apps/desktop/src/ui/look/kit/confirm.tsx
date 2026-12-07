/**
 * The kit's questions. Ask only when something would be lost: an action that would discard what
 * the user set or made. Two entry points, so "Don't ask again" can't be offered where it must not:
 *
 * - `confirm({ title, body?, action, variant? })` answers true (the action's button) or false
 *   (Cancel, Escape, the X). For anything that is not an undoable edit (Reset All, an import,
 *   files, snapshots). It has no `askSetting`: it always asks (a type test pins that).
 * - `ask({ title, body?, action, cancel })` answers "action", "cancel" (the safe button) or
 *   "dismiss" (Escape, the X): for a question whose safe button is itself a choice ("Undo
 *   Unsaved Change", the Retry question's), where closing it must mean "not now".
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
 * Nothing needs mounting: the first call makes its own host in the page. It shows in the app window
 * that was current when it was asked (ADR 0016), and blocks every other window until answered
 * (close-guard.ts, `heldIn`); a window that closes with its question open answers it Cancel. One
 * question at a time (a second call waits for the first), except one asked while a shown
 * question's action runs: it is shown at once, over the busy one, never queued behind it
 * (`question-queue.ts`). Cancel has the focus first, so a stray Enter or Space does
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
import { useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AskSetting } from "../../../shared/settings/define.js";
import { t } from "../../../shared/strings/index.js";
import { sendDiag } from "../../diagnostics.js";
import { applyOp, type ChangeBy } from "../../history.js";
import { saveSetting } from "../../settings/feedback.js";
import { getValue } from "../../settings/registry.js";
import { beginWork } from "../../settled.js";
import {
  carryWindow,
  focusAppWindow,
  MAIN_WINDOW,
  onWindowClosed,
  uiWindowKey,
  windowDocument,
} from "../../window-scope.js";
import { ConfirmDialog, type ConfirmDialogProps } from "./ConfirmDialog.js";
import { holdClose } from "./close-guard.js";
import { hostDocument } from "./host-window.js";
import { createQuestionQueue } from "./question-queue.js";
import type { Text } from "./text.js";

/** Something to say once the question has closed (its modal made the rest of the page inert,
    so a message written while it was open is not heard). */
export type SayStep = () => void;

/**
 * What an action's `run` resolves with: nothing or true, it was done; false, it changed nothing
 * (so `afterwards` doesn't run); or whether it changed something together with what to say about
 * it once the question has closed.
 */
export type RunResult = boolean | undefined | { changed: boolean; say: SayStep };

/** A `run` that won't resolve (a restart) calls this once the request it waits on has been sent:
    main's work, tracked there, takes over from the page's mark (ui/settled.ts), so a test waiting
    for the page to settle doesn't wait for an answer that never comes. */
export type HandedOff = () => void;

/** A step the dialog's checkbox offers to run after the action (see above). */
export interface ConfirmAfterwards {
  /** The checkbox's label. */
  label: Text<"label">;
  /** The action button's words while it runs. */
  busy: NonNullable<ConfirmDialogProps["busy"]>;
  /** Runs after `run` when the box is ticked and `run` changed something. A failure is not
      thrown but resolved as what to say once the question has closed; a rejection is a broken
      contract, logged to diagnostics (the action itself was done). A step that never resolves
      (a restart) calls `handedOff` once its work is with main (`HandedOff`). */
  run: (handedOff: HandedOff) => Promise<SayStep | undefined>;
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
            Its result (`RunResult`) says whether it changed anything and what to say after the
            dialog has closed. A `run` that never resolves calls `handedOff` (`HandedOff`). */
        run: (handedOff: HandedOff) => Promise<RunResult>;
        busy: NonNullable<ConfirmDialogProps["busy"]>;
        /** The checkbox's follow-up; absent, there is no checkbox (and no room kept for one). */
        afterwards?: ConfirmAfterwards | undefined;
      }
    | { run?: undefined; busy?: undefined; afterwards?: undefined }
  );

/** A step that broke its contract (threw where it shouldn't): logged, never silent. */
function dropped(what: string, error: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg: `Confirmation: ${what}`,
      data: { error: String(error) },
    },
  });
}

/**
 * What a chosen action does, in order: `run`, then `afterwards` if the box is ticked (else its
 * `declined`). `phase` says which of the two runs, for the busy words. Resolves with what to say
 * once the question has closed, in order (the action's result, then the follow-up's). Rejects only
 * with `run`'s error (nothing after it runs then).
 *
 * Both are settled work (`begin`, ui/settled.ts), one mark from the action's start to the
 * follow-up's end, so a test never sees the gap between the action's last reply and the
 * follow-up's first request as "settled". A step that hands off (`HandedOff`) ends it early.
 */
export async function settledAnswer(
  options: Pick<ConfirmOptions, "run" | "afterwards">,
  ticked: boolean,
  phase: (p: "run" | "afterwards") => void = () => {},
  begin: (label: string) => () => void = beginWork,
): Promise<SayStep[]> {
  const { run, afterwards } = options;
  if (!run) return [];
  let end: (() => void) | undefined = begin("confirm: the action");
  const handedOff = () => {
    end?.();
    end = undefined;
  };
  try {
    phase("run");
    const result = await run(handedOff);
    const says: SayStep[] = [];
    let changed = result !== false;
    if (typeof result === "object") {
      changed = result.changed;
      says.push(result.say);
    }
    if (!afterwards || !changed) return says;
    if (!ticked) {
      afterwards.declined?.();
      return says;
    }
    // the action handed off and came back: the follow-up is work again
    end ??= begin("confirm: the follow-up");
    phase("afterwards");
    try {
      const said = await afterwards.run(handedOff);
      if (said) says.push(said);
    } catch (error) {
      dropped("a follow-up rejected", error);
    }
    return says;
  } finally {
    handedOff();
  }
}

export type ConfirmEditOptions = Omit<ConfirmOptions, "run" | "busy" | "afterwards"> & {
  /** The edit to apply when confirmed: it goes through the undo history. */
  edit: OperationCall;
  by?: ChangeBy;
  /** The `defineAskSetting` setting that holds whether to ask (see above). Only that function
      makes one, so there is nothing to check at run time. */
  askSetting?: AskSetting;
};

/** Each document's question hosts (its own React roots), one per depth (`question-queue.ts`: a
    question asked inside another's action is shown in its own host, after the other's, so its
    modal dialog is on top), each made on its first question. */
const roots = new WeakMap<Document, { root: Root; el: HTMLElement }[]>();
const queue = createQuestionQueue();
/** Each question is a new one: its box starts unticked, whatever the last one left. */
let asked = 0;

/** The question host at `depth` in `doc` (the document of the window that asked). */
function host(doc: Document, depth: number): { root: Root; el: HTMLElement } {
  const list = roots.get(doc) ?? [];
  roots.set(doc, list);
  const had = list[depth];
  if (had) return had;
  const el = doc.createElement("div");
  el.dataset.confirmHost = "";
  doc.body.append(el);
  const made = { root: createRoot(el), el };
  list[depth] = made;
  return made;
}

/** How a question was answered: the action or not, the box, what to say once it has closed, and
    the action's error. */
interface Answer {
  yes: boolean;
  /** Closed by Escape or the X, not by a button. */
  dismissed?: boolean;
  ticked: boolean;
  says: SayStep[];
  error?: unknown;
}

/** The open question: it keeps its own box. */
function Question({
  depth,
  options,
  optionLabel,
  open,
  onAnswer,
  onClosed,
}: {
  /** Its depth (`question-queue.ts`): its action's questions go over it. */
  depth: number;
  options: ConfirmOptions;
  optionLabel: Text<"label"> | undefined;
  open: boolean;
  onAnswer: (answer: Answer) => void;
  /** Called once the dialog has closed (its modal is gone). */
  onClosed?: (() => void) | undefined;
}) {
  const [ticked, setTicked] = useState(false);
  const [phase, setPhase] = useState<"run" | "afterwards" | null>(null);
  const { run, busy, afterwards, ...shown } = options;
  const confirmed = async () => {
    if (!run) return onAnswer({ yes: true, ticked, says: [] });
    try {
      // a question the action asks is shown over this one, never queued behind it
      const says = await queue.duringAction(depth, () =>
        settledAnswer({ run, afterwards }, ticked, setPhase),
      );
      onAnswer({ yes: true, ticked, says });
    } catch (error) {
      onAnswer({ yes: true, ticked, says: [], error: error ?? new Error("failed") });
    }
  };
  // the dialog's own effect (a child's, so it runs first) has closed it by now
  useEffect(() => {
    if (!open) onClosed?.();
  }, [open, onClosed]);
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
      // every word the action button can show keeps its room from the start
      busyWords={[busy, afterwards?.busy].filter((w) => w !== undefined)}
      option={
        optionLabel ? { label: optionLabel, checked: ticked, onChange: setTicked } : undefined
      }
      onConfirm={() => void confirmed()}
      onCancel={() => onAnswer({ yes: false, ticked: false, says: [] })}
      onDismiss={() => onAnswer({ yes: false, ticked: false, says: [], dismissed: true })}
    />
  );
}

/** Shows the question in the window `askedIn`, at `depth`; resolves with the answer once the
    dialog has closed (so the focus is back and the page behind it is no longer inert before the
    caller acts or anything is said). */
async function show(
  askedIn: string,
  depth: number,
  options: ConfirmOptions,
  optionLabel?: Text<"label">,
): Promise<Answer> {
  // its window closed while it waited its turn: it asks in main (review F4), never nowhere
  const where = windowDocument(askedIn) ? askedIn : MAIN_WINDOW;
  const doc = windowDocument(where) ?? hostDocument(null);
  const { root: r, el } = host(doc, depth);
  const key = ++asked;
  // while it is open, whatever opened it can't close; a close attempt brings it (and its window)
  // forward
  const release = holdClose(
    () => {
      focusAppWindow(where);
      if (!el.contains(el.ownerDocument.activeElement))
        el.querySelector<HTMLElement>("[data-confirm-cancel]")?.focus();
    },
    { in: where },
  );
  let gone = false;
  const answer = await new Promise<Answer>((resolve) => {
    // its window closed under it (the ending, a crash of its kind): Cancel, and nothing to close
    const offClosed = onWindowClosed((k) => {
      if (k !== where) return;
      gone = true;
      offClosed();
      resolve({ yes: false, ticked: false, says: [] });
    });
    r.render(
      <Question
        key={key}
        depth={depth}
        options={options}
        optionLabel={optionLabel}
        open
        onAnswer={(a) => {
          offClosed();
          resolve(a);
        }}
      />,
    );
  });
  release();
  if (gone) {
    roots.delete(doc);
    try {
      r.unmount();
    } catch {
      // its document is gone with the window
    }
    return answer;
  }
  await new Promise<void>((closed) => {
    r.render(
      <Question
        key={key}
        depth={depth}
        options={options}
        optionLabel={optionLabel}
        open={false}
        onAnswer={() => {}}
        onClosed={closed}
      />,
    );
  });
  return answer;
}

/** Says what the action left to say, in order, now that the question has closed. */
function sayAll(says: readonly SayStep[]): void {
  for (const say of says) {
    try {
      say();
    } catch (error) {
      dropped("a message after the question couldn't be said", error);
    }
  }
}

/** One question at a time (on its depth: see `question-queue.ts`). */
function queued<T>(run: (depth: number) => Promise<T>): Promise<T> {
  return queue.enqueue(run);
}

/** Asks `options.title`; resolves true when the action is chosen, false for anything else. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  const at = uiWindowKey();
  // what the answer says is said where the asking ran (review I1)
  const back = carryWindow();
  // the action and its follow-up run in the asking window too: what they start and say later
  // carries it (Reset All's Undo in Settings' footer, review I3)
  const { run, afterwards } = options;
  const carried: ConfirmOptions = run
    ? {
        ...options,
        run: (handedOff: HandedOff) => back(() => run(handedOff)),
        ...(afterwards
          ? { afterwards: { ...afterwards, run: (h: HandedOff) => back(() => afterwards.run(h)) } }
          : {}),
      }
    : options;
  return queued(async (depth) => {
    const { yes, error, says } = await show(at, depth, carried, afterwards?.label);
    if (error !== undefined) throw error;
    back(() => sayAll(says));
    return yes;
  });
}

/** Asks `options.title` telling the safe button ("cancel") from closing the question ("dismiss":
    Escape, the X), for a question whose safe button is itself a choice. */
export function ask(
  options: Omit<ConfirmOptions, "run" | "busy" | "afterwards">,
): Promise<"action" | "cancel" | "dismiss"> {
  const at = uiWindowKey();
  return queued(async (depth) => {
    const { yes, dismissed } = await show(at, depth, options);
    if (yes) return "action";
    if (dismissed) return "dismiss";
    return "cancel";
  });
}

/** Asks, then applies `edit` through the undo history when confirmed (at once, with no question,
    while its `askSetting` is off). It applies the edit itself and answers nothing, so its answer
    can't gate something else. */
export function confirmEdit(options: ConfirmEditOptions): Promise<void> {
  const { edit, by = "you", askSetting: def, ...question } = options;
  const at = uiWindowKey();
  const back = carryWindow();
  return queued(async (depth) => {
    // the edit and the saved box run as this question's action: a question they ask (a setting
    // guard's) is shown over it, never queued behind it on this line, which waits for them
    if (def !== undefined && getValue(def.id) === false) {
      await queue.duringAction(depth, () => applyOp(edit, by));
      return;
    }
    const { yes, ticked } = await show(
      at,
      depth,
      question,
      def !== undefined ? t("kit.confirm.dontAsk") : undefined,
    );
    if (!yes) return;
    await queue.duringAction(depth, async () => {
      if (ticked && def) await back(() => saveSetting(def, false));
      await applyOp(edit, by);
    });
  });
}

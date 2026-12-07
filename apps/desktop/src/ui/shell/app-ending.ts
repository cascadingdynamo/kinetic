/**
 * The page's part of the one ending (see docs/guide/app-shell.md, Ending the app). Main runs the
 * session's ending (`endRun` in main/end-run.ts) for a quit, a closed window and a restart alike;
 * after the agents stop it asks the page to save what it holds (main/page-ending.ts), and the page
 * answers with `saveForEnding`: every registered step (the layout's pending autosave, the settings
 * writes not handed to main yet) runs at once. A step hands its saves to main and doesn't wait
 * for main's disk: main's writes step does (#182), so a slow disk never makes the page late. A
 * step that fails makes the answer false: a restart then stops (nothing is lost), a quit goes on.
 * Before the steps, pending input settles (`onEndingInput`): the window layer blurs the focused
 * field of every extra window, so a field that commits on blur commits first (ADR 0016).
 */
import { sendDiag } from "../diagnostics.js";

const steps = new Set<() => Promise<void>>();
/** True once the ending has begun: windows that close now close for it, not for the user. */
let ending = false;

/** Whether the app is ending (a quit, a restart): set as the page is asked to save; cleared
    when a save fails here, or when main says the app runs on (`endingTurnedBack`). */
export function isEnding(): boolean {
  return ending;
}

/**
 * The app runs on after all (review I5): a launch turned the ending back (#147), or a restart
 * stopped after the page saved (main's own writes failed). Main says so from the one place both
 * pass (window-app.ts `duringEnding.runOn`, `app:runsOn`).
 */
export function endingTurnedBack(): void {
  ending = false;
}
const inputSteps = new Set<() => void>();

/** Adds a step that settles pending input before the saves run (synchronous); returns its removal. */
export function onEndingInput(step: () => void): () => void {
  inputSteps.add(step);
  return () => {
    inputSteps.delete(step);
  };
}

/** Adds a save step (what the page holds); returns its removal. */
export function onEnding(step: () => Promise<void>): () => void {
  steps.add(step);
  return () => {
    steps.delete(step);
  };
}

/**
 * Settles pending input now (every `onEndingInput` step: a field in an extra window is blurred,
 * so it commits). The ending's page save runs it first; a restart runs it before it asks main,
 * since main refuses settings writes from then on (Task 7: a value typed in Settings, never left,
 * and Restart run from the main window).
 */
export function settleEndingInput(): void {
  for (const step of [...inputSteps]) {
    try {
      step();
    } catch (error) {
      warn("Ending: settling pending input failed", error);
    }
  }
}

/** Runs every save step; true once all have saved, false (reported) when one failed. */
export async function saveForEnding(): Promise<boolean> {
  ending = true;
  settleEndingInput();
  const results = await Promise.allSettled([...steps].map((step) => step()));
  let saved = true;
  for (const r of results)
    if (r.status === "rejected") {
      saved = false;
      warn("Ending: a page save failed", r.reason);
    }
  // a restart stops when a save failed: the app goes on, so it is not ending
  if (!saved) ending = false;
  return saved;
}

function warn(msg: string, error: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg,
      data: { error: String(error) },
    },
  });
}

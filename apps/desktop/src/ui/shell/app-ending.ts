/**
 * The page's part of the one ending (see docs/guide/app-shell.md, Ending the app). Main runs the
 * session's ending (`endRun` in main/end-run.ts) for a quit, a closed window and a restart alike;
 * after the agents stop it asks the page to save what it holds (main/page-ending.ts), and the page
 * answers with `saveForEnding`: every registered step (the layout's pending autosave, the settings
 * writes not handed to main yet) runs at once. A step hands its saves to main and doesn't wait
 * for main's disk: main's writes step does (#182), so a slow disk never makes the page late. A
 * step that fails makes the answer false: a restart then stops (nothing is lost), a quit goes on.
 */
import { sendDiag } from "../diagnostics.js";

const steps = new Set<() => Promise<void>>();

/** Adds a save step (what the page holds); returns its removal. */
export function onEnding(step: () => Promise<void>): () => void {
  steps.add(step);
  return () => {
    steps.delete(step);
  };
}

/** Runs every save step; true once all have saved, false (reported) when one failed. */
export async function saveForEnding(): Promise<boolean> {
  const results = await Promise.allSettled([...steps].map((step) => step()));
  let saved = true;
  for (const r of results)
    if (r.status === "rejected") {
      saved = false;
      sendDiag({
        type: "log",
        payload: {
          t: new Date().toISOString(),
          level: "warn",
          proc: "ui",
          msg: "Ending: a page save failed",
          data: { error: String(r.reason) },
        },
      });
    }
  return saved;
}

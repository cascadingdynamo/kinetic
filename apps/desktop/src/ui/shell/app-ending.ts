/**
 * The page's part of an ending (Restart Now today; see docs/guide/app-shell.md, Ending the app):
 * the page hands over what it holds (the layout's pending autosave, the settings writes not
 * answered yet), then `end` asks main, which runs the session's one ending sequence (`endRun` in
 * main/end-run.ts: agents stopped, the last writes, the log, the clean-exit mark). Every save step
 * runs at once; one that fails stops the ending (nothing is lost, the app keeps running).
 */

const steps = new Set<() => Promise<void>>();

/** Adds a save step (what the page holds); returns its removal. */
export function onEnding(step: () => Promise<void>): () => void {
  steps.add(step);
  return () => {
    steps.delete(step);
  };
}

let ending: Promise<void> | undefined;

/**
 * Ends the app: the page's save steps, then `end`. Asked again while it runs, it is the same
 * ending. Rejects (the app keeps running) if a save step or `end` fails.
 */
export function endApp(end: () => Promise<void>): Promise<void> {
  ending ??= (async () => {
    try {
      await Promise.all([...steps].map((step) => step()));
      await end();
    } finally {
      ending = undefined;
    }
  })();
  return ending;
}

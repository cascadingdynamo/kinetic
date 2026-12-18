/**
 * What a launch opens. Kept free of Electron so the decision is unit-tested; window-app.ts reads
 * the facts and opens the answer.
 */

export interface StartFacts {
  /** A folder the launch was given (command line, file association, `kinetic`, a Mac open). */
  folder?: string;
  /** The setting's value. */
  startWith: string;
  /** state.json's `lastProject`. */
  lastProject?: string;
  /** The last session crashed: the crash dialog offers the project instead. */
  crashed: boolean;
  /** "Restart now" asked the next run to reopen the open project (state.json's `reopenAtStart`). */
  restarting: boolean;
}

/**
 * A given folder always opens. Otherwise the last project, with its saved layout (`restore`), when
 * the setting asks for it or a restart does; never right after a crash: if that project is what
 * brought the app down, opening it again at once would only repeat it. Undefined: the start
 * screen.
 */
export function projectAtStart(f: StartFacts): { folder: string; restore: boolean } | undefined {
  if (f.folder) return { folder: f.folder, restore: false };
  if (f.crashed || !f.lastProject) return undefined;
  if (f.restarting || f.startWith === "lastProject")
    return { folder: f.lastProject, restore: true };
  return undefined;
}

/**
 * The creates running now, so the app's one ending (end-run.ts) can leave no build folder behind
 * and never lets a create finish after it. A create records its `.<name>.creating-<random>`
 * folder here while it works, and moves through three stages, each change made with no `await`
 * in between so the ending and the create can't both act on the same moment:
 * - working: making files in its build folder;
 * - finishing: removing its marker and renaming the folder into place (the ending leaves it alone
 *   and waits for it: a half-emptied folder must never be renamed onto the user's name);
 * - abandoned: the ending gave up on it and is removing its build folder; the create fails at its
 *   next check and removes what it made.
 * From the moment the ending starts (`close`, the first thing it does) a new create is refused
 * (`begin` answers null) and a create that finishes leaves its result alone (`isClosed`: it
 * remembers no folder and opens nothing). A failed restart that keeps the app running `reopen`s.
 * `settle` (the writes step) waits briefly for the creates, abandons the ones still working and
 * removes their folders, bounded so a stuck disk never holds the quit.
 */
import type { FileIo } from "../atomic-file.js";
import { removeTree } from "./stale-builds.js";

export interface CreateHandle {
  /** The build folder this create now works in. */
  building(dir: string): void;
  /**
   * The create is about to remove its marker and rename the folder: false when the ending has
   * abandoned it (it must stop and clean up), true once it is finishing (the ending waits).
   */
  startFinishing(): boolean;
  /** The create is over (made, failed or abandoned). */
  finish(): void;
}

type Stage = "working" | "finishing" | "abandoned";
interface Entry {
  dir?: string;
  stage: Stage;
  over: Promise<void>;
}

export class CreatesInFlight {
  private readonly running = new Map<CreateHandle, Entry>();
  private closed = false;

  /** Whether the ending has started: no new create runs, a running one leaves its result alone. */
  isClosed(): boolean {
    return this.closed;
  }

  /** The ending starts. */
  close(): void {
    this.closed = true;
  }

  /** The app runs on after an ending that failed. */
  reopen(): void {
    this.closed = false;
  }

  /** Records a create that starts now; null once the ending has started. */
  begin(): CreateHandle | null {
    if (this.closed) return null;
    let over!: () => void;
    const entry: Entry = {
      stage: "working",
      over: new Promise<void>((r) => {
        over = r;
      }),
    };
    const handle: CreateHandle = {
      building: (dir) => {
        entry.dir = dir;
      },
      startFinishing: () => {
        if (entry.stage === "abandoned") return false;
        entry.stage = "finishing";
        return true;
      },
      finish: () => {
        this.running.delete(handle);
        over();
      },
    };
    this.running.set(handle, entry);
    return handle;
  }

  /**
   * Waits up to `waitMs` for the running creates; those still working are then abandoned and
   * their build folders removed (those finishing are waited for, within `removeMs`), unless the
   * tracker was reopened meanwhile (the app runs on after all). Closes the tracker. Never rejects.
   */
  async settle(o: {
    io: FileIo;
    waitMs: number;
    removeMs: number;
    log: (message: string, data?: Record<string, unknown>) => void;
  }): Promise<void> {
    this.closed = true;
    const all = [...this.running.values()];
    if (all.length === 0) return;
    const after = (ms: number) =>
      new Promise<"late">((r) => {
        setTimeout(() => r("late"), ms).unref?.();
      });
    const first = await Promise.race([
      Promise.all(all.map((e) => e.over)).then(() => "done" as const),
      after(o.waitMs),
    ]);
    // done, or reopened meanwhile (a launch turned the ending back, #147): the app runs on, so a
    // create still working goes on and keeps its folder
    if (first === "done" || !this.closed) return;
    // no await between reading a stage and changing it: a create that is working is abandoned
    // now, and its next step finds that out
    const abandoned: Entry[] = [];
    const finishing: Entry[] = [];
    for (const e of all) {
      if (!this.hasEntry(e)) continue;
      if (e.stage === "working") {
        e.stage = "abandoned";
        abandoned.push(e);
      } else if (e.stage === "finishing") finishing.push(e);
    }
    const removals = abandoned
      .filter((e) => e.dir !== undefined)
      .map((e) =>
        removeTree(e.dir as string, o.io).catch((error: unknown) =>
          o.log("Could not remove an unfinished new project's folder", {
            dir: e.dir,
            error: String(error),
          }),
        ),
      );
    await Promise.race([
      // abandoned creates are waited for too, so their own cleanup can finish
      Promise.all([...removals, ...abandoned.map((e) => e.over), ...finishing.map((e) => e.over)]),
      after(o.removeMs),
    ]);
  }

  private hasEntry(entry: Entry): boolean {
    for (const e of this.running.values()) if (e === entry) return true;
    return false;
  }
}

/** What the app's ending does about creates: `starting` as it begins, `writes` in its writes step. */
export function endingCreates(
  creates: CreatesInFlight,
  io: FileIo,
  log: (message: string, data?: Record<string, unknown>) => void,
): {
  starting(): void;
  /** The ending's first step as window-app wires it: creates close, then the window goes. */
  hideWindow(hide: () => void): () => void;
  writes(boundMs: number): Promise<void>;
} {
  const starting = () => creates.close();
  return {
    starting,
    hideWindow: (hide) => () => {
      starting();
      hide();
    },
    writes: (boundMs) => creates.settle({ io, waitMs: boundMs / 4, removeMs: boundMs / 4, log }),
  };
}

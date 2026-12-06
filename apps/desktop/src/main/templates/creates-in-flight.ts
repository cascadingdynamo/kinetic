/**
 * The creates running now, so the app's one ending (end-run.ts) can leave no build folder behind:
 * a create records its `.<name>.creating-<random>` folder here while it works. When the app ends,
 * `settle` waits a short while for them to finish, then removes the build folder of any still
 * running (best effort, bounded: a stuck disk never holds the quit). From the moment the ending
 * starts (`close`) a create that finishes does not go on to remember its folder or open the
 * project (`isClosed`), and a new one is refused. A failed restart that keeps the app running
 * `reopen`s it.
 */
import type { FileIo } from "../atomic-file.js";
import { removeTree } from "./stale-builds.js";

export interface CreateHandle {
  /** The build folder this create now works in. */
  building(dir: string): void;
  /** The create is over (made, failed or abandoned). */
  finish(): void;
}

export class CreatesInFlight {
  private readonly running = new Map<CreateHandle, { dir?: string; over: Promise<void> }>();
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

  /** Records a create that starts now. */
  begin(): CreateHandle {
    let over!: () => void;
    const entry: { dir?: string; over: Promise<void> } = {
      over: new Promise<void>((r) => {
        over = r;
      }),
    };
    const handle: CreateHandle = {
      building: (dir) => {
        entry.dir = dir;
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
   * Waits up to `waitMs` for the running creates, then removes the build folder of each that is
   * still going (the create's own next step then fails and it removes what is left). Never
   * rejects; takes at most `waitMs` plus `removeMs` for the removals.
   */
  async settle(o: {
    io: FileIo;
    waitMs: number;
    removeMs: number;
    log: (message: string, data?: Record<string, unknown>) => void;
  }): Promise<void> {
    this.closed = true;
    const left = [...this.running.values()];
    if (left.length === 0) return;
    const after = (ms: number) =>
      new Promise<"late">((r) => {
        setTimeout(() => r("late"), ms).unref?.();
      });
    const first = await Promise.race([
      Promise.all(left.map((e) => e.over)).then(() => "done" as const),
      after(o.waitMs),
    ]);
    if (first === "done") return;
    const removals = left
      .filter((e) => this.stillRunning(e) && e.dir !== undefined)
      .map((e) =>
        removeTree(e.dir as string, o.io).catch((error: unknown) =>
          o.log("Could not remove an unfinished new project's folder", {
            dir: e.dir,
            error: String(error),
          }),
        ),
      );
    await Promise.race([Promise.all(removals), after(o.removeMs)]);
  }

  private stillRunning(entry: { dir?: string }): boolean {
    for (const e of this.running.values()) if (e === entry) return true;
    return false;
  }
}

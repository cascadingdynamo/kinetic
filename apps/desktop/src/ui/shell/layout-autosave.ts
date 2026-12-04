/**
 * The layout's autosave (Dock.tsx): a change is written `delayMs` after it settles, so a drag
 * that moves a splitter is one write. Every ending (main's `endRun` asks the page:
 * shell/app-ending.ts) calls `flush`, which writes a pending change at once; with none pending it
 * writes nothing. A timed write that fails stays pending, so the ending tries it again. `begin`
 * marks the wait as settled work (test hooks' whenSettled).
 */
export interface LayoutAutosave {
  /** The layout changed: write it `delayMs` from now (a later change moves that on). */
  changed(): void;
  /** Writes a pending change now (an ending); nothing when none is pending. A timed write under
      way is waited for, and written again if it failed. Rejects when the write fails. */
  flush(): Promise<void>;
  /** Tests: while held, a change waits for `flush` (no timer, no settled-work mark). */
  hold(on: boolean): void;
  /** Drops a pending change (the dock unmounts). */
  dispose(): void;
}

export function layoutAutosave(o: {
  save: () => Promise<void>;
  delayMs: number;
  begin: () => () => void;
}): LayoutAutosave {
  let pending = false;
  let held = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A timed write under way (settles either way: a failure only sets `pending` again). */
  let inFlight: Promise<void> | undefined;
  let endWork = () => {};
  const stopWaiting = () => {
    clearTimeout(timer);
    timer = undefined;
    endWork();
    endWork = () => {};
  };
  const arm = () => {
    stopWaiting();
    if (held) return;
    endWork = o.begin();
    const end = endWork;
    timer = setTimeout(() => {
      timer = undefined;
      endWork = () => {};
      pending = false;
      const writing: Promise<void> = o
        .save()
        .catch(() => {
          // still pending: the ending writes it again (and reports it if it is still lost there,
          // shell/app-ending.ts); a later change writes it sooner
          pending = true;
        })
        .finally(() => {
          if (inFlight === writing) inFlight = undefined;
          end();
        });
      inFlight = writing;
    }, o.delayMs);
  };
  return {
    changed() {
      pending = true;
      arm();
    },
    async flush() {
      // a timed write under way: wait for it, then write again only if it failed
      if (inFlight) await inFlight;
      if (!pending) return;
      pending = false;
      const end = endWork;
      clearTimeout(timer);
      timer = undefined;
      endWork = () => {};
      try {
        await o.save();
      } finally {
        end();
      }
    },
    hold(on) {
      held = on;
      if (pending) arm();
    },
    dispose() {
      pending = false;
      stopWaiting();
    },
  };
}

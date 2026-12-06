/**
 * The layout's autosave (Dock.tsx): a change is written `delayMs` after it settles, so a drag
 * that moves a splitter is one write. Every ending (main's `endRun` asks the page:
 * shell/app-ending.ts) calls `flush`, which hands a pending change to main at once and doesn't
 * wait for main's disk (main's writes step waits for it, #182); with none pending it writes
 * nothing. A timed write that fails stays pending, so the ending hands it over again. `begin`
 * marks the wait as settled work (test hooks' whenSettled).
 */
export interface LayoutAutosave {
  /** The layout changed: write it `delayMs` from now (a later change moves that on). */
  changed(): void;
  /** Hands a pending change to main now (an ending), without waiting for its write; nothing when
      none is pending (a timed write under way is main's already). A write that fails is said by
      main and the change stays pending here. */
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
      void o
        .save()
        .catch(() => {
          // still pending: the ending hands it over again; a later change writes it sooner
          pending = true;
        })
        .finally(end);
    }, o.delayMs);
  };
  return {
    changed() {
      pending = true;
      arm();
    },
    async flush() {
      if (!pending) return;
      pending = false;
      const end = endWork;
      clearTimeout(timer);
      timer = undefined;
      endWork = () => {};
      // handed to main: the request is on its way once save() is called; main's writes step
      // waits for the write itself
      void o
        .save()
        .catch(() => {
          pending = true;
        })
        .finally(end);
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

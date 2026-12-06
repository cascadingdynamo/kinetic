/**
 * The page's part of the one ending (`endRun`'s step after the agents stop, end-run.ts): main
 * asks the window's page to save what it holds (the layout's pending autosave, settings writes
 * not answered yet: ui/shell/app-ending.ts) and waits for its answer. A quit, a closed window and
 * a restart all run it. Bounded by the stores' quit bound (`flushBoundMs`, longer on a slow disk,
 * since the page's save is a store write), so a hung page can't hold the quit; a page that is
 * gone, crashed or reloading is not waited for (nothing there can be saved any more). Nor is one
 * still loading (the crash recovery's reload, say): it has nothing to save yet, and it can't hear
 * the ask before its listener is up, so the quit would wait out its whole bound (#197).
 */

/** Main's line to the page, as `savePage` uses it (the window's webContents in the app). */
export interface EndingPage {
  /** Asks the page to save, numbered `id`; false when the page is gone or crashed, `"loading"`
      when it is still loading (not asked: it has nothing to save yet). */
  ask(id: number): boolean | "loading";
  /** Calls `fn` with each answer: the ask's id and whether everything saved. Returns removal. */
  onAnswer(fn: (id: number, saved: boolean) => void): () => void;
  /** Calls `fn` when the page goes away (crashed, destroyed, reloading). Returns removal. */
  onGone(fn: () => void): () => void;
}

let nextId = 1;

/**
 * True once the page has saved, or when there is no page to ask (gone, crashed, or it went away
 * or reloaded while saving); false, logged, when it couldn't save or didn't answer within `boundMs`.
 * Never throws. `wait` is the clock (a test passes a gate).
 */
export async function savePage(
  page: EndingPage,
  o: {
    log: (message: string, data?: Record<string, unknown>) => void;
    /** The wait's bound (`flushBoundMs(slowMs)`). */
    boundMs: number;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<boolean> {
  const boundMs = o.boundMs;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref()));
  const id = nextId++;
  const offs: (() => void)[] = [];
  try {
    const result = new Promise<"saved" | "failed" | "gone">((resolve) => {
      offs.push(
        page.onAnswer((answered, saved) => {
          if (answered === id) resolve(saved ? "saved" : "failed");
        }),
      );
      offs.push(page.onGone(() => resolve("gone")));
    });
    let asked: boolean | "loading" = false;
    try {
      asked = page.ask(id);
    } catch {
      // a page torn down between the check and the send: as gone
    }
    // said once, so a quit that skipped the page shows why in the log
    if (asked === "loading") o.log("The page was still loading, so it wasn't asked to save");
    if (asked !== true) return true;
    const r = await Promise.race([result, wait(boundMs).then(() => "late" as const)]);
    if (r === "saved") return true;
    if (r === "gone") {
      o.log("The page went away before it saved");
      return true;
    }
    if (r === "failed") o.log("The page couldn't save what it held before the end");
    else o.log("The page was still saving at the bound", { waitedMs: boundMs });
    return false;
  } finally {
    for (const off of offs) off();
  }
}

/** The part of a BrowserWindow `endingPage` uses (Electron's, or a test's). */
export interface EndingWindow {
  isDestroyed(): boolean;
  webContents: EndingContents;
}
export interface EndingContents {
  isDestroyed(): boolean;
  isCrashed(): boolean;
  isLoadingMainFrame(): boolean;
  send(channel: string, ...args: unknown[]): void;
  once(event: "render-process-gone" | "destroyed" | "did-start-loading", fn: () => void): void;
  off(event: "render-process-gone" | "destroyed" | "did-start-loading", fn: () => void): void;
}
/** The part of `ipcMain` it uses. */
export interface EndingIpc {
  on(channel: string, fn: (e: { sender: unknown }, ...args: unknown[]) => void): void;
  off(channel: string, fn: (e: { sender: unknown }, ...args: unknown[]) => void): void;
}

/** The window's page as the ending asks it: `app:ending` out, `app:endingSaved` back from that
    page only; a destroyed, crashed or reloading page is gone (a reload is a new page, as
    close-hold.ts treats it); a page still loading is not asked. */
export function endingPage(win: EndingWindow, ipc: EndingIpc): EndingPage {
  const live = () => {
    if (win.isDestroyed()) return undefined;
    const wc = win.webContents;
    return wc.isDestroyed() || wc.isCrashed() || wc.isLoadingMainFrame() ? undefined : wc;
  };
  return {
    ask(id) {
      const wc = live();
      if (!wc) {
        const loading =
          !win.isDestroyed() &&
          !win.webContents.isDestroyed() &&
          !win.webContents.isCrashed() &&
          win.webContents.isLoadingMainFrame();
        return loading ? "loading" : false;
      }
      wc.send("app:ending", id);
      return true;
    },
    onAnswer(fn) {
      const wc = live();
      const on = (e: { sender: unknown }, id: unknown, saved: unknown) => {
        if (wc !== undefined && e.sender === wc && typeof id === "number") fn(id, saved === true);
      };
      ipc.on("app:endingSaved", on);
      return () => ipc.off("app:endingSaved", on);
    },
    onGone(fn) {
      const wc = live();
      if (!wc) return () => {};
      const gone = () => fn();
      const events = ["render-process-gone", "destroyed", "did-start-loading"] as const;
      for (const ev of events) wc.once(ev, gone);
      return () => {
        if (wc.isDestroyed()) return;
        for (const ev of events) wc.off(ev, gone);
      };
    },
  };
}

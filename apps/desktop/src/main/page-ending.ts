/**
 * The page's part of the one ending (`endRun`'s step after the agents stop, end-run.ts): main
 * asks the window's page to save what it holds (the layout's pending autosave, settings writes
 * not answered yet: ui/shell/app-ending.ts) and waits for its answer. A quit, a closed window and
 * a restart all run it. Bounded like the log's flush, so a hung page can't hold the quit; a page
 * that is gone or crashed is not waited for (nothing there can be saved any more).
 */

/** Real time the ending waits for the page's answer at most. */
export const PAGE_SAVE_WAIT_MS = 2000;

/** Main's line to the page, as `savePage` uses it (the window's webContents in the app). */
export interface EndingPage {
  /** Asks the page to save, numbered `id`; false when the page is gone or crashed. */
  ask(id: number): boolean;
  /** Calls `fn` with each answer: the ask's id and whether everything saved. Returns removal. */
  onAnswer(fn: (id: number, saved: boolean) => void): () => void;
  /** Calls `fn` when the page goes away (crashed, destroyed). Returns removal. */
  onGone(fn: () => void): () => void;
}

let nextId = 1;

/**
 * True once the page has saved, or when there is no page to ask (gone, crashed, or it went away
 * while saving); false, logged, when it couldn't save or didn't answer within `boundMs`.
 * Never throws. `wait` is the clock (a test passes a gate).
 */
export async function savePage(
  page: EndingPage,
  o: {
    log: (message: string, data?: Record<string, unknown>) => void;
    boundMs?: number;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<boolean> {
  const boundMs = o.boundMs ?? PAGE_SAVE_WAIT_MS;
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
    let asked = false;
    try {
      asked = page.ask(id);
    } catch {
      // a page torn down between the check and the send: as gone
    }
    if (!asked) return true;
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

/**
 * The page's part of the one ending (`savePage`, main/page-ending.ts): main asks the window's page
 * to save what it holds (the layout's pending autosave, settings writes not answered yet) and
 * waits for its answer, bounded, so a hung, gone or crashed page never holds a quit.
 */
import { describe, expect, it, vi } from "vitest";
import { type EndingPage, endingPage, savePage } from "../../src/main/page-ending.js";
import { flushBoundMs } from "../../src/main/store-flush.js";

/** The bound the app passes: the stores' quit bound on a slow disk (400 ms a file step). */
const BOUND = flushBoundMs(400);

/** A page that answers as told; `gone()` takes it away mid-wait. */
function fakePage(o: { there?: boolean; answer?: (id: number) => boolean | undefined } = {}) {
  const answers = new Set<(id: number, saved: boolean) => void>();
  const goneFns = new Set<() => void>();
  const asked: number[] = [];
  const page: EndingPage = {
    ask(id) {
      if (o.there === false) return false;
      asked.push(id);
      const saved = o.answer?.(id);
      if (saved !== undefined) queueMicrotask(() => for_(answers, (fn) => fn(id, saved)));
      return true;
    },
    onAnswer(fn) {
      answers.add(fn);
      return () => answers.delete(fn);
    },
    onGone(fn) {
      goneFns.add(fn);
      return () => goneFns.delete(fn);
    },
  };
  return {
    page,
    asked,
    answer: (id: number, saved: boolean) => for_(answers, (fn) => fn(id, saved)),
    gone: () => for_(goneFns, (fn) => fn()),
    listeners: () => answers.size + goneFns.size,
  };
}
function for_<T>(set: Set<T>, fn: (t: T) => void) {
  for (const t of [...set]) fn(t);
}
/** A bound that passes only when the test says so. */
function gate() {
  let pass: () => void = () => {};
  const wait = vi.fn(() => new Promise<void>((r) => (pass = r)));
  return { wait, pass: () => pass() };
}

describe("savePage", () => {
  it("asks the page and gives true once it has saved; nothing is left listening", async () => {
    const p = fakePage({ answer: () => true });
    const log = vi.fn();
    expect(await savePage(p.page, { boundMs: BOUND, log, wait: gate().wait })).toBe(true);
    expect(p.asked).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
    expect(p.listeners()).toBe(0);
  });

  it("a page that is gone or crashed is not waited for: there is nothing to save", async () => {
    const g = gate();
    const p = fakePage({ there: false });
    expect(await savePage(p.page, { boundMs: BOUND, log: vi.fn(), wait: g.wait })).toBe(true);
    expect(g.wait).not.toHaveBeenCalled();
  });

  it("a page that couldn't save gives false, logged", async () => {
    const p = fakePage({ answer: () => false });
    const log = vi.fn();
    expect(await savePage(p.page, { boundMs: BOUND, log, wait: gate().wait })).toBe(false);
    expect(log).toHaveBeenCalledWith("The page couldn't save what it held before the end");
  });

  it("a page that doesn't answer is waited for only until the bound (the stores' slow-disk bound): false, logged", async () => {
    const g = gate();
    const p = fakePage();
    const log = vi.fn();
    const done = savePage(p.page, { boundMs: BOUND, log, wait: g.wait });
    await Promise.resolve();
    expect(g.wait).toHaveBeenCalledWith(BOUND);
    // longer than a layout write on the slowest disk the tests use (6 steps of 400 ms)
    expect(BOUND).toBeGreaterThan(6 * 400);
    g.pass();
    expect(await done).toBe(false);
    expect(log).toHaveBeenCalledWith("The page was still saving at the bound", {
      waitedMs: BOUND,
    });
    expect(p.listeners()).toBe(0);
  });

  it("a page that dies while it saves ends the wait at once (it can't save any more), logged", async () => {
    const p = fakePage();
    const log = vi.fn();
    const done = savePage(p.page, { boundMs: BOUND, log, wait: gate().wait });
    await Promise.resolve();
    p.gone();
    expect(await done).toBe(true);
    expect(log).toHaveBeenCalledWith("The page went away before it saved");
  });

  it("an answer to an earlier ask is not this one's", async () => {
    const g = gate();
    const p = fakePage();
    const done = savePage(p.page, { boundMs: BOUND, log: vi.fn(), wait: g.wait });
    await Promise.resolve();
    const id = p.asked[0] ?? -1;
    p.answer(id - 1, true);
    p.answer(id, false);
    expect(await done).toBe(false);
  });
});

describe("endingPage (the window's page as the ending asks it)", () => {
  /** A window whose page can be reloaded, crashed or destroyed. */
  const fakeWindow = () => {
    const handlers = new Map<string, Set<() => void>>();
    const wc = {
      destroyed: false,
      crashed: false,
      loading: false,
      sent: [] as unknown[][],
      isDestroyed: () => wc.destroyed,
      isCrashed: () => wc.crashed,
      isLoadingMainFrame: () => wc.loading,
      send: (...args: unknown[]) => void wc.sent.push(args),
      once: (ev: string, fn: () => void) => {
        const set = handlers.get(ev) ?? new Set();
        set.add(fn);
        handlers.set(ev, set);
      },
      off: (ev: string, fn: () => void) => void handlers.get(ev)?.delete(fn),
      emit: (ev: string) => {
        for (const fn of [...(handlers.get(ev) ?? [])]) fn();
      },
    };
    const answers = new Set<(e: { sender: unknown }, ...a: unknown[]) => void>();
    const ipc = {
      on: (_c: string, fn: (e: { sender: unknown }, ...a: unknown[]) => void) =>
        void answers.add(fn),
      off: (_c: string, fn: (e: { sender: unknown }, ...a: unknown[]) => void) =>
        void answers.delete(fn),
      answer: (sender: unknown, id: number, saved: boolean) => {
        for (const fn of [...answers]) fn({ sender }, id, saved);
      },
    };
    return { win: { isDestroyed: () => false, webContents: wc }, wc, ipc };
  };

  it("a reload while the page saves ends the wait at once: the page asked is gone", async () => {
    const w = fakeWindow();
    const log = vi.fn();
    const done = savePage(endingPage(w.win, w.ipc), { boundMs: BOUND, log, wait: gate().wait });
    await Promise.resolve();
    expect(w.wc.sent[0]?.[0]).toBe("app:ending");
    w.wc.emit("did-start-loading");
    expect(await done).toBe(true);
    expect(log).toHaveBeenCalledWith("The page went away before it saved");
  });

  it("a page still loading (the crash recovery's reload) is not asked: the end does not wait its bound for it", async () => {
    const w = fakeWindow();
    w.wc.loading = true;
    const log = vi.fn();
    // the gate is never opened: a wait for the bound would never end
    expect(
      await savePage(endingPage(w.win, w.ipc), { boundMs: BOUND, log, wait: gate().wait }),
    ).toBe(true);
    expect(w.wc.sent).toHaveLength(0);
    // said once, so the log shows why the ending did not ask it
    expect(log.mock.calls).toEqual([["The page was still loading, so it wasn't asked to save"]]);
  });

  it("only the window's own page answers; a crashed page is not asked", async () => {
    const w = fakeWindow();
    const done = savePage(endingPage(w.win, w.ipc), {
      boundMs: BOUND,
      log: vi.fn(),
      wait: gate().wait,
    });
    await Promise.resolve();
    const id = w.wc.sent[0]?.[1] as number;
    w.ipc.answer({}, id, false); // another sender
    w.ipc.answer(w.wc, id, true);
    expect(await done).toBe(true);
    w.wc.crashed = true;
    const g = gate();
    expect(
      await savePage(endingPage(w.win, w.ipc), { boundMs: BOUND, log: vi.fn(), wait: g.wait }),
    ).toBe(true);
    expect(w.wc.sent).toHaveLength(1);
  });
});

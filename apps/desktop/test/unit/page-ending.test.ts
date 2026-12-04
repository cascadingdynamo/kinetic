/**
 * The page's part of the one ending (`savePage`, main/page-ending.ts): main asks the window's page
 * to save what it holds (the layout's pending autosave, settings writes not answered yet) and
 * waits for its answer, bounded, so a hung, gone or crashed page never holds a quit.
 */
import { describe, expect, it, vi } from "vitest";
import { type EndingPage, PAGE_SAVE_WAIT_MS, savePage } from "../../src/main/page-ending.js";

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
    expect(await savePage(p.page, { log, wait: gate().wait })).toBe(true);
    expect(p.asked).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
    expect(p.listeners()).toBe(0);
  });

  it("a page that is gone or crashed is not waited for: there is nothing to save", async () => {
    const g = gate();
    const p = fakePage({ there: false });
    expect(await savePage(p.page, { log: vi.fn(), wait: g.wait })).toBe(true);
    expect(g.wait).not.toHaveBeenCalled();
  });

  it("a page that couldn't save gives false, logged", async () => {
    const p = fakePage({ answer: () => false });
    const log = vi.fn();
    expect(await savePage(p.page, { log, wait: gate().wait })).toBe(false);
    expect(log).toHaveBeenCalledWith("The page couldn't save what it held before the end");
  });

  it("a page that doesn't answer is waited for only until the bound (2 s): false, logged", async () => {
    const g = gate();
    const p = fakePage();
    const log = vi.fn();
    const done = savePage(p.page, { log, wait: g.wait });
    await Promise.resolve();
    expect(g.wait).toHaveBeenCalledWith(PAGE_SAVE_WAIT_MS);
    g.pass();
    expect(await done).toBe(false);
    expect(log).toHaveBeenCalledWith("The page was still saving at the bound", {
      waitedMs: PAGE_SAVE_WAIT_MS,
    });
    expect(p.listeners()).toBe(0);
  });

  it("a page that dies while it saves ends the wait at once (it can't save any more), logged", async () => {
    const p = fakePage();
    const log = vi.fn();
    const done = savePage(p.page, { log, wait: gate().wait });
    await Promise.resolve();
    p.gone();
    expect(await done).toBe(true);
    expect(log).toHaveBeenCalledWith("The page went away before it saved");
  });

  it("an answer to an earlier ask is not this one's", async () => {
    const g = gate();
    const p = fakePage();
    const done = savePage(p.page, { log: vi.fn(), wait: g.wait });
    await Promise.resolve();
    const id = p.asked[0] ?? -1;
    p.answer(id - 1, true);
    p.answer(id, false);
    expect(await done).toBe(false);
  });
});

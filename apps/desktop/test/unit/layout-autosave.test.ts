/**
 * The layout's autosave (`ui/shell/layout-autosave.ts`): a change is written 300 ms after it
 * settles, and an ending (main's endRun asks the page) writes a pending one at once. With nothing
 * pending, an ending writes nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layoutAutosave } from "../../src/ui/shell/layout-autosave.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const make = (save = vi.fn(async () => {})) => {
  const ends: string[] = [];
  const a = layoutAutosave({
    save,
    delayMs: 300,
    begin: () => {
      ends.push("begun");
      return () => ends.push("ended");
    },
  });
  return { a, save, ends };
};

describe("layoutAutosave", () => {
  it("writes a burst of changes once, 300 ms after the last", async () => {
    const { a, save } = make();
    a.changed();
    await vi.advanceTimersByTimeAsync(200);
    a.changed();
    await vi.advanceTimersByTimeAsync(299);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("an ending with no change pending writes nothing", async () => {
    const { a, save } = make();
    await a.flush();
    a.changed();
    await vi.advanceTimersByTimeAsync(300);
    save.mockClear();
    await a.flush();
    expect(save).not.toHaveBeenCalled();
  });

  it("an ending writes a pending change at once, and only once", async () => {
    const { a, save, ends } = make();
    a.changed();
    await a.flush();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(save).toHaveBeenCalledTimes(1);
    // the settled-work mark ends with the write
    expect(ends).toEqual(["begun", "ended"]);
  });

  it("a write that fails at the ending rejects (a restart then stops)", async () => {
    const { a } = make(vi.fn(async () => Promise.reject(new Error("disk full"))));
    a.changed();
    await expect(a.flush()).rejects.toThrow("disk full");
  });

  it("a timed write that fails stays pending: the ending writes it again", async () => {
    const save = vi.fn(async () => {});
    save.mockRejectedValueOnce(new Error("disk full"));
    const { a, ends } = make(save);
    a.changed();
    await vi.advanceTimersByTimeAsync(300);
    expect(save).toHaveBeenCalledTimes(1);
    expect(ends).toEqual(["begun", "ended"]);
    await a.flush();
    expect(save).toHaveBeenCalledTimes(2);
    // written now: nothing pending
    await a.flush();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("still lost at the ending: the ending's write rejects (the page reports it)", async () => {
    const save = vi.fn(async () => Promise.reject(new Error("disk full")));
    const { a } = make(save);
    a.changed();
    await vi.advanceTimersByTimeAsync(300);
    await expect(a.flush()).rejects.toThrow("disk full");
  });

  it("an ending during a timed write waits for it; written, nothing more", async () => {
    let finish: () => void = () => {};
    const save = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const { a } = make(save);
    a.changed();
    await vi.advanceTimersByTimeAsync(300);
    let flushed = false;
    void a.flush().then(() => {
      flushed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(false);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("an ending during a timed write that then fails writes it again, and rejects if it is still lost", async () => {
    let fail: (e: Error) => void = () => {};
    const save = vi.fn(() => new Promise<void>((_, r) => (fail = r)));
    const { a } = make(save);
    a.changed();
    await vi.advanceTimersByTimeAsync(300);
    const flushed = a.flush();
    fail(new Error("disk full"));
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    fail(new Error("still full"));
    await expect(flushed).rejects.toThrow("still full");
  });

  it("held (tests): a change waits past 300 ms with no settled-work mark; the ending writes it", async () => {
    const { a, save, ends } = make();
    a.hold(true);
    a.changed();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).not.toHaveBeenCalled();
    expect(ends).toEqual([]);
    await a.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("dispose drops a pending change and ends its mark", async () => {
    const { a, save, ends } = make();
    a.changed();
    a.dispose();
    await vi.advanceTimersByTimeAsync(300);
    expect(save).not.toHaveBeenCalled();
    expect(ends).toEqual(["begun", "ended"]);
  });
});

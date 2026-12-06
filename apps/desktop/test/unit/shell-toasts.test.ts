import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { shownToasts } from "../../src/ui/shell/Toasts.js";
import { createToastTimers } from "../../src/ui/shell/toast-timers.js";

describe("toasts during a panel drag", () => {
  const list = [
    { id: 1, text: userText("a") },
    { id: 2, text: userText("b") },
    { id: 3, text: userText("c") },
  ];

  it("shows every toast when no drag is running", () => {
    expect(shownToasts(list, null)).toEqual(list);
  });

  it("during a drag keeps only the toasts shown when it began; later ones wait for the drop", () => {
    expect(shownToasts(list, new Set([1, 2])).map((t) => t.id)).toEqual([1, 2]);
  });
});

describe("the toast timers", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const make = () =>
    createToastTimers(5000, {
      now: () => Date.now(),
      setTimeout: (f, ms) => setTimeout(f, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    });

  it("a toast leaves after its time", () => {
    const t = make();
    const done = vi.fn();
    t.add(1, done);
    vi.advanceTimersByTime(4999);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledOnce();
  });

  it("a pause during a drag holds it however long the drag runs; it gets its full time after", () => {
    const t = make();
    const done = vi.fn();
    t.add(1, done);
    vi.advanceTimersByTime(4000);
    t.pause("drag");
    vi.advanceTimersByTime(60_000);
    expect(done).not.toHaveBeenCalled();
    t.resume("drag");
    vi.advanceTimersByTime(4999);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledOnce();
  });

  it("a toast added while paused waits; pauses stack (hover and drag), all must end", () => {
    const t = make();
    const done = vi.fn();
    t.pause("hover");
    t.pause("drag");
    t.add(1, done);
    t.resume("hover");
    vi.advanceTimersByTime(10_000);
    expect(done).not.toHaveBeenCalled();
    expect(t.pauses()).toEqual(["drag"]);
    t.resume("drag");
    vi.advanceTimersByTime(5000);
    expect(done).toHaveBeenCalledOnce();
  });

  it("a removed toast never fires; adding the same id twice keeps one timer", () => {
    const t = make();
    const a = vi.fn();
    t.add(1, a);
    t.add(1, a);
    t.remove(2);
    vi.advanceTimersByTime(5000);
    expect(a).toHaveBeenCalledOnce();
    const b = vi.fn();
    t.add(2, b);
    t.remove(2);
    vi.advanceTimersByTime(5000);
    expect(b).not.toHaveBeenCalled();
  });

  it("advance moves the clock on: running timers that come due fire, paused ones don't", () => {
    const t = make();
    const a = vi.fn();
    const b = vi.fn();
    t.add(1, a);
    t.advance(3000);
    expect(a).not.toHaveBeenCalled();
    t.add(2, b);
    t.advance(2000);
    expect(a).toHaveBeenCalledOnce();
    expect(b).not.toHaveBeenCalled();
    // the real timer was re-armed for what is left
    vi.advanceTimersByTime(3000);
    expect(b).toHaveBeenCalledOnce();
    const c = vi.fn();
    t.pause("drag");
    t.add(3, c);
    t.advance(60_000);
    expect(c).not.toHaveBeenCalled();
  });
});

describe("where a toast shows (plan Task 5; owner, review G2)", () => {
  it("a command run in a window toasts there; anything else in main, whichever window is current; a window's toasts go with it", async () => {
    const { useStore } = await import("../../src/ui/store.js");
    const { MAIN_WINDOW, runInWindow, setWindowScope, windowClosed } = await import(
      "../../src/ui/window-scope.js"
    );
    const { toastsIn } = await import("../../src/ui/shell/Toasts.js");
    const off = setWindowScope({
      // the pop-out has the focus throughout
      current: () => "panel:1",
      kindOf: (k) => k,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus: () => {},
    });
    useStore.setState({ toasts: [] });
    // a command run from the pop-out's keys or palette
    runInWindow("panel:1", () => useStore.getState().toast(userText("from the pop-out")));
    // background work (an autosave, an agent): main, though the pop-out is current
    useStore.getState().toast(userText("saved"));
    const all = useStore.getState().toasts;
    expect(toastsIn(all, "panel:1").map((t) => t.text)).toEqual(["from the pop-out"]);
    expect(toastsIn(all, MAIN_WINDOW).map((t) => t.text)).toEqual(["saved"]);
    // closing the window drops its toasts; none moves to main
    windowClosed("panel:1");
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual(["saved"]);
    off();
    useStore.setState({ toasts: [] });
  });
});

describe("a notice after an await goes where the action ran (review I1, I7)", () => {
  it("a command run in a pop-out that toasts after an await, and one that fails late, toast there", async () => {
    const { useStore } = await import("../../src/ui/store.js");
    const { MAIN_WINDOW, carryWindow, runInWindow, setWindowScope } = await import(
      "../../src/ui/window-scope.js"
    );
    const reg = await import("../../src/ui/commands/registry.js");
    const { toastsIn } = await import("../../src/ui/shell/Toasts.js");
    const off = setWindowScope({
      current: () => MAIN_WINDOW,
      kindOf: (k) => k,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus: () => {},
    });
    const offReport = reg.setCommandErrorReporter(() =>
      useStore.getState().toast(userText("it failed")),
    );
    useStore.setState({ toasts: [] });
    let finish!: () => void;
    const later = new Promise<void>((r) => {
      finish = r;
    });
    const offs = [
      reg.registerCommand({
        id: "test.late",
        title: userText("Late") as never,
        category: "View",
        run: async () => {
          const back = carryWindow();
          await later;
          back(() => useStore.getState().toast(userText("done late")));
        },
      }),
      reg.registerCommand({
        id: "test.fails",
        title: userText("Fails") as never,
        category: "View",
        run: async () => {
          await later;
          throw new Error("late failure");
        },
      }),
    ];
    const ran = runInWindow("panel:1", () =>
      Promise.all([reg.runCommand("test.late"), reg.runCommand("test.fails")]),
    );
    // background work meanwhile: main
    useStore.getState().toast(userText("saved"));
    finish();
    await ran;
    const all = useStore.getState().toasts;
    expect(
      toastsIn(all, "panel:1")
        .map((t) => t.text)
        .sort(),
    ).toEqual(["done late", "it failed"]);
    expect(toastsIn(all, MAIN_WINDOW).map((t) => t.text)).toEqual(["saved"]);
    for (const o of offs) o();
    offReport();
    off();
    useStore.setState({ toasts: [] });
  });
});

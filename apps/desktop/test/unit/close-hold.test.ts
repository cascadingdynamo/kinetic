import { describe, expect, it, vi } from "vitest";
import {
  beginSystemQuit,
  closeHeld,
  holdExtraWindowClose,
  holdWindowClose,
  keptChanges,
  setCloseHeld,
} from "../../src/main/close-hold.js";

function fakeWindow() {
  const handlers: Record<string, ((e: { preventDefault(): void }) => void)[]> = {};
  const wc = {
    isDestroyed: () => false,
    send: vi.fn(),
    on: vi.fn(),
  };
  const win = {
    webContents: wc,
    isDestroyed: () => false,
    on: (ev: string, fn: (e: { preventDefault(): void }) => void) => {
      handlers[ev] = [...(handlers[ev] ?? []), fn];
    },
    isMinimized: vi.fn(() => true),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  };
  const emit = (ev: string) => {
    for (const h of handlers[ev] ?? []) h({ preventDefault() {} });
  };
  const close = () => {
    const e = { preventDefault: vi.fn() };
    for (const h of handlers.close ?? []) h(e);
    return e.preventDefault.mock.calls.length > 0;
  };
  return { win, wc, close, emit };
}

describe("an extra window's close (window-host.ts)", () => {
  function fakeChild() {
    const handlers: ((e: { preventDefault(): void }) => void)[] = [];
    const win = {
      isDestroyed: () => false,
      on: (ev: string, fn: (e: { preventDefault(): void }) => void) => {
        if (ev === "close") handlers.push(fn);
      },
    };
    const close = () => {
      const e = { preventDefault: vi.fn() };
      for (const h of handlers) h(e);
      return e.preventDefault.mock.calls.length > 0;
    };
    return { win, close };
  }
  const page = () => ({ isDestroyed: () => false, send: vi.fn(), on: vi.fn() });

  it("a hold set from the page holds every registered window, naming each to the page", () => {
    const wc = page();
    const requested = vi.fn();
    const a = fakeChild();
    const b = fakeChild();
    for (const [key, c] of [
      ["settings", a],
      ["panel:1", b],
    ] as const)
      holdExtraWindowClose(c.win as never, {
        key,
        page: () => wc as never,
        passes: () => false,
        requested: () => requested(key),
      });
    expect(closeHeld(a.win as never)).toBe(false);
    setCloseHeld(wc as never, true);
    try {
      expect(closeHeld(a.win as never) && closeHeld(b.win as never)).toBe(true);
      expect(a.close()).toBe(true);
      expect(b.close()).toBe(true);
      expect(wc.send).toHaveBeenCalledWith("window:closeBlocked", "settings");
      expect(wc.send).toHaveBeenCalledWith("window:closeBlocked", "panel:1");
      expect(requested).not.toHaveBeenCalled();
    } finally {
      setCloseHeld(wc as never, false);
    }
    // no question: the close is stopped and the page asked what it means
    expect(a.close()).toBe(true);
    expect(requested).toHaveBeenCalledWith("settings");
  });

  it("a close that passes (the page's own, the app's quit) is not stopped", () => {
    const c = fakeChild();
    const requested = vi.fn();
    holdExtraWindowClose(c.win as never, {
      key: "settings",
      page: () => page() as never,
      passes: () => true,
      requested,
    });
    expect(c.close()).toBe(false);
    expect(requested).not.toHaveBeenCalled();
  });
});

describe("holding the window's close", () => {
  it("a held user close is stopped and brings the window and the question forward", () => {
    const { win, wc, close } = fakeWindow();
    holdWindowClose(win as never);
    expect(close()).toBe(false);
    setCloseHeld(wc as never, true);
    expect(close()).toBe(true);
    expect(win.restore).toHaveBeenCalled();
    expect(win.show).toHaveBeenCalled();
    expect(win.focus).toHaveBeenCalled();
    expect(wc.send).toHaveBeenCalledWith("window:closeBlocked", "main", true);
  });
  it("tells a delayed save close apart from a close during a question with unsaved files", () => {
    const { win, wc, close } = fakeWindow();
    holdWindowClose(win as never);
    setCloseHeld(wc as never, true, 1, false);
    expect(close()).toBe(true);
    expect(wc.send).toHaveBeenLastCalledWith("window:closeBlocked", "main", false);
    setCloseHeld(wc as never, true, 1, true);
    expect(close()).toBe(true);
    expect(wc.send).toHaveBeenLastCalledWith("window:closeBlocked", "main", true);
  });
  it("a hold ends with a new page (a committed navigation) or a dead one, not a navigation main cancels", () => {
    const { win, wc, close } = fakeWindow();
    holdWindowClose(win as never);
    const fire = (ev: string) => {
      for (const [name, fn] of wc.on.mock.calls as [string, () => void][]) if (name === ev) fn();
    };
    setCloseHeld(wc as never, true);
    // a dropped link or a script's location change starts loading; main's will-navigate stops it
    fire("did-start-loading");
    fire("did-start-navigation");
    expect(close()).toBe(true);
    fire("did-navigate");
    expect(close()).toBe(false);
    setCloseHeld(wc as never, true);
    fire("render-process-gone");
    expect(close()).toBe(false);
  });

  it("an unheld close ends the app through its quit (the one ending, with the page still there); the quit's own close passes", () => {
    const { win, wc, close } = fakeWindow();
    let quitting = false;
    const quit = vi.fn();
    holdWindowClose(win as never, { quitFirst: { quitting: () => quitting, quit } });
    expect(close()).toBe(true); // the close button: the window stays while the app ends
    expect(quit).toHaveBeenCalledTimes(1);
    quitting = true; // the ending is over and the quit closes the windows
    expect(close()).toBe(false);
    expect(quit).toHaveBeenCalledTimes(1);
    // a held close still only brings the question forward
    quitting = false;
    setCloseHeld(wc as never, true);
    expect(close()).toBe(true);
    expect(quit).toHaveBeenCalledTimes(1);
    setCloseHeld(wc as never, false);
  });

  it("a quit whose close a question holds is cancelled: the next close is a new quit through the ending", () => {
    const { win, wc, close } = fakeWindow();
    let quitting = false;
    const quit = vi.fn(() => {
      quitting = true; // as the hold's lettingGo does once the ending is over
    });
    holdWindowClose(win as never, {
      quitFirst: {
        quitting: () => quitting,
        quit,
        cancelled: () => {
          quitting = false;
        },
      },
    });
    expect(close()).toBe(true);
    // a question opened just as the quit closed the window: its close is held, the quit cancelled
    setCloseHeld(wc as never, true);
    expect(close()).toBe(true);
    expect(quitting).toBe(false);
    setCloseHeld(wc as never, false);
    // the next close goes through the quit (and its ending) again
    expect(close()).toBe(true);
    expect(quit).toHaveBeenCalledTimes(2);
  });

  it("a quit the system asked for is never held (these two run last: it cannot be undone)", () => {
    const { win, wc, close } = fakeWindow();
    holdWindowClose(win as never);
    setCloseHeld(wc as never, true);
    beginSystemQuit();
    expect(close()).toBe(false);
  });

  it("Windows logoff or shutdown (session-end) is never held", async () => {
    // a system quit cannot be undone in a module, so this one starts from a fresh copy
    vi.resetModules();
    const fresh = await import("../../src/main/close-hold.js");
    const { win, wc, close, emit } = fakeWindow();
    fresh.holdWindowClose(win as never);
    fresh.setCloseHeld(wc as never, true);
    expect(close()).toBe(true);
    emit("session-end");
    expect(close()).toBe(false);
  });
});

describe("closeHeld", () => {
  it("a destroyed window is never held, and asking never throws (its webContents getter does)", () => {
    // a normal close: the window is gone by the time window-all-closed quits the app
    const gone = {
      isDestroyed: () => true,
      get webContents(): never {
        throw new Error("Object has been destroyed");
      },
    };
    expect(closeHeld(gone as never)).toBe(false);
  });
});

describe("the changes the page keeps unsaved (Task 20 review)", () => {
  it("are told with the hold, for the Windows session end's log", () => {
    const { win, wc } = fakeWindow();
    expect(keptChanges(win as never)).toBe(0);
    setCloseHeld(wc as never, true, 3);
    expect(keptChanges(win as never)).toBe(3);
    setCloseHeld(wc as never, false);
    expect(keptChanges(win as never)).toBe(0);
  });
});

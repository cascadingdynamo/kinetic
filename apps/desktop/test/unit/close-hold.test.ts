import { describe, expect, it, vi } from "vitest";
import { beginSystemQuit, holdWindowClose, setCloseHeld } from "../../src/main/close-hold.js";

function fakeWindow() {
  const handlers: Record<string, ((e: { preventDefault(): void }) => void)[]> = {};
  const wc = {
    isDestroyed: () => false,
    send: vi.fn(),
    on: vi.fn(),
  };
  const win = {
    webContents: wc,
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
    expect(wc.send).toHaveBeenCalledWith("window:closeBlocked");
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

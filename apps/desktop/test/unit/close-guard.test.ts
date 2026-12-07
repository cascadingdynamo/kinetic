import { describe, expect, it, vi } from "vitest";
import {
  closeHeld,
  heldIn,
  holdClose,
  modalOpen,
  onHeldChange,
  subscribeHolds,
} from "../../src/ui/look/kit/close-guard.js";
import { MAIN_WINDOW, setWindowScope } from "../../src/ui/window-scope.js";
import { standInOverlays } from "./overlay-stand-ins.js";

// the overlays opened here, without the shell's startup
standInOverlays();

describe("the close guard", () => {
  it("nothing held: a close goes ahead", () => {
    expect(closeHeld()).toBe(false);
  });
  it("a hold stops a close and brings its question forward; releasing it lets closes through", () => {
    const focus = vi.fn();
    const release = holdClose(focus);
    expect(closeHeld()).toBe(true);
    expect(focus).toHaveBeenCalledOnce();
    release();
    expect(closeHeld()).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
  });
  it("the newest hold is brought forward; watchers hear the first hold and the last release", () => {
    const seen: boolean[] = [];
    const off = onHeldChange((h) => seen.push(h));
    const a = vi.fn();
    const b = vi.fn();
    const ra = holdClose(a);
    const rb = holdClose(b);
    closeHeld();
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([0, 1]);
    rb();
    expect(closeHeld()).toBe(true);
    ra();
    expect(seen).toEqual([true, false]);
    off();
  });
});

describe("a hold that leaves the window free", () => {
  it("covers overlays and shortcuts, but main is never told: the window's close is not held", () => {
    const seen: boolean[] = [];
    const off = onHeldChange((h) => seen.push(h));
    const release = holdClose(vi.fn(), { window: false });
    expect(closeHeld()).toBe(true);
    expect(modalOpen()).toBe(true);
    expect(seen).toEqual([]);
    release();
    expect(modalOpen()).toBe(false);
    expect(seen).toEqual([]);
    off();
  });
  it("a question's hold still holds the window, with or without a free hold beside it", () => {
    const seen: boolean[] = [];
    const off = onHeldChange((h) => seen.push(h));
    const free = holdClose(vi.fn(), { window: false });
    const question = holdClose(vi.fn());
    free();
    expect(seen).toEqual([true]);
    question();
    expect(seen).toEqual([true, false]);
    off();
  });
});

describe("an overlay held by a question", () => {
  it("setOverlay(null) does nothing while one is open, and works after", async () => {
    const { setOverlay, toggleOverlay } = await import("../../src/ui/commands/overlays.js");
    const focus = vi.fn();
    setOverlay("shortcuts");
    const release = holdClose(focus);
    setOverlay(null);
    toggleOverlay("shortcuts");
    expect(focus).toHaveBeenCalledTimes(2);
    release();
    setOverlay(null);
    expect(closeHeld()).toBe(false);
    // closed for real: opening and closing again goes through
    setOverlay("palette");
    setOverlay(null);
  });
});

describe("which window a question holds from (plan Task 5)", () => {
  it("heldIn() is the window that was current when the hold opened; none with no hold", () => {
    expect(heldIn()).toBeUndefined();
    let current = "settings";
    const off = setWindowScope({
      current: () => current,
      kindOf: (k) => k,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus: () => {},
    });
    const seen = vi.fn();
    const unsub = subscribeHolds(seen);
    const release = holdClose(vi.fn());
    current = MAIN_WINDOW;
    expect(heldIn()).toBe("settings");
    expect(seen).toHaveBeenCalledTimes(1);
    release();
    expect(heldIn()).toBeUndefined();
    expect(seen).toHaveBeenCalledTimes(2);
    // a hold may name its window
    const named = holdClose(vi.fn(), { in: "panel:1" });
    expect(heldIn()).toBe("panel:1");
    named();
    unsub();
    off();
  });

  // review F4: the window it was opened in is gone (closed under it): main is where it is
  it("a hold from a window that is no longer open counts as main's", () => {
    const off = setWindowScope({
      current: () => MAIN_WINDOW,
      kindOf: (k) => (k === "gone:1" ? undefined : k),
      documentOf: () => undefined,
      drawsUi: () => true,
      focus: () => {},
    });
    const release = holdClose(vi.fn(), { in: "gone:1" });
    expect(heldIn()).toBe(MAIN_WINDOW);
    release();
    off();
  });
});

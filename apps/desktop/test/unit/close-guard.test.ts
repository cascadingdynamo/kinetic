import { describe, expect, it, vi } from "vitest";
import { closeHeld, holdClose, onHeldChange } from "../../src/ui/look/kit/close-guard.js";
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

describe("an overlay held by a question", () => {
  it("setOverlay(null) does nothing while one is open, and works after", async () => {
    const { setOverlay, toggleOverlay } = await import("../../src/ui/commands/overlays.js");
    const focus = vi.fn();
    setOverlay("settings");
    const release = holdClose(focus);
    setOverlay(null);
    toggleOverlay("settings");
    expect(focus).toHaveBeenCalledTimes(2);
    release();
    setOverlay(null);
    expect(closeHeld()).toBe(false);
    // closed for real: opening and closing again goes through
    setOverlay("palette");
    setOverlay(null);
  });
});

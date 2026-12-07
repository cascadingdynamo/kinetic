/**
 * Where a window opens and how its place is kept (main/window-place.ts): `placeOf` decides the
 * bounds a saved place opens at on the displays connected now, `trackPlace` saves a window's place
 * after it moves. On Wayland the system places windows (`placement: "system"`): no x/y, ever.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PlaceWindow, placeOf, reachable, trackPlace } from "../../src/main/window-place.js";

const primary = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const right = { id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 1000 } };

describe("placeOf", () => {
  it("keeps a place that is on a connected display", () => {
    const saved = { x: 2000, y: 100, width: 800, height: 600, displayId: 2 };
    expect(placeOf(saved, [primary, right], 1, "app")).toEqual(saved);
  });

  it("moves a place from a display that is gone onto the primary's work area", () => {
    const saved = { x: 4000, y: 100, width: 800, height: 600, displayId: 3 };
    const p = placeOf(saved, [primary, right], 1, "app");
    expect(p).toMatchObject({ width: 800, height: 600 });
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect((p.x ?? 0) + 800).toBeLessThanOrEqual(1920);
    expect(p.y).toBeGreaterThanOrEqual(0);
  });

  it("shrinks a place bigger than its display", () => {
    const saved = { x: 0, y: 0, width: 5000, height: 3000 };
    expect(placeOf(saved, [primary], 1, "app")).toMatchObject({
      x: 0,
      y: 0,
      width: 1920,
      height: 1040,
    });
  });

  it("with system placement returns only the size (and maximized), never x or y", () => {
    const saved = { x: 2000, y: 100, width: 5000, height: 600, maximized: true, displayId: 2 };
    const p = placeOf(saved, [primary, right], 1, "system");
    expect(p).toEqual({ width: 1920, height: 600, maximized: true });
    expect("x" in p || "y" in p || "displayId" in p).toBe(false);
  });

  it("nothing saved: nothing to place", () => {
    expect(placeOf(undefined, [primary], 1, "app")).toEqual({});
  });
});

describe("reachable", () => {
  it("a window with a grabbable part on some display is reachable; one off them all, or a sliver, is not", () => {
    const at = (x: number, y: number) => ({ x, y, width: 800, height: 600 });
    expect(reachable(at(100, 100), [primary])).toBe(true);
    expect(reachable(at(2000, 100), [primary, right])).toBe(true);
    expect(reachable(at(2000, 100), [primary])).toBe(false);
    // 20 px across: nothing a user could take hold of
    expect(reachable(at(1900, 100), [primary])).toBe(false);
    expect(reachable(at(100, -590), [primary])).toBe(false);
  });
});

function fakeWin() {
  const handlers: Record<string, (() => void)[]> = {};
  const w = {
    bounds: { x: 10, y: 20, width: 800, height: 600 },
    maximized: false,
    destroyed: false,
    isDestroyed: () => w.destroyed,
    getNormalBounds: () => ({ ...w.bounds }),
    isMaximized: () => w.maximized,
    on(ev: string, fn: () => void) {
      handlers[ev] = [...(handlers[ev] ?? []), fn];
    },
    emit(ev: string) {
      for (const h of handlers[ev] ?? []) h();
    },
  };
  return w;
}

describe("trackPlace", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves 300 ms after the last move or resize", () => {
    const w = fakeWin();
    const save = vi.fn();
    trackPlace(w as PlaceWindow, { save, debounceMs: 300, placement: "app", displayOf: () => 7 });
    w.emit("move");
    vi.advanceTimersByTime(200);
    w.bounds.width = 900;
    w.emit("resize");
    vi.advanceTimersByTime(299);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({
      x: 10,
      y: 20,
      width: 900,
      height: 600,
      maximized: false,
      displayId: 7,
    });
  });

  it("with system placement saves only the size", () => {
    const w = fakeWin();
    const save = vi.fn();
    const t = trackPlace(w as PlaceWindow, {
      save,
      debounceMs: 300,
      placement: "system",
      displayOf: () => 7,
    });
    expect(t.now()).toEqual({ width: 800, height: 600, maximized: false });
  });

  it("hold(true) saves nothing; hold(false) saves again", () => {
    const w = fakeWin();
    const save = vi.fn();
    const t = trackPlace(w as PlaceWindow, { save, debounceMs: 300, placement: "app" });
    t.hold(true);
    w.emit("unmaximize");
    vi.advanceTimersByTime(1000);
    expect(save).not.toHaveBeenCalled();
    t.hold(false);
    w.emit("maximize");
    vi.advanceTimersByTime(300);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("saveNow flushes a waiting save at once, and does nothing when none waits", () => {
    const w = fakeWin();
    const save = vi.fn();
    const t = trackPlace(w as PlaceWindow, { save, debounceMs: 300, placement: "app" });
    t.saveNow();
    expect(save).not.toHaveBeenCalled();
    w.emit("move");
    t.saveNow();
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("a waiting save runs as the window closes; a destroyed window has no place", () => {
    const w = fakeWin();
    const save = vi.fn();
    const t = trackPlace(w as PlaceWindow, { save, debounceMs: 300, placement: "app" });
    w.emit("resize");
    w.emit("close");
    expect(save).toHaveBeenCalledTimes(1);
    w.destroyed = true;
    expect(t.now()).toBeUndefined();
  });
});

describe("state.json's windows (remember: state)", () => {
  it("keeps each extra window's place by key; an old file without them reads as none", async () => {
    const { StateSchema } = await import("../../src/shared/state-schema.js");
    expect(StateSchema.parse({}).windows).toBeUndefined();
    const windows = { settings: { x: 10, y: 20, width: 700, height: 500, maximized: false } };
    expect(StateSchema.parse({ windows }).windows).toEqual(windows);
    expect(() => StateSchema.parse({ windows: { settings: { width: 0, height: 5 } } })).toThrow();
  });

  it("only main writes them: the page's state:update may not", async () => {
    const { checkStatePatch } = await import("../../src/main/ipc.js");
    expect(() => checkStatePatch({ windows: {} })).toThrow(/windows/);
  });
});

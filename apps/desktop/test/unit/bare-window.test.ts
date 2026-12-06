/**
 * A bare window (the clean preview: ADR 0016, `chrome: "bare"`) draws no toasts, overlays or
 * questions, so it is never where they go: one rule at the window seam (`uiWindowKey`) sends them
 * to the main window while it is current (review F1). Its keys run only the commands its kind is
 * listed in, never every "any" command.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getOverlay, openPaletteAsk, setOverlay } from "../../src/ui/commands/overlays.js";
import { type Command, isAvailable, registerCommand } from "../../src/ui/commands/registry.js";
import { heldIn, holdClose } from "../../src/ui/look/kit/close-guard.js";
import { useStore } from "../../src/ui/store.js";
import { MAIN_WINDOW, setWindowScope, uiWindowKey } from "../../src/ui/window-scope.js";
import { standInOverlays } from "./overlay-stand-ins.js";

standInOverlays();

const BARE = "clean-preview:1";
let off: () => void = () => {};
const offs: (() => void)[] = [];
afterEach(() => {
  for (const o of offs.splice(0)) o();
  setOverlay(null, { in: MAIN_WINDOW });
  off();
  useStore.setState({ toasts: [] });
});
const bareCurrent = () => {
  off = setWindowScope({
    current: () => BARE,
    kindOf: (k) => (k === MAIN_WINDOW ? MAIN_WINDOW : k.split(":")[0]),
    documentOf: () => undefined,
    drawsUi: (k) => k !== BARE,
    focus: () => {},
  });
};

describe("a bare window current (review F1)", () => {
  it("toasts, overlays, asks and questions go to the main window", () => {
    bareCurrent();
    expect(uiWindowKey()).toBe(MAIN_WINDOW);
    useStore.getState().toast("x" as never);
    expect(useStore.getState().toasts.map((t) => t.in)).toEqual([MAIN_WINDOW]);
    setOverlay("palette");
    expect(getOverlay(MAIN_WINDOW)).toBe("palette");
    expect(getOverlay(BARE)).toBeNull();
    setOverlay(null, { in: MAIN_WINDOW });
    openPaletteAsk({ title: "T" as never, values: [], at: 0 }, null);
    expect(getOverlay(MAIN_WINDOW)).toBe("palette");
    const release = holdClose(() => {});
    expect(heldIn()).toBe(MAIN_WINDOW);
    release();
  });

  it("its keys run only the commands its kind is listed in", () => {
    bareCurrent();
    const cmd = (id: string, o: Partial<Command> = {}): Command => ({
      id,
      title: id,
      category: "View",
      run: vi.fn(),
      ...o,
    });
    const any = cmd("t.bare.any");
    const listed = cmd("t.bare.listed", { windows: ["clean-preview"] });
    offs.push(registerCommand(any), registerCommand(listed));
    expect(isAvailable(any, BARE)).toBe(false);
    expect(isAvailable(listed, BARE)).toBe(true);
    expect(isAvailable(any, MAIN_WINDOW)).toBe(true);
  });
});

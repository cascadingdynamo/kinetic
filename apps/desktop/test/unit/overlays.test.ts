/**
 * Each window has its own overlay (plan Task 5, ADR 0016): `setOverlay` opens it in the current
 * window unless told where (`in`), and a window's overlay goes with the window.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  getOverlay,
  getPaletteStage,
  holdOverlay,
  openPaletteAsk,
  setOverlay,
} from "../../src/ui/commands/overlays.js";
import { holdClose } from "../../src/ui/look/kit/close-guard.js";
import { MAIN_WINDOW, setWindowScope, windowClosed } from "../../src/ui/window-scope.js";
import { standInOverlays } from "./overlay-stand-ins.js";

standInOverlays();

let current = MAIN_WINDOW;
const offScope = (() => {
  let off: (() => void) | undefined;
  return {
    on() {
      off = setWindowScope({
        current: () => current,
        kindOf: (k) => (k === MAIN_WINDOW ? MAIN_WINDOW : k.split(":")[0]),
        documentOf: () => undefined,
        drawsUi: () => true,
        focus: () => {},
      });
    },
    off: () => off?.(),
  };
})();

afterEach(() => {
  for (const k of [MAIN_WINDOW, "settings", "panel:1"]) setOverlay(null, { in: k });
  current = MAIN_WINDOW;
  offScope.off();
});

describe("overlays per window", () => {
  it("opens in the current window only", () => {
    offScope.on();
    current = "settings";
    setOverlay("palette");
    expect(getOverlay("settings")).toBe("palette");
    expect(getOverlay(MAIN_WINDOW)).toBeNull();
    expect(getOverlay()).toBe("palette");
    current = MAIN_WINDOW;
    expect(getOverlay()).toBeNull();
  });

  it("`in` names the window; each window keeps its own", () => {
    offScope.on();
    setOverlay("palette", { in: "panel:1" });
    setOverlay("shortcuts", { in: MAIN_WINDOW });
    expect(getOverlay("panel:1")).toBe("palette");
    expect(getOverlay(MAIN_WINDOW)).toBe("shortcuts");
    setOverlay(null, { in: "panel:1" });
    expect(getOverlay("panel:1")).toBeNull();
    expect(getOverlay(MAIN_WINDOW)).toBe("shortcuts");
  });

  it("the palette's ask stage is the window's own", () => {
    offScope.on();
    current = "panel:1";
    const ask = { title: "T" as never, values: [], at: 0 };
    expect(openPaletteAsk(ask, null)).toBe(true);
    expect(getPaletteStage("panel:1").stage).toBe("ask");
    expect(getPaletteStage(MAIN_WINDOW).stage).toBe("list");
  });

  it("a closed window's overlay goes with it", () => {
    offScope.on();
    setOverlay("palette", { in: "panel:1" });
    windowClosed("panel:1");
    expect(getOverlay("panel:1")).toBeNull();
  });

  it("an open question holds every window's open overlay", () => {
    offScope.on();
    setOverlay("palette", { in: "panel:1" });
    const release = holdClose(() => {});
    setOverlay(null, { in: "panel:1" });
    expect(getOverlay("panel:1")).toBe("palette");
    release();
  });
  it("a working draft holds its own overlay against shortcuts, close and value requests", () => {
    offScope.on();
    setOverlay("shortcuts");
    const release = holdOverlay(MAIN_WINDOW);
    const other = holdOverlay(MAIN_WINDOW);
    setOverlay("palette");
    setOverlay(null);
    const ask = { title: "T" as never, values: [], at: 0 };
    expect(openPaletteAsk(ask, null)).toBe(false);
    expect(getOverlay()).toBe("shortcuts");
    current = "settings";
    expect(openPaletteAsk(ask, null)).toBe(true);
    current = MAIN_WINDOW;
    release();
    release();
    setOverlay(null);
    expect(getOverlay()).toBe("shortcuts");
    other();
    expect(openPaletteAsk(ask, null)).toBe(true);
    expect(getOverlay()).toBe("palette");
  });
});

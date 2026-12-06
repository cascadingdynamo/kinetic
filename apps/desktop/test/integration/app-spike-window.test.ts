/**
 * SPIKE (#120), throwaway, never merged: one page, many windows. Records what Electron does with a
 * same-origin child window of the UI page (see src/ui/spike-window.ts and the driver's `spike`
 * command). Each step's result is printed as a `SPIKE <step> <json>` line for the ADR.
 */
import { afterEach, describe, expect, it } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const S = "window.__kineticSpike";
const out: Record<string, unknown> = {};
const note = (step: string, v: unknown) => {
  out[step] = v;
  console.log(`SPIKE ${step} ${JSON.stringify(v)}`);
};
const center = (r: { x: number; y: number; w: number; h: number }) => [
  Math.round(r.x + r.w / 2),
  Math.round(r.y + r.h / 2),
];

describe("spike: one page, many windows", () => {
  it("off-screen harness: open, preload, move a live root, zoom, frames, reload", async () => {
    const a = await launchApp({ size: [1280, 800] });
    app = a;
    note("env", await a.spike("env"));
    note("open.inherit", await a.ui(`${S}.open("a")`));
    note("open.preloadNone", await a.ui(`${S}.open("b;preload=none")`));
    note("open.preloadEmpty", await a.ui(`${S}.open("c;preload=empty")`));
    note("open.preloadMissing", await a.ui(`${S}.open("e;preload=missing")`));
    note("open.bare", await a.ui(`${S}.open("f;preload=bare")`));
    note("open.offscreen", await a.ui(`${S}.open("d;offscreen=1")`));
    note("list", await a.spike("list"));
    note("live.prepare", await a.ui(`${S}.prepareLive()`));
    const moved = (await a.ui(`${S}.moveLive("d")`)) as {
      btnRect: { x: number; y: number; w: number; h: number } | null;
      canvasRect: { x: number; y: number; w: number; h: number } | null;
    };
    note("live.move", moved);
    if (moved.canvasRect) {
      const [cx, cy] = center(moved.canvasRect);
      note("live.pixelBeforeRepaint", await a.spike("pixel", "d", [cx, cy]));
      note("live.repaint", await a.ui(`${S}.repaint()`));
      note("live.pixelAfterRepaint", await a.spike("pixel", "d", [cx, cy]));
    }
    if (moved.btnRect) {
      await a.spike("click", "d", center(moved.btnRect));
      note("live.afterTrustedClick", await a.ui(`${S}.readLive("d")`));
    }
    note("live.focus", await a.ui(`${S}.focusLiveInput("d")`));
    await a.spike("type", "d", ["xy"]);
    note("live.afterTyping", await a.ui(`${S}.readLive("d")`));
    note("frames.hiddenChild", await a.ui(`${S}.frames("a")`));
    note("frames.offscreenChild", await a.ui(`${S}.frames("d")`));
    note("zoom.mainTo1.5", await a.spike("mainZoom", undefined, [1.5]));
    note("zoom.children", await a.spike("list"));
    note("zoom.openedAfter", await a.ui(`${S}.open("z")`));
    note("zoom.childrenAfterOpen", await a.spike("list"));
    note("place.offscreenChild", await a.spike("place", "d", [100, 120]));
    note("onTop.offscreenChild", await a.spike("onTop", "d"));
    await a.reload();
    note("reload.mainSide", await a.spike("list"));
    note("reload.newPageKnows", await a.ui(`${S}.known()`));
    expect(out.env).toBeTruthy();
  }, 180_000);

  it("real windows on the (virtual) display: minimise, frames, place, keep on top", async () => {
    const a = await launchApp({ size: [1024, 700], mode: "real" });
    app = a;
    note("real.env", await a.spike("env"));
    note("real.open", await a.ui(`${S}.open("r;show=1")`));
    note("real.list", await a.spike("list"));
    note("real.prepare", await a.ui(`${S}.prepareLive()`));
    const moved = (await a.ui(`${S}.moveLive("r")`)) as {
      btnRect: { x: number; y: number; w: number; h: number } | null;
      canvasRect: { x: number; y: number; w: number; h: number } | null;
    };
    note("real.move", moved);
    if (moved.canvasRect) {
      const [cx, cy] = center(moved.canvasRect);
      note("real.pixelBeforeRepaint", await a.spike("pixel", "r", [cx, cy]));
      note("real.repaint", await a.ui(`${S}.repaint()`));
      note("real.pixelAfterRepaint", await a.spike("pixel", "r", [cx, cy]));
    }
    if (moved.btnRect) {
      await a.spike("click", "r", center(moved.btnRect));
      note("real.afterTrustedClick", await a.ui(`${S}.readLive("r")`));
    }
    note("real.frames.mainShown", await a.ui(`${S}.frames("r")`));
    note("real.minimize", await a.spike("minimizeMain"));
    note("real.frames.mainMinimized", await a.ui(`${S}.frames("r")`));
    note("real.restore", await a.spike("restoreMain"));
    note("real.place", await a.spike("place", "r", [100, 120]));
    note("real.onTop", await a.spike("onTop", "r"));
    note("real.zoom.mainTo1.25", await a.spike("mainZoom", undefined, [1.25]));
    note("real.zoom.children", await a.spike("list"));
    await a.reload();
    note("real.reload.mainSide", await a.spike("list"));
    expect(out["real.env"]).toBeTruthy();
  }, 180_000);
});

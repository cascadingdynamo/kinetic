/** SPIKE (#120), throwaway: main's side of the second-window spike, for the test driver. */
import { type BrowserWindow, screen } from "electron";
import { spikeChildren } from "../main/ui-window.js";

let spikeMain: BrowserWindow | undefined;
export const setSpikeMain = (w: BrowserWindow) => {
  spikeMain = w;
};
const mainWin = (): BrowserWindow => {
  if (!spikeMain) throw new Error("spike: no main window yet");
  return spikeMain;
};
const mainWc = () => mainWin().webContents;
const spikeWait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** SPIKE (#120): main's side of the second-window spike. */
export async function spikeOp(c: { op: string; key?: string; args?: unknown[] }): Promise<unknown> {
  const child = c.key ? spikeChildren.get(c.key) : undefined;
  const a = c.args ?? [];
  switch (c.op) {
    case "env":
      return {
        platform: process.platform,
        ozone: process.env.ELECTRON_OZONE_PLATFORM_HINT ?? null,
        wayland: process.env.WAYLAND_DISPLAY ?? null,
        x11: process.env.DISPLAY ?? null,
        displays: screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds })),
        electron: process.versions.electron,
      };
    case "list":
      return [...spikeChildren.entries()].map(([k, w]) => ({
        key: k,
        destroyed: w.isDestroyed(),
        visible: !w.isDestroyed() && w.isVisible(),
        url: w.isDestroyed() ? null : w.webContents.getURL(),
        zoom: w.isDestroyed() ? null : w.webContents.getZoomFactor(),
        offscreen: w.isDestroyed() ? null : w.webContents.isOffscreen(),
        prefs: (() => {
          if (w.isDestroyed()) return null;
          const wcx = w.webContents as unknown as {
            getLastWebPreferences?: () => Electron.WebPreferences | null;
          };
          const p = wcx.getLastWebPreferences?.() ?? {};
          return {
            preload: p.preload ?? null,
            sandbox: p.sandbox ?? null,
            contextIsolation: p.contextIsolation ?? null,
            partition: p.partition ?? null,
            zoomFactor: p.zoomFactor ?? null,
            offscreen: p.offscreen ?? null,
          };
        })(),
        samePid: !w.isDestroyed() && w.webContents.getOSProcessId() === mainWc().getOSProcessId(),
      }));
    case "mainZoom": {
      mainWc().setZoomFactor(a[0] as number);
      await spikeWait(300);
      return { main: mainWc().getZoomFactor() };
    }
    case "minimizeMain": {
      const w = mainWin();
      w.minimize();
      await spikeWait(500);
      return { minimized: w.isMinimized(), visible: w.isVisible() };
    }
    case "restoreMain": {
      mainWin().restore();
      await spikeWait(300);
      return { minimized: mainWin().isMinimized() };
    }
    case "show":
      child?.show();
      await spikeWait(500);
      return { visible: child?.isVisible() ?? null };
    case "place": {
      if (!child) return null;
      const before = child.getPosition();
      child.setPosition(a[0] as number, a[1] as number);
      await spikeWait(500);
      return { before, after: child.getPosition(), bounds: child.getBounds() };
    }
    case "onTop": {
      if (!child) return null;
      child.setAlwaysOnTop(true);
      await spikeWait(200);
      const on = child.isAlwaysOnTop();
      child.setAlwaysOnTop(false);
      return { on, off: child.isAlwaysOnTop() };
    }
    case "click": {
      if (!child) return null;
      const [x, y] = a as [number, number];
      child.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      child.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
      await spikeWait(300);
      return { ok: true };
    }
    case "type": {
      if (!child) return null;
      child.webContents.focus();
      for (const ch of String(a[0]))
        child.webContents.sendInputEvent({ type: "char", keyCode: ch });
      await spikeWait(300);
      return { ok: true };
    }
    case "pixel": {
      if (!child) return null;
      const [x, y] = a as [number, number];
      const img = await child.webContents.capturePage({ x, y, width: 1, height: 1 });
      const s = img.getSize();
      if (s.width === 0) return { empty: true };
      const b = img.toBitmap(); // BGRA
      return { r: b[2], g: b[1], b: b[0] };
    }
    case "close":
      child?.close();
      await spikeWait(300);
      return { gone: !c.key || !spikeChildren.has(c.key) };
    default:
      throw new Error(`spike: unknown op ${c.op}`);
  }
}

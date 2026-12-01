/**
 * Main-side handlers for every `window.kinetic` call. One `ipcMain.handle` per channel, named
 * `<namespace>:<call>` to match the bridge in shared/bridge.ts. Each feature adds its own block here.
 */
import { BrowserWindow, ipcMain } from "electron";
import { type Settings, SettingsSchema } from "../shared/settings-schema.js";
import type { SettingsStore } from "./settings.js";

export interface BridgeServices {
  settings: SettingsStore;
  /** The notice from loading settings; handed to the UI once (it shows it as a toast). */
  settingsNotice?: string | undefined;
}

const CHANNELS = [
  "settings:get",
  "settings:update",
  "settings:notice",
  "window:setZoom",
  "window:setFullScreen",
  "window:isFullScreen",
] as const;

/** Registers the handlers; returns a function that removes them again. */
export function registerBridgeHandlers(services: BridgeServices): () => void {
  ipcMain.handle("settings:get", () => services.settings.get());
  ipcMain.handle("settings:update", (_e, patch: unknown) => {
    if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
      throw new Error("settings:update expects an object");
    }
    return services.settings.update(patch as Partial<Settings>);
  });
  let notice = services.settingsNotice ?? null;
  ipcMain.handle("settings:notice", () => {
    const n = notice;
    notice = null;
    return n;
  });
  // Interface size: zooms the calling page; same range as settings.uiScale.
  ipcMain.handle("window:setZoom", (e, factor: unknown) => {
    const ok = SettingsSchema.shape.uiScale.safeParse(factor);
    if (!ok.success || typeof factor !== "number") {
      throw new Error("window:setZoom expects a number from 0.8 to 2");
    }
    e.sender.setZoomFactor(factor);
  });
  ipcMain.handle("window:setFullScreen", (e, on: unknown) => {
    if (typeof on !== "boolean") throw new Error("window:setFullScreen expects true or false");
    BrowserWindow.fromWebContents(e.sender)?.setFullScreen(on);
  });
  ipcMain.handle(
    "window:isFullScreen",
    (e) => BrowserWindow.fromWebContents(e.sender)?.isFullScreen() ?? false,
  );
  return () => {
    for (const c of CHANNELS) ipcMain.removeHandler(c);
  };
}

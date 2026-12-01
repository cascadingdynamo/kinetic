/**
 * Main-side handlers for every `window.kinetic` call. One `ipcMain.handle` per channel, named
 * `<namespace>:<call>` to match the bridge in shared/bridge.ts. Each feature adds its own block here.
 */
import { ipcMain } from "electron";
import type { Settings } from "../shared/settings-schema.js";
import type { SettingsStore } from "./settings.js";

export interface BridgeServices {
  settings: SettingsStore;
}

/** Registers the handlers; returns a function that removes them again. */
export function registerBridgeHandlers(services: BridgeServices): () => void {
  ipcMain.handle("settings:get", () => services.settings.get());
  ipcMain.handle("settings:update", (_e, patch: unknown) => {
    if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
      throw new Error("settings:update expects an object");
    }
    return services.settings.update(patch as Partial<Settings>);
  });
  return () => {
    ipcMain.removeHandler("settings:get");
    ipcMain.removeHandler("settings:update");
  };
}

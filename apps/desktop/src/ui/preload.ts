/** Sandboxed preload of the UI window: the only door from the page to the app (`window.kinetic`). */
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { KineticBridge, ProjectPayload } from "../shared/bridge.js";

// The main process passes its version as `--kinetic-version=<x>` (additionalArguments).
const version =
  process.argv
    .find((a) => a.startsWith("--kinetic-version="))
    ?.slice("--kinetic-version=".length) ?? "0.0.0-dev";

const bridge: KineticBridge = {
  app: { version },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    update: (patch) => ipcRenderer.invoke("settings:update", patch),
    notice: () => ipcRenderer.invoke("settings:notice"),
  },
  window: {
    setZoom: (factor) => ipcRenderer.invoke("window:setZoom", factor),
    setFullScreen: (on) => ipcRenderer.invoke("window:setFullScreen", on),
    isFullScreen: () => ipcRenderer.invoke("window:isFullScreen"),
    setTitle: (title) => ipcRenderer.invoke("window:setTitle", title),
  },
  project: {
    openDialog: () => ipcRenderer.invoke("project:openDialog"),
    open: (dir) => ipcRenderer.invoke("project:open", dir),
    openExample: () => ipcRenderer.invoke("project:openExample"),
    close: () => ipcRenderer.invoke("project:close"),
    onPayload(cb) {
      const on = (_e: unknown, p: ProjectPayload) => cb(p);
      ipcRenderer.on("project:payload", on);
      // Tells main the page is listening: a project it queued while loading comes now.
      ipcRenderer.send("project:listening");
      return () => {
        ipcRenderer.off("project:payload", on);
      };
    },
    onError(cb) {
      const on = (_e: unknown, message: string) => cb(message);
      ipcRenderer.on("project:error", on);
      return () => {
        ipcRenderer.off("project:error", on);
      };
    },
    revealFolder: () => ipcRenderer.invoke("project:revealFolder"),
    openInEditor: (file, line) => ipcRenderer.invoke("project:openInEditor", file, line),
    locateClip: (clip) => ipcRenderer.invoke("project:locateClip", clip),
    // Only the path of a file the user dropped; the page never gets other file access.
    pathForFile: (file) => webUtils.getPathForFile(file),
  },
};
contextBridge.exposeInMainWorld("kinetic", bridge);

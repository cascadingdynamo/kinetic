/** Sandboxed preload of the UI window: the only door from the page to the app (`window.kinetic`). */
import { contextBridge } from "electron";
import type { KineticBridge } from "../shared/bridge.js";

// The main process passes its version as `--kinetic-version=<x>` (additionalArguments).
const version =
  process.argv
    .find((a) => a.startsWith("--kinetic-version="))
    ?.slice("--kinetic-version=".length) ?? "0.0.0-dev";

const bridge: KineticBridge = { app: { version } };
contextBridge.exposeInMainWorld("kinetic", bridge);

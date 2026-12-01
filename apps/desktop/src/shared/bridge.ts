/**
 * The UI's bridge to the main process: `window.kinetic`, exposed by the preload. It grows by one
 * namespace per feature; main implements each, the UI only calls. Shared by main, preload and UI,
 * so it holds types only (no Node, no electron).
 */
import type { Problem } from "@kinetic/project";
import type { LoadPayload } from "../worker/protocol.js";
import type { Settings } from "./settings-schema.js";

/** What main sends the UI when a project opens, reloads or disappears. */
export interface ProjectPayload {
  dir: string;
  name: string;
  /** null when the project can't be rendered (see `problems`) */
  load: LoadPayload | null;
  problems: Problem[];
  changed: string[];
  reason: "open" | "reload" | "gone";
}

export interface KineticBridge {
  app: { version: string };
  settings: {
    get(): Promise<Settings>;
    update(patch: Partial<Settings>): Promise<void>;
    /** The one-line notice from loading settings (e.g. a corrupt file was reset), given once:
        later calls return null. */
    notice(): Promise<string | null>;
  };
  window: {
    /** Sets the interface size (zoom factor, 0.8 to 2). Rejects other values. */
    setZoom(factor: number): Promise<void>;
    setFullScreen(on: boolean): Promise<void>;
    isFullScreen(): Promise<boolean>;
  };
}

declare global {
  interface Window {
    kinetic: KineticBridge;
  }
}

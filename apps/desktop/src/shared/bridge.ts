/**
 * The UI's bridge to the main process: `window.kinetic`, exposed by the preload. It grows by one
 * namespace per feature; main implements each, the UI only calls. Shared by main, preload and UI,
 * so it holds types only (no Node, no electron).
 */
import type { Settings } from "./settings-schema.js";

export interface KineticBridge {
  app: { version: string };
  settings: {
    get(): Promise<Settings>;
    update(patch: Partial<Settings>): Promise<void>;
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

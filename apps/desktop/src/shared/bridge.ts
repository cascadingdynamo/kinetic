/**
 * The UI's bridge to the main process: `window.kinetic`, exposed by the preload. It grows by one
 * namespace per feature; main implements each, the UI only calls. Shared by main, preload and UI,
 * so it holds types only (no Node, no electron).
 */
export interface KineticBridge {
  app: { version: string };
}

declare global {
  interface Window {
    kinetic: KineticBridge;
  }
}

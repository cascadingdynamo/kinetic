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

/** The answer to opening a project: on failure, a message fit to show the user as it is. */
export type OpenResult = { ok: true } | { ok: false; message: string };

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
    /** Sets the window title (the title bar and task switcher). */
    setTitle(title: string): Promise<void>;
  };
  project: {
    /** Shows the folder picker; the chosen folder, or null when cancelled. */
    openDialog(): Promise<string | null>;
    open(dir: string): Promise<OpenResult>;
    /** Opens the example project that ships with Kinetic. */
    openExample(): Promise<OpenResult>;
    /** Closes the open project (the next launch starts at the start screen). */
    close(): Promise<void>;
    /** Calls `cb` for each project payload; returns the unsubscribe function. */
    onPayload(cb: (p: ProjectPayload) => void): () => void;
    /** Calls `cb` with the message when a project opened by the app itself (launch folder,
        second launch, last project) could not open. */
    onError(cb: (message: string) => void): () => void;
    /** Shows the open project's folder in the file manager. */
    revealFolder(): Promise<void>;
    /**
     * Opens a file of the open project (a path relative to its folder) in the editor command from
     * settings, or with the system when none is set. `line` starts at 1. Rejects, with a message
     * fit to show, for a file outside the project or an editor that won't start.
     */
    openInEditor(file: string, line?: number): Promise<void>;
    /** The file and line to open for a clip that failed to draw, or null if it can't be found. */
    locateClip(clip: {
      clipId: string;
      component: string;
      kind: string;
    }): Promise<{ file: string; line: number } | null>;
    /** The path of a file or folder the user dropped on the window ("" if it has none). */
    pathForFile(file: File): string;
  };
}

declare global {
  interface Window {
    kinetic: KineticBridge;
  }
}

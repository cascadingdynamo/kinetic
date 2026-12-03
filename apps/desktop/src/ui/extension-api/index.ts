/**
 * The public extension API, `kineticApi` 0.x.
 *
 * This file is the whole contract a feature behind the API sees: types and one constant, and no
 * import from the app (only React's types), so the store, layout and bridge can change without
 * breaking anything that uses it. Built-in features use it with no special access.
 *
 * Code under src/ui/extensions/<name>/ may import this file, its own folder, the kit, the icons
 * and React, nothing else (dependency-cruiser rule "extensions-use-only-the-public-api").
 * The implementation is ./host.ts, which extensions never import. Every promise made here has a
 * contract test in apps/desktop/test/contract/.
 */
import type { FC } from "react";

/**
 * Once released, bumped on every change to this file (the renames before the first release kept
 * 0.1.0: nothing outside the repo used it). While 0.x, any minor may break.
 */
export const KINETIC_API_VERSION = "0.3.0";

/** Removes what a register call added (or ends a subscription). Calling it again does nothing. */
export type Unregister = () => void;

export type ApiPlacement = "left" | "centre" | "right" | "bottom";
export type ApiCategory = "File" | "View" | "Window" | "Playback" | "Help" | "Layout";
export type ApiTone = "info" | "ok" | "warn" | "bad";
export type ApiSeverity = "error" | "warning";

export interface ApiPanel {
  /** Must start with "<owner>." */
  id: string;
  title: string;
  /** Gets the API object it was registered through. */
  component: FC<{ api: KineticApi }>;
  /**
   * Where "Show <panel>" puts it when it is closed. "bottom" opens it as a tab beside the
   * Timeline when the Timeline is open, otherwise as a new row along the bottom.
   */
  defaultPlacement: ApiPlacement;
  /**
   * The smallest the panel may be drawn, in CSS px per axis (a missing axis: 60). Each is a
   * finite number from 0 to 4000, or the call throws. The dividers stop there.
   */
  minSize?: { width?: number; height?: number };
  /**
   * Drawn in the panel's tab, after its title, and gets `api` like the panel: a kit `BadgeGroup`
   * with `place="tab"` and one badge slot (a count, or `null` for none), so the tab keeps its
   * width. Its label (the words, "2 errors") is the tooltip and joins the tab's name.
   */
  tabBadge?: FC<{ api: KineticApi }>;
}

export interface ApiCommand {
  /** Must start with "<owner>." */
  id: string;
  title: string;
  category: ApiCategory;
  /** Like "Ctrl+K", "Shift+ArrowLeft" or "Space". */
  shortcut?: string;
  /** When it returns false the command is hidden and its shortcut does nothing. */
  when?: () => boolean;
  /** Runs again while the key is held. */
  repeat?: boolean;
  run: () => void | Promise<void>;
}

export interface ApiCheck {
  readonly severity: ApiSeverity;
  readonly message: string;
  /** A short stable id for the kind of check, e.g. "schema". */
  readonly code?: string;
  /** Where it is, in words ("project.json, tracks 1", "Title, frame 12"). */
  readonly where?: string;
  /** Checks with the same group id are shown together under its title. */
  readonly group?: { readonly id: string; readonly title: string };
  /** Takes the user to it. */
  readonly open?: () => void;
}

export interface ApiCheckSource {
  /** Must start with "<owner>." */
  id: string;
  /** The current checks. Called lazily, after `subscribe` reports a change. */
  get(): readonly ApiCheck[];
  /** Calls `onChange` whenever `get()` would return something new. */
  subscribe(onChange: () => void): Unregister;
}

export interface ApiCheckCounts {
  readonly errors: number;
  readonly warnings: number;
}

export interface ApiStatusItem {
  /** Must start with "<owner>." */
  id: string;
  side: "left" | "right";
  /** Lower comes first on its side; equal orders keep registration order. */
  order: number;
  component: FC<{ api: KineticApi }>;
}

export interface ApiTrack {
  readonly id: string;
  readonly name: string;
  readonly kind: "visual" | "audio";
  readonly clipCount: number;
}

export interface ApiAsset {
  readonly id: string;
  readonly type: string;
  readonly path: string;
}

/** A read-only view of the open project. Its shape is the contract, not the store's. */
export interface ProjectSnapshot {
  readonly name: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly fps: number;
  readonly durationFrames: number;
  readonly tracks: readonly ApiTrack[];
  readonly assets: readonly ApiAsset[];
}

/** What a feature gets. Ids it registers must start with "<owner>.", or the call throws. */
export interface KineticApi {
  readonly apiVersion: string;
  readonly owner: string;
  app: {
    /**
     * The app started with Chromium's sandbox off (`--no-sandbox`, e.g. the AppImage where the
     * OS blocks the sandbox). Fixed for the session.
     */
    readonly sandboxDisabled: boolean;
  };
  registerPanel(panel: ApiPanel): Unregister;
  registerCommand(command: ApiCommand): Unregister;
  /** Runs any registered command; rejects for an unknown id. */
  runCommand(id: string): Promise<void>;
  project: {
    /** The open project, or null. The same object until the project changes. */
    get(): ProjectSnapshot | null;
    /** Calls `onChange` when `get()` would return something new (never for playback alone). */
    subscribe(onChange: () => void): Unregister;
  };
  checks: {
    /** Errors and warnings across every check source. The same object until they change. */
    counts(): ApiCheckCounts;
    subscribe(onChange: () => void): Unregister;
  };
  toast(text: string, tone?: ApiTone): void;
  /** Puts plain text on the clipboard; rejects if the app refuses it (e.g. over 1 MB). */
  copyText(text: string): Promise<void>;
  registerCheckSource(source: ApiCheckSource): Unregister;
  registerStatusItem(item: ApiStatusItem): Unregister;
}

/** One feature built on the API. `activate` registers everything it adds; its id is the owner. */
export interface ExtensionModule {
  id: string;
  title: string;
  activate(api: KineticApi): void;
}

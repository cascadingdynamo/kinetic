/**
 * Where an app window opens and how its place is kept, for every window (the main one and the
 * extra ones, window-host.ts). Free of Electron so each rule is unit-tested.
 *
 * Placement is a machine fact (`windowPlace`, ADR 0012): `"app"` (Windows, X11) places windows
 * itself, so a saved x/y is used, clamped onto a connected display; `"system"` (Wayland) lets the
 * compositor place them: only the size (and maximized) is kept, and no x/y is ever passed or saved.
 */
import type { Rect } from "../shared/state-schema.js";
import type { SavedPlace } from "../shared/windows.js";
import { clampBounds } from "./settings.js";

export type { SavedPlace };

export type Placement = "app" | "system";

/** A connected display, as `screen.getAllDisplays()` gives it (only what placing needs). */
export interface DisplayLike {
  id: number;
  workArea: Rect;
  bounds?: Rect;
}

/**
 * The bounds a saved place opens at on the displays connected now: kept on a connected display,
 * moved onto the one it overlaps most (the primary's work area when none) and shrunk to fit it.
 * `"system"` returns only the size (shrunk to the primary's work area) and maximized.
 */
export function placeOf(
  saved: SavedPlace | undefined,
  displays: readonly DisplayLike[],
  primaryId: number,
  placement: Placement,
): Partial<SavedPlace> {
  if (!saved) return {};
  const max = saved.maximized !== undefined ? { maximized: saved.maximized } : {};
  if (placement === "system") {
    const primary = displays.find((d) => d.id === primaryId) ?? displays[0];
    return {
      width: primary ? Math.min(saved.width, primary.workArea.width) : saved.width,
      height: primary ? Math.min(saved.height, primary.workArea.height) : saved.height,
      ...max,
    };
  }
  const { maximized: _m, ...clamped } = clampBounds(
    { ...saved, maximized: saved.maximized ?? false },
    displays.map((d) => ({ id: d.id, workArea: d.workArea })),
    primaryId,
  );
  const out: Partial<SavedPlace> = { ...clamped, ...max };
  for (const k of ["x", "y", "displayId"] as const) if (out[k] === undefined) delete out[k];
  return out;
}

/** How much of a window must be on a display, each way, for a user to take hold of it. */
export const REACH_MIN_PX = 48;

/**
 * Whether a user can still reach a window: at least `REACH_MIN_PX` by `REACH_MIN_PX` of it on the
 * work area of a connected display. A window left only on a display that is gone, or with a
 * sliver of it on one, is not.
 */
export function reachable(r: Rect, displays: readonly DisplayLike[]): boolean {
  return displays.some((d) => {
    const a = d.workArea;
    const w = Math.min(r.x + r.width, a.x + a.width) - Math.max(r.x, a.x);
    const h = Math.min(r.y + r.height, a.y + a.height) - Math.max(r.y, a.y);
    return w >= REACH_MIN_PX && h >= REACH_MIN_PX;
  });
}

/** The part of a BrowserWindow tracking uses (Electron's, or a test's). */
export interface PlaceWindow {
  isDestroyed(): boolean;
  getNormalBounds(): Rect;
  isMaximized(): boolean;
  on(ev: "move" | "resize" | "maximize" | "unmaximize" | "close", fn: () => void): unknown;
}

/** What `trackPlace` gives back: the place now, a flush, and a hold for the ending. */
export interface PlaceTracker {
  /** The window's place right now, for a synchronous save (undefined once it is gone). */
  now(): SavedPlace | undefined;
  /** A save still waiting for its debounce, run now (it only queues its write). */
  saveNow(): void;
  /** On: what the window does is not saved (hidden for the ending, it may report no longer being
      maximized); off: it is again. */
  hold(on: boolean): void;
}

/** Saves a window's place `debounceMs` after its last move, resize or (un)maximize. */
export function trackPlace(
  win: PlaceWindow,
  o: {
    save(p: SavedPlace): void;
    debounceMs: number;
    placement: Placement;
    /** The display a rect is on (`screen.getDisplayMatching`); none: no display id is saved. */
    displayOf?: (r: Rect) => number | undefined;
  },
): PlaceTracker {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false;
  const now = (): SavedPlace | undefined => {
    if (win.isDestroyed()) return undefined;
    const b = win.getNormalBounds();
    const maximized = win.isMaximized();
    if (o.placement === "system") return { width: b.width, height: b.height, maximized };
    const displayId = o.displayOf?.(b);
    return {
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      maximized,
      ...(displayId !== undefined ? { displayId } : {}),
    };
  };
  const save = () => {
    timer = undefined;
    const p = now();
    if (p) o.save(p);
  };
  const schedule = () => {
    if (held) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, o.debounceMs);
  };
  for (const ev of ["move", "resize", "maximize", "unmaximize"] as const) win.on(ev, schedule);
  win.on("close", () => {
    if (timer) {
      clearTimeout(timer);
      save();
    }
  });
  return {
    now,
    saveNow() {
      if (timer) {
        clearTimeout(timer);
        save();
      }
    },
    hold(on) {
      held = on;
    },
  };
}

/**
 * The `remember: "state"` windows' places, kept by main in one map: seeded from state.json at
 * start, changed at once on every save, and written whole each time (`write`). A save never builds
 * on the store's `get()`, which changes only once a write has finished, so two windows saved in
 * one tick (every ending saves them all together) both keep their place.
 */
export function placeBook(o: {
  initial: Record<string, SavedPlace> | undefined;
  write(all: Record<string, SavedPlace>): void;
}): {
  get(key: string): SavedPlace | undefined;
  save(key: string, place: SavedPlace): void;
  all(): Record<string, SavedPlace>;
} {
  const places = new Map(Object.entries(o.initial ?? {}));
  const all = () => Object.fromEntries([...places].map(([k, p]) => [k, { ...p }]));
  return {
    get: (key) => {
      const p = places.get(key);
      return p ? { ...p } : undefined;
    },
    save(key, place) {
      places.set(key, { ...place });
      o.write(all());
    },
    all,
  };
}

/**
 * Main's window host (ADR 0016): the extra windows the page opens (Settings, pop-outs, the clean
 * preview). One page draws every window: the page `prepare`s a window, then `window.open`s
 * `kinetic-ui://app/window.html#<key>` and renders into it; main approves the open, dresses the
 * window and owns what only main can do: its place, keep on top, its close, the ending and the
 * page's crash. Free of Electron (it takes windows by their shape), so every rule is unit-tested.
 *
 * Trust: the frame check is made at `prepare` (an IPC call `isAppPage` takes only from the main
 * window's main frame; Electron's open handler is told no opener frame). The open handler is the
 * main window's only and allows a prepared key once, named as in its URL. Every child is locked
 * down as the main window is: it opens nothing, navigates nowhere and attaches no webview.
 */
import type { Rect } from "../shared/state-schema.js";
import { WINDOW_KEY, type WindowDisplay, type WindowSpec } from "../shared/windows.js";
import { closeHeld, holdExtraWindowClose } from "./close-hold.js";
import { type EndingEntry, endingWindow } from "./ending-window.js";
import { WINDOW_BACKGROUND } from "./window-background.js";
import {
  type DisplayLike,
  type Placement,
  type PlaceTracker,
  type PlaceWindow,
  placeOf,
  reachable,
  type SavedPlace,
  trackPlace,
} from "./window-place.js";

export type { WindowSpec };

/** The page every extra window loads: empty, served by the kinetic-ui scheme with the UI CSP. */
export const WINDOW_URL = "kinetic-ui://app/window.html";

/** How long after a window's last move or resize its place is saved. */
export const PLACE_DEBOUNCE_MS = 300;

/** Wait for a quiet move stream before growing a window, ahead of saving its place. */
const MOVE_SETTLE_MS = 180;

/** How long the page has to say it heard a close request (`closeHeard`): an X after that, with
    the request still unheard, closes the window (the page is hung, or knows no such window). */
export const CLOSE_ANSWER_MS = 2000;

/** How long a prepared key waits for its open, and an allowed open for its window, before the
    key is free again (a page that prepared and never opened, a window Electron never made). */
export const OPEN_WITHIN_MS = 10_000;
/** Keys prepared and not opened yet that are remembered; the oldest goes first past this (#78:
    the key space has no end, and a page may prepare and never open). */
export const MAX_PREPARED = 64;

// biome-ignore lint/suspicious/noExplicitAny: Electron's listeners take many shapes
type Listener = (...a: any[]) => void;

/** The part of a webContents the host uses (Electron's, or a test's). */
export interface HostContentsLike {
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  focus(): void;
  on(ev: string, fn: Listener): unknown;
  setWindowOpenHandler(h: (d: { url: string; frameName: string }) => OpenAnswer): void;
  readonly mainFrame?: unknown;
  readonly opener?: unknown;
}

/** The part of a BrowserWindow the host uses (Electron's, or a test's). */
export interface HostWindowLike extends PlaceWindow {
  readonly webContents: HostContentsLike;
  on(ev: string, fn: Listener): unknown;
  isVisible(): boolean;
  isMinimized(): boolean;
  isFullScreen(): boolean;
  show(): void;
  hide(): void;
  focus(): void;
  restore(): void;
  maximize(): void;
  close(): void;
  destroy(): void;
  setAlwaysOnTop(on: boolean): void;
  getMinimumSize(): number[];
  setMinimumSize(width: number, height: number): void;
  getSize(): number[];
  setSize(width: number, height: number): void;
  setBounds(b: Rect): void;
}

/** What the open handler answers (Electron's `WindowOpenHandlerResponse`, the parts used). */
export type OpenAnswer =
  | { action: "deny" }
  | { action: "allow"; overrideBrowserWindowOptions: ChildOptions };

/** What every window shows before the page paints (the main window's background). */
const CHILD_LOOK = { backgroundColor: WINDOW_BACKGROUND } as const;

/**
 * Room kept for a window's frame (title bar and borders, in DIPs) when a default size is the page
 * area (`useContentSize`): a page area that leaves less than this of the work area opens with the
 * whole window's size instead, so its frame can't push it past the screen (review-t7 minor 3).
 */
export const FRAME_ROOM_PX = 64;

/**
 * The main window's minimum size at 100%, as an extra window's `size.min`, scaled by
 * Interface Size the same way: the shell's own width (the menu bar and the status bar, whose
 * items never shrink, about 780 px with the built-in items) and room for the built-in layouts'
 * floors. Below it the shell would be wider than the window and cut off what is past its edge.
 * shortcut: a fixed number, not measured; extension status items wider than its spare room still
 * push past it; measure the shell's natural width in the page when extensions can add many.
 */
export const MAIN_MIN = { width: 840, height: 480 } as const;
const MAIN_SPEC = { min: MAIN_MIN };

/** The window states in which the system, not the app, decides where a window is. */
const LEAVING_STATES = ["leave-full-screen", "unmaximize", "restore"] as const;

/** The child's BrowserWindow options (a subset of Electron's). */
export type ChildOptions = typeof CHILD_LOOK & ChildShape;
interface ChildShape {
  show: false;
  title: string;
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  x?: number;
  y?: number;
  useContentSize?: boolean;
  fullscreen?: boolean;
  enableLargerThanScreen?: true;
  webPreferences: {
    partition: string;
    sandbox: true;
    contextIsolation: true;
    nodeIntegration: false;
    nodeIntegrationInWorker: false;
    spellcheck: false;
    offscreen?: true;
  };
}

export interface WindowHostDeps {
  /** The main window (its page opens every extra window and hears their events). */
  main(): HostWindowLike | undefined;
  /** The UI session's partition (the main window's). */
  partition: string;
  /** Under the test harness, as the main window: off-screen, or never shown. `largerThanScreen`:
      a test may size a real extra window past a small screen (macOS keeps a window within its
      screen unless asked not to; Windows and Linux allow it anyway). */
  test?: { offscreen?: boolean; hidden?: boolean; largerThanScreen?: boolean };
  /** The machine fact `windowPlace`. */
  placement(): Placement;
  displays(): readonly DisplayLike[];
  primaryId(): number;
  /** The display a rect is (mostly) on (`screen.getDisplayMatching`). */
  displayOf?: (r: Rect) => number | undefined;
  /** A `remember: "state"` window's place from state.json, and saving it there. */
  savedPlace(key: string): SavedPlace | undefined;
  savePlace(key: string, place: SavedPlace): void;
  /** The app's quit is closing every window (after its ending): nothing is asked. */
  quitting(): boolean;
  /** The clock (ms) for close requests the page leaves unheard; `Date.now` when not given. */
  now?: () => number;
}

export interface WindowHost {
  /** The page announces a window before it opens it (the spec is checked by the caller).
      Throws for a key that is open or still opening. */
  prepare(spec: WindowSpec): void;
  /** The main window's open handler: allows a prepared key once, dressed; denies anything else,
      and any open that names window features (they would set its webPreferences). */
  handleOpen(url: string, frameName: string, features?: string): OpenAnswer;
  /**
   * Locks a new webContents of the page's session down (from `web-contents-created`, before
   * Electron says which window it is): it opens nothing, attaches no webview and loads nothing
   * but the page of a window being opened. `adopt` does the same again.
   */
  lockDown(wc: HostContentsLike): void;
  /** A window the handler allowed was made (`did-create-window`): lock it down, place, show. */
  adopt(key: string, win: HostWindowLike): void;
  byKey(key: string): HostWindowLike | undefined;
  keys(): string[];
  focus(key: string): void;
  setKeepOnTop(key: string, on: boolean): void;
  /** The page closes a window (its answer to `closeRequested`, or its own close). */
  close(key: string): void;
  /** The page heard the close request of `key`: what it means is the page's from now on. */
  closeHeard(key: string): void;
  /** Every extra window goes at once (the page that drew them is gone or reloading). */
  closeAll(): void;
  /** The ending: every window's place saved and held, then every window hidden. */
  hideAll(): void;
  /** The app runs on after all: what `hideAll` hid comes back. */
  showAll(): void;
  /**
   * Interface Size changed (the page's zoom, per origin: every window's): each window's minimum
   * size is the kind's minimum page area at that zoom, so its layout keeps the room it was made
   * for (review I6); the open ones follow.
   */
  setZoom(factor: number): void;
  /**
   * The displays or their work areas changed: a window no user can reach any more (left
   * off every display, or only a sliver on one) moves onto a connected one, the main window too,
   * and every window takes the minimum size of the display it is on now. Only where the app
   * places windows; a maximized, full-screen or minimized window is the system's to move, and is
   * checked the same way when it leaves that state (review-t7 minor 4).
   */
  displaysChanged(): void;
  /** The main window's place tracker, for the ending's save and hold. */
  setMainPlace(t: Pick<PlaceTracker, "saveNow" | "hold">): void;
  /** Every window's waiting place save, run now (the ending's writes step). */
  saveAllNow(): void;
  /** The `remember: "state"` windows' places now, for a synchronous save (Windows logoff). */
  statePlacesNow(): Record<string, SavedPlace>;
  /** The connected displays, for the page to choose one. */
  displays(): WindowDisplay[];
}

interface Live {
  win: HostWindowLike;
  spec: WindowSpec;
  place?: PlaceTracker | undefined;
}

const NO_PLACE: Pick<PlaceTracker, "saveNow" | "hold"> = { saveNow() {}, hold() {} };

/** The key a URL opens, if it is the window page with nothing else (no query, no other path). */
function keyOfUrl(url: string): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (`${u.protocol}//${u.host}${u.pathname}` !== WINDOW_URL || u.search !== "") return undefined;
  const key = u.hash.slice(1);
  return WINDOW_KEY.test(key) ? key : undefined;
}

/** True when `opener` is `frame` (the same object, or the same process and routing id). */
function sameFrame(opener: unknown, frame: unknown): boolean {
  if (!opener || !frame) return false;
  if (opener === frame) return true;
  const a = opener as { processId?: unknown; routingId?: unknown };
  const b = frame as { processId?: unknown; routingId?: unknown };
  return (
    typeof a.processId === "number" &&
    typeof a.routingId === "number" &&
    a.processId === b.processId &&
    a.routingId === b.routingId
  );
}

/** Opens nothing, attaches no webview, is redirected nowhere, and navigates only where `may`. */
function lock(wc: HostContentsLike, may: (url: string) => boolean): void {
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e: { preventDefault(): void; url?: string }, url?: string) => {
    if (!may(e.url ?? url ?? "")) e.preventDefault();
  });
  for (const ev of ["will-redirect", "will-attach-webview"])
    wc.on(ev, (e: { preventDefault(): void }) => e.preventDefault());
}

/**
 * Locks down every new webContents of the main window's session as it is made (a window the
 * page opens), before Electron says which window it is; the main window's own and other
 * sessions' are left alone. The session is compared by identity: Electron hands out one
 * `Session` per partition, which the integration test checks (`sameSession`).
 */
export function lockDownNewContents<C extends { session: unknown }>(
  app: { on(ev: "web-contents-created", fn: (e: unknown, contents: C) => void): unknown },
  main: C,
  host: { lockDown(wc: C): void },
): void {
  const uiSession = main.session;
  app.on("web-contents-created", (_e, contents) => {
    if (contents !== main && contents.session === uiSession) host.lockDown(contents);
  });
}

export function createWindowHost(deps: WindowHostDeps): WindowHost {
  const now = deps.now ?? Date.now;
  /** Prepared and not opened yet: the spec, and when it was prepared. */
  const prepared = new Map<string, { spec: WindowSpec; at: number }>();
  /** Allowed by the open handler, not yet made: the place it opens at, and when it was allowed. */
  const opening = new Map<string, { spec: WindowSpec; place: Partial<SavedPlace>; at: number }>();
  const live = new Map<string, Live>();
  /** The page's zoom (Interface Size): window minimums are page areas at that zoom. */
  let zoom = 1;
  /** Keys the page closed itself: their close passes. */
  const letGo = new Set<string>();
  /** Close requests sent to the page and not heard yet: when the first was sent. */
  const unheard = new Map<string, number>();
  let mainPlace = NO_PLACE;
  /** The ending has hidden every window: a window made meanwhile waits to be shown. */
  let hiddenForEnding = false;
  const waitingToShow = new Set<HostWindowLike>();
  const page = () => {
    const wc = deps.main()?.webContents;
    return wc && !wc.isDestroyed() ? wc : undefined;
  };
  const send = (channel: string, ...args: unknown[]) => page()?.send(channel, ...args);

  const closeAll = () => {
    prepared.clear();
    opening.clear();
    // destroy() sends no close, so a move still waiting for its save is saved here first
    for (const l of live.values()) l.place?.saveNow();
    for (const { win } of [...live.values()]) if (!win.isDestroyed()) win.destroy();
    live.clear();
  };

  const ending = endingWindow((): EndingEntry[] => {
    const main = deps.main();
    return [
      ...(main ? [{ win: main, bounds: mainPlace }] : []),
      ...[...live.values()].map((l) => ({ win: l.win, bounds: l.place ?? NO_PLACE })),
    ];
  });

  /**
   * A window's minimum size at the current UI size, never larger than the work area of the
   * display it is on (`r`; else the primary): at 200% a minimum of 560×420 would ask 1120×840 of
   * a screen 768 high (review m6). `area`: that work area, when known.
   */
  function minFor(
    spec: Pick<WindowSpec, "min">,
    r: Rect | undefined,
  ): { width: number; height: number; area?: Rect } {
    const displays = deps.displays();
    const id = r ? deps.displayOf?.(r) : undefined;
    const d =
      displays.find((x) => x.id === id) ??
      displays.find((x) => x.id === deps.primaryId()) ??
      displays[0];
    const width = Math.round(spec.min.width * zoom);
    const height = Math.round(spec.min.height * zoom);
    if (!d) return { width, height };
    const area = d.workArea;
    return {
      width: Math.min(width, area.width),
      height: Math.min(height, area.height),
      area,
    };
  }

  /** A native size change can emit move before the new size can be read. Its echo must not
      trigger another size change. Other windows and the place tracker still see their events. */
  const sizing = new WeakSet<HostWindowLike>();
  function applySize(win: HostWindowLike, change: () => void): void {
    sizing.add(win);
    try {
      change();
    } finally {
      sizing.delete(win);
    }
  }

  /** A window's minimum for the display it is on now (after a move or a zoom). */
  function fitMin(win: HostWindowLike, spec: Pick<WindowSpec, "min">, bounds: Rect) {
    const fit = minFor(spec, bounds);
    const [w, h] = win.getMinimumSize();
    if (w !== fit.width || h !== fit.height)
      applySize(win, () => win.setMinimumSize(fit.width, fit.height));
    return fit;
  }

  /** `fitMin`, and a window now smaller than its minimum grows to it: a window manager need not
      apply a new minimum to a window already open (kwin often doesn't). Only as far as required:
      a window is never shrunk back when the size goes down (the user may have sized it). Never
      past its display's work area (review m6), and moved as far as it must to stay on it, where
      main places windows itself. A window stranded off screen has a new target place: fit and
      grow it there in the same move. */
  function growToMin(win: HostWindowLike, spec: Pick<WindowSpec, "min">, target?: Rect): void {
    if (win.isDestroyed()) return;
    const b = target ?? win.getNormalBounds();
    const { width: w, height: h, area } = fitMin(win, spec, b);
    if (win.isMaximized() || win.isFullScreen() || win.isMinimized()) return;
    const [nowW = 0, nowH = 0] = target ? [target.width, target.height] : win.getSize();
    if (!target && nowW >= w && nowH >= h) return;
    const width = Math.max(nowW, w);
    const height = Math.max(nowH, h);
    const x = area ? Math.max(area.x, Math.min(b.x, area.x + area.width - width)) : b.x;
    const y = area ? Math.max(area.y, Math.min(b.y, area.y + area.height - height)) : b.y;
    applySize(win, () => {
      if (deps.placement() === "app" && (target || x !== b.x || y !== b.y))
        win.setBounds({ x, y, width, height });
      else win.setSize(width, height);
    });
  }

  /** Moves `win` onto a connected display when no user can reach it (see `displaysChanged`). */
  function bringBack(win: HostWindowLike, spec: Pick<WindowSpec, "min">): void {
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();
    const displays = deps.displays();
    if (deps.placement() !== "app" || !displays.length || reachable(b, displays)) {
      growToMin(win, spec);
      return;
    }
    const p = placeOf(b, displays, deps.primaryId(), "app");
    growToMin(win, spec, {
      x: p.x ?? b.x,
      y: p.y ?? b.y,
      width: p.width ?? b.width,
      height: p.height ?? b.height,
    });
  }

  /** A window leaving full screen, maximized or minimized is checked as on a display change. */
  function watchStates(win: HostWindowLike, spec: Pick<WindowSpec, "min">): void {
    for (const ev of LEAVING_STATES) win.on(ev, () => bringBack(win, spec));
    // The minimum follows the display during a drag. Wait before moving the window itself:
    // Linux has only move, and on macOS moved is an alias for move.
    let settle: ReturnType<typeof setTimeout> | undefined;
    const refit = () => {
      if (win.isDestroyed() || sizing.has(win)) return;
      clearTimeout(settle);
      const b = win.getNormalBounds();
      const { width, height } = fitMin(win, spec, b);
      if (b.width < width || b.height < height)
        settle = setTimeout(() => growToMin(win, spec), MOVE_SETTLE_MS);
    };
    win.on("move", refit);
    win.on("moved", refit);
    win.on("closed", () => clearTimeout(settle));
  }

  const host: WindowHost = {
    prepare(spec) {
      const key = spec.key;
      if (live.has(key)) throw new Error(`window "${key}" is already open`);
      const o = opening.get(key);
      if (o && now() - o.at < OPEN_WITHIN_MS) throw new Error(`window "${key}" is still opening`);
      opening.delete(key);
      // forgotten: the ones past their time, then the oldest past the cap
      for (const [k, p] of prepared) if (now() - p.at >= OPEN_WITHIN_MS) prepared.delete(k);
      prepared.delete(key);
      prepared.set(key, { spec, at: now() });
      for (const k of prepared.keys()) {
        if (prepared.size <= MAX_PREPARED) break;
        prepared.delete(k);
      }
    },

    handleOpen(url, frameName, features = "") {
      const key = keyOfUrl(url);
      const entry = key !== undefined ? prepared.get(key) : undefined;
      if (entry && now() - entry.at >= OPEN_WITHIN_MS) prepared.delete(key as string);
      const spec = entry && now() - entry.at < OPEN_WITHIN_MS ? entry.spec : undefined;
      if (
        !key ||
        !spec ||
        frameName !== key ||
        features !== "" ||
        live.has(key) ||
        opening.has(key)
      )
        return { action: "deny" };
      // single-use: a second open needs a second prepare
      prepared.delete(key);
      const placement = deps.placement();
      const displays = deps.displays();
      const full =
        spec.fullScreenOn !== undefined
          ? displays.find((d) => d.id === spec.fullScreenOn)
          : undefined;
      const saved = spec.place ?? (spec.remember === "state" ? deps.savedPlace(key) : undefined);
      const place = full
        ? placement === "app"
          ? { ...(full.bounds ?? full.workArea) }
          : {}
        : placeOf(saved, displays, deps.primaryId(), placement);
      opening.set(key, { spec, place, at: now() });
      const fit = minFor(
        spec,
        place.width !== undefined &&
          place.height !== undefined &&
          place.x !== undefined &&
          place.y !== undefined
          ? (place as Rect)
          : undefined,
      );
      // a default size is the page area, when the frame has room beside it on the display;
      // otherwise (and for a saved place, as the main one) the whole window's, within the area
      const want = {
        width: Math.max(spec.size.width, Math.round(spec.min.width * zoom)),
        height: Math.max(spec.size.height, Math.round(spec.min.height * zoom)),
      };
      const area = fit.area;
      const pageSized =
        place.width === undefined &&
        (!area ||
          (want.width + FRAME_ROOM_PX <= area.width && want.height + FRAME_ROOM_PX <= area.height));
      const size =
        place.width !== undefined && place.height !== undefined
          ? { width: place.width, height: place.height }
          : pageSized || !area
            ? spec.size
            : {
                width: Math.min(want.width, area.width),
                height: Math.min(want.height, area.height),
              };
      const o: ChildOptions = {
        show: false,
        title: spec.title,
        ...CHILD_LOOK,
        width: size.width,
        height: size.height,
        minWidth: fit.width,
        minHeight: fit.height,
        ...(pageSized ? { useContentSize: true } : {}),
        ...(place.x !== undefined && place.y !== undefined ? { x: place.x, y: place.y } : {}),
        ...(full ? { fullscreen: true } : {}),
        ...(deps.test?.largerThanScreen ? { enableLargerThanScreen: true as const } : {}),
        // no preload (no `window.kinetic` in the child), no zoomFactor (zoom is per origin: a
        // child's own factor would set the main window's too, ADR 0016)
        webPreferences: {
          partition: deps.partition,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInWorker: false,
          spellcheck: false,
          ...(deps.test?.offscreen ? { offscreen: true as const } : {}),
        },
      };
      return { action: "allow", overrideBrowserWindowOptions: o };
    },

    lockDown(wc) {
      lock(wc, (url) => {
        const key = keyOfUrl(url);
        return key !== undefined && (opening.has(key) || live.has(key));
      });
    },

    adopt(key, win) {
      const open = opening.get(key);
      opening.delete(key);
      const wc = win.webContents;
      // locked down first, whatever happens next: it opens nothing and loads nothing else; its
      // one navigation is the open's own load of its page; a link or a script goes nowhere
      const ownUrl = `${WINDOW_URL}#${key}`;
      lock(wc, (url) => url === ownUrl);
      const mainFrame = page()?.mainFrame;
      if (!open || live.has(key) || !sameFrame(wc.opener, mainFrame)) {
        // not one the main window's page opened: gone before it is ever seen
        win.destroy();
        return;
      }
      const { spec, place } = open;
      const tracker =
        spec.remember === "none"
          ? undefined
          : trackPlace(win, {
              save:
                spec.remember === "state"
                  ? (p) => deps.savePlace(key, p)
                  : (p) => send("windows:placeChanged", key, p),
              debounceMs: PLACE_DEBOUNCE_MS,
              placement: deps.placement(),
              ...(deps.displayOf ? { displayOf: deps.displayOf } : {}),
            });
      live.set(key, { win, spec, place: tracker });
      watchStates(win, spec);
      // the empty window page has no title of its own: the one main gave stays until the page
      // names the window (its document's title)
      win.on("page-title-updated", (e: { preventDefault(): void }, title: string) => {
        if (title === "") e.preventDefault();
      });
      holdExtraWindowClose(win, {
        key,
        page,
        passes: () => {
          if (letGo.has(key)) return true;
          // the quit's own close, unless a question holds it (the quit is then cancelled)
          if (deps.quitting()) return !closeHeld(win as unknown as Parameters<typeof closeHeld>[0]);
          // the page never heard the last request: it can't close this window, so the X does
          const asked = unheard.get(key);
          return (
            asked !== undefined &&
            now() - asked >= CLOSE_ANSWER_MS &&
            !closeHeld(win as unknown as Parameters<typeof closeHeld>[0])
          );
        },
        requested: () => {
          if (!unheard.has(key)) unheard.set(key, now());
          send("windows:closeRequested", key);
        },
      });
      win.on("closed", () => {
        if (live.get(key)?.win === win) {
          live.delete(key);
          // closed by main, not the page (the backstop, an unanswered X, the test's destroy): no
          // unload reaches the page and its `closed` flag lags, so it is told now
          if (!letGo.has(key)) send("windows:closed", key);
        }
        letGo.delete(key);
        unheard.delete(key);
        waitingToShow.delete(win);
      });
      if (place.maximized) win.maximize();
      if (deps.test?.hidden) return;
      if (hiddenForEnding) waitingToShow.add(win);
      else win.show();
    },

    byKey: (key) => live.get(key)?.win,
    keys: () => [...live.keys()],

    focus(key) {
      const l = live.get(key);
      if (!l || l.win.isDestroyed()) return;
      // the ending hid every window: it comes back with the rest if the app runs on
      if (hiddenForEnding) {
        waitingToShow.add(l.win);
        return;
      }
      if (l.win.isMinimized()) l.win.restore();
      if (!deps.test?.hidden) l.win.show();
      l.win.focus();
      l.win.webContents.focus();
    },

    setKeepOnTop(key, on) {
      const l = live.get(key);
      if (l && !l.win.isDestroyed()) l.win.setAlwaysOnTop(on);
    },

    close(key) {
      const l = live.get(key);
      if (!l || l.win.isDestroyed()) return;
      letGo.add(key);
      l.win.close();
    },

    closeHeard(key) {
      unheard.delete(key);
    },

    closeAll,

    setZoom(factor) {
      zoom = factor;
      const main = deps.main();
      if (main) growToMin(main, MAIN_SPEC);
      for (const l of live.values()) growToMin(l.win, l.spec);
    },

    displaysChanged() {
      const main = deps.main();
      if (main) bringBack(main, MAIN_SPEC);
      for (const l of live.values()) bringBack(l.win, l.spec);
    },

    hideAll() {
      hiddenForEnding = true;
      ending.hide();
    },

    showAll() {
      hiddenForEnding = false;
      ending.runOn();
      for (const w of waitingToShow) if (!w.isDestroyed()) w.show();
      waitingToShow.clear();
    },

    setMainPlace(t) {
      mainPlace = t;
    },

    saveAllNow() {
      mainPlace.saveNow();
      for (const l of live.values()) l.place?.saveNow();
    },

    statePlacesNow() {
      const out: Record<string, SavedPlace> = {};
      for (const [key, l] of live) {
        if (l.spec.remember !== "state") continue;
        const p = l.place?.now();
        if (p) out[key] = p;
      }
      return out;
    },

    displays() {
      const main = deps.main();
      const mainOn =
        main && !main.isDestroyed() ? deps.displayOf?.(main.getNormalBounds()) : undefined;
      const primary = deps.primaryId();
      return deps.displays().map((d) => ({
        id: d.id,
        bounds: d.bounds ?? d.workArea,
        workArea: d.workArea,
        primary: d.id === primary,
        hasMain: d.id === mainOn,
      }));
    },
  };

  // the main window's page opens windows only through the host
  const main = deps.main();
  if (main) {
    const wc = main.webContents;
    wc.setWindowOpenHandler((d: { url: string; frameName: string; features?: string }) =>
      host.handleOpen(d.url, d.frameName, d.features),
    );
    wc.on("did-create-window", (child: HostWindowLike, d: { frameName: string }) =>
      host.adopt(d.frameName, child),
    );
    // every extra window belongs to the page that drew it: a new page or a dead renderer takes
    // them. A new page is one that committed (did-navigate: main frame, a new document), never
    // one that only started: main cancels the page's own navigations (a dropped link, a script's
    // location change) in will-navigate, after they start. The app's own reloads close them
    // first as well (closeAll), so none waits for the commit.
    wc.on("did-navigate", closeAll);
    wc.on("render-process-gone", closeAll);
    watchStates(main, MAIN_SPEC);
  }
  return host;
}

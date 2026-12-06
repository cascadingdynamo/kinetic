/**
 * The page's window layer (ADR 0016): one page draws every window. `openWindow` asks main to
 * prepare a window (`windows.prepare`), opens the empty window page by its key (`window.open`,
 * which main allows once per prepare) and mounts the kind's component into it (mount.ts). The
 * layer knows which windows are open, which app window had the focus last, which are kept on top,
 * and what the user's close of each means (its kind's `onCloseRequest`).
 *
 * Built on its dependencies (main's bridge, `window.open`, the mount), so every rule is
 * unit-tested; index.ts makes the page's one layer from the real ones.
 */
import type { KineticBridge } from "../../shared/bridge.js";
import { type SavedPlace, WINDOW_KEY } from "../../shared/windows.js";
import { MAIN_WINDOW, windowClosed } from "../window-scope.js";
import { getWindowKind, onWindowKindRemoved, type WindowKind } from "./registry.js";

/** The main window's key (never an extra window's). */
export { MAIN_WINDOW };

/** The page every extra window loads (served with the UI's CSP; no script of its own). */
export const WINDOW_URL = "kinetic-ui://app/window.html";

/** An open extra window. */
export interface AppWindowRef {
  key: string;
  /** Its kind's id. */
  kind: string;
  /** Its `Window` (the page renders into its document). */
  win: Window;
  focus(): void;
  close(): Promise<void>;
}

export interface OpenWindowOptions<P> {
  /** Its key, which starts with `<kind id>:` (a single kind's is always its id); else
      `<kind id>:<n>`. */
  key?: string;
  /** What its component gets: plain data only, so a window can be opened again from a record. */
  props?: P;
  /** Where it opens (a place the page kept); wins over main's. */
  place?: SavedPlace;
  /** Opens it full screen on this display. */
  fullScreenOn?: number;
}

/** What `mount` is asked to put in a window. */
export interface MountRequest {
  key: string;
  // biome-ignore lint/suspicious/noExplicitAny: a kind of any props type
  kind: WindowKind<any>;
  props: unknown;
}

export interface WindowLayerDeps {
  bridge: Pick<
    KineticBridge["windows"],
    "prepare" | "close" | "closeHeard" | "focus" | "setKeepOnTop" | "onCloseRequested"
  >;
  /** The main window (its focus makes it the current window). */
  main: Window;
  /** `window.open` of the main window's page. */
  open(url: string, name: string): Window | null;
  /** Puts the kind into the opened window once its page has loaded; resolves with its removal. */
  mount(win: Window, m: MountRequest): Promise<() => void>;
}

export interface WindowLayer {
  openWindow<P>(kindId: string, o?: OpenWindowOptions<P>): Promise<AppWindowRef>;
  closeWindow(key: string): Promise<void>;
  focusWindow(key: string): void;
  getWindow(key: string): AppWindowRef | undefined;
  /** The open windows, in the order they opened; the same array until that changes. */
  listWindows(): readonly AppWindowRef[];
  /** Calls `fn` when a window opens or closes, keep on top changes or the current window moves. */
  subscribeWindows(fn: () => void): () => void;
  /** The app window that had the focus last (`MAIN_WINDOW` when none has). */
  currentWindowKey(): string;
  keepOnTop(key: string): boolean;
  /** Keeps a window above others, or not: only a kind that offers it, only while it is open. */
  setKeepOnTop(key: string, on: boolean): void;
  /** The user asked to close a window (main kept it open): what its kind says, else close it.
      A window this page doesn't know, or whose kind's answer throws, is closed. */
  handleCloseRequest(key: string): Promise<void>;
  /** Hears main's close requests; returns the stop. */
  start(): () => void;
  /** The ending: the focused element of every open extra window is blurred, so a field that
      commits on blur commits before the page saves (ADR 0016). */
  blurWindows(): void;
}

/** An error reported the page's way, never stopping the caller. */
function report(error: unknown): void {
  const reportError = (globalThis as { reportError?: (e: unknown) => void }).reportError;
  if (typeof reportError === "function") reportError(error);
  else
    queueMicrotask(() => {
      throw error;
    });
}

/** JSON-like data: null, booleans, finite numbers, strings, arrays and plain objects of them. */
export function isPlainData(v: unknown, seen = new Set<object>()): boolean {
  if (v === null || typeof v === "boolean" || typeof v === "string") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v !== "object" || seen.has(v)) return false;
  seen.add(v);
  const proto = Object.getPrototypeOf(v);
  const ok = Array.isArray(v)
    ? v.every((x) => isPlainData(x, seen))
    : (proto === Object.prototype || proto === null) &&
      Object.values(v).every((x) => isPlainData(x, seen));
  seen.delete(v);
  return ok;
}

interface Entry {
  ref: AppWindowRef;
  unmount: () => void;
  offs: (() => void)[];
}

export function createWindowLayer(deps: WindowLayerDeps): WindowLayer {
  const live = new Map<string, Entry>();
  const pending = new Map<string, Promise<AppWindowRef>>();
  /** Windows whose kind is answering a close request now. */
  const asking = new Set<string>();
  const onTop = new Set<string>();
  const counters = new Map<string, number>();
  const listeners = new Set<() => void>();
  let list: readonly AppWindowRef[] = [];
  let current = MAIN_WINDOW;

  const notify = () => {
    for (const l of [...listeners]) l();
  };
  const changed = () => {
    list = [...live.values()].map((e) => e.ref);
    notify();
  };
  const setCurrent = (key: string) => {
    if (current === key) return;
    current = key;
    notify();
  };

  /** The window is gone (closed by the page, by main, or its kind removed): forgotten once.
      `later`: a read of the list found it closed; its root is unmounted and listeners hear of
      it in a microtask, never inside the read (which may be a React render). */
  const forget = (key: string, later = false) => {
    const e = live.get(key);
    if (!e) return;
    live.delete(key);
    onTop.delete(key);
    asking.delete(key);
    for (const off of e.offs) off();
    if (current === key) current = MAIN_WINDOW;
    const unmount = () => {
      try {
        e.unmount();
      } catch (error) {
        report(error);
      }
    };
    list = [...live.values()].map((x) => x.ref);
    if (later) {
      // found by a read, which may be a render: unmounting a root inside a render is an error
      queueMicrotask(() => {
        unmount();
        windowClosed(key);
        notify();
      });
      return;
    }
    unmount();
    windowClosed(key);
    notify();
  };

  /**
   * Forgets every window that has closed. `pagehide` is the prompt path, but a window main
   * destroys on its own (the close backstop, an unanswered X) runs no unload, so every read of
   * the open windows checks `closed` too.
   */
  const sweep = () => {
    for (const [key, e] of [...live]) if (e.ref.win.closed) forget(key, true);
  };
  /** The open window of `key`, once closed ones are forgotten. */
  const liveEntry = (key: string) => {
    sweep();
    return live.get(key);
  };

  const nextKey = (id: string) => {
    let n = counters.get(id) ?? 0;
    let key: string;
    do key = `${id}:${++n}`;
    while (live.has(key) || pending.has(key));
    counters.set(id, n);
    return key;
  };

  const closeWindow = async (key: string) => {
    await deps.bridge.close(key);
    forget(key);
  };

  const focusWindow = (key: string) => {
    if (key === MAIN_WINDOW) {
      deps.main.focus();
      return;
    }
    void deps.bridge.focus(key).catch(report);
  };

  const listen = (target: Window, ev: string, fn: () => void) => {
    target.addEventListener(ev, fn);
    return () => target.removeEventListener(ev, fn);
  };

  // biome-ignore lint/suspicious/noExplicitAny: a kind of any props type
  const opening = async (kind: WindowKind<any>, key: string, o: OpenWindowOptions<unknown>) => {
    const props = o.props ?? {};
    await deps.bridge.prepare({
      key,
      title: kind.title(props),
      size: kind.size.default,
      min: kind.size.min,
      remember: kind.remember,
      ...(o.place ? { place: o.place } : {}),
      ...(o.fullScreenOn !== undefined ? { fullScreenOn: o.fullScreenOn } : {}),
    });
    const win = deps.open(`${WINDOW_URL}#${key}`, key);
    if (!win) throw new Error(`window "${key}" did not open (main refused it)`);
    const unmount = await deps.mount(win, { key, kind, props }).catch((error: unknown) => {
      void deps.bridge.close(key).catch(() => {});
      throw error;
    });
    if (getWindowKind(kind.id) !== kind || win.closed) {
      try {
        unmount();
      } finally {
        void deps.bridge.close(key).catch(() => {});
      }
      throw new Error(`window "${key}": its kind was removed or the window closed while it opened`);
    }
    const ref: AppWindowRef = {
      key,
      kind: kind.id,
      win,
      focus: () => focusWindow(key),
      close: () => closeWindow(key),
    };
    live.set(key, {
      ref,
      unmount,
      offs: [
        listen(win, "focus", () => {
          if (live.get(key)?.ref === ref) setCurrent(key);
        }),
        // the page is hidden for good when the window goes (navigation is locked by main)
        listen(win, "pagehide", () => {
          if (live.get(key)?.ref === ref) forget(key);
        }),
      ],
    });
    // The window manager focuses a new window when it maps it, which can be before the listener
    // above was added (under load: during the mount); no later event says so, and the keys
    // pressed in it would act in the window that was current before.
    if (win.document.hasFocus()) setCurrent(key);
    changed();
    return ref;
  };

  onWindowKindRemoved((id) => {
    for (const e of [...live.values()])
      if (e.ref.kind === id) void closeWindow(e.ref.key).catch(report);
  });
  deps.main.addEventListener("focus", () => setCurrent(MAIN_WINDOW));

  const layer: WindowLayer = {
    async openWindow<P>(kindId: string, o: OpenWindowOptions<P> = {}) {
      const kind = getWindowKind(kindId);
      if (!kind) throw new Error(`openWindow: no window kind "${kindId}"`);
      if (o.props !== undefined && !isPlainData(o.props))
        throw new Error(`openWindow("${kindId}"): props must be plain data (JSON-like)`);
      // a given key is the kind's own (`<id>:…`), so no two kinds' keys ever meet
      if (!kind.single && o.key !== undefined && !o.key.startsWith(`${kind.id}:`))
        throw new Error(`openWindow("${kindId}"): a given key starts with "${kind.id}:"`);
      const key = kind.single ? kind.id : (o.key ?? nextKey(kind.id));
      if (!WINDOW_KEY.test(key) || key === MAIN_WINDOW)
        throw new Error(`openWindow("${kindId}"): "${key}" is not a window key`);
      const open = liveEntry(key);
      if (open) {
        open.ref.focus();
        return open.ref;
      }
      const already = pending.get(key);
      if (already) return already;
      const run = opening(kind, key, o as OpenWindowOptions<unknown>);
      pending.set(key, run);
      try {
        return await run;
      } finally {
        pending.delete(key);
      }
    },
    closeWindow,
    focusWindow,
    getWindow: (key) => liveEntry(key)?.ref,
    listWindows: () => {
      sweep();
      return list;
    },
    subscribeWindows(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    currentWindowKey: () => current,
    keepOnTop: (key) => liveEntry(key) !== undefined && onTop.has(key),
    setKeepOnTop(key, on) {
      const e = liveEntry(key);
      if (!e || !getWindowKind(e.ref.kind)?.keepOnTop || onTop.has(key) === on) return;
      if (on) onTop.add(key);
      else onTop.delete(key);
      notify();
      void deps.bridge.setKeepOnTop(key, on).catch(report);
    },
    async handleCloseRequest(key) {
      const e = liveEntry(key);
      if (!e) {
        // a window this page never opened (or has forgotten): nothing holds it
        await deps.bridge.close(key);
        return;
      }
      const ask = getWindowKind(e.ref.kind)?.onCloseRequest;
      if (!ask) {
        await closeWindow(key);
        return;
      }
      // an X while the kind still answers the last one is not passed on again
      if (asking.has(key)) return;
      asking.add(key);
      try {
        await ask(key);
      } catch (error) {
        // a kind that can't answer must not leave a window nobody can close
        report(error);
        await closeWindow(key);
      } finally {
        asking.delete(key);
      }
      // heard once answered: until then main's backstop stays on, so a kind that never settles
      // (and opens no question) can't leave a window nobody can close; a question holds the
      // close meanwhile (close-guard)
      if (live.has(key)) void deps.bridge.closeHeard(key).catch(report);
    },
    start() {
      return deps.bridge.onCloseRequested(
        (key) => void layer.handleCloseRequest(key).catch(report),
      );
    },
    blurWindows() {
      sweep();
      for (const e of live.values()) {
        try {
          (e.ref.win.document.activeElement as HTMLElement | null)?.blur?.();
        } catch (error) {
          report(error);
        }
      }
    },
  };
  return layer;
}

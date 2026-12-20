/**
 * Main's window host (main/window-host.ts, ADR 0016): which windows the page may open, how they
 * are dressed, and who decides what their close means. Fakes stand in for Electron's windows.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCloseHeld } from "../../src/main/close-hold.js";
import {
  CLOSE_ANSWER_MS,
  createWindowHost,
  type HostWindowLike,
  lockDownNewContents,
  MAIN_MIN,
  MAX_PREPARED,
  OPEN_WITHIN_MS,
  WINDOW_URL,
  type WindowHostDeps,
  type WindowSpec,
} from "../../src/main/window-host.js";

type Handler = (...a: unknown[]) => void;

function fakeContents(mainFrame: object = {}) {
  const on: Record<string, Handler[]> = {};
  return {
    mainFrame,
    opener: null as object | null,
    destroyed: false,
    isDestroyed() {
      return this.destroyed;
    },
    send: vi.fn(),
    focus: vi.fn(),
    on(ev: string, fn: Handler) {
      on[ev] = [...(on[ev] ?? []), fn];
    },
    emit(ev: string, ...a: unknown[]) {
      for (const h of on[ev] ?? []) h(...a);
    },
    openHandler: undefined as undefined | ((d: { url: string }) => { action: string }),
    setWindowOpenHandler(h: (d: { url: string }) => { action: string }) {
      this.openHandler = h;
    },
  };
}

function fakeWindow(contents = fakeContents()) {
  const on: Record<string, Handler[]> = {};
  const w = {
    webContents: contents,
    destroyed: false,
    visible: false,
    minimized: false,
    onTop: false,
    maximized: false,
    fullscreen: false,
    bounds: { x: 0, y: 0, width: 600, height: 400 },
    said: [] as string[],
    isDestroyed: () => w.destroyed,
    isVisible: () => w.visible,
    isMinimized: () => w.minimized,
    isMaximized: () => w.maximized,
    isFullScreen: () => w.fullscreen,
    getNormalBounds: () => ({ ...w.bounds }),
    restore: vi.fn(() => {
      w.minimized = false;
    }),
    maximize: vi.fn(() => {
      w.maximized = true;
    }),
    show: vi.fn(() => {
      w.visible = true;
      w.said.push("show");
    }),
    hide: vi.fn(() => {
      w.visible = false;
      w.said.push("hide");
    }),
    focus: vi.fn(),
    setAlwaysOnTop: vi.fn((on: boolean) => {
      w.onTop = on;
    }),
    min: [0, 0] as [number, number],
    getMinimumSize: () => w.min,
    setMinimumSize: vi.fn((width: number, height: number) => {
      w.min = [width, height];
    }),
    getSize: () => [w.bounds.width, w.bounds.height],
    setSize: vi.fn((width: number, height: number) => {
      w.bounds = { ...w.bounds, width, height };
    }),
    setBounds: vi.fn((b: { x: number; y: number; width: number; height: number }) => {
      w.bounds = { ...b };
    }),
    isAlwaysOnTop: () => w.onTop,
    on(ev: string, fn: Handler) {
      on[ev] = [...(on[ev] ?? []), fn];
    },
    emit(ev: string, ...a: unknown[]) {
      for (const h of on[ev] ?? []) h(...a);
    },
    /** The OS asks the window to close: true when the close was stopped. */
    tryClose() {
      const e = { preventDefault: vi.fn() };
      w.emit("close", e);
      const stopped = e.preventDefault.mock.calls.length > 0;
      if (!stopped) w.destroy();
      return stopped;
    },
    close: vi.fn(() => {
      w.tryClose();
    }),
    destroy: vi.fn(() => {
      if (w.destroyed) return;
      w.destroyed = true;
      contents.destroyed = true;
      w.emit("closed");
    }),
  };
  return w;
}

const SPEC: WindowSpec = {
  key: "settings",
  title: "Settings",
  size: { width: 720, height: 560 },
  min: { width: 480, height: 360 },
  remember: "none",
};

const urlOf = (key: string) => `${WINDOW_URL}#${key}`;

function setup(over: Partial<WindowHostDeps> = {}) {
  const mainFrame = {};
  const main = fakeWindow(fakeContents(mainFrame));
  main.visible = true;
  let quitting = false;
  const deps: WindowHostDeps = {
    main: () => main as unknown as HostWindowLike,
    partition: "persist:kinetic-ui",
    placement: () => "app",
    displays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
    primaryId: () => 1,
    savedPlace: () => undefined,
    savePlace: vi.fn(),
    quitting: () => quitting,
    ...over,
  };
  const host = createWindowHost(deps);
  /** The page opens `key` (already prepared) and main creates the window. */
  const open = (key: string, opener: object = mainFrame) => {
    const r = host.handleOpen(urlOf(key), key);
    if (r.action !== "allow") throw new Error(`denied ${key}`);
    const child = fakeWindow();
    child.webContents.opener = opener;
    host.adopt(key, child as unknown as HostWindowLike);
    return child;
  };
  return {
    host,
    main,
    mainFrame,
    deps,
    open,
    quit: () => {
      quitting = true;
    },
  };
}

afterEach(() => vi.useRealTimers());

describe("prepare: keys never opened are forgotten (#78)", () => {
  it("remembers at most MAX_PREPARED keys, the oldest forgotten first", () => {
    const { host, open } = setup();
    const n = process.env.KINETIC_FUZZ === "large" ? 200_000 : 5_000;
    for (let i = 0; i < n; i++) host.prepare({ ...SPEC, key: `k${i.toString(36)}` });
    const last = `k${(n - 1).toString(36)}`;
    const forgotten = `k${(n - 1 - MAX_PREPARED).toString(36)}`;
    expect(host.handleOpen(urlOf(forgotten), forgotten)).toEqual({ action: "deny" });
    expect(open(last)).toBeDefined();
  });

  it("a key past its time is dropped at the next prepare", () => {
    let t = 0;
    const { host } = setup({ now: () => t });
    host.prepare({ ...SPEC, key: "old" });
    t = OPEN_WITHIN_MS;
    host.prepare({ ...SPEC, key: "new" });
    t = 0; // even were the clock to go back, the old key is gone
    expect(host.handleOpen(urlOf("old"), "old")).toEqual({ action: "deny" });
  });
});

describe("handleOpen: only prepared windows, from the main window's page", () => {
  it("denies a key the page never prepared", () => {
    const { host } = setup();
    expect(host.handleOpen(urlOf("settings"), "settings")).toEqual({ action: "deny" });
  });

  it("denies any URL but the window page with the key", () => {
    const { host } = setup();
    host.prepare(SPEC);
    for (const url of [
      "kinetic-ui://app/index.html#settings",
      "kinetic-ui://app/window.html#other",
      "kinetic-ui://app/window.html?x=1#settings",
      "kinetic-ui://evil/window.html#settings",
      "https://example.com/window.html#settings",
      "kinetic-ui://app/window.html",
    ])
      expect(host.handleOpen(url, "settings"), url).toEqual({ action: "deny" });
    // the window's name must be its key too
    expect(host.handleOpen(urlOf("settings"), "other")).toEqual({ action: "deny" });
  });

  it("a window's minimum size follows Interface Size: its page keeps the same room (review I6)", () => {
    const { host, open } = setup();
    host.setZoom(2);
    host.prepare(SPEC);
    const r = host.handleOpen(urlOf("settings"), "settings");
    expect(r.action === "allow" && r.overrideBrowserWindowOptions).toMatchObject({
      minWidth: 960,
      minHeight: 720,
    });
    host.prepare({ ...SPEC, key: "panel:1" });
    const w = open("panel:1");
    // changed while open: the open ones follow
    host.setZoom(1.5);
    expect(w.min).toEqual([720, 540]);
  });

  it("a window smaller than its new minimum grows to it (no window manager must); none shrinks back", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    const w = open("settings");
    w.bounds = { ...w.bounds, width: 700, height: 600 };
    host.setZoom(1.5); // 720×540: too narrow, tall enough
    expect(w.bounds).toMatchObject({ width: 720, height: 600 });
    host.setZoom(1); // a window the user sized stays as it is
    expect(w.bounds).toMatchObject({ width: 720, height: 600 });
    expect(w.setSize).toHaveBeenCalledTimes(1);
  });

  it("the main window grows to the shell's scaled minimum (#78)", () => {
    const { host, main } = setup();
    main.bounds = { ...main.bounds, width: 400, height: 300 };
    host.setZoom(1); // what main does at start
    expect(main.min).toEqual([MAIN_MIN.width, MAIN_MIN.height]);
    expect(main.bounds).toMatchObject({ width: MAIN_MIN.width, height: MAIN_MIN.height });
    host.setZoom(2); // never past the work area (1920×1040)
    expect(main.min).toEqual([
      Math.min(2 * MAIN_MIN.width, 1920),
      Math.min(2 * MAIN_MIN.height, 1040),
    ]);
    expect(main.bounds.width).toBeGreaterThanOrEqual(main.min[0]);
  });

  it("allows a prepared key once: hidden until placed, no preload, our session and sandbox", () => {
    const { host } = setup();
    host.prepare(SPEC);
    const r = host.handleOpen(urlOf("settings"), "settings");
    expect(r.action).toBe("allow");
    if (r.action !== "allow") return;
    const o = r.overrideBrowserWindowOptions;
    expect(o.show).toBe(false);
    expect(o).toMatchObject({ width: 720, height: 560, minWidth: 480, minHeight: 360 });
    expect(o.title).toBe("Settings");
    expect(o.webPreferences).toMatchObject({
      partition: "persist:kinetic-ui",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
    });
    expect(o.webPreferences && "preload" in o.webPreferences).toBe(false);
    expect(o.webPreferences && "zoomFactor" in o.webPreferences).toBe(false);
    expect(o.webPreferences?.offscreen).toBeUndefined();
    expect(o.enableLargerThanScreen).toBeUndefined();
    // a second open of the same key (still opening) is denied
    expect(host.handleOpen(urlOf("settings"), "settings")).toEqual({ action: "deny" });
  });

  it("refuses to prepare a live or opening key, so a later open always needs its own prepare", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    expect(host.handleOpen(urlOf("settings"), "settings").action).toBe("allow");
    expect(() => host.prepare(SPEC)).toThrow(/opening/);
    host.prepare({ ...SPEC, key: "panel:1" });
    open("panel:1");
    expect(() => host.prepare({ ...SPEC, key: "panel:1" })).toThrow(/open/);
    expect(host.handleOpen(urlOf("panel:1"), "panel:1")).toEqual({ action: "deny" });
    expect(host.keys()).toEqual(["panel:1"]);
  });

  it("a prepare never opened, or an open no window came of, expires", () => {
    let t = 1000;
    const { host } = setup({ now: () => t });
    host.prepare(SPEC);
    t += OPEN_WITHIN_MS;
    expect(host.handleOpen(urlOf("settings"), "settings")).toEqual({ action: "deny" });
    // allowed, but no window came (did-create-window never fired): the key is free again later
    host.prepare(SPEC);
    expect(host.handleOpen(urlOf("settings"), "settings").action).toBe("allow");
    expect(() => host.prepare(SPEC)).toThrow(/opening/);
    t += OPEN_WITHIN_MS;
    host.prepare(SPEC);
    expect(host.handleOpen(urlOf("settings"), "settings").action).toBe("allow");
  });

  it("denies an open that names window features (they would set its webPreferences)", () => {
    const { host } = setup();
    host.prepare(SPEC);
    expect(host.handleOpen(urlOf("settings"), "settings", "zoomFactor=2")).toEqual({
      action: "deny",
    });
    expect(host.handleOpen(urlOf("settings"), "settings", "").action).toBe("allow");
  });

  it("opens off-screen under the test harness, as the main window does", () => {
    const { host } = setup({ test: { offscreen: true } });
    host.prepare(SPEC);
    const r = host.handleOpen(urlOf("settings"), "settings");
    expect(r.action === "allow" && r.overrideBrowserWindowOptions.webPreferences?.offscreen).toBe(
      true,
    );
  });

  it("may be sized past its screen under the test harness, as Windows and Linux allow", () => {
    const { host } = setup({ test: { largerThanScreen: true } });
    host.prepare(SPEC);
    const r = host.handleOpen(urlOf("settings"), "settings");
    expect(r.action === "allow" && r.overrideBrowserWindowOptions.enableLargerThanScreen).toBe(
      true,
    );
  });

  it("destroys a window a subframe opened (its opener is not the main frame), unseen", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    const child = open("settings", {});
    expect(child.destroy).toHaveBeenCalled();
    expect(child.show).not.toHaveBeenCalled();
    expect(host.keys()).toEqual([]);
  });

  it("an adopted window is listed, shown once placed, and opens nothing itself", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    expect(host.keys()).toEqual(["settings"]);
    expect(host.byKey("settings")).toBe(child);
    expect(child.show).toHaveBeenCalled();
    expect(child.webContents.openHandler?.({ url: urlOf("x") })).toEqual({ action: "deny" });
    // it loads its own page (the open's first navigation) and never navigates anywhere else
    const own = { preventDefault: vi.fn(), url: urlOf("settings") };
    child.webContents.emit("will-navigate", own, own.url);
    expect(own.preventDefault).not.toHaveBeenCalled();
    for (const url of ["kinetic-ui://app/index.html", urlOf("other"), "https://example.com/"]) {
      const nav = { preventDefault: vi.fn(), url };
      child.webContents.emit("will-navigate", nav, url);
      expect(nav.preventDefault, url).toHaveBeenCalled();
    }
    for (const ev of ["will-redirect", "will-attach-webview"]) {
      const e = { preventDefault: vi.fn(), url: urlOf("settings") };
      child.webContents.emit(ev, e, e.url);
      expect(e.preventDefault, ev).toHaveBeenCalled();
    }
  });

  it("the app's new webContents of the page's session are locked down; main's own and others' are not", () => {
    const created: ((e: unknown, c: unknown) => void)[] = [];
    const app = {
      on: (ev: string, fn: (e: unknown, c: unknown) => void) =>
        void (ev === "web-contents-created" && created.push(fn)),
    };
    const uiSession = {};
    const main = { session: uiSession };
    const lockDown = vi.fn();
    lockDownNewContents(app, main, { lockDown });
    expect(created).toHaveLength(1);
    const child = { session: uiSession };
    const other = { session: {} };
    for (const c of [child, other, main]) created[0]?.({}, c);
    expect(lockDown.mock.calls).toEqual([[child]]);
  });

  it("any new webContents of the page's session is locked down at creation, before adopt", () => {
    const { host } = setup();
    host.prepare(SPEC);
    expect(host.handleOpen(urlOf("settings"), "settings").action).toBe("allow");
    const wc = fakeContents();
    host.lockDown(wc as never);
    // it opens nothing (a grandchild made before adopt would be nobody's)
    expect(wc.openHandler?.({ url: urlOf("settings") })).toEqual({ action: "deny" });
    // it may load only the page of a window being opened
    const own = { preventDefault: vi.fn(), url: urlOf("settings") };
    wc.emit("will-navigate", own, own.url);
    expect(own.preventDefault).not.toHaveBeenCalled();
    for (const url of [urlOf("other"), "kinetic-ui://app/index.html"]) {
      const nav = { preventDefault: vi.fn(), url };
      wc.emit("will-navigate", nav, url);
      expect(nav.preventDefault, url).toHaveBeenCalled();
    }
    for (const ev of ["will-redirect", "will-attach-webview"]) {
      const e = { preventDefault: vi.fn() };
      wc.emit(ev, e);
      expect(e.preventDefault, ev).toHaveBeenCalled();
    }
  });

  it("keeps the title main gave it until the page names the window", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    const empty = { preventDefault: vi.fn() };
    child.emit("page-title-updated", empty, "");
    expect(empty.preventDefault).toHaveBeenCalled();
    const named = { preventDefault: vi.fn() };
    child.emit("page-title-updated", named, "Settings — Kinetic");
    expect(named.preventDefault).not.toHaveBeenCalled();
  });

  it("a window the test harness keeps hidden is never shown", () => {
    const { host, open } = setup({ test: { hidden: true } });
    host.prepare(SPEC);
    expect(open("settings").show).not.toHaveBeenCalled();
  });
});

describe("placing", () => {
  it("a remember:state window opens where main saved it; with system placement only its size", () => {
    const saved = { x: 100, y: 120, width: 700, height: 500, maximized: true };
    for (const placement of ["app", "system"] as const) {
      const { host, open } = setup({ placement: () => placement, savedPlace: () => saved });
      host.prepare({ ...SPEC, remember: "state" });
      const r = host.handleOpen(urlOf("settings"), "settings");
      if (r.action !== "allow") throw new Error("denied");
      const o = r.overrideBrowserWindowOptions;
      expect(o).toMatchObject({ width: 700, height: 500 });
      if (placement === "app") expect(o).toMatchObject({ x: 100, y: 120 });
      else expect("x" in o || "y" in o).toBe(false);
      // the place was taken by handleOpen; reopen through a fresh prepare for adopt
      host.prepare({ ...SPEC, key: "settings2", remember: "state" });
      const child = open("settings2");
      expect(child.maximize).toHaveBeenCalled();
    }
  });

  it("a remember:state window's moves are saved by main; remember:page ones are sent to the page", () => {
    vi.useFakeTimers();
    const { host, open, deps, main } = setup();
    host.prepare({ ...SPEC, remember: "state" });
    const s = open("settings");
    s.bounds = { x: 5, y: 6, width: 700, height: 500 };
    s.emit("resize");
    vi.advanceTimersByTime(300);
    expect(deps.savePlace).toHaveBeenCalledWith(
      "settings",
      expect.objectContaining({ width: 700, height: 500 }),
    );
    host.prepare({ ...SPEC, key: "panel:1", remember: "page" });
    const p = open("panel:1");
    p.emit("move");
    vi.advanceTimersByTime(300);
    expect(main.webContents.send).toHaveBeenCalledWith(
      "windows:placeChanged",
      "panel:1",
      expect.objectContaining({ width: 600, height: 400 }),
    );
  });
});

describe("a display removed (Task 7)", () => {
  const left = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const right = { id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 1000 } };

  it("a window left off every display moves onto a connected one; one still on a display stays", () => {
    let displays = [left, right];
    const { host, open, main } = setup({ displays: () => displays });
    host.prepare({ ...SPEC, remember: "state" });
    const s = open("settings");
    s.bounds = { x: 2100, y: 100, width: 700, height: 500 };
    main.bounds = { x: 100, y: 100, width: 1200, height: 800 };
    displays = [left];
    host.displaysChanged();
    expect(s.setBounds).toHaveBeenCalledTimes(1);
    const b = s.bounds;
    expect(b).toMatchObject({ width: 700, height: 500 });
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1920);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(main.setBounds).not.toHaveBeenCalled();
  });

  it("the main window is re-placed too; a sliver still on a display counts as off it", () => {
    let displays = [left, right];
    const { host, main } = setup({ displays: () => displays });
    // only 20 px of it on the left display: no title bar a user could grab
    main.bounds = { x: 1900, y: 100, width: 1000, height: 700 };
    displays = [left];
    host.displaysChanged();
    expect(main.setBounds).toHaveBeenCalledTimes(1);
    expect(main.bounds.x + main.bounds.width).toBeLessThanOrEqual(1920);
  });

  it("a full-screen or minimized window is left alone; it is brought back when it leaves that state (review-t7 minor 4)", () => {
    let displays = [left, right];
    const off = { x: 2100, y: 100, width: 700, height: 500 };
    const { host, open, main } = setup({ displays: () => displays });
    host.prepare(SPEC);
    const s = open("settings");
    s.bounds = { ...off };
    s.fullscreen = true;
    main.bounds = { ...off };
    main.minimized = true;
    displays = [left];
    host.displaysChanged();
    expect(s.setBounds).not.toHaveBeenCalled();
    expect(main.setBounds).not.toHaveBeenCalled();
    // Chromium puts back its own pre-full-screen rect: still on the display that is gone
    s.fullscreen = false;
    s.emit("leave-full-screen");
    expect(s.bounds.x + s.bounds.width).toBeLessThanOrEqual(1920);
    main.minimized = false;
    main.emit("restore");
    expect(main.bounds.x + main.bounds.width).toBeLessThanOrEqual(1920);
  });

  it("a maximized window un-maximized later, its normal place on a display that is gone, comes back", () => {
    let displays = [left, right];
    const { host, open } = setup({ displays: () => displays });
    host.prepare(SPEC);
    const s = open("settings");
    s.bounds = { x: 2100, y: 100, width: 700, height: 500 };
    s.maximized = true;
    displays = [left];
    host.displaysChanged();
    expect(s.setBounds).not.toHaveBeenCalled();
    s.maximized = false;
    s.emit("unmaximize");
    expect(s.setBounds).toHaveBeenCalledTimes(1);
    expect(s.bounds.x + s.bounds.width).toBeLessThanOrEqual(1920);
    // a window still reachable when it leaves a state stays where it is
    s.emit("unmaximize");
    expect(s.setBounds).toHaveBeenCalledTimes(1);
  });

  it("a window moved onto a smaller display gets that display's minimum (review-t7 minor 3)", () => {
    const laptop = { id: 1, workArea: { x: 0, y: 0, width: 1366, height: 740 } };
    const big = { id: 2, workArea: { x: 1366, y: 0, width: 2560, height: 1400 } };
    let displays = [laptop, big];
    const { host, open } = setup({
      displays: () => displays,
      displayOf: (r) => (r.x >= 1366 ? 2 : 1),
    });
    host.setZoom(2);
    host.prepare({ ...SPEC, min: { width: 560, height: 420 } });
    const s = open("settings");
    s.bounds = { x: 1500, y: 100, width: 1200, height: 900 };
    host.setZoom(2);
    expect(s.min).toEqual([1120, 840]);
    displays = [laptop];
    host.displaysChanged();
    expect(s.min).toEqual([1120, 740]);
    expect(s.bounds.height).toBeLessThanOrEqual(740);
  });

  it("a maximized window is left to the system, as is every window when the system places them", () => {
    let displays = [left, right];
    const off = { x: 2100, y: 100, width: 700, height: 500 };
    const a = setup({ displays: () => displays });
    a.main.bounds = { ...off };
    a.main.maximized = true;
    const b = setup({ displays: () => displays, placement: () => "system" });
    b.main.bounds = { ...off };
    displays = [left];
    a.host.displaysChanged();
    b.host.displaysChanged();
    expect(a.main.setBounds).not.toHaveBeenCalled();
    expect(b.main.setBounds).not.toHaveBeenCalled();
  });
});

describe("closing", () => {
  it("a child's close is stopped and the page is asked; the page's own close goes through", () => {
    const { host, open, main } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    expect(child.tryClose()).toBe(true);
    expect(main.webContents.send).toHaveBeenCalledWith("windows:closeRequested", "settings");
    expect(host.keys()).toEqual(["settings"]);
    host.close("settings");
    expect(child.destroyed).toBe(true);
    expect(host.keys()).toEqual([]);
  });

  it("a window main closes on its own is told to the page; one the page closed is not", () => {
    let t = 1000;
    const { host, open, main } = setup({ now: () => t });
    host.prepare(SPEC);
    host.prepare({ ...SPEC, key: "panel:1" });
    const own = open("settings");
    const backstop = open("panel:1");
    // the backstop: an X the page never heard closes it, and no unload reaches the page
    expect(backstop.tryClose()).toBe(true);
    t += CLOSE_ANSWER_MS;
    expect(backstop.tryClose()).toBe(false);
    expect(main.webContents.send).toHaveBeenCalledWith("windows:closed", "panel:1");
    host.close("settings");
    expect(own.destroyed).toBe(true);
    expect(main.webContents.send).not.toHaveBeenCalledWith("windows:closed", "settings");
  });

  it("while a question holds, every child's close is held and the page hears which", () => {
    const { host, open, main } = setup();
    host.prepare(SPEC);
    host.prepare({ ...SPEC, key: "panel:1" });
    const a = open("settings");
    const b = open("panel:1");
    setCloseHeld(main.webContents as never, true);
    try {
      expect(a.tryClose()).toBe(true);
      expect(b.tryClose()).toBe(true);
      expect(main.webContents.send).toHaveBeenCalledWith("window:closeBlocked", "settings");
      expect(main.webContents.send).toHaveBeenCalledWith("window:closeBlocked", "panel:1");
      expect(main.webContents.send).not.toHaveBeenCalledWith("windows:closeRequested", "settings");
    } finally {
      setCloseHeld(main.webContents as never, false);
    }
  });

  it("a close request the page never answers: a second X 2 s later closes the window", () => {
    let t = 1000;
    const { host, open, main } = setup({ now: () => t });
    host.prepare(SPEC);
    const child = open("settings");
    expect(child.tryClose()).toBe(true);
    // asked again sooner (a double click, a slow page): still the page's
    t += CLOSE_ANSWER_MS - 1;
    expect(child.tryClose()).toBe(true);
    expect(main.webContents.send).toHaveBeenCalledTimes(2);
    t += 1;
    expect(child.tryClose()).toBe(false);
    expect(child.destroyed).toBe(true);
    expect(host.keys()).toEqual([]);
  });

  it("a request the page heard stays the page's decision (a question it opened, say)", () => {
    let t = 1000;
    const { host, open } = setup({ now: () => t });
    host.prepare(SPEC);
    const child = open("settings");
    expect(child.tryClose()).toBe(true);
    host.closeHeard("settings");
    t += CLOSE_ANSWER_MS * 10;
    expect(child.tryClose()).toBe(true);
    // the next request is timed from itself: heard again, still held
    host.closeHeard("settings");
    t += CLOSE_ANSWER_MS * 10;
    expect(child.tryClose()).toBe(true);
    expect(child.destroyed).toBe(false);
  });

  it("the app's quit holds a child's close while a question holds (a quit then cancelled)", () => {
    const { host, open, main, quit } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    quit();
    setCloseHeld(main.webContents as never, true);
    try {
      expect(child.tryClose()).toBe(true);
      expect(child.destroyed).toBe(false);
    } finally {
      setCloseHeld(main.webContents as never, false);
    }
  });

  it("the app's quit closes children without asking the page", () => {
    const { host, open, main, quit } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    quit();
    expect(child.tryClose()).toBe(false);
    expect(main.webContents.send).not.toHaveBeenCalledWith("windows:closeRequested", "settings");
  });

  it("closeAll saves a moved window's place before it destroys the window", () => {
    vi.useFakeTimers();
    const { host, open, deps } = setup();
    host.prepare({ ...SPEC, remember: "state" });
    const child = open("settings");
    child.bounds = { x: 5, y: 6, width: 700, height: 500 };
    child.emit("resize");
    host.closeAll();
    expect(deps.savePlace).toHaveBeenCalledWith(
      "settings",
      expect.objectContaining({ width: 700, height: 500 }),
    );
    expect(child.destroyed).toBe(true);
  });

  it("closeAll destroys every child and forgets what was prepared", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    host.prepare({ ...SPEC, key: "panel:1" });
    const a = open("settings");
    const b = open("panel:1");
    host.prepare({ ...SPEC, key: "later" });
    host.closeAll();
    expect(a.destroyed && b.destroyed).toBe(true);
    expect(host.keys()).toEqual([]);
    expect(host.handleOpen(urlOf("later"), "later")).toEqual({ action: "deny" });
  });

  it("a new main page (a committed navigation) or its renderer going closes every child", () => {
    for (const ev of ["navigated", "gone"] as const) {
      const { host, open, main } = setup();
      host.prepare(SPEC);
      const child = open("settings");
      if (ev === "navigated")
        main.webContents.emit("did-navigate", {}, "kinetic-ui://app/index.html");
      else main.webContents.emit("render-process-gone", {}, { reason: "crashed" });
      expect(child.destroyed).toBe(true);
    }
  });

  it("a navigation of the main page that starts but never commits (main cancels it) closes nothing", () => {
    const { host, open, main } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    main.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    main.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    main.webContents.emit("did-start-loading");
    expect(child.destroyed).toBe(false);
    expect(host.keys()).toEqual(["settings"]);
  });
});

describe("focus and keep on top", () => {
  it("focus restores a minimised window and focuses it", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    child.minimized = true;
    host.focus("settings");
    expect(child.restore).toHaveBeenCalled();
    expect(child.focus).toHaveBeenCalled();
  });

  it("focus during the ending shows nothing until the app runs on", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    host.hideAll();
    host.focus("settings");
    expect(child.visible).toBe(false);
    host.showAll();
    expect(child.visible).toBe(true);
  });

  it("keep on top is per window and gone with it", () => {
    const { host, open } = setup();
    host.prepare(SPEC);
    const child = open("settings");
    host.setKeepOnTop("settings", true);
    expect(child.onTop).toBe(true);
    host.setKeepOnTop("settings", false);
    expect(child.onTop).toBe(false);
    host.setKeepOnTop("nope", true); // an unknown key does nothing
  });
});

describe("the ending", () => {
  it("hideAll saves and holds every window's place before hiding any; showAll shows them again", () => {
    const { host, open, main } = setup();
    const said: string[] = [];
    host.prepare({ ...SPEC, remember: "state" });
    const child = open("settings");
    child.said.length = 0;
    main.hide.mockImplementation(() => {
      main.visible = false;
      said.push("main hidden");
    });
    child.hide.mockImplementation(() => {
      child.visible = false;
      said.push("child hidden");
    });
    host.setMainPlace({
      saveNow: () => said.push("main saved"),
      hold: (on) => said.push(on ? "main held" : "main released"),
    });
    host.hideAll();
    expect(said.slice(0, 2)).toEqual(["main saved", "main held"]);
    expect(said.indexOf("main hidden")).toBeGreaterThan(1);
    expect(said).toContain("child hidden");
    host.showAll();
    expect(main.visible && child.visible).toBe(true);
  });

  it("a window opened while the ending hides everything waits to be shown with the rest", () => {
    const { host, open } = setup();
    host.hideAll();
    host.prepare(SPEC);
    const child = open("settings");
    expect(child.visible).toBe(false);
    host.showAll();
    expect(child.visible).toBe(true);
  });
});

describe("a window's minimum never passes its display (review m6)", () => {
  const laptop = { id: 1, workArea: { x: 0, y: 0, width: 1366, height: 740 } };
  const wide = { id: 2, workArea: { x: 1366, y: 0, width: 1920, height: 1040 } };

  it.each([
    ["maximized", "unmaximize"],
    ["minimized", "restore"],
    ["fullscreen", "leave-full-screen"],
  ] as const)("a window zoomed while %s grows only once it returns to normal", (state, event) => {
    const { host, main } = setup();
    main.bounds = { x: 500, y: 200, ...MAIN_MIN };
    main[state] = true;
    host.setZoom(2);
    expect(main.min).toEqual([1680, 960]);
    expect(main.bounds).toEqual({ x: 500, y: 200, ...MAIN_MIN });
    main[state] = false;
    main.emit(event);
    expect(main.bounds).toEqual({ x: 240, y: 80, width: 1680, height: 960 });
    main.emit(event);
    expect(main.setBounds).toHaveBeenCalledTimes(1);
  });

  it.each(["move", "moved"])("%s grows after a cross-display drag settles", (event) => {
    vi.useFakeTimers();
    const { host, main, open, deps } = setup({
      displays: () => [laptop, wide],
      displayOf: (r) => (r.x >= wide.workArea.x ? wide.id : laptop.id),
    });
    host.prepare({ ...SPEC, remember: "state", min: { width: 560, height: 420 } });
    const child = open("settings");
    main.bounds = child.bounds = { ...laptop.workArea };
    host.setZoom(2);
    for (const w of [main, child]) {
      w.setSize.mockImplementation((width, height) => {
        w.emit("move"); // a system echo before the new bounds are observable
        w.bounds = { ...w.bounds, width, height };
        w.emit("resize");
      });
      w.bounds = { ...w.bounds, x: wide.workArea.x };
      w.emit(event);
      expect(w.setSize).not.toHaveBeenCalled();
      expect(w.setBounds).not.toHaveBeenCalled();
    }
    expect(main.min).toEqual([1680, 960]);
    expect(child.min).toEqual([1120, 840]);
    vi.runAllTimers();
    expect(main.getSize()).toEqual([1680, 960]);
    expect(child.getSize()).toEqual([1366, 840]);
    expect(deps.savePlace).toHaveBeenLastCalledWith(
      "settings",
      expect.objectContaining({ x: wide.workArea.x, width: 1366, height: 840 }),
    );
    for (const w of [main, child]) expect(w.setSize).toHaveBeenCalledTimes(1);
  });

  it("a system move echoed before the new size takes effect cannot start a resize loop", () => {
    vi.useFakeTimers();
    const { host, main } = setup({
      displays: () => [laptop, wide],
      displayOf: (r) => (r.x >= wide.workArea.x ? wide.id : laptop.id),
    });
    main.bounds = { ...laptop.workArea };
    host.setZoom(2);
    main.bounds.x = wide.workArea.x;
    main.setSize.mockImplementation(() => main.emit("move"));
    main.emit("move");
    vi.advanceTimersByTime(2000);
    expect(main.setSize).toHaveBeenCalledTimes(1);
  });

  it("uses the final work area and leaves placement to the system when required", () => {
    vi.useFakeTimers();
    let display = laptop;
    const { main, host } = setup({ displays: () => [display], placement: () => "system" });
    main.bounds = { ...laptop.workArea };
    host.setZoom(2);
    display = wide;
    main.emit("move");
    display = laptop;
    main.emit("move");
    vi.runAllTimers();
    expect(main.setSize).not.toHaveBeenCalled();
    display = wide;
    host.displaysChanged();
    expect(main.getSize()).toEqual([1680, 960]);
    expect(main.setBounds).not.toHaveBeenCalled();
  });

  it.each(["move", "moved", "restore", "unmaximize", "leave-full-screen"])(
    "%s updates both windows on a smaller connected display without repeated resizes",
    (event) => {
      const { host, main, open } = setup({
        displays: () => [laptop, wide],
        displayOf: (r) => (r.x >= wide.workArea.x ? wide.id : laptop.id),
      });
      host.prepare({ ...SPEC, min: { width: 560, height: 420 } });
      const child = open("settings");
      const windows = [main, child];
      for (const w of windows) w.bounds = { ...wide.workArea };
      host.setZoom(2);
      expect(main.min).toEqual([1680, 960]);
      expect(child.min).toEqual([1120, 840]);
      for (const w of windows) {
        w.setMinimumSize.mockClear();
        w.setMinimumSize.mockImplementation((width, height) => {
          w.min = [width, height];
          w.emit("move"); // the system can synchronously echo a size adjustment
        });
        w.bounds = { ...laptop.workArea };
        w.emit(event);
        expect(w.setMinimumSize).toHaveBeenCalledTimes(1);
        w.emit("move");
        w.emit("moved");
        expect(w.setMinimumSize).toHaveBeenCalledTimes(1);
        expect(w.setSize).not.toHaveBeenCalled();
        expect(w.setBounds).not.toHaveBeenCalled();
      }
      expect(main.min).toEqual([1366, 740]);
      expect(child.min).toEqual([1120, 740]);
    },
  );

  it("a smaller work area changes the minimum without a move or a disconnect", () => {
    let workArea = wide.workArea;
    const { host, main, open } = setup({ displays: () => [{ ...wide, workArea }] });
    host.prepare({ ...SPEC, min: { width: 560, height: 420 } });
    const child = open("settings");
    main.bounds = child.bounds = { ...workArea };
    host.setZoom(2);
    workArea = { ...workArea, width: 1366, height: 740 };
    host.displaysChanged();
    host.displaysChanged();
    expect(main.min).toEqual([1366, 740]);
    expect(child.min).toEqual([1120, 740]);
    for (const w of [main, child]) {
      expect(w.setMinimumSize).toHaveBeenCalledTimes(2);
      expect(w.setBounds).not.toHaveBeenCalled();
    }
  });

  it("lowers the old minimum before placing the window on the remaining display", () => {
    let displays = [laptop, wide];
    const { host, main } = setup({
      displays: () => displays,
      displayOf: () => displays.at(-1)?.id,
    });
    main.bounds = { ...wide.workArea };
    host.setZoom(2);
    expect(main.min).toEqual([1680, 960]);
    main.setBounds.mockImplementation((b) => {
      expect(main.min).toEqual([1366, 740]);
      main.bounds = b;
      main.emit("move");
    });
    displays = [laptop];
    host.displaysChanged();
    expect(main.bounds).toEqual(laptop.workArea);
    expect(main.setBounds).toHaveBeenCalledTimes(1);
  });

  it("at 200% the scaled minimum and the grow stop at the work area of the window's display", () => {
    const { host, open, main } = setup({ displays: () => [laptop], displayOf: () => 1 });
    host.prepare({ ...SPEC, min: { width: 560, height: 420 } });
    const s = open("settings");
    s.bounds = { x: 0, y: 100, width: 760, height: 560 };
    main.bounds = { x: 20, y: 30, width: 900, height: 620 };
    host.setZoom(2);
    expect(main.min).toEqual([laptop.workArea.width, laptop.workArea.height]);
    expect(main.bounds).toEqual(laptop.workArea);
    expect(s.min).toEqual([1120, 740]);
    expect(s.bounds.width).toBe(1120);
    expect(s.bounds.height).toBe(740);
    // moved up, as far as it must, so its foot stays on screen
    expect(s.bounds.y).toBe(0);
  });

  it("a first open at 200% on a 768-high screen fits whole: size and minimum are the window's, not its page's", () => {
    const { host } = setup({ displays: () => [laptop], displayOf: () => 1 });
    host.setZoom(2);
    host.prepare({ ...SPEC, min: { width: 560, height: 420 } });
    const r = host.handleOpen(urlOf("settings"), "settings");
    if (r.action !== "allow") throw new Error("denied");
    const o = r.overrideBrowserWindowOptions;
    // a content-size minimum of the area's height would put the frame past it (Windows' title bar)
    expect(o.useContentSize).toBeUndefined();
    expect(o.width).toBeLessThanOrEqual(1366);
    expect(o.height).toBeLessThanOrEqual(740);
    expect(o.minHeight).toBeLessThanOrEqual(o.height);
  });

  it("a default size larger than the work area is clamped to it", () => {
    const { host } = setup({ displays: () => [laptop], displayOf: () => 1 });
    host.prepare({ ...SPEC, size: { width: 1600, height: 1000 } });
    const r = host.handleOpen(urlOf("settings"), "settings");
    if (r.action !== "allow") throw new Error("denied");
    const o = r.overrideBrowserWindowOptions;
    expect(o.useContentSize).toBeUndefined();
    expect(o).toMatchObject({ width: 1366, height: 740 });
  });

  it("a default size with room for the frame stays the page's size", () => {
    const { host } = setup({ displays: () => [laptop], displayOf: () => 1 });
    host.prepare(SPEC);
    const r = host.handleOpen(urlOf("settings"), "settings");
    if (r.action !== "allow") throw new Error("denied");
    expect(r.overrideBrowserWindowOptions).toMatchObject({
      width: 720,
      height: 560,
      useContentSize: true,
    });
  });

  it("a window opened at 200% asks for no minimum larger than its display", () => {
    const { host } = setup({ displays: () => [laptop], displayOf: () => 1 });
    host.setZoom(2);
    host.prepare({ ...SPEC, min: { width: 560, height: 420 } });
    const r = host.handleOpen(urlOf("settings"), "settings");
    if (r.action !== "allow") throw new Error("denied");
    expect(r.overrideBrowserWindowOptions).toMatchObject({ minWidth: 1120, minHeight: 740 });
  });
});

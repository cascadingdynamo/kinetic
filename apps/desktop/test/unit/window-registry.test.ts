/**
 * The window registry and the page's window layer (`ui/windows/`, ADR 0016): kinds register once
 * with a checked id and size; `openWindow` prepares a window with main, opens the window page and
 * mounts the kind into it; the layer knows which windows are open, which had the focus last, which
 * are kept on top, and what a close means. Main, `window.open` and the React mount are fakes here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UiText } from "../../src/shared/strings/index.js";
import type { WindowKind } from "../../src/ui/windows/registry.js";

type Registry = typeof import("../../src/ui/windows/registry.js");
type Open = typeof import("../../src/ui/windows/open.js");
let reg: Registry;
let layerMod: Open;

beforeEach(async () => {
  vi.resetModules();
  reg = await import("../../src/ui/windows/registry.js");
  layerMod = await import("../../src/ui/windows/open.js");
});
afterEach(() => {
  vi.restoreAllMocks();
});

const title = (s: string) => s as UiText<"title">;
const Nothing = () => null;

/** A kind with the smallest valid fields; `o` overrides any. */
// biome-ignore lint/suspicious/noExplicitAny: test kinds take any props
function kind(id: string, o: Partial<WindowKind<any>> = {}): WindowKind<any> {
  return {
    id,
    title: () => title(id),
    component: Nothing,
    chrome: "tool" as const,
    size: { default: { width: 400, height: 300 }, min: { width: 200, height: 200 } },
    remember: "none" as const,
    ...o,
  };
}

/** A window as the page sees it: events it can fire, a document with a focused element. */
class FakeWin {
  closed = false;
  readonly blurred: string[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();
  /** Whether the window has the system's focus now (`document.hasFocus()`). */
  focused = false;
  readonly document: {
    title: string;
    activeElement: { blur(): void } | null;
    hasFocus(): boolean;
  };
  constructor(readonly name: string) {
    this.document = {
      title: "",
      activeElement: { blur: () => this.blurred.push(name) },
      hasFocus: () => this.focused,
    };
  }
  addEventListener(ev: string, fn: () => void): void {
    const s = this.listeners.get(ev) ?? new Set<() => void>();
    this.listeners.set(ev, s);
    s.add(fn);
  }
  removeEventListener(ev: string, fn: () => void): void {
    this.listeners.get(ev)?.delete(fn);
  }
  fire(ev: string): void {
    for (const fn of [...(this.listeners.get(ev) ?? [])]) fn();
  }
}

/** Main's bridge, `window.open` and the mount, recorded. */
function setup(o: { deny?: boolean } = {}) {
  const calls: string[] = [];
  const children = new Map<string, FakeWin>();
  const closeRequested = new Set<(key: string) => void>();
  const closedByMain = new Set<(key: string) => void>();
  const bridge = {
    prepare: vi.fn(async (spec: { key: string }) => void calls.push(`prepare ${spec.key}`)),
    close: vi.fn(async (key: string) => {
      calls.push(`close ${key}`);
      const w = children.get(key);
      if (w) {
        w.closed = true;
        w.fire("pagehide");
      }
    }),
    focus: vi.fn(async (key: string) => void calls.push(`focus ${key}`)),
    closeHeard: vi.fn(async (key: string) => void calls.push(`heard ${key}`)),
    setKeepOnTop: vi.fn(async (key: string, on: boolean) => void calls.push(`top ${key} ${on}`)),
    onCloseRequested(cb: (key: string) => void) {
      closeRequested.add(cb);
      return () => closeRequested.delete(cb);
    },
    onClosed(cb: (key: string) => void) {
      closedByMain.add(cb);
      return () => closedByMain.delete(cb);
    },
  };
  const main = new FakeWin("main");
  const open = vi.fn((url: string, name: string) => {
    calls.push(`open ${url} ${name}`);
    if (o.deny) return null;
    const w = new FakeWin(name);
    children.set(name, w);
    return w as unknown as Window;
  });
  const unmounted: string[] = [];
  const mount = vi.fn(async (_win: Window, m: { key: string; props: unknown }) => {
    calls.push(`mount ${m.key}`);
    return () => void unmounted.push(m.key);
  });
  const layer = layerMod.createWindowLayer({
    bridge,
    main: main as unknown as Window,
    open,
    mount,
  });
  const requestClose = (key: string) => {
    for (const cb of closeRequested) cb(key);
  };
  /** Main says it closed `key` on its own (no pagehide reached the page). */
  const mainClosed = (key: string) => {
    for (const cb of closedByMain) cb(key);
  };
  return {
    layer,
    bridge,
    calls,
    children,
    main,
    open,
    mount,
    unmounted,
    requestClose,
    mainClosed,
  };
}

const keys = (l: ReturnType<typeof setup>["layer"]) => l.listWindows().map((w) => w.key);
/** Lets the layer's promise chains run. */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

describe("registerWindowKind", () => {
  it("throws when a kind id is registered twice", () => {
    reg.registerWindowKind(kind("acme.notes"));
    expect(() => reg.registerWindowKind(kind("acme.notes"))).toThrow(/already registered/);
  });

  it("an id without an owner prefix throws unless it is a built-in kind's", () => {
    expect(() => reg.registerWindowKind(kind("notes"))).toThrow(/<owner>\.<name>/);
    expect(() => reg.registerWindowKind(kind("Acme.notes"))).toThrow(/<owner>\.<name>/);
    expect(() => reg.registerWindowKind(kind("acme.no tes"))).toThrow(/<owner>\.<name>/);
    for (const id of ["settings", "panel", "clean-preview", "acme.notes", "acme.big-notes.v2"])
      expect(() => reg.registerWindowKind(kind(id))).not.toThrow();
  });

  it("an id too long for its windows' keys throws (58 at most, so `<id>:NNNNN` fits in 64)", () => {
    const id = (n: number) => `acme.${"n".repeat(n - 5)}`;
    expect(id(58)).toHaveLength(58);
    expect(() => reg.registerWindowKind(kind(id(58)))).not.toThrow();
    expect(() => reg.registerWindowKind(kind(id(59)))).toThrow(/58/);
  });

  it("a size main would refuse throws (200 to 10000, the minimum within the default)", () => {
    const sized = (w: number, h: number, mw = 200, mh = 200) =>
      kind("acme.sized", {
        size: { default: { width: w, height: h }, min: { width: mw, height: mh } },
      });
    expect(() => reg.registerWindowKind(sized(199, 300))).toThrow(/size/);
    expect(() => reg.registerWindowKind(sized(400, 10001))).toThrow(/size/);
    expect(() => reg.registerWindowKind(sized(400, 300, 500, 200))).toThrow(/size/);
    expect(() => reg.registerWindowKind(sized(400, 300.5))).toThrow(/size/);
  });

  it("its removal removes it; an old removal never removes a newer registration", () => {
    const off = reg.registerWindowKind(kind("acme.notes"));
    expect(reg.getWindowKind("acme.notes")).toBeDefined();
    off();
    expect(reg.getWindowKind("acme.notes")).toBeUndefined();
    reg.registerWindowKind(kind("acme.notes"));
    off();
    expect(reg.getWindowKind("acme.notes")).toBeDefined();
  });
});

describe("openWindow", () => {
  it("prepares the window with main, opens the window page by key, then mounts the kind", async () => {
    const s = setup();
    reg.registerWindowKind(
      kind("acme.notes", {
        title: (p: { name?: string }) => title(`Notes ${p.name ?? ""}`),
        remember: "state",
      }),
    );
    const ref = await s.layer.openWindow("acme.notes", {
      props: { name: "a" },
      place: { width: 500, height: 400 },
    });
    expect(ref.key).toBe("acme.notes:1");
    expect(ref.kind).toBe("acme.notes");
    expect(s.calls).toEqual([
      "prepare acme.notes:1",
      "open kinetic-ui://app/window.html#acme.notes:1 acme.notes:1",
      "mount acme.notes:1",
    ]);
    expect(s.bridge.prepare).toHaveBeenCalledWith({
      key: "acme.notes:1",
      title: "Notes a",
      size: { width: 400, height: 300 },
      min: { width: 200, height: 200 },
      remember: "state",
      place: { width: 500, height: 400 },
    });
    expect(s.mount.mock.calls[0]?.[1]).toMatchObject({ key: "acme.notes:1", props: { name: "a" } });
    expect(keys(s.layer)).toEqual(["acme.notes:1"]);
    expect(s.layer.getWindow("acme.notes:1")?.win).toBe(s.children.get("acme.notes:1"));
  });

  it("a kind that is not single gets a new key each time; a given key is used as is", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    await s.layer.openWindow("acme.notes");
    await s.layer.openWindow("acme.notes");
    await s.layer.openWindow("acme.notes", { key: "acme.notes:chosen" });
    expect(keys(s.layer)).toEqual(["acme.notes:1", "acme.notes:2", "acme.notes:chosen"]);
  });

  it("a given key must be the kind's own (`<id>:…`): kinds' keys never collide (R3)", async () => {
    const s = setup();
    reg.registerWindowKind(kind("settings", { single: true }));
    reg.registerWindowKind(kind("panel"));
    await expect(s.layer.openWindow("panel", { key: "settings" })).rejects.toThrow(/panel:/);
    await expect(s.layer.openWindow("panel", { key: "panelx:1" })).rejects.toThrow(/panel:/);
    expect(s.bridge.prepare).not.toHaveBeenCalled();
    await s.layer.openWindow("panel", { key: "panel:checks" });
    const settings = await s.layer.openWindow("settings");
    expect(settings.kind).toBe("settings");
    expect(keys(s.layer)).toEqual(["panel:checks", "settings"]);
  });

  it("a single kind opens once, keyed by its id: opening it again focuses it", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.tool", { single: true }));
    const [a, b] = await Promise.all([
      s.layer.openWindow("acme.tool"),
      s.layer.openWindow("acme.tool"),
    ]);
    const c = await s.layer.openWindow("acme.tool");
    expect(s.open).toHaveBeenCalledTimes(1);
    expect(a.key).toBe("acme.tool");
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(s.bridge.focus).toHaveBeenCalledWith("acme.tool");
    expect(keys(s.layer)).toEqual(["acme.tool"]);
  });

  it("refuses an unknown kind, a bad key, props that are not plain data, and a denied open", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    await expect(s.layer.openWindow("acme.none")).rejects.toThrow(/no window kind "acme.none"/);
    await expect(s.layer.openWindow("acme.notes", { key: "main" })).rejects.toThrow(/key/);
    await expect(s.layer.openWindow("acme.notes", { key: "Bad Key" })).rejects.toThrow(/key/);
    for (const props of [{ f: () => 1 }, { d: new Date() }, { n: Number.NaN }, { u: undefined }])
      await expect(s.layer.openWindow("acme.notes", { props })).rejects.toThrow(/plain data/);
    expect(s.bridge.prepare).not.toHaveBeenCalled();
    const denied = setup({ deny: true });
    await expect(denied.layer.openWindow("acme.notes")).rejects.toThrow(/did not open/);
    expect(keys(denied.layer)).toEqual([]);
    expect(denied.mount).not.toHaveBeenCalled();
  });

  it("a kind removed while its window was opening closes that window", async () => {
    const s = setup();
    const off = reg.registerWindowKind(kind("acme.notes"));
    s.mount.mockImplementationOnce(async (_w, m) => {
      off();
      return () => void s.unmounted.push(m.key);
    });
    await expect(s.layer.openWindow("acme.notes")).rejects.toThrow(/removed/);
    expect(keys(s.layer)).toEqual([]);
    expect(s.bridge.close).toHaveBeenCalledWith("acme.notes:1");
  });
});

describe("closing", () => {
  it("closeWindow closes it with main, unmounts it and drops it from the list", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    const ref = await s.layer.openWindow("acme.notes");
    const seen = vi.fn();
    s.layer.subscribeWindows(seen);
    await ref.close();
    expect(s.bridge.close).toHaveBeenCalledWith("acme.notes:1");
    expect(s.unmounted).toEqual(["acme.notes:1"]);
    expect(keys(s.layer)).toEqual([]);
    expect(s.layer.getWindow("acme.notes:1")).toBeUndefined();
    expect(seen).toHaveBeenCalled();
  });

  it("a window gone on its own (its page hidden for good) is dropped and unmounted once", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    await s.layer.openWindow("acme.notes");
    const w = s.children.get("acme.notes:1") as FakeWin;
    w.closed = true;
    w.fire("pagehide");
    w.fire("pagehide");
    expect(keys(s.layer)).toEqual([]);
    expect(s.unmounted).toEqual(["acme.notes:1"]);
  });

  it("a window main closed with no pagehide is gone wherever the layer looks (R1)", async () => {
    const s = setup();
    reg.registerWindowKind(kind("settings", { single: true }));
    reg.registerWindowKind(kind("acme.notes"));
    const heard = vi.fn();
    s.layer.subscribeWindows(heard);
    await s.layer.openWindow("settings");
    await s.layer.openWindow("acme.notes");
    // main destroyed both (the backstop, an unanswered X): no unload ran, so no pagehide
    (s.children.get("settings") as FakeWin).closed = true;
    (s.children.get("acme.notes:1") as FakeWin).closed = true;
    expect(s.layer.getWindow("acme.notes:1")).toBeUndefined();
    expect(keys(s.layer)).toEqual([]);
    // a read may come from a render: the roots go after it, not inside it (review T5)
    expect(s.unmounted).toEqual([]);
    await settle();
    expect(s.unmounted).toEqual(["settings", "acme.notes:1"]);
    expect(heard).toHaveBeenCalled();
    // a single kind opens again: a new window, not the dead one focused
    const again = await s.layer.openWindow("settings");
    expect(again.win).toBe(s.children.get("settings"));
    expect(again.win.closed).toBe(false);
    expect(s.open).toHaveBeenCalledTimes(3);
    expect(keys(s.layer)).toEqual(["settings"]);
    // a late pagehide of the dead one changes nothing
    expect(s.unmounted).toEqual(["settings", "acme.notes:1"]);
  });

  it("main says it closed a window: the page forgets it at once, before its `closed` reads true", async () => {
    const s = setup();
    reg.registerWindowKind(kind("settings", { single: true }));
    const heard = vi.fn();
    s.layer.subscribeWindows(heard);
    const off = s.layer.start();
    const first = await s.layer.openWindow("settings");
    // main destroyed it (the backstop, an unanswered X); Chromium sets `closed` later
    s.mainClosed("settings");
    expect(first.win.closed).toBe(false);
    expect(keys(s.layer)).toEqual([]);
    expect(s.unmounted).toEqual(["settings"]);
    expect(heard).toHaveBeenCalled();
    // its single kind opens a new window, not the dead one focused (nothing would open)
    const again = await s.layer.openWindow("settings");
    expect(again).not.toBe(first);
    expect(s.open).toHaveBeenCalledTimes(2);
    expect(s.bridge.focus).not.toHaveBeenCalled();
    expect(keys(s.layer)).toEqual(["settings"]);
    // a note for a key the page doesn't hold, or after the stop, changes nothing
    s.mainClosed("acme.stray:1");
    off();
    s.mainClosed("settings");
    expect(keys(s.layer)).toEqual(["settings"]);
    expect(s.unmounted).toEqual(["settings"]);
  });

  it("a close request for a window main already closed asks nothing; blur skips it (R1)", async () => {
    const s = setup();
    const asked = vi.fn();
    reg.registerWindowKind(kind("acme.asks", { onCloseRequest: asked }));
    s.layer.start();
    await s.layer.openWindow("acme.asks");
    const w = s.children.get("acme.asks:1") as FakeWin;
    w.closed = true;
    s.layer.blurWindows();
    expect(w.blurred).toEqual([]);
    s.requestClose("acme.asks:1");
    await settle();
    expect(asked).not.toHaveBeenCalled();
    expect(s.unmounted).toEqual(["acme.asks:1"]);
  });

  it("main hears the close request only once the kind's answer has settled (I2a)", async () => {
    const s = setup();
    let answer = () => {};
    const asked = vi.fn(
      () =>
        new Promise<void>((r) => {
          answer = r;
        }),
    );
    reg.registerWindowKind(kind("acme.asks", { onCloseRequest: asked }));
    s.layer.start();
    await s.layer.openWindow("acme.asks");
    s.requestClose("acme.asks:1");
    await settle();
    // still answering (a kind that never settles leaves main's backstop on)
    expect(s.bridge.closeHeard).not.toHaveBeenCalled();
    // a second X while it answers is not passed to the kind again
    s.requestClose("acme.asks:1");
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    answer();
    await settle();
    expect(s.bridge.closeHeard).toHaveBeenCalledWith("acme.asks:1");
    s.requestClose("acme.asks:1");
    await settle();
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("the user's close runs the kind's onCloseRequest, or closes it when the kind has none", async () => {
    const s = setup();
    const asked: string[] = [];
    reg.registerWindowKind(kind("acme.asks", { onCloseRequest: (k) => void asked.push(k) }));
    reg.registerWindowKind(kind("acme.plain"));
    const off = s.layer.start();
    await s.layer.openWindow("acme.asks");
    await s.layer.openWindow("acme.plain");
    s.requestClose("acme.asks:1");
    s.requestClose("acme.plain:1");
    await settle();
    expect(asked).toEqual(["acme.asks:1"]);
    expect(keys(s.layer)).toEqual(["acme.asks:1"]);
    // the page tells main it heard the request: what it means is the page's from now on
    expect(s.bridge.closeHeard).toHaveBeenCalledWith("acme.asks:1");
    // a window the page doesn't know (left from before) is just closed
    s.requestClose("acme.stray:1");
    await settle();
    expect(s.bridge.close).toHaveBeenCalledWith("acme.stray:1");
    off();
    s.requestClose("acme.asks:1");
    await settle();
    expect(asked).toEqual(["acme.asks:1"]);
  });

  it("a kind whose onCloseRequest throws or rejects has its window closed, not left stuck", async () => {
    const s = setup();
    reg.registerWindowKind(
      kind("acme.throws", {
        onCloseRequest: () => {
          throw new Error("broken");
        },
      }),
    );
    reg.registerWindowKind(
      kind("acme.rejects", { onCloseRequest: async () => Promise.reject(new Error("no")) }),
    );
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (e: unknown) => reported.push(e));
    try {
      s.layer.start();
      await s.layer.openWindow("acme.throws");
      await s.layer.openWindow("acme.rejects");
      s.requestClose("acme.throws:1");
      s.requestClose("acme.rejects:1");
      await settle();
      expect(keys(s.layer)).toEqual([]);
      expect(reported).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("removing a kind closes its open windows without asking it", async () => {
    const s = setup();
    const asked = vi.fn();
    const off = reg.registerWindowKind(kind("acme.asks", { onCloseRequest: asked }));
    reg.registerWindowKind(kind("acme.other"));
    await s.layer.openWindow("acme.asks");
    await s.layer.openWindow("acme.asks");
    await s.layer.openWindow("acme.other");
    off();
    await settle();
    expect(asked).not.toHaveBeenCalled();
    expect(keys(s.layer)).toEqual(["acme.other:1"]);
    expect(s.bridge.close.mock.calls.map((c) => c[0])).toEqual(["acme.asks:1", "acme.asks:2"]);
  });
});

describe("the current window", () => {
  it("is main at first, then whichever app window had the focus last", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    expect(s.layer.currentWindowKey()).toBe(layerMod.MAIN_WINDOW);
    await s.layer.openWindow("acme.notes");
    await s.layer.openWindow("acme.notes");
    s.children.get("acme.notes:2")?.fire("focus");
    expect(s.layer.currentWindowKey()).toBe("acme.notes:2");
    s.children.get("acme.notes:1")?.fire("focus");
    expect(s.layer.currentWindowKey()).toBe("acme.notes:1");
    s.main.fire("focus");
    expect(s.layer.currentWindowKey()).toBe("main");
  });

  it("is a new window that got the focus while it opened, before any focus event was heard", async () => {
    // the window manager focuses a new window when it maps it: under load that can be before
    // the page listens for "focus", and no later event says so (the app-windows flake)
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    s.mount.mockImplementationOnce(async (win: Window) => {
      (win as unknown as FakeWin).focused = true;
      (win as unknown as FakeWin).fire("focus");
      return () => {};
    });
    await s.layer.openWindow("acme.notes");
    expect(s.layer.currentWindowKey()).toBe("acme.notes:1");
  });

  it("goes back to main when the current window closes", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    const ref = await s.layer.openWindow("acme.notes");
    s.children.get("acme.notes:1")?.fire("focus");
    await ref.close();
    expect(s.layer.currentWindowKey()).toBe("main");
    // a late focus event from the closed window changes nothing
    s.children.get("acme.notes:1")?.fire("focus");
    expect(s.layer.currentWindowKey()).toBe("main");
  });
});

describe("keep on top", () => {
  it("tells main by key, and a new window of the same key starts without it", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.pin", { keepOnTop: true }));
    const ref = await s.layer.openWindow("acme.pin", { key: "acme.pin:x" });
    expect(s.layer.keepOnTop("acme.pin:x")).toBe(false);
    s.layer.setKeepOnTop("acme.pin:x", true);
    expect(s.bridge.setKeepOnTop).toHaveBeenCalledWith("acme.pin:x", true);
    expect(s.layer.keepOnTop("acme.pin:x")).toBe(true);
    await ref.close();
    expect(s.layer.keepOnTop("acme.pin:x")).toBe(false);
    await s.layer.openWindow("acme.pin", { key: "acme.pin:x" });
    expect(s.layer.keepOnTop("acme.pin:x")).toBe(false);
  });

  it("does nothing for a kind that doesn't offer it, or a window that isn't open", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    await s.layer.openWindow("acme.notes");
    s.layer.setKeepOnTop("acme.notes:1", true);
    s.layer.setKeepOnTop("acme.none:1", true);
    expect(s.bridge.setKeepOnTop).not.toHaveBeenCalled();
    expect(s.layer.keepOnTop("acme.notes:1")).toBe(false);
  });
});

describe("the ending's pending input", () => {
  it("blurWindows blurs the focused element of every open extra window", async () => {
    const s = setup();
    reg.registerWindowKind(kind("acme.notes"));
    await s.layer.openWindow("acme.notes");
    await s.layer.openWindow("acme.notes");
    s.layer.blurWindows();
    expect(s.children.get("acme.notes:1")?.blurred).toEqual(["acme.notes:1"]);
    expect(s.children.get("acme.notes:2")?.blurred).toEqual(["acme.notes:2"]);
    expect(s.main.blurred).toEqual([]);
  });
});

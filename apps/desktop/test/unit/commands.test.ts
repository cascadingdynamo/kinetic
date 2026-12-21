import { afterEach, describe, expect, it, vi } from "vitest";
import { FACT_PROFILES } from "../../src/shared/machine-facts.js";
import { LENDS_SHORTCUTS } from "../../src/ui/commands/lends-shortcuts.js";
import {
  availableCommands,
  getCommands,
  getCommandsVersion,
  installKeyHandler,
  isAvailable,
  isShown,
  matchShortcut,
  menuCommands,
  RESERVED_SHORTCUTS,
  registerCommand,
  runBy,
  runCommand,
  runVia,
  searchCommands,
  setCommandErrorReporter,
  unavailableReason,
} from "../../src/ui/commands/registry.js";
import { noteFocus } from "../../src/ui/look/kit/focus-modality.js";
import { screenChanged, setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { useStore } from "../../src/ui/store.js";

const undo: (() => void)[] = [];
function reg(c: Parameters<typeof registerCommand>[0]) {
  const off = registerCommand(c);
  undo.push(off);
  return off;
}
afterEach(() => {
  for (const off of undo.splice(0)) off();
});

const cmd = (id: string, extra: object = {}) => ({
  id,
  title: id,
  category: "File" as const,
  run: () => {},
  ...extra,
});

function key(k: string, mods: Partial<KeyboardEvent> = {}, target: unknown = {}): KeyboardEvent {
  return {
    key: k,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    target,
    preventDefault: vi.fn(),
    ...mods,
  } as unknown as KeyboardEvent;
}

describe("command registry", () => {
  it("duplicate id throws", () => {
    reg(cmd("a.one"));
    expect(() => registerCommand(cmd("a.one"))).toThrow(/a\.one/);
  });

  it("duplicate shortcut throws", () => {
    reg(cmd("a.one", { shortcut: "Ctrl+K" }));
    expect(() => registerCommand(cmd("a.two", { shortcut: "ctrl+k" }))).toThrow(
      /already bound to "a\.one"/,
    );
  });

  it("reserved shortcut throws", () => {
    // Undo and Redo keep their keys for app.undo and app.redo only (plan Task 10)
    expect(RESERVED_SHORTCUTS).toEqual(["Ctrl+Z", "Ctrl+Shift+Z", "Ctrl+Y", "S", "Delete"]);
    for (const s of RESERVED_SHORTCUTS) {
      expect(() => registerCommand(cmd(`r.${s}`, { shortcut: s }))).toThrow(/reserved/);
      expect(() => registerCommand(cmd(`r.alt.${s}`, { altShortcuts: [s] }))).toThrow(/reserved/);
    }
    expect(() => registerCommand(cmd("r.shift", { shortcut: "Shift+Ctrl+Z" }))).toThrow(/reserved/);
  });

  it("app.undo and app.redo may take their keys; Ctrl+Y is a second Redo", () => {
    reg(cmd("app.undo", { shortcut: "Ctrl+Z" }));
    reg(cmd("app.redo", { shortcut: "Ctrl+Shift+Z", altShortcuts: ["Ctrl+Y"] }));
    expect(matchShortcut(key("z", { ctrlKey: true }))?.id).toBe("app.undo");
    expect(matchShortcut(key("Z", { ctrlKey: true, shiftKey: true }))?.id).toBe("app.redo");
    expect(matchShortcut(key("y", { ctrlKey: true }))?.id).toBe("app.redo");
    expect(() => registerCommand(cmd("app.undo2", { shortcut: "Ctrl+Y" }))).toThrow(/reserved/);
    expect(() => registerCommand(cmd("app.redo", { shortcut: "Ctrl+Z" }))).toThrow();
  });

  it("an alternative shortcut is freed with its command, and can't take a bound key", () => {
    reg(cmd("a.one", { shortcut: "G" }));
    expect(() => registerCommand(cmd("a.two", { altShortcuts: ["g"] }))).toThrow(/already bound/);
    const off = registerCommand(cmd("a.three", { altShortcuts: ["H"] }));
    expect(matchShortcut(key("h"))?.id).toBe("a.three");
    off();
    expect(matchShortcut(key("h"))).toBeUndefined();
  });

  it("unregister frees the id and the shortcut", () => {
    const off = registerCommand(cmd("a.one", { shortcut: "G" }));
    off();
    expect(getCommands().find((c) => c.id === "a.one")).toBeUndefined();
    reg(cmd("a.one", { shortcut: "G" }));
  });

  it("matchShortcut maps Shift+ArrowLeft", () => {
    const c = reg(cmd("seek.back", { shortcut: "Shift+ArrowLeft" })) && getCommands().at(-1);
    expect(matchShortcut(key("ArrowLeft", { shiftKey: true }))).toBe(c);
    expect(matchShortcut(key("ArrowLeft"))).toBeUndefined();
  });

  it("matchShortcut handles letters, Space and symbols", () => {
    reg(cmd("k", { shortcut: "Ctrl+K" }));
    reg(cmd("sp", { shortcut: "Space" }));
    reg(cmd("q", { shortcut: "?" }));
    reg(cmd("sl", { shortcut: "Shift+L" }));
    reg(cmd("l", { shortcut: "L" }));
    expect(matchShortcut(key("k", { ctrlKey: true }))?.id).toBe("k");
    expect(matchShortcut(key(" "))?.id).toBe("sp");
    expect(matchShortcut(key("?", { shiftKey: true }))?.id).toBe("q");
    expect(matchShortcut(key("L", { shiftKey: true }))?.id).toBe("sl");
    expect(matchShortcut(key("l"))?.id).toBe("l");
  });

  it("a symbol typed with AltGr is just that symbol, as one typed with Shift", () => {
    // [ on a German or French keyboard is AltGr+8 or AltGr+5; Windows reports AltGr as Ctrl+Alt
    reg(cmd("br", { shortcut: "[" }));
    reg(cmd("cak", { shortcut: "Ctrl+Alt+K" }));
    const altGr = (m: string) => m === "AltGraph";
    const mods = { ctrlKey: true, altKey: true, getModifierState: altGr };
    expect(matchShortcut(key("[", mods))?.id).toBe("br");
    // a letter keeps Ctrl+Alt, and a symbol with Ctrl+Alt but no AltGr keeps them too
    expect(matchShortcut(key("k", mods))?.id).toBe("cak");
    expect(matchShortcut(key("[", { ctrlKey: true, altKey: true }))).toBeUndefined();
  });

  it("typing in an input does not trigger Space", () => {
    const run = vi.fn();
    reg(cmd("sp", { shortcut: "Space", run }));
    let handler: (e: KeyboardEvent) => void = () => {};
    const target = {
      addEventListener: (_: string, h: (e: KeyboardEvent) => void) => {
        handler = h;
      },
      removeEventListener: vi.fn(),
    } as unknown as Window;
    const off = installKeyHandler(target, "main");
    handler(key(" ", {}, { tagName: "INPUT" }));
    handler(key(" ", {}, { tagName: "TEXTAREA" }));
    handler(key(" ", {}, { tagName: "DIV", isContentEditable: true }));
    expect(run).not.toHaveBeenCalled();
    handler(key(" ", {}, { tagName: "DIV" }));
    expect(run).toHaveBeenCalledTimes(1);
    off();
  });

  it("key auto-repeat runs only commands that allow it (hold-to-scrub)", () => {
    const step = vi.fn();
    const play = vi.fn();
    reg(cmd("step", { shortcut: "ArrowRight", repeat: true, run: step }));
    reg(cmd("play", { shortcut: "Space", run: play }));
    let handler: (e: KeyboardEvent) => void = () => {};
    const off = installKeyHandler(
      {
        addEventListener: (_: string, h: (e: KeyboardEvent) => void) => {
          handler = h;
        },
        removeEventListener: () => {},
      } as unknown as Window,
      "main",
    );
    handler(key("ArrowRight"));
    handler(key("ArrowRight", { repeat: true }));
    handler(key("ArrowRight", { repeat: true }));
    handler(key(" "));
    handler(key(" ", { repeat: true }));
    expect(step).toHaveBeenCalledTimes(3);
    expect(play).toHaveBeenCalledTimes(1);
    off();
  });

  /** Installs the handler on a fake window; returns the handler. */
  function handlerFor(): [(e: KeyboardEvent) => void, () => void] {
    let handler: (e: KeyboardEvent) => void = () => {};
    const off = installKeyHandler(
      {
        addEventListener: (_: string, h: (e: KeyboardEvent) => void) => {
          handler = h;
        },
        removeEventListener: () => {},
      } as unknown as Window,
      "main",
    );
    return [(e) => handler(e), off];
  }
  const el = (tagName: string, attrs: Record<string, string> = {}, extra: object = {}) => ({
    tagName,
    type: attrs.type ?? "",
    getAttribute: (n: string) => attrs[n] ?? null,
    ...extra,
  });

  it("Space and Enter go to a keyboard-focused control that uses them, not the shortcut", () => {
    const play = vi.fn();
    const stop = vi.fn();
    reg(cmd("play", { shortcut: "Space", run: play }));
    reg(cmd("stop", { shortcut: "Enter", run: stop }));
    const [handle, off] = handlerFor();
    const controls = [
      el("BUTTON"),
      el("A"),
      el("SELECT"),
      el("SUMMARY"),
      el("INPUT", { type: "checkbox" }),
      el("INPUT", { type: "radio" }),
      ...[
        "button",
        "menuitem",
        "menuitemcheckbox",
        "option",
        "switch",
        "checkbox",
        "tab",
        "combobox",
      ].map((role) => el("DIV", { role })),
    ];
    for (const c of controls) {
      noteFocus(c, "keyboard");
      const e = key(" ", {}, c);
      handle(e);
      handle(key("Enter", {}, c));
      expect(e.preventDefault, JSON.stringify(c)).not.toHaveBeenCalled();
    }
    expect(play).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    off();
  });

  it("after a mouse click, Space and Enter on the clicked control run the shortcut (Space plays)", () => {
    const play = vi.fn();
    const stop = vi.fn();
    reg(cmd("play", { shortcut: "Space", run: play }));
    reg(cmd("stop", { shortcut: "Enter", run: stop }));
    const [handle, off] = handlerFor();
    const clicked = [
      el("BUTTON"),
      el("SELECT"),
      el("INPUT", { type: "checkbox" }),
      el("DIV", { role: "switch" }),
    ];
    for (const c of clicked) {
      noteFocus(c, "pointer");
      const e = key(" ", {}, c);
      handle(e);
      handle(key("Enter", {}, c));
      // The shortcut takes the key, so the control does not also act on it.
      expect(e.preventDefault).toHaveBeenCalled();
    }
    // Focus the tracker never saw (none recorded) counts as not by keyboard.
    handle(key(" ", {}, el("BUTTON")));
    expect(play).toHaveBeenCalledTimes(5);
    expect(stop).toHaveBeenCalledTimes(4);
    off();
  });

  it("Space plays on a keyboard-focused slider or scroll region (Space means nothing there)", () => {
    const play = vi.fn();
    reg(cmd("play", { shortcut: "Space", run: play }));
    const [handle, off] = handlerFor();
    for (const c of [
      el("DIV", { role: "slider" }),
      el("INPUT", { type: "range" }),
      el("SECTION", { tabindex: "0" }),
    ]) {
      noteFocus(c, "keyboard");
      handle(key(" ", {}, c));
    }
    expect(play).toHaveBeenCalledTimes(3);
    off();
  });

  it("a text field takes Space and Enter however it got focus; other inputs do not block shortcuts", () => {
    const play = vi.fn();
    const loop = vi.fn();
    reg(cmd("play", { shortcut: "Space", run: play }));
    reg(cmd("loop", { shortcut: "L", run: loop }));
    const [handle, off] = handlerFor();
    for (const c of [
      el("INPUT"),
      el("INPUT", { type: "text" }),
      el("INPUT", { type: "search" }),
      el("INPUT", { type: "number" }),
      el("TEXTAREA"),
      el("DIV", {}, { isContentEditable: true }),
    ]) {
      noteFocus(c, "pointer");
      handle(key(" ", {}, c));
      handle(key("l", {}, c));
    }
    expect(play).not.toHaveBeenCalled();
    expect(loop).not.toHaveBeenCalled();
    const box = el("INPUT", { type: "checkbox" });
    noteFocus(box, "pointer");
    handle(key("l", {}, box));
    expect(loop).toHaveBeenCalledTimes(1);
    off();
  });

  it("arrows and paging keys stay with a focused native range or select", () => {
    const step = vi.fn();
    reg(cmd("step", { shortcut: "ArrowRight", run: step }));
    const [handle, off] = handlerFor();
    for (const c of [el("INPUT", { type: "range" }), el("SELECT")]) {
      noteFocus(c, "keyboard");
      handle(key("ArrowRight", {}, c));
    }
    expect(step).not.toHaveBeenCalled();
    // The scrub bar (a role="slider" div) has no keys of its own: the step command moves it.
    handle(key("ArrowRight", {}, el("DIV", { role: "slider" })));
    expect(step).toHaveBeenCalledTimes(1);
    off();
  });

  it("a focused vertical scroll region (the Output log, a list) keeps its vertical keys (I1)", () => {
    const up = vi.fn();
    const down = vi.fn();
    const right = vi.fn();
    const home = vi.fn();
    reg(cmd("prevEdit", { shortcut: "ArrowUp", run: up }));
    reg(cmd("nextEdit", { shortcut: "ArrowDown", run: down }));
    reg(cmd("step", { shortcut: "ArrowRight", run: right }));
    reg(cmd("start", { shortcut: "Home", run: home }));
    const styles = new Map<object, string>();
    // the element's own window styles it (a pop-out's element, ADR 0016)
    const ownerDocument = {
      defaultView: { getComputedStyle: (e: object) => ({ overflowY: styles.get(e) ?? "visible" }) },
    };
    const [handle, off] = handlerFor();
    const scroller = (overflowY: string, scrollHeight: number, attrs = {}) => {
      const s = el("DIV", attrs, { scrollHeight, clientHeight: 100, ownerDocument });
      styles.set(s, overflowY);
      return s;
    };
    // a scroller with more than it shows, or a log, keeps the vertical keys
    for (const s of [
      scroller("auto", 400),
      scroller("scroll", 400),
      scroller("visible", 0, { role: "log" }),
    ]) {
      for (const k of ["ArrowUp", "ArrowDown", "Home"]) handle(key(k, {}, s));
    }
    expect(up).not.toHaveBeenCalled();
    expect(down).not.toHaveBeenCalled();
    expect(home).not.toHaveBeenCalled();
    // ...but not the sideways ones: Right still steps a frame
    handle(key("ArrowRight", {}, scroller("auto", 400)));
    expect(right).toHaveBeenCalledTimes(1);
    // nothing to scroll, or no overflow: Up and Down stay edit points
    handle(key("ArrowDown", {}, scroller("auto", 100)));
    handle(key("ArrowDown", {}, scroller("hidden", 400)));
    handle(key("ArrowDown", {}, el("DIV")));
    expect(down).toHaveBeenCalledTimes(3);
    off();
  });

  it("a focused select keeps its type-ahead letters; date and time fields keep their keys", () => {
    const loop = vi.fn();
    const step = vi.fn();
    const play = vi.fn();
    reg(cmd("loop", { shortcut: "L", run: loop }));
    reg(cmd("step", { shortcut: "ArrowRight", run: step }));
    reg(cmd("play", { shortcut: "Space", run: play }));
    const [handle, off] = handlerFor();
    // A select, however it got focus: a letter picks an option, it does not run L.
    for (const how of ["keyboard", "pointer"] as const) {
      const select = el("SELECT");
      noteFocus(select, how);
      const e = key("l", {}, select);
      handle(e);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    expect(loop).not.toHaveBeenCalled();
    // A mouse-focused select still lets Space play (the Space rule).
    const clicked = el("SELECT");
    noteFocus(clicked, "pointer");
    handle(key(" ", {}, clicked));
    expect(play).toHaveBeenCalledTimes(1);
    // Date and time fields are typed into: their arrows, digits and letters stay with them.
    for (const type of ["date", "time", "month", "week", "datetime-local"]) {
      const f = el("INPUT", { type });
      noteFocus(f, "keyboard");
      handle(key("ArrowRight", {}, f));
      handle(key("l", {}, f));
    }
    expect(step).not.toHaveBeenCalled();
    expect(loop).not.toHaveBeenCalled();
    off();
  });

  it("keeps modified layout commands available while a chooser has focus", () => {
    const run = vi.fn();
    reg(cmd("mode", { shortcut: "Ctrl+B", category: "Layout", run }));
    const [handle, off] = handlerFor();
    const menu = el(
      "DIV",
      { role: "menu" },
      { closest: (q: string) => (q === '[role="menu"]' ? {} : null) },
    );
    handle(key("b", { ctrlKey: true }, menu));
    expect(run).toHaveBeenCalledOnce();
    off();
  });
  it("a focused menu owns Delete and navigation, even on a preset without a removal action", () => {
    const run = vi.fn();
    reg(cmd("clip.delete", { shortcut: "Delete", run }));
    reg(cmd("step", { shortcut: "ArrowRight", run }));
    reg(cmd("nudge", { shortcut: "Alt+ArrowRight", run }));
    reg(cmd("choose", { shortcut: "Enter", run }));
    const [handle, off] = handlerFor();
    const inside = { closest: (q: string) => (q === '[role="menu"]' ? {} : null) };
    for (const target of [
      el("BUTTON", { role: "menuitemradio" }, inside),
      el("DIV", { role: "menu" }, inside),
    ]) {
      handle(key("Delete", {}, target));
      handle(key("ArrowRight", {}, target));
      handle(key("ArrowRight", { altKey: true }, target));
      expect(run).not.toHaveBeenCalled();
      const choose = key("Enter", {}, target);
      handle(choose);
      expect(choose.preventDefault).not.toHaveBeenCalled();
    }
    expect(run).not.toHaveBeenCalled();
    handle(key("Delete", {}, el("BUTTON")));
    expect(run).toHaveBeenCalledOnce();
    off();
  });
  it("inside an open dialog, plain shortcuts stay off whatever has focus", () => {
    const play = vi.fn();
    reg(cmd("play", { shortcut: "Space", run: play }));
    const [handle, off] = handlerFor();
    const inDialog = el("BUTTON", {}, { closest: (q: string) => (q === "dialog" ? {} : null) });
    noteFocus(inDialog, "pointer");
    handle(key(" ", {}, inDialog));
    handle(key(" ", {}, el("DIV", {}, { closest: () => ({}) })));
    expect(play).not.toHaveBeenCalled();
    off();
  });

  it("no shortcut runs while an IME composition is open (#249): its keys are the composition's", () => {
    const esc = vi.fn();
    const pal = vi.fn();
    reg(cmd("esc", { shortcut: "Escape", run: esc }));
    reg(cmd("pal", { shortcut: "Ctrl+K", run: pal }));
    const [handle, off] = handlerFor();
    handle(key("Escape", { isComposing: true }, { tagName: "INPUT" }));
    handle(key("k", { ctrlKey: true, isComposing: true }, el("DIV")));
    // Chromium's keydown for a key the IME takes: "Process", keyCode 229
    handle(key("Escape", { keyCode: 229 } as Partial<KeyboardEvent>, el("DIV")));
    expect(esc).not.toHaveBeenCalled();
    expect(pal).not.toHaveBeenCalled();
    off();
  });

  it("a field that lends shortcuts passes the Ctrl ones it didn't use on, never the editing keys", () => {
    const pal = vi.fn();
    const undoRun = vi.fn();
    const redoRun = vi.fn();
    const step = vi.fn();
    const others = vi.fn();
    reg(cmd("pal", { shortcut: "Ctrl+K", run: pal }));
    reg(cmd("app.undo", { shortcut: "Ctrl+Z", run: undoRun }));
    reg(cmd("app.redo", { shortcut: "Ctrl+Shift+Z", altShortcuts: ["Ctrl+Y"], run: redoRun }));
    reg(cmd("step", { shortcut: "ArrowRight", run: step }));
    reg(cmd("others", { shortcut: "Ctrl+Alt+Z", run: others }));
    const [handle, off] = handlerFor();
    const lending = el("DIV", { [LENDS_SHORTCUTS]: "" }, { isContentEditable: true });
    const plainField = el("DIV", {}, { isContentEditable: true });
    handle(key("k", { ctrlKey: true }, lending));
    handle(key("k", { ctrlKey: true }, plainField));
    expect(pal).toHaveBeenCalledTimes(1);
    handle(key("z", { ctrlKey: true }, lending));
    handle(key("Z", { ctrlKey: true, shiftKey: true }, lending));
    handle(key("y", { ctrlKey: true }, lending));
    handle(key("ArrowRight", {}, lending));
    expect([undoRun, redoRun, step].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    // the clipboard keys are the field's even when the app binds them (a future Copy of clips)
    const copy = vi.fn();
    reg(cmd("copyClips", { shortcut: "Ctrl+C", run: copy }));
    handle(key("c", { ctrlKey: true }, lending));
    expect(copy).not.toHaveBeenCalled();
    // the other track's undo is not the field's own key
    handle(key("z", { ctrlKey: true, altKey: true }, lending));
    expect(others).toHaveBeenCalledTimes(1);
    off();
  });

  it("Escape still works inside an input", () => {
    const run = vi.fn();
    reg(cmd("esc", { shortcut: "Escape", run }));
    let handler: (e: KeyboardEvent) => void = () => {};
    const off = installKeyHandler(
      {
        addEventListener: (_: string, h: (e: KeyboardEvent) => void) => {
          handler = h;
        },
        removeEventListener: () => {},
      } as unknown as Window,
      "main",
    );
    handler(key("Escape", {}, { tagName: "INPUT" }));
    expect(run).toHaveBeenCalledTimes(1);
    off();
  });

  it("when() false hides from palette and blocks the shortcut", () => {
    let on = false;
    reg(cmd("w.cmd", { title: "Hidden thing", shortcut: "G", when: () => on }));
    expect(matchShortcut(key("g"))).toBeUndefined();
    expect(searchCommands("hidden")).toEqual([]);
    on = true;
    expect(matchShortcut(key("g"))?.id).toBe("w.cmd");
    expect(searchCommands("hidden").map((c) => c.id)).toEqual(["w.cmd"]);
  });

  it("search is fuzzy and ranks closer matches first", () => {
    reg(cmd("x.a", { title: "Show keyboard shortcuts" }));
    reg(cmd("x.b", { title: "Open settings" }));
    reg(cmd("x.c", { title: "Toggle full screen" }));
    expect(searchCommands("shortcut")[0]?.id).toBe("x.a");
    expect(searchCommands("tfs").map((c) => c.id)).toContain("x.c");
    expect(searchCommands("zzz")).toEqual([]);
  });
});

describe("command failures", () => {
  it("a command that throws is reported and runCommand resolves", async () => {
    const seen: string[] = [];
    const off = setCommandErrorReporter((c) => seen.push(c.id));
    reg({
      id: "t.boom",
      title: "Boom",
      category: "View",
      run: () => {
        throw new Error("x");
      },
    });
    await expect(runCommand("t.boom")).resolves.toBeUndefined();
    expect(seen).toEqual(["t.boom"]);
    off();
  });

  it("a rejecting async command is reported too", async () => {
    const seen: unknown[] = [];
    const off = setCommandErrorReporter((_c, e) => seen.push(e));
    reg({
      id: "t.reject",
      title: "Reject",
      category: "View",
      run: async () => {
        throw new Error("later");
      },
    });
    await expect(runCommand("t.reject")).resolves.toBeUndefined();
    expect(seen).toHaveLength(1);
    expect((seen[0] as Error).message).toBe("later");
    off();
  });

  it("an unknown id still rejects", async () => {
    await expect(runCommand("nope")).rejects.toThrow(/No command/);
  });

  it("the returned function restores the previous reporter", async () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = setCommandErrorReporter((c) => a.push(c.id));
    const offB = setCommandErrorReporter((c) => b.push(c.id));
    reg({
      id: "t.boom2",
      title: "Boom",
      category: "View",
      run: () => {
        throw new Error("x");
      },
    });
    await runCommand("t.boom2");
    offB();
    await runCommand("t.boom2");
    offA();
    expect(b).toEqual(["t.boom2"]);
    expect(a).toEqual(["t.boom2"]);
  });
});

describe("palette-only commands (owner, Task 11 re-review)", () => {
  it("a command with menu: false is in the palette but in no menu-bar menu", () => {
    reg(cmd("s.open"));
    reg(cmd("s.paletteOnly", { menu: false }));
    expect(menuCommands("File").map((c) => c.id)).toEqual(["s.open"]);
    expect(searchCommands("paletteOnly").map((c) => c.id)).toContain("s.paletteOnly");
  });

  it("a menu holding only palette-only commands doesn't show in the menu bar", () => {
    reg({ ...cmd("s.helpOnly", { menu: false }), category: "Help" as const });
    expect(menuCommands("Help").map((c) => c.id)).toEqual([]);
  });

  it("Export and Import Settings are palette commands only, in no menu", async () => {
    vi.stubGlobal("window", { kinetic: {} });
    try {
      const { registerDefaultCommands } = await import("../../src/ui/commands/defaults.js");
      undo.push(registerDefaultCommands());
      const inMenus = (["File", "Edit", "View", "Window", "Help", "Settings"] as const).flatMap(
        (c) => menuCommands(c).map((x) => x.id),
      );
      expect(inMenus).not.toContain("app.settings.export");
      expect(inMenus).not.toContain("app.settings.import");
      // Settings itself is in the Kinetic menu (the "Settings" category), not in File
      expect(menuCommands("Settings").map((x) => x.id)).toEqual([
        "app.palette",
        "app.settings",
        "app.checkUpdates",
      ]);
      expect(menuCommands("File").map((x) => x.id)).not.toContain("app.settings");
      const found = searchCommands("Settings").map((c) => c.id);
      expect(found).toEqual(expect.arrayContaining(["app.settings.export", "app.settings.import"]));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the two Undo tracks (plan Task 18)", () => {
  it("Ctrl+Z is your track; Ctrl+Alt+Z and Ctrl+Alt+Shift+Z work agents' and other programs'", async () => {
    vi.stubGlobal("window", { kinetic: {} });
    try {
      const { registerDefaultCommands } = await import("../../src/ui/commands/defaults.js");
      undo.push(registerDefaultCommands());
      const keys = Object.fromEntries(getCommands().map((c) => [c.id, c.shortcut]));
      expect(keys["app.undo"]).toBe("Ctrl+Z");
      expect(keys["history.undoOthers"]).toBe("Ctrl+Alt+Z");
      expect(keys["history.redoOthers"]).toBe("Ctrl+Alt+Shift+Z");
      // nothing to undo yet: each is unavailable until its own track has an entry
      const others = getCommands().find((c) => c.id === "history.undoOthers");
      expect(others && isAvailable(others)).toBe(false);
      expect(menuCommands("Edit").map((c) => c.id)).toEqual([
        "app.undo",
        "app.redo",
        "history.undoOthers",
        "history.redoOthers",
        "edit.reviewDrafts",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Full Screen's check", () => {
  it("asks main once when a burst of resizes ends, not on every resize", async () => {
    vi.useFakeTimers();
    let onResize: (() => void) | undefined;
    const asked = vi.fn(async () => true);
    vi.stubGlobal("window", {
      kinetic: { window: { isFullScreen: asked } },
      addEventListener: (type: string, f: () => void) => {
        if (type === "resize") onResize = f;
      },
      removeEventListener: () => {},
    });
    try {
      const { registerDefaultCommands, isFullScreen } = await import(
        "../../src/ui/commands/defaults.js"
      );
      undo.push(registerDefaultCommands());
      expect(asked).toHaveBeenCalledTimes(1); // at start
      for (let i = 0; i < 30; i++) {
        onResize?.();
        await vi.advanceTimersByTimeAsync(10);
      }
      expect(asked).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(500);
      expect(asked).toHaveBeenCalledTimes(2);
      expect(isFullScreen()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe("the shortcut list (?)", () => {
  it("names each group's section by its heading (aria-labelledby, the words said once)", async () => {
    reg(cmd("s.open", { shortcut: "Ctrl+O" }));
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ShortcutList } = await import("../../src/ui/commands/ShortcutList.js");
    const html = renderToStaticMarkup(
      createElement(ShortcutList, { open: true, windowKey: "main" }),
    );
    const section = /<section ([^>]*)>\s*<h3 ([^>]*)>/.exec(html);
    expect(section, html).not.toBeNull();
    const labelledBy = /aria-labelledby="([^"]+)"/.exec(section?.[1] ?? "")?.[1];
    expect(section?.[1]).not.toContain("aria-label=");
    expect(labelledBy).toBeDefined();
    expect(section?.[2]).toContain(`id="${labelledBy}"`);
  });

  it("with no shortcuts, says so with the kit's EmptyState, not the palette's class (#204)", async () => {
    reg(cmd("s.plain"));
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { t } = await import("../../src/shared/strings/index.js");
    const { ShortcutList } = await import("../../src/ui/commands/ShortcutList.js");
    const html = renderToStaticMarkup(
      createElement(ShortcutList, { open: true, windowKey: "main" }),
    );
    expect(html).not.toContain("k-palette");
    expect(html).toMatch(
      new RegExp(`class="k-empty"[^>]*>\\s*<h2 class="k-empty-title">${t("shortcuts.none")}<`),
    );
  });
});

describe("canonicalShortcut: the plus key", () => {
  it("reads a lone + as the plus key, and a trailing + after modifiers as the key", async () => {
    const { canonicalShortcut } = await import("../../src/ui/commands/keys.js");
    expect(canonicalShortcut("+")).toBe("+");
    expect(canonicalShortcut("Ctrl++")).toBe("Ctrl++");
    expect(canonicalShortcut("ctrl+shift++")).toBe("Ctrl++"); // Shift is part of typing +
    expect(canonicalShortcut("Shift++")).toBe("+");
  });
});

describe("panel-bound commands (needsPanel)", () => {
  it("is unavailable while its panel is not on screen: no palette entry, its key does nothing", async () => {
    const shown = new Set<string>();
    undo.push(setOnScreenQuery((id) => shown.has(id)));
    const run = vi.fn();
    reg(cmd("test.zoom", { needsPanel: "x", shortcut: "Shift+Z", run }));
    const c = getCommands().find((x) => x.id === "test.zoom");
    if (!c) throw new Error("not registered");
    expect(isAvailable(c)).toBe(false);
    expect(availableCommands().map((x) => x.id)).not.toContain("test.zoom");
    expect(matchShortcut(key("Z", { shiftKey: true }))).toBeUndefined();
    await runCommand("test.zoom");
    expect(run).not.toHaveBeenCalled();
    shown.add("x");
    expect(isAvailable(c)).toBe(true);
    await runCommand("test.zoom");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("needsPanel and when must both allow it", () => {
    undo.push(setOnScreenQuery(() => true));
    reg(cmd("test.bound", { needsPanel: "x", when: () => false }));
    const c = getCommands().find((x) => x.id === "test.bound");
    expect(c && isAvailable(c)).toBe(false);
  });

  it("a change in what is on screen tells the menus and the palette, while a panel-bound command exists", () => {
    const before = getCommandsVersion();
    screenChanged();
    expect(getCommandsVersion()).toBe(before);
    const off = reg(cmd("test.bound2", { needsPanel: "x" }));
    const registered = getCommandsVersion();
    screenChanged();
    expect(getCommandsVersion()).toBe(registered + 1);
    off();
    const removed = getCommandsVersion();
    screenChanged();
    expect(getCommandsVersion()).toBe(removed);
  });
});

describe("commands that need a project (needsProject, #174)", () => {
  // Owner (#174): "on open project screen, a lot of options under layout and window can probably
  // be disabled. i can click save layout currently for example without a project open"
  const open = () => useStore.setState({ project: { load: { project: {} } } as never });
  afterEach(() => useStore.setState({ project: null }));
  const get = (id: string) => {
    const c = getCommands().find((x) => x.id === id);
    if (!c) throw new Error(`${id} not registered`);
    return c;
  };

  it("with no project open it can't run and its key does nothing; with one it runs", async () => {
    useStore.setState({ project: null });
    const run = vi.fn();
    reg(cmd("test.save", { needsProject: true, shortcut: "Shift+Q", run }));
    expect(isAvailable(get("test.save"))).toBe(false);
    expect(availableCommands().map((x) => x.id)).not.toContain("test.save");
    expect(matchShortcut(key("Q", { shiftKey: true }))).toBeUndefined();
    await runCommand("test.save");
    expect(run).not.toHaveBeenCalled();
    open();
    expect(isAvailable(get("test.save"))).toBe(true);
    expect(matchShortcut(key("Q", { shiftKey: true }))?.id).toBe("test.save");
    await runCommand("test.save");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("says why while no project is open: Open a project first", () => {
    useStore.setState({ project: null });
    reg(cmd("test.save2", { needsProject: true }));
    expect(unavailableReason(get("test.save2"))).toBe("Open a project first");
    open();
    expect(unavailableReason(get("test.save2"))).toBeUndefined();
  });

  it("a failing when still hides it (no meaning now), project or not", () => {
    useStore.setState({ project: null });
    reg(cmd("test.save3", { needsProject: true, when: () => false }));
    expect(unavailableReason(get("test.save3"))).toBeUndefined();
    open();
    expect(isAvailable(get("test.save3"))).toBe(false);
  });

  it("opening or closing a project tells the menus and the palette, while such a command exists", () => {
    useStore.setState({ project: null });
    const off = reg(cmd("test.save4", { needsProject: true }));
    const registered = getCommandsVersion();
    open();
    expect(getCommandsVersion()).toBe(registered + 1);
    off();
    const removed = getCommandsVersion();
    useStore.setState({ project: null });
    expect(getCommandsVersion()).toBe(removed);
  });
});

describe("a command that can't run right now says why (unavailable, #273)", () => {
  const get = (id: string) => {
    const c = getCommands().find((x) => x.id === id);
    if (!c) throw new Error(`${id} not registered`);
    return c;
  };
  it("while its reason is given it can't run, its key does nothing, and the reason shows", async () => {
    let why: string | undefined = "Add a clip to play";
    const run = vi.fn();
    reg(
      cmd("test.play", {
        shortcut: "Shift+P",
        run,
        unavailable: () => why as never,
      }),
    );
    expect(isAvailable(get("test.play"))).toBe(false);
    expect(unavailableReason(get("test.play"))).toBe("Add a clip to play");
    expect(isShown(get("test.play"))).toBe(true);
    expect(matchShortcut(key("P", { shiftKey: true }))).toBeUndefined();
    await runCommand("test.play");
    expect(run).not.toHaveBeenCalled();
    why = undefined;
    expect(isAvailable(get("test.play"))).toBe(true);
    await runCommand("test.play");
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("commands that don't apply on this machine (requires, #174)", () => {
  // Owner (#174): "sandbox guide can probably be hidden on windows too"
  afterEach(() => vi.unstubAllGlobals());
  const onMachine = (profile: keyof typeof FACT_PROFILES) =>
    vi.stubGlobal("window", { kinetic: { app: { facts: FACT_PROFILES[profile] } } });

  it("where its facts don't hold it is hidden everywhere and its key does nothing", async () => {
    onMachine("windows");
    const run = vi.fn();
    reg(
      cmd("test.guide", { category: "Help", requires: ["sandbox:off"], shortcut: "Shift+G", run }),
    );
    const c = getCommands().find((x) => x.id === "test.guide");
    if (!c) throw new Error("not registered");
    expect(isAvailable(c)).toBe(false);
    expect(unavailableReason(c)).toBeUndefined();
    expect(menuCommands("Help").map((x) => x.id)).not.toContain("test.guide");
    expect(availableCommands().map((x) => x.id)).not.toContain("test.guide");
    expect(matchShortcut(key("G", { shiftKey: true }))).toBeUndefined();
    await runCommand("test.guide");
    expect(run).not.toHaveBeenCalled();
  });

  it("where they hold it is a plain command", async () => {
    onMachine("ubuntu-based");
    const run = vi.fn();
    reg(cmd("test.guide2", { category: "Help", requires: ["sandbox:off"], run }));
    expect(menuCommands("Help").map((x) => x.id)).toContain("test.guide2");
    await runCommand("test.guide2");
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("where a command was run from (runVia)", () => {
  it("is the palette inside the synchronous part of its run, and nothing after an await", async () => {
    const seen: (string | undefined)[] = [];
    reg(
      cmd("test.via", {
        run: async () => {
          seen.push(runVia());
          await Promise.resolve();
          seen.push(runVia());
        },
      }),
    );
    await runCommand("test.via", { via: "palette" });
    expect(seen).toEqual(["palette", undefined]);
    expect(runVia()).toBeUndefined();
  });

  it("is nothing for a run that is not the palette's, and after a run that throws", async () => {
    const seen: (string | undefined)[] = [];
    reg(cmd("test.plain", { run: () => void seen.push(runVia()) }));
    reg(
      cmd("test.throws", {
        run: () => {
          throw new Error("broken");
        },
      }),
    );
    const off = setCommandErrorReporter(() => {});
    await runCommand("test.plain");
    await runCommand("test.throws", { via: "palette" });
    off();
    expect(seen).toEqual([undefined]);
    expect(runVia()).toBeUndefined();
  });
});

describe("who runs a command when it isn't the user (runBy)", () => {
  it("names an agent or an extension in the synchronous part of its run, and a command it runs", async () => {
    const seen: (string | undefined)[] = [];
    reg(cmd("test.inner", { run: () => void seen.push(runBy()) }));
    reg(
      cmd("test.by", {
        run: async () => {
          seen.push(runBy());
          void runCommand("test.inner");
          await Promise.resolve();
          seen.push(runBy());
        },
      }),
    );
    await runCommand("test.by", { by: "agent:helper" });
    await runCommand("test.by");
    expect(seen).toEqual([
      "agent:helper",
      "agent:helper",
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(runBy()).toBeUndefined();
  });
});

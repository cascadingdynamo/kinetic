import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCommands,
  installKeyHandler,
  matchShortcut,
  menuCommands,
  RESERVED_SHORTCUTS,
  registerCommand,
  runCommand,
  searchCommands,
  setCommandErrorReporter,
} from "../../src/ui/commands/registry.js";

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
    expect(RESERVED_SHORTCUTS).toEqual(["Ctrl+Z", "Ctrl+Shift+Z", "S", "Delete"]);
    for (const s of RESERVED_SHORTCUTS) {
      expect(() => registerCommand(cmd(`r.${s}`, { shortcut: s }))).toThrow(/reserved/);
    }
    expect(() => registerCommand(cmd("r.shift", { shortcut: "Shift+Ctrl+Z" }))).toThrow(/reserved/);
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
    const off = installKeyHandler(target);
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
    const off = installKeyHandler({
      addEventListener: (_: string, h: (e: KeyboardEvent) => void) => {
        handler = h;
      },
      removeEventListener: () => {},
    } as unknown as Window);
    handler(key("ArrowRight"));
    handler(key("ArrowRight", { repeat: true }));
    handler(key("ArrowRight", { repeat: true }));
    handler(key(" "));
    handler(key(" ", { repeat: true }));
    expect(step).toHaveBeenCalledTimes(3);
    expect(play).toHaveBeenCalledTimes(1);
    off();
  });

  it("Space and Enter on a focused button press the button, not the shortcut", () => {
    const play = vi.fn();
    const stop = vi.fn();
    reg(cmd("play", { shortcut: "Space", run: play }));
    reg(cmd("stop", { shortcut: "Enter", run: stop }));
    let handler: (e: KeyboardEvent) => void = () => {};
    const off = installKeyHandler({
      addEventListener: (_: string, h: (e: KeyboardEvent) => void) => {
        handler = h;
      },
      removeEventListener: () => {},
    } as unknown as Window);
    const button = { tagName: "BUTTON" };
    const e = key(" ", {}, button);
    handler(e);
    handler(key("Enter", {}, button));
    handler(key(" ", {}, { tagName: "DIV", getAttribute: () => "menuitem" }));
    expect(play).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
    handler(key(" ", {}, { tagName: "DIV" }));
    handler(key("Enter", {}, { tagName: "BODY" }));
    expect(play).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    off();
  });

  it("Escape still works inside an input", () => {
    const run = vi.fn();
    reg(cmd("esc", { shortcut: "Escape", run }));
    let handler: (e: KeyboardEvent) => void = () => {};
    const off = installKeyHandler({
      addEventListener: (_: string, h: (e: KeyboardEvent) => void) => {
        handler = h;
      },
      removeEventListener: () => {},
    } as unknown as Window);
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

describe("palette-only commands (menu: false)", () => {
  it("a command with menu: false is in the palette but in no menu-bar menu", () => {
    reg(cmd("s.open"));
    reg(cmd("s.paletteOnly", { menu: false }));
    expect(menuCommands("File").map((c) => c.id)).toEqual(["s.open"]);
    expect(searchCommands("paletteOnly").map((c) => c.id)).toContain("s.paletteOnly");
  });

  it("a menu holding only palette-only commands has nothing to list", () => {
    reg({ ...cmd("s.helpOnly", { menu: false }), category: "Help" as const });
    expect(menuCommands("Help").map((c) => c.id)).toEqual([]);
  });
});

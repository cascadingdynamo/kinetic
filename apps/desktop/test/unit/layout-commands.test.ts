import { afterEach, describe, expect, it, vi } from "vitest";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { canonicalShortcut, formatShortcut } from "../../src/ui/commands/keys.js";
import { registerProjectCommands } from "../../src/ui/commands/project.js";
import {
  getCommands,
  matchShortcut,
  menuCommands,
  RESERVED_SHORTCUTS,
  runCommand,
} from "../../src/ui/commands/registry.js";
import { layout } from "../../src/ui/layout/api.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { registerPanel } from "../../src/ui/panels/registry.js";
import { useStore } from "../../src/ui/store.js";

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  vi.restoreAllMocks();
});
const layoutCommands = () => offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));

describe("layout commands follow the panel registry", () => {
  it("a panel registered after the layout commands gets a Show command; unregistering removes it", () => {
    layoutCommands();
    const off = registerPanel({
      id: "t.late",
      title: "Late",
      component: () => null,
      defaultPlacement: "right",
    });
    expect(getCommands().find((c) => c.id === "window.show.t.late")?.title).toBe("Show Late");
    off();
    expect(getCommands().some((c) => c.id === "window.show.t.late")).toBe(false);
  });
});

describe("Move tab left / Move tab right (#87)", () => {
  const key = (k: string) =>
    ({ key: k, ctrlKey: true, shiftKey: true, altKey: false, metaKey: false }) as KeyboardEvent;

  it("are Layout commands on Ctrl+Shift+Page Up / Page Down, in Ctrl+K only", () => {
    layoutCommands();
    const left = getCommands().find((c) => c.id === "layout.moveTabLeft");
    const right = getCommands().find((c) => c.id === "layout.moveTabRight");
    expect(left).toMatchObject({ title: "Move Tab Left", category: "Layout" });
    expect(right).toMatchObject({ title: "Move Tab Right", category: "Layout" });
    // Ctrl+K only, in no menu-bar menu (the owner keeps the menus short)
    const inMenu = menuCommands("Layout").map((c) => c.id);
    expect(inMenu).not.toContain("layout.moveTabLeft");
    expect(inMenu).not.toContain("layout.moveTabRight");
    expect([left?.menu, right?.menu]).toEqual([false, false]);
    expect(canonicalShortcut(left?.shortcut ?? "")).toBe("Ctrl+Shift+PageUp");
    expect(canonicalShortcut(right?.shortcut ?? "")).toBe("Ctrl+Shift+PageDown");
    expect(formatShortcut(left?.shortcut ?? "")).toBe("Ctrl+Shift+Page Up");
    expect(formatShortcut(right?.shortcut ?? "")).toBe("Ctrl+Shift+Page Down");
  });

  it("their keys clash with no other built-in command and are not reserved", () => {
    const reserved = new Set(RESERVED_SHORTCUTS.map(canonicalShortcut));
    expect(reserved.has("Ctrl+Shift+PageUp")).toBe(false);
    expect(reserved.has("Ctrl+Shift+PageDown")).toBe(false);
    // the registry throws on a shortcut bound twice: every built-in set registers together
    offs.push(registerDefaultCommands(), registerProjectCommands(), registerPlaybackCommands());
    layoutCommands();
    const shortcuts = getCommands()
      .filter((c) => c.shortcut !== undefined)
      .map((c) => canonicalShortcut(c.shortcut as string));
    // one key in windows that never meet (Ctrl+Z: the edit's in main, Settings' own there)
    const bound = getCommands()
      .filter((c) => c.shortcut !== undefined)
      .map(
        (c) =>
          `${canonicalShortcut(c.shortcut as string)} in ${JSON.stringify(c.windows ?? "any")}`,
      );
    expect(new Set(bound).size).toBe(bound.length);
    expect(shortcuts).toEqual(expect.arrayContaining(["Ctrl+Shift+PageUp", "Ctrl+Shift+PageDown"]));
  });

  it("ask the layout whether the shown tab can move that way, and move it", async () => {
    // they act on the dock, there only with a project open (needsProject, #174)
    useStore.setState({ project: { load: { project: {} } } as never });
    offs.push(() => useStore.setState({ project: null }));
    layoutCommands();
    const can = vi.spyOn(layout, "canMoveShownTab").mockImplementation((dir) => dir === 1);
    const move = vi.spyOn(layout, "moveShownTab").mockImplementation(() => {});
    // at the strip's start: Left is off (its key does nothing), Right is on
    expect(matchShortcut(key("PageUp"))).toBeUndefined();
    expect(matchShortcut(key("PageDown"))?.id).toBe("layout.moveTabRight");
    await runCommand("layout.moveTabLeft");
    expect(move).not.toHaveBeenCalled();
    await runCommand("layout.moveTabRight");
    expect(move).toHaveBeenCalledWith(1);
    expect(can).toHaveBeenCalledWith(-1);
  });

  it("are off with no dock (nothing to move)", () => {
    layoutCommands();
    expect(layout.canMoveShownTab(-1)).toBe(false);
    expect(layout.canMoveShownTab(1)).toBe(false);
    expect(matchShortcut(key("PageDown"))).toBeUndefined();
  });
});

describe("Close Others (the tab menu runs it)", () => {
  it("is a Layout command of the main window, run on the active panel when its group has other tabs", async () => {
    useStore.setState({ project: { load: { project: {} } } as never });
    offs.push(() => useStore.setState({ project: null }));
    layoutCommands();
    const c = getCommands().find((x) => x.id === "layout.closeOthers");
    expect(c).toMatchObject({ title: "Close Others", category: "Layout", windows: "main" });
    const can = vi.spyOn(layout, "canCloseOthers").mockReturnValue(false);
    const close = vi.spyOn(layout, "closeOthers").mockImplementation(() => {});
    await runCommand("layout.closeOthers");
    expect(close).not.toHaveBeenCalled();
    can.mockReturnValue(true);
    await runCommand("layout.closeOthers");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("is off with no dock (nothing to close)", () => {
    expect(layout.canCloseOthers()).toBe(false);
  });
});

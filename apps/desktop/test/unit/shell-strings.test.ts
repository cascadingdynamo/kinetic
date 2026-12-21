/**
 * Behaviour the strings sweep brought with it (plan Task 19, exemplars E02, E17, E24, E26 and the
 * Kinetic menu, owner option A). The words themselves are checked by the copy lint; here what the
 * words imply: a checked item, a menu of the app's own, a hint and a button that change in place,
 * a badge in a reserved slot.
 */

import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import {
  groupName,
  MENU_ORDER,
  menuCommands,
  menuName,
  registerCommand,
  searchCommands,
} from "../../src/ui/commands/registry.js";
import type { MenuItemEntry } from "../../src/ui/look/kit/Menu.js";
import { TextField } from "../../src/ui/look/kit/TextField.js";
import { presetName } from "../../src/ui/shell/Dock.js";
import { menuBarItems } from "../../src/ui/shell/MenuBar.js";
import { DroppingStatus } from "../../src/ui/shell/PlaybackStatus.js";

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
});

const items = (category: Parameters<typeof menuBarItems>[0]) =>
  menuBarItems(category).filter((e): e is MenuItemEntry => "label" in e);

describe("the Kinetic menu (owner, option A)", () => {
  it("is the first menu, holds Command Palette, Settings and Check for Updates, and is the Settings group in the palette", async () => {
    vi.stubGlobal("window", { kinetic: {} });
    const { registerDefaultCommands } = await import("../../src/ui/commands/defaults.js");
    offs.push(registerDefaultCommands());
    expect(MENU_ORDER[0]).toBe("Settings");
    expect(menuName("Settings")).toBe("Kinetic");
    expect(groupName("Settings")).toBe("Settings");
    expect(groupName("File")).toBe("File");
    expect(items("Settings").map((i) => [i.label, i.shortcut])).toEqual([
      ["Command Palette", "Ctrl+K"],
      ["Settings", "Ctrl+,"],
      ["Check for Updates", undefined],
    ]);
    // user-level items stay out of File (owner)
    expect(menuCommands("File").map((c) => c.id)).not.toContain("app.settings");
    expect(
      searchCommands("settings")
        .filter((c) => c.id.startsWith("app.settings"))
        .map((c) => c.category),
    ).toEqual(["Settings", "Settings", "Settings"]);
  });
});

describe("Full Screen is a checked item (E02)", () => {
  it("carries a check while the window fills the screen, and none while it doesn't", async () => {
    let full = false;
    const listeners: (() => void)[] = [];
    vi.stubGlobal("window", {
      kinetic: {
        window: {
          isFullScreen: async () => full,
          setFullScreen: async (on: boolean) => {
            full = on;
          },
        },
      },
      addEventListener: (_: string, l: () => void) => listeners.push(l),
      removeEventListener: () => {},
    });
    const { registerDefaultCommands } = await import("../../src/ui/commands/defaults.js");
    const { runCommand } = await import("../../src/ui/commands/registry.js");
    offs.push(registerDefaultCommands());
    const fullScreen = () => items("Window").find((i) => i.label === "Full Screen");
    await vi.waitFor(() => expect(fullScreen()?.checked).toBe(false));
    expect(fullScreen()?.toggle).toBe(true);
    await runCommand("app.fullscreen");
    expect(full).toBe(true);
    expect(fullScreen()?.checked).toBe(true);
    // full screen ended elsewhere (the window manager): the next resize asks again
    full = false;
    for (const l of listeners) l();
    await vi.waitFor(() => expect(fullScreen()?.checked).toBe(false));
  });

  it("a checked that throws shows the item unchecked and the menu still builds", () => {
    offs.push(
      registerCommand({
        id: "zz.checkThrows",
        title: "Check Throws",
        category: "View",
        checked: () => {
          throw new Error("boom");
        },
        run: () => {},
      }),
    );
    expect(items("View").find((i) => i.label === "Check Throws")?.checked).toBe(false);
  });
});

describe("Save Layout Preset over a saved name (E24)", () => {
  it("replaces only when the trimmed name is a saved preset's", () => {
    const saved = [{ name: "Review" }];
    expect(presetName("Mine", saved)).toEqual({ name: "Mine", replacing: false });
    expect(presetName(" Review ", saved)).toEqual({ name: "Review", replacing: true });
    expect(presetName("", saved)).toEqual({ name: "", replacing: false });
  });

  it("a field with reserveError shows its hint in the reserved line, the error in its place", () => {
    const field = (over: object) =>
      renderToStaticMarkup(
        h(TextField, {
          label: userText("Name"),
          value: "",
          onChange: () => {},
          reserveError: true,
          ...over,
        }),
      );
    const empty = field({});
    const hinted = field({ hint: "Replaces the saved “Review” layout." });
    const failed = field({ hint: "Replaces the saved “Review” layout.", error: "Type a name." });
    // the line is there in all three, so nothing below it moves
    for (const html of [empty, hinted, failed]) expect(html).toContain("k-field-error--line");
    expect(hinted).toContain("Replaces the saved “Review” layout.");
    expect(hinted).toContain("k-field-hint");
    expect(hinted).toMatch(/aria-describedby="[^"]+-note"/);
    expect(failed).toContain("Type a name.");
    expect(failed).not.toContain("Replaces the saved");
    expect(empty).not.toContain("aria-describedby");
  });
});

describe("Dropping frames is a warning badge (E26)", () => {
  const status = (dropping: boolean) => renderToStaticMarkup(h(DroppingStatus, { dropping }));

  it("while dropping: the badge, with the words as its accessible text and no visible words", () => {
    const html = status(true);
    expect(html).toContain('data-badge="dropping"');
    expect(html).toContain("k-badge--warn");
    expect(html).toContain("Dropping frames");
    expect(html).not.toMatch(/k-status-item--warn/);
  });

  it("while not dropping: the same empty slot, so the badge coming moves nothing", () => {
    const html = status(false);
    expect(html).toContain("data-badge-slot");
    expect(html).not.toContain('data-badge="dropping"');
    expect(html).not.toContain("Dropping frames");
  });
});

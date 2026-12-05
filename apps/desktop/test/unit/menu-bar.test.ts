/** The menu bar's items come from the command registry; whether one is greyed goes through `isAvailable`. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { menuName, registerCommand } from "../../src/ui/commands/registry.js";
import type { MenuItemEntry } from "../../src/ui/look/kit/Menu.js";
import { menuBarCategories, menuBarItems } from "../../src/ui/shell/MenuBar.js";

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
});

const item = (label: string) =>
  menuBarItems("View").find((e): e is MenuItemEntry => "label" in e && e.label === label);

describe("menu bar items", () => {
  it("a built-in command whose when throws is greyed, and the menu still builds", () => {
    vi.stubGlobal("window", { kinetic: { diagnostics: { send: () => {} } } });
    offs.push(
      registerCommand({
        id: "zz.throws",
        title: "Throws",
        category: "View",
        when: () => {
          throw new Error("when boom");
        },
        run: () => {},
      }),
      registerCommand({
        id: "zz.odd",
        title: "Odd",
        category: "View",
        when: (() => "yes") as unknown as () => boolean,
        run: () => {},
      }),
      registerCommand({
        id: "zz.off",
        title: "Off",
        category: "View",
        when: () => false,
        run: () => {},
      }),
      registerCommand({
        id: "zz.on",
        title: "On",
        category: "View",
        when: () => true,
        run: () => {},
      }),
    );
    expect(() => menuBarItems("View")).not.toThrow();
    expect(item("Throws")?.disabled).toBe(true);
    expect(item("Odd")?.disabled).toBe(true);
    expect(item("Off")?.disabled).toBe(true);
    expect(item("On")?.disabled).toBe(false);
  });
});

describe("the Kinetic menu is its name alone (the window's icon already shows the brand)", () => {
  it("its title is the text 'Kinetic', and the menu bar draws no mark", () => {
    expect(menuName("Settings")).toBe("Kinetic");
    const source = readFileSync(
      fileURLToPath(new URL("../../src/ui/shell/MenuBar.tsx", import.meta.url)),
      "utf8",
    );
    expect(source).not.toContain("look/icons");
  });

  it("is always the first menu, even with none of its commands available, so the name never goes", () => {
    expect(menuBarCategories(new Set(["File", "View"]), false)).toEqual([
      "Settings",
      "File",
      "View",
    ]);
    expect(menuBarCategories(new Set(), false)).toEqual(["Settings"]);
    expect(menuBarCategories(new Set(["View"]), true)).toEqual(["Settings", "Edit", "View"]);
  });
});

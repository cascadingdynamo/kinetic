/** The menu bar's items come from the command registry; whether one is greyed goes through `isAvailable`. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FACT_PROFILES } from "../../src/shared/machine-facts.js";
import { menuName, registerCommand } from "../../src/ui/commands/registry.js";
import type { MenuItemEntry } from "../../src/ui/look/kit/Menu.js";
import { menuBarItems } from "../../src/ui/shell/MenuBar.js";
import { liveCategories, menuBarCategories } from "../../src/ui/shell/menu-model.js";
import { useStore } from "../../src/ui/store.js";

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
});

const item = (label: string) =>
  menuBarItems("View").find((e): e is MenuItemEntry => "label" in e && e.label === label);

describe("menu bar items", () => {
  it("a separator stands where the menu group changes, never at an end", () => {
    const c = (id: string, menuGroup?: string) =>
      registerCommand({
        id,
        title: id,
        category: "Help",
        ...(menuGroup ? { menuGroup } : {}),
        run: () => {},
      });
    offs.push(c("zz.h1"), c("zz.h2"), c("zz.g1", "g"), c("zz.g2", "g"), c("zz.k1", "k"));
    const shape = menuBarItems("Help")
      .map((e) => ("label" in e ? e.label : "|"))
      .filter((l) => l === "|" || l.startsWith("zz."));
    expect(shape).toEqual(["zz.h1", "zz.h2", "|", "zz.g1", "zz.g2", "|", "zz.k1"]);
  });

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
    // Edit is a project's menu: a command of it waiting for a project keeps no Edit up
    expect(menuBarCategories(new Set(["Edit", "View"]), false)).toEqual(["Settings", "View"]);
  });
});

describe("commands that can't run (#174)", () => {
  // Owner (#174): "on open project screen, a lot of options under layout and window can probably
  // be disabled. i can click save layout currently for example without a project open"
  afterEach(() => useStore.setState({ project: null }));
  const layoutItem = (label: string) =>
    menuBarItems("Layout").find((e): e is MenuItemEntry => "label" in e && e.label === label);

  it("a command that needs a project is greyed with none open, and its menu stays", () => {
    useStore.setState({ project: null });
    offs.push(
      registerCommand({
        id: "zz.save",
        title: "Save It",
        category: "Layout",
        needsProject: true,
        run: () => {},
      }),
    );
    expect(layoutItem("Save It")?.disabled).toBe(true);
    expect(liveCategories().has("Layout")).toBe(true);
    useStore.setState({ project: { load: { project: {} } } as never });
    expect(layoutItem("Save It")?.disabled).toBe(false);
  });

  it("a command whose machine facts don't hold is in no menu, and keeps no menu up", () => {
    // Owner (#174): "sandbox guide can probably be hidden on windows too"
    vi.stubGlobal("window", { kinetic: { app: { facts: FACT_PROFILES.windows } } });
    offs.push(
      registerCommand({
        id: "zz.guide",
        title: "Guide",
        category: "Playback",
        requires: ["sandbox:off"],
        run: () => {},
      }),
    );
    expect(menuBarItems("Playback").some((e) => "label" in e && e.label === "Guide")).toBe(false);
    expect(liveCategories().has("Playback")).toBe(false);
  });
});

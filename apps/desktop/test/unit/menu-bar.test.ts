/** The menu bar's items come from the command registry; whether one is greyed goes through `isAvailable`. */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerCommand } from "../../src/ui/commands/registry.js";
import type { MenuItemEntry } from "../../src/ui/look/kit/Menu.js";
import { MenuTitle, menuBarCategories, menuBarItems } from "../../src/ui/shell/MenuBar.js";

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

describe("the Kinetic menu is the mark and the name (owner: no separate brand label)", () => {
  it("its title is the Kinetic mark (hidden from screen readers) and the name, so its name stays 'Kinetic'", () => {
    const html = renderToStaticMarkup(createElement(MenuTitle, { category: "Settings" }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("k-icon--accent");
    expect(html.replace(/<[^>]*>/g, "")).toBe("Kinetic");
  });

  it("the other menus' titles are their names alone", () => {
    const html = renderToStaticMarkup(createElement(MenuTitle, { category: "File" }));
    expect(html).toBe("File");
  });

  it("is always the first menu, even with none of its commands available, so the mark never goes", () => {
    expect(menuBarCategories(new Set(["File", "View"]), false)).toEqual([
      "Settings",
      "File",
      "View",
    ]);
    expect(menuBarCategories(new Set(), false)).toEqual(["Settings"]);
    expect(menuBarCategories(new Set(["View"]), true)).toEqual(["Settings", "Edit", "View"]);
  });
});

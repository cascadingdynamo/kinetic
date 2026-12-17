/**
 * The native application menu: none on Linux and Windows (the app draws its own menu bar), and
 * on macOS the minimum the system routes keys through (Cmd+Q, Cmd+H, Cmd+Z/C/V/X/A in text fields).
 */
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { appMenuTemplate, chosenInMenu } from "../../src/main/app-menu.js";

const roles = (items: Electron.MenuItemConstructorOptions[]): string[] =>
  items.flatMap((i) => [
    ...(i.role ? [i.role] : []),
    ...(Array.isArray(i.submenu) ? roles(i.submenu) : []),
  ]);

describe("appMenuTemplate", () => {
  it("is null off macOS, so no second menu bar shows above the app's own", () => {
    expect(appMenuTemplate("linux")).toBeNull();
    expect(appMenuTemplate("win32")).toBeNull();
  });

  it("on macOS gives the app menu (quit, hide) and the text editing keys", () => {
    const r = roles(appMenuTemplate("darwin") ?? []);
    expect(r).toEqual(expect.arrayContaining(["appMenu", "editMenu", "cut", "copy", "paste"]));
    expect(r).toContain("selectAll");
  });

  it("has Undo and Redo for text fields, which the app's commands leave to the field", () => {
    const r = roles(appMenuTemplate("darwin") ?? []);
    expect(r).toEqual(expect.arrayContaining(["undo", "redo"]));
  });
});

describe("chosenInMenu", () => {
  const start = () => {
    const menu = new EventEmitter();
    const clock = { ms: 1000 };
    const chosen = chosenInMenu(menu as unknown as Electron.Menu, () => clock.ms);
    return { menu, clock, chosen };
  };

  it("drops a click while no menu was opened: the item's key", () => {
    expect(start().chosen()).toBe(false);
  });

  it("takes a click in an open menu, and one that comes as the menu closes", () => {
    const { menu, clock, chosen } = start();
    menu.emit("menu-will-show");
    expect(chosen()).toBe(true);
    menu.emit("menu-will-close");
    clock.ms += 100;
    expect(chosen()).toBe(true);
    clock.ms += 1000;
    expect(chosen()).toBe(false);
  });
});

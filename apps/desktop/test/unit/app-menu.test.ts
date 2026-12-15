/**
 * The native application menu: none on Linux and Windows (the app draws its own menu bar), and
 * on macOS the minimum the system routes keys through (Cmd+Q, Cmd+H, Cmd+C/V/X/A in text fields).
 */
import { describe, expect, it } from "vitest";
import { appMenuTemplate } from "../../src/main/app-menu.js";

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

  it("leaves undo and redo to the app's commands (its history, not the text field's)", () => {
    const r = roles(appMenuTemplate("darwin") ?? []);
    expect(r).not.toContain("undo");
    expect(r).not.toContain("redo");
  });
});

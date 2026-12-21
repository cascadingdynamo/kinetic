/**
 * The native application menu: none on Linux and Windows (the app draws its own menu bar). On
 * macOS first the minimum the system routes keys through (Cmd+Q, Cmd+H, Cmd+Z/C/V/X/A in text
 * fields), then the page's menus with the system's own items in their usual places.
 */
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  acceleratorOf,
  appMenuTemplate,
  chosenInMenu,
  createSystemMenu,
  systemMenuTemplate,
} from "../../src/main/app-menu.js";
import {
  STANDARD_ITEMS,
  type SystemMenu,
  type SystemMenuItem,
} from "../../src/shared/system-menu.js";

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

const command = (id: string, more: Partial<SystemMenuItem> = {}): SystemMenuItem => ({
  id,
  label: id,
  disabled: false,
  ...more,
});
const model = (o: { file?: SystemMenuItem[]; undoOff?: boolean; editing?: boolean } = {}) =>
  ({
    menus: [
      { id: "Settings", label: "Kinetic", items: [command("app.settings", { key: "Ctrl+," })] },
      { id: "File", label: "File", items: o.file ?? [command("file.new", { key: "Ctrl+N" })] },
      {
        id: "Edit",
        label: "Edit",
        items: [
          command("app.undo", { key: "Ctrl+Z", inField: "undo", disabled: o.undoOff === true }),
          { separator: true },
          command("clip.split", { key: "S" }),
        ],
      },
      { id: "Window", label: "Window", items: [command("app.full", { checked: false })] },
      { id: "Help", label: "Help", items: [command("app.shortcuts", { key: "?" })] },
    ],
    editing: o.editing === true,
    standard: Object.fromEntries(STANDARD_ITEMS.map((i) => [i, `the ${i}`])),
  }) as SystemMenu;

describe("acceleratorOf", () => {
  it.each([
    ["Ctrl+K", "Cmd+K"],
    ["Ctrl+Alt+Shift+Z", "Cmd+Alt+Shift+Z"],
    ["Shift+ArrowLeft", "Shift+Left"],
    ["Space", "Space"],
    ["?", "?"],
    ["+", "Plus"],
    ["Ctrl++", "Cmd+Plus"],
    ["F11", "F11"],
  ])("%s is %s", (key, accelerator) => {
    expect(acceleratorOf(key)).toBe(accelerator);
  });

  it("leaves out a key that a menu can't show", () => {
    expect(acceleratorOf("Ctrl+é")).toBeUndefined();
    expect(acceleratorOf("AudioVolumeUp")).toBeUndefined();
  });
});

describe("systemMenuTemplate", () => {
  type Item = Electron.MenuItemConstructorOptions;
  const menuOf = (m: SystemMenu, title: string): Item[] =>
    systemMenuTemplate(m, () => {}).find((x) => x.label === title)?.submenu as Item[];
  const names = (items: Item[]) =>
    items.map((i) => i.id ?? i.role ?? (i.type === "separator" ? "|" : "?"));

  it("puts macOS's own items in their usual places, named by the page", () => {
    const m = model();
    expect(names(menuOf(m, "Kinetic")).join(" ")).toBe(
      "about | app.settings | services | hide hideOthers unhide | quit",
    );
    expect(names(menuOf(m, "File")).join(" ")).toBe("file.new | close");
    expect(names(menuOf(m, "Edit")).join(" ")).toBe(
      "app.undo | cut copy paste selectAll | clip.split",
    );
    expect(names(menuOf(m, "Window")).join(" ")).toBe("minimize zoom | app.full | front");
    expect(menuOf(m, "Kinetic")[0]?.label).toBe("the about");
    const roles = systemMenuTemplate(m, () => {}).map((x) => x.role);
    expect(roles).toEqual([undefined, undefined, undefined, "window", "help"]);
  });

  it("gives Cmd+W to Close Window, unless a command that can run now has it", () => {
    const close = (disabled: boolean) => {
      const items = menuOf(
        model({ file: [command("editor.close", { key: "Ctrl+W", disabled })] }),
        "File",
      );
      return [items[0]?.accelerator, items.at(-1)?.accelerator];
    };
    // undefined on the role: its own Cmd+W
    expect(close(true)).toEqual([undefined, undefined]);
    expect(close(false)).toEqual(["Cmd+W", ""]);
  });

  it("has the field's own Undo while a text field has the focus, never both", () => {
    const shown = (editing: boolean) =>
      menuOf(model({ editing }), "Edit")
        .filter((i) => i.id?.endsWith("undo"))
        .map((i) => i.id);
    expect(shown(false)).toEqual(["app.undo"]);
    expect(shown(true)).toEqual(["field:app.undo"]);
  });

  it("keeps an & in a name", () => {
    const m = model({ file: [command("file.recent", { label: "Open Recent: R&D" })] });
    expect(menuOf(m, "File")[0]?.label).toBe("Open Recent: R&&D");
  });
});

describe("createSystemMenu", () => {
  type Item = Electron.MenuItemConstructorOptions;
  class FakeMenu extends EventEmitter {
    readonly items: Item[];
    constructor(template: Item[]) {
      super();
      this.items = template.flatMap((m) => m.submenu as Item[]).map((i) => ({ ...i }));
    }
    getMenuItemById(id: string) {
      return this.items.find((i) => i.id === id) ?? null;
    }
  }
  const start = () => {
    const menus: FakeMenu[] = [];
    const ran: string[] = [];
    const show = createSystemMenu({
      build: (template) => new FakeMenu(template) as unknown as Electron.Menu,
      set: (m) => menus.push(m as unknown as FakeMenu),
      run: (id) => ran.push(id),
    });
    const item = (id: string) => menus.at(-1)?.getMenuItemById(id) as Item;
    const click = (id: string) => (item(id).click as () => void)();
    return { menus, ran, show, item, click };
  };

  it("changes what is greyed or ticked in the menu that is there", () => {
    const { menus, show, item } = start();
    show(model());
    show(model({ undoOff: true }));
    expect(menus).toHaveLength(1);
    expect(item("app.undo")).toMatchObject({ enabled: false });
  });

  // macOS takes a key's item from the menu as built: a hidden Undo changed later kept Cmd+Z
  it("makes a new menu when a field gets or loses the focus", () => {
    const { menus, show, item } = start();
    show(model());
    show(model({ editing: true }));
    expect(menus).toHaveLength(2);
    expect(item("app.undo")).toBeNull();
    expect(item("field:app.undo")).toMatchObject({ role: "undo" });
  });

  it("makes a new menu when the items change", () => {
    const { menus, show } = start();
    show(model());
    show(model({ file: [command("file.open")] }));
    expect(menus).toHaveLength(2);
  });

  it("runs an item chosen in the open menu, and not for its key", () => {
    const { menus, ran, show, click } = start();
    show(model());
    click("file.new");
    expect(ran).toEqual([]);
    menus[0]?.emit("menu-will-show");
    click("file.new");
    expect(ran).toEqual(["file.new"]);
  });

  it("runs an item chosen in a menu that a newer one replaced while it was open", () => {
    const { menus, ran, show } = start();
    show(model());
    menus[0]?.emit("menu-will-show");
    show(model({ file: [command("file.open")] }));
    const old = menus[0]?.getMenuItemById("file.new") as Item;
    (old.click as () => void)();
    expect(ran).toEqual(["file.new"]);
  });

  it("a click leaves the tick as the page has it", () => {
    const { show, item, click } = start();
    show(model());
    item("app.full").checked = true; // Electron flips it before the click
    click("app.full");
    expect(item("app.full").checked).toBe(false);
  });
});

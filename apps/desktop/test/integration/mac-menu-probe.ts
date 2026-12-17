/**
 * A native macOS menu for app-mac-menu.test.ts: items with keys the app's page handles, leaves or
 * types, and what reached each one. It tests what Electron and macOS do with a key that a menu
 * item shows, which the Mac menu bar relies on (`chosenInMenu`, app-menu.ts).
 */
import { app, type BrowserWindow, Menu } from "electron";
import { chosenInMenu } from "../../src/main/app-menu.js";

export type MacMenuOp = "install" | "front" | "log" | "editing" | "notEditing";

/** One thing the menu heard, in order. `chosen`: `chosenInMenu`'s answer at the click. */
export interface MacMenuEvent {
  what: "show" | "close" | "click";
  item?: string;
  chosen?: boolean;
  byKey?: boolean;
  ms: number;
}

const heard: MacMenuEvent[] = [];
let chosen: () => boolean = () => false;

const probe = (item: string, accelerator?: string): Electron.MenuItemConstructorOptions => ({
  id: item,
  label: item,
  ...(accelerator ? { accelerator } : {}),
  click: (_i, _w, e) => {
    heard.push({
      what: "click",
      item,
      chosen: chosen(),
      byKey: e.triggeredByAccelerator === true,
      ms: Date.now(),
    });
  },
});

function install(): void {
  const menu = Menu.buildFromTemplate([
    { role: "appMenu" },
    {
      label: "Edit",
      submenu: [
        probe("AppUndo", "Cmd+Z"),
        // a hidden item's key must not work, or it would take the visible one's
        { id: "FieldUndo", role: "undo", visible: false, acceleratorWorksWhenHidden: false },
      ],
    },
    {
      label: "Probe",
      submenu: [
        probe("First"),
        // the page runs it (the palette)
        probe("Handled", "Cmd+K"),
        // no command has it
        probe("Unbound", "Cmd+Shift+Y"),
        probe("PlainJ", "J"),
        probe("PlainLeft", "Left"),
        probe("PlainSpace", "Space"),
      ],
    },
  ]);
  chosen = chosenInMenu(menu);
  menu.on("menu-will-show", () => heard.push({ what: "show", ms: Date.now() }));
  menu.on("menu-will-close", () => heard.push({ what: "close", ms: Date.now() }));
  Menu.setApplicationMenu(menu);
}

export function macMenu(win: BrowserWindow, op: MacMenuOp): unknown {
  switch (op) {
    case "install":
      install();
      return true;
    case "front":
      win.show();
      app.focus({ steal: true });
      win.focus();
      win.webContents.focus();
      return { pid: process.pid, focused: win.isFocused() };
    case "log":
      return heard.splice(0);
    case "editing":
    case "notEditing": {
      const menu = Menu.getApplicationMenu();
      const field = menu?.getMenuItemById("FieldUndo");
      const own = menu?.getMenuItemById("AppUndo");
      if (!field || !own) throw new Error("macMenu: install first");
      field.visible = op === "editing";
      own.visible = op !== "editing";
      return true;
    }
  }
}

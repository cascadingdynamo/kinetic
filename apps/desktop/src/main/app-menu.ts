import type { MenuItemConstructorOptions } from "electron";

/**
 * The native application menu, or null for none. Linux and Windows: none, the app draws its own
 * menu bar and Electron's default would show a second one above it. macOS: the system menu bar is
 * outside the window, and macOS sends Cmd+Q, Cmd+H and the text editing keys (Cmd+C/V/X/A)
 * through it, so it holds those. Undo and redo stay out: Cmd+Z is the app's command (its history).
 * Labels come from the roles, in the system's language.
 */
export function appMenuTemplate(platform: NodeJS.Platform): MenuItemConstructorOptions[] | null {
  if (platform !== "darwin") return null;
  return [
    { role: "appMenu" },
    {
      role: "editMenu",
      submenu: [{ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }],
    },
  ];
}

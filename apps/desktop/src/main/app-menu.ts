import type { Menu, MenuItemConstructorOptions } from "electron";
import type { StandardItem, SystemMenu, SystemMenuItem } from "../shared/system-menu.js";

/**
 * The native application menu until the page has sent its own, or null for none. Linux and
 * Windows: none, the app draws its own menu bar and Electron's default would show a second one
 * above it. macOS: the system menu bar is the only one, and macOS sends Cmd+Q, Cmd+H and the text
 * editing keys (Cmd+Z/C/V/X/A) through it, so it holds those from the start. The roles' labels
 * are Electron's own, in English whatever the system's language.
 */
export function appMenuTemplate(platform: NodeJS.Platform): MenuItemConstructorOptions[] | null {
  if (platform !== "darwin") return null;
  return [
    { role: "appMenu" },
    {
      role: "editMenu",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
  ];
}

/** How long after the menus close a click still counts as chosen in them (macOS may close the menu
    before it sends the click). */
const CHOSEN_MS = 250;

/**
 * Whether a click on an item of `menu` was made in an open menu, by mouse, Return or VoiceOver,
 * and not by the item's key. On macOS a shown key always works (`registerAccelerator` is for
 * Windows and Linux only), and Electron's `triggeredByAccelerator` is true for Return too. The
 * page is the one place that runs keys, so a click outside an open menu is dropped.
 */
export function chosenInMenu(menu: Pick<Menu, "on">, now: () => number = Date.now): () => boolean {
  let open = false;
  let closedAt = Number.NEGATIVE_INFINITY;
  menu.on("menu-will-show", () => {
    open = true;
  });
  menu.on("menu-will-close", () => {
    open = false;
    closedAt = now();
  });
  return () => open || now() - closedAt < CHOSEN_MS;
}

/** The registry's names of keys that Electron names otherwise. */
const KEY_NAMES: Record<string, string> = {
  "+": "Plus",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
};
const NAMED = /^(Space|Tab|Enter|Escape|Delete|Backspace|Home|End|PageUp|PageDown|F\d{1,2})$/;

/** A registry key ("Ctrl+Shift+K") as Electron writes it for a Mac; undefined when a menu can't
    show it. */
export function acceleratorOf(key: string): string | undefined {
  // the last "+" that joins; a "+" at the end is the key itself
  const at = key.length < 2 ? 0 : key.lastIndexOf("+", key.length - 2) + 1;
  const name = key.slice(at);
  const known = KEY_NAMES[name] ?? (NAMED.test(name) || /^[!-~]$/.test(name) ? name : undefined);
  return known && key.slice(0, at).replace("Ctrl+", "Cmd+") + known;
}

/** Closes the window in front (as its red button does), unless an item of the page has the key. */
const CLOSE_KEY = "Ctrl+W";

/** Electron reads "&" in a label as a mark for Windows. */
const label = (text: string) => text.replaceAll("&", "&&");
const fieldId = (id: string) => `field:${id}`;
const SEPARATOR: MenuItemConstructorOptions = { type: "separator" };

/**
 * The Mac's menu bar: the page's menus (`SystemMenu`) with macOS's own items in their usual
 * places. `click` gets the id of the command whose item was clicked.
 */
export function systemMenuTemplate(
  menu: SystemMenu,
  click: (commandId: string) => void,
): MenuItemConstructorOptions[] {
  const standard = (...roles: StandardItem[]): MenuItemConstructorOptions[] =>
    roles.map((role) => ({ role, label: label(menu.standard[role]) }));
  const closeTaken = menu.menus.some((m) =>
    m.items.some((e) => "id" in e && !e.disabled && e.key === CLOSE_KEY),
  );
  const item = (e: SystemMenuItem): MenuItemConstructorOptions[] => {
    const shown = e.key === CLOSE_KEY && e.disabled ? undefined : e.key;
    const accelerator = shown && acceleratorOf(shown);
    const own: MenuItemConstructorOptions = {
      id: e.id,
      label: label(e.label),
      enabled: !e.disabled,
      ...(e.checked !== undefined ? { type: "checkbox", checked: e.checked } : {}),
      ...(accelerator ? { accelerator } : {}),
      click: () => click(e.id),
    };
    if (!e.inField) return [own];
    // the two share a key, and only the one that shows may have it
    return [
      { ...own, visible: !menu.editing, acceleratorWorksWhenHidden: false },
      {
        id: fieldId(e.id),
        role: e.inField,
        label: label(e.label),
        visible: menu.editing,
        acceleratorWorksWhenHidden: false,
      },
    ];
  };
  return menu.menus.map((m) => {
    const items = m.items.flatMap((e) => ("separator" in e ? [SEPARATOR] : item(e)));
    const submenu = { label: label(m.label), submenu: items };
    switch (m.id) {
      case "Settings":
        submenu.submenu = [
          ...standard("about"),
          SEPARATOR,
          ...items,
          SEPARATOR,
          ...standard("services"),
          SEPARATOR,
          ...standard("hide", "hideOthers", "unhide"),
          SEPARATOR,
          ...standard("quit"),
        ];
        return submenu;
      case "File":
        submenu.submenu = [
          ...items,
          SEPARATOR,
          ...standard("close").map((c) =>
            // an empty key, or the role would bring its own
            closeTaken ? { ...c, accelerator: "" } : c,
          ),
        ];
        return submenu;
      case "Edit": {
        const at = items.indexOf(SEPARATOR);
        const history = at < 0 ? items : items.slice(0, at);
        submenu.submenu = [
          ...history,
          SEPARATOR,
          ...standard("cut", "copy", "paste", "selectAll"),
          ...(at < 0 ? [] : items.slice(at)),
        ];
        return submenu;
      }
      case "Window":
        submenu.submenu = [
          ...standard("minimize", "zoom"),
          SEPARATOR,
          ...items,
          SEPARATOR,
          ...standard("front"),
        ];
        return { ...submenu, role: "window" };
      case "Help":
        return { ...submenu, role: "help" };
      default:
        return submenu;
    }
  });
}

/** What a menu is made of, apart from what `update` changes in place. */
const shapeOf = (template: MenuItemConstructorOptions[]): string =>
  JSON.stringify(template, (key, value) =>
    key === "enabled" || key === "checked" || key === "visible" ? undefined : value,
  );

/**
 * Draws the page's menus in the menu bar: `show` with what they hold now. What is greyed, ticked
 * or meant for a text field changes in the menu that is there, so an open one follows; anything
 * else makes a new menu, which macOS takes once the open one has closed. `run` gets the command
 * of an item chosen in an open menu, never of a pressed key (`chosenInMenu`).
 */
export function createSystemMenu(o: {
  build: (template: MenuItemConstructorOptions[]) => Menu;
  set: (menu: Menu) => void;
  run: (commandId: string) => void;
}): (menu: SystemMenu) => void {
  let shape: string | undefined;
  let built: Menu | undefined;
  let now: SystemMenu | undefined;
  const update = () => {
    if (!built || !now) return;
    for (const e of now.menus.flatMap((m) => m.items)) {
      if ("separator" in e) continue;
      const own = built.getMenuItemById(e.id);
      if (!own) continue;
      own.enabled = !e.disabled;
      if (e.checked !== undefined) own.checked = e.checked;
      const field = e.inField && built.getMenuItemById(fieldId(e.id));
      if (!field) continue;
      own.visible = !now.editing;
      field.visible = now.editing;
    }
  };
  return (menu) => {
    now = menu;
    // each menu's own: an open one still runs what is chosen in it after a newer one replaced it
    let chosen: () => boolean = () => false;
    const template = systemMenuTemplate(menu, (id) => {
      // Electron has flipped the tick of an on/off item: the page says what it is
      update();
      if (chosen()) o.run(id);
    });
    const next = shapeOf(template);
    if (next === shape) {
      update();
      return;
    }
    shape = next;
    built = o.build(template);
    chosen = chosenInMenu(built);
    o.set(built);
  };
}

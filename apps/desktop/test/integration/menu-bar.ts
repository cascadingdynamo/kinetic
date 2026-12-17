/**
 * The app's menus for a test, where the system has them: the row in the window (clicked), or on a
 * Mac the system's menu bar, read and chosen from in main (`AppHarness.menuBar`). On a Mac no menu
 * opens on screen: `openMenu` only waits until the native items are what the page says they
 * should be (it gathers its changes before it sends them).
 */
import { expect } from "vitest";
import type { SystemMenu } from "../../src/shared/system-menu.js";
import { type AppHarness, INPUT_WAIT_MS, type NativeMenu, press } from "./app-harness.js";

/** Whether the window has a row of menus. */
export const MENU_ROW = process.platform !== "darwin";

/** A button outside the dock that the keyboard reaches: the row's first, else one of the start
    screen's or the status bar's. */
export const FIRST_CONTROL = MENU_ROW
  ? ".k-menubar-btn"
  : "[data-start-screen] button, .k-statusbar button";

/** An item of an open menu; `checked` only for an on/off item. */
export type MenuBarItem = Omit<NativeMenu["items"][number], "id">;

const TITLES = "[...document.querySelectorAll('.k-menubar-btn')]";
const menuOf = (title: string) =>
  `document.querySelector('[role=menu][aria-label=${JSON.stringify(title)}]')`;

/** The Mac's menus, once they hold what the page says. */
async function nativeMenus(a: AppHarness): Promise<NativeMenu[]> {
  let native: NativeMenu[] = [];
  await expect
    .poll(
      async () => {
        const page = (await a.ui("window.__kineticTest.systemMenu()")) as SystemMenu;
        const wanted = page.menus.map((m) => ({
          title: m.label,
          items: m.items.flatMap((e) =>
            // the field's own Undo (a role) stands in for the command's while a field has the focus
            "separator" in e || (e.inField !== undefined && page.editing)
              ? []
              : [
                  {
                    id: e.id,
                    label: e.label,
                    off: e.disabled,
                    ...(e.checked !== undefined ? { checked: e.checked } : {}),
                  },
                ],
          ),
        }));
        native = await a.menuBar();
        // in one order of members, so equal menus are equal text
        return JSON.stringify(native) === JSON.stringify(wanted);
      },
      { timeout: INPUT_WAIT_MS, message: "the Mac's menu bar holds what the page says" },
    )
    .toBe(true);
  return native;
}

/** The menus' titles, in order. */
export async function menuTitles(a: AppHarness): Promise<string[]> {
  if (!MENU_ROW) return (await nativeMenus(a)).map((m) => m.title);
  return (await a.ui(`${TITLES}.map(b => b.textContent)`)) as string[];
}

/** Opens a menu by its title, with a click; its items. */
export async function openMenu(a: AppHarness, title: string): Promise<MenuBarItem[]> {
  if (!MENU_ROW) {
    const menu = (await nativeMenus(a)).find((m) => m.title === title);
    if (!menu) throw new Error(`The menu bar has no "${title}"`);
    return menu.items.map(({ id: _id, ...item }) => item);
  }
  await a.ui(`${TITLES}.find(b => b.textContent === ${JSON.stringify(title)}).click()`);
  await a.waitFor(`!!${menuOf(title)}`, { label: `the ${title} menu opened` });
  return (await a.ui(
    `[...${menuOf(title)}.querySelectorAll('[role^=menuitem]')].map(b => ({
      label: b.querySelector('.k-menu-label').textContent,
      off: b.getAttribute('aria-disabled') === 'true' || b.disabled === true,
      ...(b.hasAttribute('aria-checked') ? { checked: b.getAttribute('aria-checked') === 'true' } : {}),
    }))`,
  )) as MenuBarItem[];
}

/** Chooses the item with this label, with a click; opens its menu first unless it is open. */
export async function chooseMenuItem(a: AppHarness, title: string, label: string): Promise<void> {
  if (!MENU_ROW) {
    const menu = (await nativeMenus(a)).find((m) => m.title === title);
    const item = menu?.items.find((i) => i.label === label);
    expect(item, `${title} > ${label}`).toMatchObject({ off: false });
    await a.menuBar(item?.id);
    return;
  }
  if (!(await a.ui(`!!${menuOf(title)}`))) await openMenu(a, title);
  const ok = await a.ui(
    `(() => { const b = [...${menuOf(title)}.querySelectorAll('[role^=menuitem]')]
       .find(b => b.querySelector('.k-menu-label').textContent === ${JSON.stringify(label)});
       if (!b || b.getAttribute('aria-disabled') === 'true') return false; b.click(); return true; })()`,
  );
  expect(ok, `${title} > ${label}`).toBe(true);
}

/** Closes the open menu with Escape. */
export async function closeMenu(a: AppHarness): Promise<void> {
  if (!MENU_ROW) return;
  press(a, "Escape");
  await a.waitFor("!document.querySelector('[role=menu]')", { label: "the menu closed" });
}

/** Puts the focus right before the window's content: the next Tab goes into the start screen, or
    into the dock when a project is open. */
export async function focusBeforeContent(a: AppHarness): Promise<void> {
  await a.ui(
    MENU_ROW
      ? `${TITLES}.at(-1).focus()`
      : "(() => { const m = document.querySelector('main.k-dock'); m.tabIndex = -1; m.focus(); })()",
  );
}

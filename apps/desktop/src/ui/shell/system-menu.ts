/**
 * The Mac's menu bar: sends main what the menus hold now (`menuEntries`, the same definition the
 * row in the window draws elsewhere), again whenever that changes, and runs the command a click
 * names in the window that has the focus. Main draws it (main/app-menu.ts). The page keeps
 * running the keys (`installKeyHandler`); the menu only shows them.
 */

import { t } from "../../shared/strings/index.js";
import {
  STANDARD_ITEMS,
  type StandardItem,
  type SystemMenu,
  type SystemMenuEntry,
} from "../../shared/system-menu.js";
import {
  type Command,
  getCommands,
  isTextEntry,
  menuName,
  runCommand,
  runsInWindow,
  subscribeCommands,
} from "../commands/registry.js";
import { modalOpen, subscribeHolds } from "../look/kit/close-guard.js";
import { subscribeCommandInputs } from "../palette/live.js";
import { currentWindowKey, runInWindow, windowDocument } from "../window-scope.js";
import { subscribeWindows } from "../windows/index.js";
import { liveCategories, menuBarCategories, menuEntries } from "./menu-model.js";

/** On a Mac Settings comes first, right under About, with "…" as in every Mac app, then Check for
    Updates beside it; after them the Kinetic menu's other items in their own order. */
const FIRST_IN_APP_MENU = "app.settings";
const APP_MENU_HEAD = [FIRST_IN_APP_MENU, "app.checkUpdates"];

/** The commands a text field's own Undo and Redo stand in for while it has the focus. */
const IN_FIELD: Record<string, "undo" | "redo"> = {
  "app.undo": "undo",
  "app.redo": "redo",
  "settings.undo": "undo",
  "settings.redo": "redo",
};

const STANDARD: Record<StandardItem, () => string> = {
  about: () => t("menu.mac.about"),
  services: () => t("menu.mac.services"),
  hide: () => t("menu.mac.hide"),
  hideOthers: () => t("menu.mac.hideOthers"),
  unhide: () => t("menu.mac.showAll"),
  quit: () => t("menu.mac.quit"),
  close: () => t("menu.mac.closeWindow"),
  cut: () => t("menu.mac.cut"),
  copy: () => t("menu.mac.copy"),
  paste: () => t("menu.mac.paste"),
  selectAll: () => t("menu.mac.selectAll"),
  minimize: () => t("menu.mac.minimize"),
  zoom: () => t("menu.mac.zoom"),
  front: () => t("menu.mac.front"),
};

/** Whether a dialog covers the window's content, as the row in the window would be covered. */
const covered = (doc: Document | undefined): boolean =>
  modalOpen() || (doc?.querySelector("dialog:modal") ?? null) !== null;

/** `c` as the window `at` has it. Where it doesn't run, the command with its key there stands in
    (Settings' own Undo in the Settings window), else it shows no key: another item may use it. */
function inWindow(c: Command, at: string): Command {
  if (runsInWindow(c, at)) return c;
  const { shortcut, ...rest } = c;
  const there = getCommands().find(
    (o) =>
      shortcut !== undefined &&
      o.category === c.category &&
      o.shortcut === shortcut &&
      runsInWindow(o, at),
  );
  return there ?? rest;
}

/** What the menu bar holds now, for the window that has the focus. */
export function systemMenu(): SystemMenu {
  const at = currentWindowKey();
  const doc = windowDocument(at);
  const off = covered(doc);
  // always there on a Mac: its Edit menu serves every text field, Window lists the windows
  const always = new Set([...liveCategories(), "File", "Window", "Help"] as const);
  const menus = menuBarCategories(always, true).map((id) => {
    const items = menuEntries(id, at, (c) => inWindow(c, at)).map((e) => {
      if ("separator" in e) return e;
      const inField = IN_FIELD[e.id];
      return {
        ...e,
        disabled: e.disabled || off,
        ...(e.id === FIRST_IN_APP_MENU ? { label: t("menu.mac.settings") } : {}),
        ...(inField ? { inField } : {}),
      };
    });
    // the head's items first, in its order; the sort keeps the rest's order
    const rank = (e: SystemMenuEntry) => {
      const at = "id" in e ? APP_MENU_HEAD.indexOf(e.id) : -1;
      return at < 0 ? APP_MENU_HEAD.length : at;
    };
    items.sort((a, b) => rank(a) - rank(b));
    return { id, label: menuName(id), items };
  });
  return {
    menus,
    editing: isTextEntry(doc?.activeElement),
    standard: Object.fromEntries(STANDARD_ITEMS.map((i) => [i, STANDARD[i]()])) as Record<
      StandardItem,
      string
    >,
  };
}

/** How long changes gather before main is told: playback alone moves the store every frame. */
const GATHER_MS = 100;

/** Keeps main's menu bar as the page has it, and runs what is chosen there; returns the stop. */
export function startSystemMenu(bridge = window.kinetic.menu): () => void {
  let sent = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = () => {
    timer = undefined;
    const menu = systemMenu();
    const now = JSON.stringify(menu);
    if (now === sent) return;
    sent = now;
    // main refused it (an extension's endless title, say): the next change tries again
    bridge.show(menu).catch(() => {
      sent = "";
    });
  };
  const changed = () => {
    timer ??= setTimeout(send, GATHER_MS);
  };
  // the focus and the dialogs of the window the menu is for
  let doc: Document | undefined;
  const EVENTS = ["focusin", "focusout", "toggle"] as const;
  const follow = (next: Document | undefined) => {
    if (next === doc) return;
    for (const ev of EVENTS) doc?.removeEventListener(ev, changed, true);
    doc = next;
    for (const ev of EVENTS) doc?.addEventListener(ev, changed, true);
  };
  const windowMoved = () => {
    follow(windowDocument(currentWindowKey()));
    changed();
  };
  const offs = [
    subscribeCommands(changed),
    subscribeCommandInputs(changed),
    subscribeHolds(changed),
    subscribeWindows(windowMoved),
    bridge.onRun((id) => {
      const at = currentWindowKey();
      // the menu may be a moment behind the page
      if (covered(windowDocument(at))) return;
      runInWindow(at, () => void runCommand(id).catch(() => {}));
    }),
  ];
  follow(windowDocument(currentWindowKey()));
  send();
  return () => {
    clearTimeout(timer);
    follow(undefined);
    for (const off of offs) off();
  };
}

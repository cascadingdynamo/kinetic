/** What the page sends for the Mac's menu bar, when, and what a click there runs. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SystemMenu, SystemMenuSchema } from "../../src/shared/system-menu.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import {
  type Command,
  commandStatesChanged,
  registerCommand,
} from "../../src/ui/commands/registry.js";
import { holdClose } from "../../src/ui/look/kit/close-guard.js";
import { clearSettingsUndo } from "../../src/ui/settings/undo.js";
import { startSystemMenu, systemMenu } from "../../src/ui/shell/system-menu.js";
import { setWindowScope } from "../../src/ui/window-scope.js";

const offs: (() => void)[] = [];
/** The document of the window with the focus: what has the focus, and whether a dialog is open. */
const doc = Object.assign(new EventTarget(), {
  activeElement: null as unknown,
  dialog: false,
  querySelector: () => (doc.dialog ? {} : null),
});
let at = "main";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {
    addEventListener: () => {},
    kinetic: {
      window: { isFullScreen: async () => false },
      windows: {},
      diagnostics: { send: () => {} },
    },
  });
  vi.stubGlobal("document", doc);
  at = "main";
  doc.activeElement = null;
  doc.dialog = false;
});
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const command = (c: Partial<Command> & { id: string }) =>
  offs.push(registerCommand({ title: c.id, category: "Help", run: () => {}, ...c }));
const start = () => {
  const sent: SystemMenu[] = [];
  let run: (id: string) => void = () => {};
  offs.push(
    startSystemMenu({
      show: async (m) => void sent.push(m),
      onRun: (cb) => {
        run = cb;
        return () => {};
      },
    }),
  );
  // after the start: it makes the page's window layer, which sets its own scope
  offs.push(
    setWindowScope({
      current: () => at,
      kindOf: (k) => k,
      documentOf: () => doc as unknown as Document,
      drawsUi: () => true,
      focus: () => {},
    }),
  );
  return { sent, click: (id: string) => run(id) };
};
const item = (m: SystemMenu | undefined, id: string) =>
  m?.menus.flatMap((x) => x.items).find((e) => "id" in e && e.id === id);

describe("systemMenu", () => {
  it("is what main takes, with Settings and Check for Updates first in the Kinetic menu and Edit always there", () => {
    offs.push(registerDefaultCommands());
    const m = systemMenu();
    expect(SystemMenuSchema.parse(m)).toEqual(m);
    expect(m.menus.map((x) => x.id)).toEqual(["Settings", "File", "Edit", "Window", "Help"]);
    expect(m.menus[0]?.items.map((e) => ("id" in e ? [e.id, e.label] : "|"))).toEqual([
      ["app.settings", "Settings…"],
      ["app.checkUpdates", "Check for Updates"],
      ["app.palette", "Command Palette"],
    ]);
    expect(item(m, "app.undo")).toMatchObject({ key: "Ctrl+Z", disabled: true, inField: "undo" });
  });

  it("in the Settings window Undo is Settings' own", () => {
    offs.push(registerDefaultCommands());
    start();
    at = "settings";
    const m = systemMenu();
    expect(item(m, "settings.undo")).toMatchObject({ key: "Ctrl+Z", inField: "undo" });
    expect(item(m, "app.undo")).toBeUndefined();
  });

  it("shows no key for a command that doesn't run in the window", () => {
    command({ id: "zz.main", shortcut: "Ctrl+9", windows: "main" });
    start();
    expect(item(systemMenu(), "zz.main")).toMatchObject({ key: "Ctrl+9" });
    at = "settings";
    expect(item(systemMenu(), "zz.main")).toEqual({
      id: "zz.main",
      label: "zz.main",
      disabled: true,
    });
  });

  it("greys the commands behind a dialog or a question", () => {
    command({ id: "zz.any" });
    start();
    expect(item(systemMenu(), "zz.any")).toMatchObject({ disabled: false });
    doc.dialog = true;
    expect(item(systemMenu(), "zz.any")).toMatchObject({ disabled: true });
    doc.dialog = false;
    offs.push(holdClose(() => {}));
    expect(item(systemMenu(), "zz.any")).toMatchObject({ disabled: true });
  });
});

describe("startSystemMenu", () => {
  it("sends the menus at once, then what changed, gathered, and nothing when nothing did", () => {
    let on = false;
    command({ id: "zz.tick", checked: () => on });
    const { sent } = start();
    expect(sent).toHaveLength(1);
    commandStatesChanged();
    vi.runAllTimers();
    expect(sent).toHaveLength(1);
    on = true;
    commandStatesChanged();
    commandStatesChanged();
    vi.runAllTimers();
    expect(sent).toHaveLength(2);
    expect(item(sent[1], "zz.tick")).toMatchObject({ checked: true });
  });

  it("follows what Settings can undo, which changes after the setting itself has", () => {
    let on = true;
    command({ id: "zz.undo", when: () => on });
    const { sent } = start();
    on = false;
    clearSettingsUndo();
    vi.runAllTimers();
    expect(item(sent.at(-1), "zz.undo")).toMatchObject({ disabled: true });
  });

  it("says when a text field has the focus", () => {
    const { sent } = start();
    doc.activeElement = { tagName: "TEXTAREA" };
    doc.dispatchEvent(new Event("focusin"));
    vi.runAllTimers();
    expect(sent.map((m) => m.editing)).toEqual([false, true]);
  });

  it("runs what was clicked, unless a dialog has opened over it", () => {
    const run = vi.fn();
    command({ id: "zz.run", run });
    const { click } = start();
    click("zz.run");
    expect(run).toHaveBeenCalledTimes(1);
    doc.dialog = true;
    click("zz.run");
    expect(run).toHaveBeenCalledTimes(1);
  });
});

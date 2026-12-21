/**
 * A text field's right-click menu (main/text-menu.ts), in the real window: the platform's edit
 * menu, by the mouse and by Shift+F10, only in a field, greyed by the field's state, and its Paste
 * pastes. The driver records each native menu instead of showing it (a shown one would hold the
 * test), and runs a chosen item as the menu does.
 */
import { afterEach, describe, expect, it } from "vitest";
import { type AppHarness, clickOn, editKey, launchApp, press, typeText } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

const FIELD = "[data-palette] input";

/** The menus recorded so far, once there are `n` (the menu opens after a clipboard read). */
async function menus(a: AppHarness, n: number) {
  for (let i = 0; i < 100; i++) {
    const m = await a.textMenus();
    if (m.length >= n) return m;
    await a.settle();
  }
  throw new Error(`expected ${n} text menus, got ${(await a.textMenus()).length}`);
}
const shown = (m: { role: string; enabled: boolean }[] | undefined) =>
  (m ?? []).map((i) => `${i.role.toLowerCase()}${i.enabled ? "" : "-"}`);

describe("the text field menu", () => {
  it("none off a field; in one the edit menu, greyed by state; Paste pastes; Shift+F10 opens it too", async () => {
    app = await launchApp({ size: [1280, 800] });
    // a right-click outside any field opens none
    await app.waitFor("!!document.querySelector('[data-start-screen]')");
    await clickOn(app, "[data-start-screen]", { button: "right" });
    await app.settle();
    await app.settle();
    expect(await app.textMenus()).toEqual([]);

    press(app, "K", ["control"]);
    await app.waitFor(`!!document.querySelector('${FIELD}')`);
    typeText(app, "abc");
    await app.waitFor(`document.querySelector('${FIELD}').value === "abc"`);
    // nothing selected: Cut, Copy and Delete greyed
    await app.ui(`(() => { const f = document.querySelector('${FIELD}');
      f.setSelectionRange(3, 3); return 0; })()`);
    await app.ui(`window.kinetic.clipboard.writeText("pasted").then(() => 0)`);
    await clickOn(app, FIELD, { button: "right" });
    const first = shown((await menus(app, 1))[0]);
    expect(first).toEqual(
      expect.arrayContaining(["cut-", "copy-", "paste", "delete-", "selectall"]),
    );
    expect(first.some((r) => r.startsWith("undo"))).toBe(true);
    expect(first.some((r) => r.startsWith("redo"))).toBe(true);

    // all selected: Cut and Copy on; Paste replaces the selection with the clipboard
    await app.textMenuClose();
    await editKey(app, "selectAll");
    await clickOn(app, FIELD, { button: "right" });
    const second = (await menus(app, 2))[1];
    expect(shown(second)).toEqual(expect.arrayContaining(["cut", "copy", "paste"]));
    expect(await app.textMenuRun("paste")).toBe(true);
    await app.waitFor(`document.querySelector('${FIELD}').value === "pasted"`);

    // Shift+F10 in the field opens the same menu
    press(app, "F10", ["shift"]);
    expect(shown((await menus(app, 3))[2])).toContain("paste");
  });

  it("one menu at a time, none from a held key's repeats; none in a disabled field", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.waitFor("!!document.querySelector('[data-start-screen]')");
    press(app, "K", ["control"]);
    await app.waitFor(`!!document.querySelector('${FIELD}')`);
    typeText(app, "abc");
    await app.waitFor(`document.querySelector('${FIELD}').value === "abc"`);

    // holding Shift+F10: one menu, and no second one while it is open
    // raw-key: a held key is a keyDown, its auto-repeats, then one keyUp; press() sends no repeat
    app.input({ type: "keyDown", keyCode: "F10", modifiers: ["shift"] });
    await menus(app, 1);
    // raw-key: its auto-repeat
    app.input({ type: "keyDown", keyCode: "F10", modifiers: ["shift", "isautorepeat"] });
    // raw-key: and its release
    app.input({ type: "keyUp", keyCode: "F10", modifiers: ["shift"] });
    press(app, "F10", ["shift"]);
    await clickOn(app, FIELD, { button: "right" });
    await app.settle();
    await app.settle();
    expect(await app.textMenus()).toHaveLength(1);
    // closed, the keyboard is still in the field and the next Shift+F10 opens a menu
    await app.textMenuClose();
    expect(await app.ui(`document.activeElement === document.querySelector('${FIELD}')`)).toBe(
      true,
    );
    press(app, "F10", ["shift"]);
    await menus(app, 2);
    await app.textMenuClose();

    // a disabled field gets none; a read-only one keeps Copy and Select All
    press(app, "Escape");
    await app.waitFor(`!document.querySelector('${FIELD}')`);
    await app.ui(`(() => {
      for (const [id, top, attr] of [["off", 0, "disabled"], ["ro", 40, "readonly"]]) {
        const f = document.createElement("input");
        f.id = id;
        f.value = "text";
        f.setAttribute(attr, "");
        f.style.cssText = "position:fixed;left:0;top:" + top + "px;z-index:99999";
        document.body.append(f);
      }
      return 0; })()`);
    await clickOn(app, "#off", { button: "right" });
    await clickOn(app, "#ro", { button: "right" });
    const ro = shown((await menus(app, 3))[2]);
    expect(ro).toEqual(expect.arrayContaining(["paste-", "selectall"]));
    await app.settle();
    await app.settle();
    expect(await app.textMenus()).toHaveLength(3);
  });
});

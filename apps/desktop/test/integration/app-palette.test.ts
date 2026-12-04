/**
 * Running a command from the palette (Ctrl+K) that opens another overlay, in the real window: the
 * new overlay stays open with the keyboard where it says. A real Enter is a keyDown, a char (the
 * keypress, which activates a focused button) and a keyUp; the keypress must not reach the overlay
 * the command just opened.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});
const until = (a: AppHarness, js: string) => a.waitFor(js);
/** Two animation frames: any late close or focus move has happened. */
const frames = (a: AppHarness) =>
  a.ui("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))");
const PALETTE = "!!document.querySelector('[data-palette]')";
const SETTINGS = "!!document.querySelector('[data-settings]')";
const SHORTCUTS = "!!document.querySelector('[data-shortcut-list]')";
const UI_SCALE = "kinetic.appearance.uiScale";
const CONTROL = `[data-settings] [data-setting="${UI_SCALE}"] input`;
const SAVE_FIELD = "[data-save-preset] input";
const SAVED = `window.kinetic.settings.all().then(s => (s.user["kinetic.layout.presets"] ?? []).some(x => x.name === 'Mine'))`;
const FOCUSED_TEXT = "document.activeElement?.textContent";
const FOCUSED_ITEM =
  "document.activeElement?.closest('[role=menuitem]')?.querySelector('.k-menu-label')?.textContent";
const ACTIVE = "document.querySelector('.k-palette-item--active .k-palette-title')?.textContent";

/** Ctrl+K, the query typed, until `title` is the highlighted result. */
async function find(a: AppHarness, query: string, title: string) {
  press(a, "K", ["control"]);
  await until(a, "!!document.querySelector('[data-palette] input')");
  typeText(a, query);
  await until(a, `${ACTIVE} === ${JSON.stringify(title)}`);
}

/** Settings is open on Interface Size, its control holds the keyboard and is in view. */
async function onInterfaceSize(a: AppHarness) {
  await until(a, SETTINGS);
  await until(a, `document.activeElement === document.querySelector('${CONTROL}')`);
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
  await frames(a);
  expect(await a.ui(SETTINGS)).toBe(true);
  expect(await a.ui(PALETTE)).toBe(false);
  expect(await a.ui(`document.activeElement === document.querySelector('${CONTROL}')`)).toBe(true);
  expect(
    await a.ui(`(() => {
      const r = document.querySelector('${CONTROL}').getBoundingClientRect();
      const p = document.querySelector('.k-settings-pane').getBoundingClientRect();
      return r.top >= p.top && r.bottom <= p.bottom && r.height > 0;
    })()`),
  ).toBe(true);
}

describe("palette → another overlay", () => {
  it.each([
    ["no project", undefined],
    ["a project open", EXAMPLE_PROJECT],
  ])(
    "with %s: 'interface size' + Enter opens Settings on it, keyboard in its control",
    async (_, folder) => {
      app = await launchApp({ size: [1280, 800], ...(folder ? { folder } : {}) });
      if (folder) await until(app, "!!window.__kineticPreview?.store.getState().project");
      await find(app, "interface size", "Interface Size");
      press(app, "Enter");
      await onInterfaceSize(app);
    },
  );

  it("a click on the entry opens Settings on it", async () => {
    app = await launchApp({ size: [1280, 800] });
    await find(app, "interface size", "Interface Size");
    const css = (await app.ui(`(() => {
      const r = document.querySelector('.k-palette-item--active').getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`)) as [number, number];
    const zoom = await app.zoom();
    const [x, y] = [css[0] * zoom, css[1] * zoom];
    app.input({ type: "mouseMove", x, y });
    app.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    app.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await onInterfaceSize(app);
  });

  it("'keyboard shortcuts' + Enter opens the shortcut list, and it stays open", async () => {
    app = await launchApp({ size: [1280, 800] });
    await find(app, "keyboard shortcuts", "Keyboard Shortcuts");
    press(app, "Enter");
    await until(app, SHORTCUTS);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    await frames(app);
    expect(await app.ui(SHORTCUTS)).toBe(true);
    expect(await app.ui(PALETTE)).toBe(false);
    // the keyboard is in the list's dialog
    expect(await app.ui("!!document.activeElement?.closest('dialog[open]')")).toBe(true);
  });

  it.each([
    ["no project", undefined],
    ["a project open", EXAMPLE_PROJECT],
  ])(
    "with %s: saving a layout from the palette activates nothing and leaves the keyboard on the page",
    async (_, folder) => {
      app = await launchApp({ size: [1280, 800], ...(folder ? { folder } : {}) });
      if (folder) await until(app, "!!window.__kineticPreview?.store.getState().project");
      // a button holds the keyboard: an Enter keypress landing on it would open its menu
      await tabInto(app, ".k-menubar-btn");
      await find(app, "save layout", "Save Layout Preset…");
      press(app, "Enter");
      await until(app, `document.activeElement === document.querySelector('${SAVE_FIELD}')`);
      await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
      typeText(app, "Mine");
      press(app, "Enter");
      await until(app, SAVED);
      await until(app, "!document.querySelector('[data-save-preset]')");
      await app.settle();
      await frames(app);
      expect(await app.ui("document.querySelectorAll('[role=menu]').length")).toBe(0);
      expect(await app.ui("!!document.querySelector('dialog[open]')")).toBe(false);
      expect(await app.ui(PALETTE)).toBe(false);
      // the save dialog's opener (the palette's field) is gone: the keyboard goes to the active
      // panel, or with no project to the main region, never to the page's body
      expect(await app.ui("document.activeElement === document.body")).toBe(false);
      const where = folder ? "[data-dock]" : "main";
      expect(await app.ui(`!!document.activeElement?.closest(${JSON.stringify(where)})`)).toBe(
        true,
      );
    },
  );

  it("a held Enter that saves in a dialog's field never reaches the button that opened it", async () => {
    app = await launchApp({ size: [1280, 800] });
    // the Layout menu's title holds the keyboard; its menu opens the dialog
    await tabInto(app, ".k-menubar-btn");
    for (let i = 0; i < 12 && (await app.ui(FOCUSED_TEXT)) !== "Layout"; i++) {
      press(app, "Tab");
      await app.settle();
    }
    expect(await app.ui(FOCUSED_TEXT)).toBe("Layout");
    press(app, "Enter");
    await until(app, "!!document.querySelector('[role=menu]')");
    for (let i = 0; i < 24 && (await app.ui(FOCUSED_ITEM)) !== "Save Layout Preset…"; i++) {
      press(app, "Down");
      await app.settle();
    }
    expect(await app.ui(FOCUSED_ITEM)).toBe("Save Layout Preset…");
    press(app, "Enter");
    await until(app, `document.activeElement === document.querySelector('${SAVE_FIELD}')`);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    typeText(app, "Mine");
    // raw-key: a held Enter, its auto-repeats (each with its keypress), then its keyup
    app.input({ type: "keyDown", keyCode: "Return" });
    app.input({ type: "char", keyCode: "\r" });
    for (let i = 0; i < 3; i++) {
      app.input({ type: "keyDown", keyCode: "Return", modifiers: ["isautorepeat"] });
      app.input({ type: "char", keyCode: "\r", modifiers: ["isautorepeat"] });
    }
    app.input({ type: "keyUp", keyCode: "Return" });
    await until(app, SAVED);
    await until(app, "!document.querySelector('[data-save-preset]')");
    await app.settle();
    await frames(app);
    // the keyboard is back on Layout, which the repeats did not press again
    expect(await app.ui(FOCUSED_TEXT)).toBe("Layout");
    expect(await app.ui("document.querySelectorAll('[role=menu]').length")).toBe(0);
    expect(await app.ui("!!document.querySelector('dialog[open]')")).toBe(false);
  });
});

describe("a setting row", () => {
  // Review Focus 5: a setting's value changes while its row is shown; the dim value updates in
  // place without moving the title.
  it("a setting row's value updates in place; the title does not move", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] input')");
    typeText(app, "interface");
    await until(app, `${ACTIVE} === "Interface Size"`);
    const ROW = "document.querySelector('.k-palette-item--active')";
    const VALUE = `${ROW}?.querySelector('.k-palette-value')?.textContent`;
    // the title's edges and the section's right edge within the row, in CSS pixels: Interface
    // Size zooms the whole window, so the row's place on screen may change, never the slots in
    // it. The title's right edge moves if the value's width changes or the value moves.
    const EDGES = `(() => { const row = ${ROW}; const x0 = row.getBoundingClientRect().left;
      const t = row.querySelector('.k-palette-title').getBoundingClientRect();
      const c = row.querySelector('.k-palette-cat').getBoundingClientRect();
      return [t.left - x0, t.right - x0, c.right - x0]; })()`;
    await until(app, `${VALUE} === "100%"`);
    const before = (await app.ui(EDGES)) as number[];
    await app.ui(`window.kinetic.settings.set("user", "kinetic.appearance.uiScale", 1.1)`);
    await app.waitFor(`${VALUE} === "110%"`);
    const after = (await app.ui(EDGES)) as number[];
    // within half a pixel: the zoomed layout rounds to device pixels (8 reads 7.997 at 110%)
    for (const [i, x] of after.entries())
      expect(Math.abs(x - (before[i] as number)), String(i)).toBeLessThan(0.5);
    expect(await app.ui(ACTIVE)).toBe("Interface Size");
  });
});

describe("an entry that goes while it is highlighted", () => {
  // Review Focus 3: a recent project list rebuilt, an extension stopped
  it("a row whose command unregisters while highlighted: the highlight moves to a live row and Enter runs that row", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => {
      const api = window.__kineticTest.api;
      window.__ran = [];
      window.__offGone = api.registerCommand({ id: 'test.gone', title: 'Zqx Gone', category: 'View', run: () => window.__ran.push('gone') });
      api.registerCommand({ id: 'test.stay', title: 'Zqx Stay', category: 'View', run: () => window.__ran.push('stay') });
      return 0;
    })()`);
    await find(app, "zqx", "Zqx Gone");
    await app.ui("window.__offGone(), 0");
    await until(app, `${ACTIVE} === "Zqx Stay"`);
    press(app, "Enter");
    await until(app, "window.__ran.join() === 'stay'");
    await until(app, `!${PALETTE}`);
  });
});

describe("a held Enter on a menu item", () => {
  it("runs it once, and its repeats never reach the menu title it came from", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(
      "window.__kineticTest.api.registerCommand({ id: 'test.count', title: 'Count Once', category: 'View', run: () => { window.__runs = (window.__runs ?? 0) + 1; } }), 0",
    );
    await tabInto(app, ".k-menubar-btn");
    for (let i = 0; i < 12 && (await app.ui(FOCUSED_TEXT)) !== "View"; i++) {
      press(app, "Tab");
      await app.settle();
    }
    expect(await app.ui(FOCUSED_TEXT)).toBe("View");
    press(app, "Enter");
    await until(app, "!!document.querySelector('[role=menu]')");
    for (let i = 0; i < 30 && (await app.ui(FOCUSED_ITEM)) !== "Count Once"; i++) {
      press(app, "Down");
      await app.settle();
    }
    expect(await app.ui(FOCUSED_ITEM)).toBe("Count Once");
    // raw-key: Enter goes down and stays down: its keypress chooses the item
    app.input({ type: "keyDown", keyCode: "Return" });
    app.input({ type: "char", keyCode: "\r" });
    await until(app, "window.__runs === 1 && !document.querySelector('[role=menu]')");
    expect(await app.ui(FOCUSED_TEXT)).toBe("View");
    // from here on, count the key events that reach View, the opener the keyboard went back to:
    // a repeat that got there would press it (and, past the menu bar's 300 ms guard against a
    // click reopening the menu it just closed, open the menu again)
    await app.ui(`(() => { window.__atOpener = 0; const b = document.activeElement;
      for (const t of ["keydown", "keypress"]) b.addEventListener(t, () => window.__atOpener++);
      return 0; })()`);
    // raw-key: the held Enter's repeats (each with its keypress), then its keyup
    for (let i = 0; i < 2; i++) {
      app.input({ type: "keyDown", keyCode: "Return", modifiers: ["isautorepeat"] });
      app.input({ type: "char", keyCode: "\r", modifiers: ["isautorepeat"] });
    }
    app.input({ type: "keyUp", keyCode: "Return" });
    await app.settle();
    await frames(app);
    expect(await app.ui("window.__atOpener")).toBe(0);
    expect(await app.ui("document.querySelectorAll('[role=menu]').length")).toBe(0);
    expect(await app.ui("window.__runs")).toBe(1);
    expect(await app.ui(FOCUSED_TEXT)).toBe("View");
  });
});

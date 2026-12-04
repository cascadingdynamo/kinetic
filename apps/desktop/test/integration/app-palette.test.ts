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

  it("the Enter that saves in a dialog's field closes it and activates nothing else", async () => {
    app = await launchApp({ size: [1280, 800] });
    // a button holds the keyboard: an Enter keypress landing on it would open its menu
    await tabInto(app, ".k-menubar-btn");
    await find(app, "save layout", "Save Layout Preset…");
    press(app, "Enter");
    await until(
      app,
      "document.activeElement === document.querySelector('[data-save-preset] input')",
    );
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    typeText(app, "Mine");
    press(app, "Enter");
    await until(
      app,
      `window.kinetic.settings.all().then(s => (s.user["kinetic.layout.presets"] ?? []).some(x => x.name === 'Mine'))`,
    );
    await until(app, "!document.querySelector('[data-save-preset]')");
    await app.settle();
    await frames(app);
    expect(await app.ui("document.querySelectorAll('[role=menu]').length")).toBe(0);
    expect(await app.ui("!!document.querySelector('dialog[open]')")).toBe(false);
    expect(await app.ui(PALETTE)).toBe(false);
  });
});

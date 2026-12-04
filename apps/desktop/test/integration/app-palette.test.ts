/**
 * Running a command from the palette (Ctrl+K) that opens another overlay, in the real window: the
 * new overlay stays open with the keyboard where it says. A real Enter is a keyDown, a char (the
 * keypress, which activates a focused button) and a keyUp; the keypress must not reach the overlay
 * the command just opened.
 */
import { afterEach, describe, expect, it } from "vitest";
import { ANIMATIONS_DONE, type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

function press(a: AppHarness, keyCode: string, modifiers: "control"[] = []) {
  a.input({ type: "keyDown", keyCode, modifiers });
  if (keyCode.length === 1) a.input({ type: "char", keyCode, modifiers });
  a.input({ type: "keyUp", keyCode, modifiers });
}
/** Enter as a keyboard sends it: the char between keyDown and keyUp is the keypress. */
function enter(a: AppHarness) {
  a.input({ type: "keyDown", keyCode: "Return" });
  a.input({ type: "char", keyCode: "\r" });
  a.input({ type: "keyUp", keyCode: "Return" });
}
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
  for (const ch of query)
    if (ch === " ") {
      a.input({ type: "keyDown", keyCode: "Space" });
      a.input({ type: "char", keyCode: " " });
      a.input({ type: "keyUp", keyCode: "Space" });
    } else press(a, ch);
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
      enter(app);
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
    enter(app);
    await until(app, SHORTCUTS);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    await frames(app);
    expect(await app.ui(SHORTCUTS)).toBe(true);
    expect(await app.ui(PALETTE)).toBe(false);
    // the keyboard is in the list's dialog
    expect(await app.ui("!!document.activeElement?.closest('dialog[open]')")).toBe(true);
  });
});

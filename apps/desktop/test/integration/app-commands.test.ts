/**
 * Commands, shortcuts, the palette and the menu bar in the real window. Set KINETIC_LOOK_SHOTS=<folder>
 * to save screenshots of the open palette and the shortcut list.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function press(a: AppHarness, keyCode: string, modifiers: ("control" | "shift")[] = []) {
  a.input({ type: "keyDown", keyCode, modifiers });
  if (keyCode.length === 1) a.input({ type: "char", keyCode, modifiers });
  a.input({ type: "keyUp", keyCode, modifiers });
}
function type(a: AppHarness, text: string) {
  for (const ch of text) press(a, ch);
}
async function until(a: AppHarness, js: string) {
  for (let i = 0; i < 50; i++) {
    if (await a.ui(js)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for: ${js}`);
}
const PALETTE = "!!document.querySelector('[data-palette]')";
const SHORTCUTS = "!!document.querySelector('[data-shortcut-list]')";
const shots = process.env.KINETIC_LOOK_SHOTS;
async function shot(a: AppHarness, name: string) {
  if (!shots) return;
  await sleep(500); // let the open animation finish
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, name), await a.capture());
}

describe("commands", () => {
  it("Ctrl+K opens the palette; typing 'shortcut' + Enter opens the shortcut list", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, PALETTE);
    expect(await app.ui("document.activeElement?.tagName")).toBe("INPUT");
    await shot(app, "task-4-palette.png");
    type(app, "shortcut");
    await until(app, "document.querySelectorAll('[data-palette] [role=option]').length === 1");
    press(app, "Enter");
    await until(app, SHORTCUTS);
    expect(await app.ui(PALETTE)).toBe(false);
    await shot(app, "task-4-shortcuts.png");
    press(app, "Escape");
    await until(app, `!${SHORTCUTS}`);
  });

  it("Ctrl+K again closes the palette", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, PALETTE);
    press(app, "K", ["control"]);
    await until(app, `!${PALETTE}`);
  });

  it("? opens the shortcut list", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "?", ["shift"]);
    await until(app, SHORTCUTS);
  });

  it("menu bar shows File, View, Layout, Window, Help", async () => {
    app = await launchApp({ size: [1280, 800] });
    const labels = await app.ui(
      "[...document.querySelectorAll('.k-menubar-btn')].map(b => b.textContent)",
    );
    expect(labels).toEqual(["File", "View", "Layout", "Window", "Help"]);
  });

  it("a menu item runs its command", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui("[...document.querySelectorAll('.k-menubar-btn')].at(-1).click()");
    await until(app, "!!document.querySelector('[role=menu]')");
    await app.ui("document.querySelector('[role=menuitem]').click()");
    await until(app, SHORTCUTS);
  });

  it("F11 toggles full screen", async () => {
    app = await launchApp({ size: [1280, 800] });
    expect(await app.ui("window.kinetic.window.isFullScreen()")).toBe(false);
    press(app, "F11");
    await until(app, "window.kinetic.window.isFullScreen()");
    press(app, "F11");
    await until(app, "window.kinetic.window.isFullScreen().then(f => !f)");
  });
});

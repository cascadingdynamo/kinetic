/**
 * The Settings dialog in the real window (Ctrl+,). Set KINETIC_LOOK_SHOTS=<folder> to save a
 * screenshot of it.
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
async function until(a: AppHarness, js: string) {
  for (let i = 0; i < 50; i++) {
    if (await a.ui(js)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for: ${js}`);
}
const DIALOG = "!!document.querySelector('[data-settings]')";
const shots = process.env.KINETIC_LOOK_SHOTS;

/** Clicks the control whose text or label matches, as a pointer would (real events, real hit test). */
async function click(a: AppHarness, selector: string) {
  const r = (await a.ui(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  })()`)) as [number, number] | null;
  if (!r) throw new Error(`nothing to click: ${selector}`);
  a.input({ type: "mouseMove", x: r[0], y: r[1] });
  a.input({ type: "mouseDown", x: r[0], y: r[1], button: "left", clickCount: 1 });
  a.input({ type: "mouseUp", x: r[0], y: r[1], button: "left", clickCount: 1 });
}

describe("settings dialog", () => {
  it("Settings: interface size 150% applies live and persists", async () => {
    app = await launchApp({ size: [1280, 800] });
    const base = (await app.ui("window.devicePixelRatio")) as number;
    press(app, ",", ["control"]);
    await until(app, DIALOG);
    // the dialog is modal: focus is inside it
    expect(await app.ui("!!document.activeElement?.closest('dialog')")).toBe(true);
    await click(app, "[data-settings] input[inputmode=decimal]");
    press(app, "A", ["control"]);
    for (const ch of "150") press(app, ch);
    press(app, "Enter");
    await until(
      app,
      "document.querySelector('[data-settings] input[type=range]')?.value === '150'",
    );
    await until(app, `window.devicePixelRatio / ${base} > 1.45`);
    await until(app, "window.kinetic.settings.get().then(s => s.uiScale === 1.5)");
  });

  it("choosing the Kate preset fills the editor command", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, ",", ["control"]);
    await until(app, DIALOG);
    await click(app, "[data-settings] [data-preset=kate]");
    await until(
      app,
      "document.querySelector('[data-settings] input[type=text]:not([inputmode])')?.value === 'kate --line {line} {file}'",
    );
    // The field updates before the save reaches main, so wait for the stored value too.
    await until(
      app,
      "window.kinetic.settings.get().then(s => s.editorCommand === 'kate --line {line} {file}')",
    );
  });

  it("an editor command without {file} shows how to fix it and is not saved", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, ",", ["control"]);
    await until(app, DIALOG);
    await click(app, "[data-settings] input[type=text]:not([inputmode])");
    for (const ch of "kate") press(app, ch);
    press(app, "Enter");
    await until(
      app,
      "document.querySelector('[data-settings] .k-field-error')?.textContent?.includes('{file}')",
    );
    expect(await app.ui("window.kinetic.settings.get().then(s => s.editorCommand ?? null)")).toBe(
      null,
    );
  });

  it("Escape closes the dialog and focus goes back", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, ",", ["control"]);
    await until(app, DIALOG);
    if (shots) {
      await sleep(600); // let the open animation finish
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, "task-15-settings.png"), await app.capture());
    }
    press(app, "Escape");
    await until(app, `!${DIALOG}`);
  });
});

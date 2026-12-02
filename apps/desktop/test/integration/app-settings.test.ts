/**
 * The Settings dialog in the real window (Ctrl+,). Set KINETIC_LOOK_SHOTS=<folder> to save a
 * screenshot of it.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ANIMATIONS_DONE, type AppHarness, launchApp, newProfileDir } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

function press(a: AppHarness, keyCode: string, modifiers: ("control" | "shift")[] = []) {
  a.input({ type: "keyDown", keyCode, modifiers });
  if (keyCode.length === 1) a.input({ type: "char", keyCode, modifiers });
  a.input({ type: "keyUp", keyCode, modifiers });
}
const until = (a: AppHarness, js: string) => a.waitFor(js);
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
    await until(
      app,
      `window.kinetic.settings.all().then(s => s.user["kinetic.appearance.uiScale"]).then(v => v === 1.5)`,
    );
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
      `window.kinetic.settings.all().then(s => s.machine["kinetic.editing.editorCommand"]).then(v => v === 'kate --line {line} {file}')`,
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
    expect(
      await app.ui(
        `window.kinetic.settings.all().then(s => s.machine["kinetic.editing.editorCommand"]).then(v => v ?? null)`,
      ),
    ).toBe(null);
  });

  it("Escape closes the dialog and focus goes back", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, ",", ["control"]);
    await until(app, DIALOG);
    if (shots) {
      await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, "task-15-settings.png"), await app.capture());
    }
    press(app, "Escape");
    await until(app, `!${DIALOG}`);
  });
});

describe("the language (plan Task 8)", () => {
  const LOCALES = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/locales");
  const LANGUAGE = "kinetic.appearance.language";
  const toasts = (words: string) =>
    `[...document.querySelectorAll('.k-toast-text')].filter(t => t.textContent.includes(${JSON.stringify(words)})).length`;

  /** A profile whose settings.json holds `values`; removed after the test. */
  function profile(values: Record<string, unknown>): string {
    const dir = newProfileDir();
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 2, values }));
    return dir;
  }

  it("starts in the stored language: the first toast is already in it", async () => {
    // a bad Interface Size gives main's "unusable values" toast, which the pseudo-locale translates
    const dir = profile({ [LANGUAGE]: "xx", "kinetic.appearance.uiScale": "huge" });
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: LOCALES });
      await until(app, `${toasts("Xx: sömé séttîngs wéré ünüsàblé")} === 1`);
      expect(await app.ui(toasts("Some settings had unusable values"))).toBe(0);
    } finally {
      await app?.quit();
      app = undefined;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a language whose file is gone: English, one notice, and the setting is kept", async () => {
    const dir = profile({ [LANGUAGE]: "zz" });
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: LOCALES });
      await until(app, `${toasts("“zz”")} === 1`);
      // main had nothing to say: no "unusable values" toast for a missing language file
      expect(await app.ui("window.kinetic.settings.notice()")).toBeNull();
      expect(await app.ui(toasts("unusable values"))).toBe(0);
      await app.quit();
      app = undefined;
      const stored = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
      expect(stored.values[LANGUAGE]).toBe("zz");
    } finally {
      await app?.quit();
      app = undefined;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

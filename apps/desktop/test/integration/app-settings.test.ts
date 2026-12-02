/**
 * The Settings dialog in the real window (Ctrl+,). Set KINETIC_LOOK_SHOTS=<folder> to save a
 * screenshot of it.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

/** Clicks the control whose text or label matches, as a pointer would (real events, real hit test).
    The page's coordinates are zoomed by Interface Size; input events take window coordinates. */
async function click(a: AppHarness, selector: string) {
  const css = (await a.ui(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  })()`)) as [number, number] | null;
  if (!css) throw new Error(`nothing to click: ${selector}`);
  const zoom = await a.zoom();
  const r = [css[0] * zoom, css[1] * zoom] as const;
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

describe("settings import and export (plan Task 11)", () => {
  // Interface Size zooms the page: the Undo click below checks the helper's zoom scaling too
  const UI = "kinetic.appearance.uiScale";
  const REPORT = "kinetic.output.reportIncludeOutput";
  const EDITOR = "kinetic.editing.editorCommand";
  const toastText = (words: string) =>
    `[...document.querySelectorAll('.k-toast-text')].some(t => t.textContent === ${JSON.stringify(words)})`;
  const stored = (scope: "user" | "machine", id: string) =>
    `window.kinetic.settings.all().then(s => JSON.stringify(s.${scope}[${JSON.stringify(id)}] ?? null))`;

  it("Export Settings…, then Import Settings… of that file: 'Settings imported' with Undo, which restores", async () => {
    const dir = newProfileDir();
    const out = mkdtempSync(join(tmpdir(), "kinetic-export-"));
    const file = join(out, "kinetic-settings.json");
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { [UI]: 1.25, [REPORT]: false } }),
    );
    writeFileSync(
      join(dir, "machine.json"),
      JSON.stringify({ version: 2, values: { [EDITOR]: "kate --line {line} {file}" } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, settingsFile: file });
      await app.ui("window.__kineticTest.api.runCommand('app.settings.export').then(() => 0)");
      await until(app, toastText("Settings exported"));
      const exported = JSON.parse(readFileSync(file, "utf8"));
      expect(exported).toEqual({
        kind: "kinetic-settings",
        version: 1,
        app: "0.0.0-test",
        values: { [UI]: 1.25, [REPORT]: false },
      });
      // back to defaults, then import the file
      await app.ui(
        `Promise.all([window.kinetic.settings.reset("user", "${UI}"), window.kinetic.settings.reset("user", "${REPORT}")]).then(() => 0)`,
      );
      await until(app, `${stored("user", UI)}.then(v => v === "null")`);
      await app.ui("window.__kineticTest.api.runCommand('app.settings.import').then(() => 0)");
      await until(app, toastText("Settings imported"));
      await until(app, `${stored("user", UI)}.then(v => v === "1.25")`);
      // the page's settings follow at once (main announced each id)
      await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1.25`);
      await until(app, `window.__kineticTest.settings.getValue("${REPORT}") === false`);
      expect(await app.ui(stored("machine", EDITOR))).toBe('"kate --line {line} {file}"');
      // Undo on the toast puts back exactly what was there: nothing
      // (another toast may offer actions too: the Compact layout hint)
      await app.ui(`(() => {
        const t = [...document.querySelectorAll('.k-toast')].find(
          (x) => x.querySelector('.k-toast-text')?.textContent === "Settings imported",
        );
        t?.querySelector('.k-toast-actions button')?.setAttribute('data-test-undo', '');
        return 0;
      })()`);
      await click(app, "[data-test-undo]");
      await until(app, toastText("Import undone"));
      await until(app, `${stored("user", UI)}.then(v => v === "null")`);
      await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1`);
      expect(await app.ui(stored("user", REPORT))).toBe("null");
    } finally {
      await app?.quit();
      app = undefined;
      rmSync(dir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  });
});

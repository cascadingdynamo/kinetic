/**
 * Project prefs in the real window (plan Task 10): a project-scope setting is written to
 * project.json as an operation, Ctrl+Z takes it back, Ctrl+Shift+Z puts it back, and the Edit menu
 * holds Undo and Redo. Ctrl+Z in a text field undoes the typing, never the project. The project is
 * a copy of hello-short in a temp folder, upgraded to the current format first so that only the prefs change
 * (the upgrade on a first change is app-project-upgrade.test.ts).
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, launchApp, press } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** Clicks the element's centre, as a pointer would (real events, real hit test). */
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

const FLAG = "test.prefs.flag";
/** The setting a test extension would register: project scope, boolean. */
const REGISTER = `window.__kineticTest.settings.registerSetting({
  id: ${JSON.stringify(FLAG)}, section: "video", scope: "project",
  kind: { type: "boolean" }, default: false, title: "settings.section.video", since: "0.7.0",
}) && 0`;

/** A copy of hello-short, opened in a fresh window; returns its project.json path and text. */
async function openCopy(): Promise<{ file: string; original: string; a: AppHarness }> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-prefs-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const v2 = migrateText(readFileSync(file, "utf8"));
  if ("problem" in v2) throw new Error(v2.problem.message);
  writeFileSync(file, v2.text);
  const original = readFileSync(file, "utf8");
  app = await launchApp({ size: [1280, 800] });
  await app.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await app.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await app.ui(REGISTER);
  return { file, original, a: app };
}

const prefsIn = (file: string) => JSON.parse(readFileSync(file, "utf8")).prefs;
/** The file's text with the prefs member Kinetic adds cut out. */
const withoutPrefs = (text: string) => text.replace(/,\n {2}"prefs": \{[^}]*\}/, "");
const menuItems =
  "[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b => [b.firstChild.textContent, b.getAttribute('aria-disabled') === 'true' || b.disabled === true])";

describe("project prefs, Undo and Redo", () => {
  it("set → project.json gains the pref and nothing else; Ctrl+Z removes it; Ctrl+Shift+Z puts it back", async () => {
    const { file, original, a } = await openCopy();
    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(FLAG)}, true).then(() => 0)`,
    );
    await a.whenSettled(); // the write is on disk before it is read
    const set = readFileSync(file, "utf8");
    expect(prefsIn(file)).toEqual({ [FLAG]: true });
    expect(withoutPrefs(set)).toBe(original);
    expect(await a.ui(`window.__kineticTest.settings.getValue(${JSON.stringify(FLAG)})`)).toBe(
      true,
    );

    // the Edit menu: Undo available, Redo not yet
    await a.ui(
      "[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === 'Edit').click()",
    );
    await a.waitFor("!!document.querySelector('[role=menu]')", { label: "the Edit menu opened" });
    const items = (await a.ui(menuItems)) as [string, boolean][];
    // your track, then agents' and other programs' (plan Task 18), which has nothing yet
    expect(items.map(([label]) => label)).toEqual([
      "Undo",
      "Redo",
      "Undo Others' Change",
      "Redo Others' Change",
    ]);
    expect(items.map(([, off]) => off)).toEqual([false, true, true, true]);
    press(a, "Escape");
    await a.waitFor("!document.querySelector('[role=menu]')", { label: "the menu closed" });
    await a.settle();

    press(a, "Z", ["control"]);
    await a.waitFor(`window.__kineticTest.settings.getValue(${JSON.stringify(FLAG)}) === false`, {
      label: "Undo took the pref back",
    });
    await a.whenSettled(); // the value can flip before main has written the file
    expect(readFileSync(file, "utf8")).toBe(original);

    press(a, "Z", ["control", "shift"]);
    await a.waitFor(`window.__kineticTest.settings.getValue(${JSON.stringify(FLAG)}) === true`, {
      label: "Redo put it back",
    });
    await a.whenSettled(); // the write is on disk before it is read
    expect(readFileSync(file, "utf8")).toBe(set);
  });

  it("Ctrl+Z in the Settings editor-command field undoes the typing and leaves project.json alone", async () => {
    const { file, a } = await openCopy();
    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(FLAG)}, true).then(() => 0)`,
    );
    await a.whenSettled(); // the write is on disk before it is read
    const set = readFileSync(file, "utf8");
    await a.ui("window.__kineticTest.openSettings({ settingId: 'kinetic.editing.editorCommand' })");
    await a.waitFor("!!document.querySelector('[data-settings]')", { label: "Settings opened" });
    const field = "[data-settings] [data-setting='kinetic.editing.editorCommand'] input";
    await click(a, field);
    for (const ch of "abc") press(a, ch);
    await a.waitFor(`document.querySelector(${JSON.stringify(field)}).value === 'abc'`, {
      label: "typed into the field",
    });
    press(a, "Z", ["control"]);
    await a.waitFor(`document.querySelector(${JSON.stringify(field)}).value !== 'abc'`, {
      label: "the typing was undone",
    });
    await a.whenSettled();
    expect(readFileSync(file, "utf8")).toBe(set);
    expect(await a.ui(`window.__kineticTest.settings.getValue(${JSON.stringify(FLAG)})`)).toBe(
      true,
    );
  });
});

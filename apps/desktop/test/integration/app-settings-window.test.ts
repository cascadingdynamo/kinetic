/**
 * Settings in its own window (plan Task 6, #120; owner's picks P1 B, P2 A, P3 A): one test per
 * #120 "Done when" line not already in app-settings.test.ts (the footer's Undo, Reset All's
 * question dimming main, Interface Size zooming main, the palette landing on a setting with its
 * cue) or app-restart.test.ts (the restart question on close), and the review's step-0 cases: the
 * stylesheets kept in step (R6), the title in the language (R7), a window gone without its close
 * still asking (R8). The window is a real one only on the private display or GitHub's Windows
 * runner (extra-windows.ts); elsewhere these skip.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FRAME_ROOM_PX } from "../../src/main/window-host.js";
import { copyExample } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  editKey,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { chooseMenuItem, FIRST_CONTROL, MENU_ROW, menuTitles } from "./menu-bar.js";
import {
  NO_OVERFLOW,
  openSettingsOn,
  openSettingsWindow,
  SETTINGS_CLOSED,
  SETTINGS_OPEN,
} from "./settings-window.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

const W = "window.__kineticWindows";
const SHOWN = "!!document.querySelector('[data-settings]')";
const INCLUDE = "kinetic.output.reportIncludeOutput";
const RUNS = "kinetic.output.runsKept";
const FLAG = "test.proj.flag";
const value = (id: string) => `window.__kineticTest.settings.getValue(${JSON.stringify(id)})`;
const PROMPT = "!!document.querySelector('[data-confirm-host] dialog[open]')";
const EDITOR = "kinetic.editing.editorCommand";
const EDITOR_FIELD = `[data-setting="${EDITOR}"] input[type=text]`;
const TYPED = "kate {file}";
/** What the ending logs when it lost or held something (main/window-app.ts endingLog). */
const ENDING_WARNING =
  /at quit|at the bound|before the end|before it saved|outlived|wasn't asked to save|at the end/;

/** A copy of hello-short (format 2) opened in a fresh app, with a project-scope test setting
    (an extension's) in a Project tab section. */
async function openProjectCopy(): Promise<{ a: AppHarness; file: string }> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-settings-window-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const v2 = migrateText(readFileSync(file, "utf8"));
  if ("problem" in v2) throw new Error(v2.problem.message);
  writeFileSync(file, v2.text);
  app = await launchApp({ size: [1280, 800] });
  await app.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await app.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  // in a section of its own: the Video section shows the project's facts only
  await app.ui(`(() => { const api = window.__kineticTest.api;
    api.registerStrings("en", {
      "test.proj.title": { text: "Test", slot: "title", note: "A settings section." },
      "test.proj.flag.title": { text: "Test Flag", slot: "label", note: "A settings row." },
    });
    api.registerSettingsSection({ id: "test.proj", title: "test.proj.title", tab: "project" });
    api.registerSetting({ id: ${JSON.stringify(FLAG)}, section: "test.proj", scope: "project",
      kind: { type: "boolean" }, default: false, title: "test.proj.flag.title" });
    return 0; })()`);
  return { a: app, file };
}

// a Mac has no row in the window: Settings… is chosen in the system's menu bar
it.each(MENU_ROW ? ["keyboard", "pointer"] : ["system menu"])(
  "closing Settings from the Kinetic menu leaves focus in main (%s, #72)",
  async (via) => {
    app = await launchApp({ size: [900, 650] });
    const title = ".k-menubar-btn--app";
    const item = `[...document.querySelectorAll('[role=menu] [role=menuitem]')]
      .find(b => b.querySelector('.k-menu-label')?.textContent === 'Settings')`;
    // The system's menu bar never takes the page's focus (no in-page menu opens and closes), so
    // focus starts on a control there, not the body, and must be on that control again after
    const control = `document.querySelector(${JSON.stringify(FIRST_CONTROL)})`;
    if (via === "system menu") {
      expect(await app.ui(`(${control}.focus(), document.activeElement === ${control})`)).toBe(
        true,
      );
      await chooseMenuItem(app, (await menuTitles(app))[0] ?? "", "Settings…");
    } else if (via === "keyboard") {
      await tabInto(app, title);
      press(app, "Enter");
      await app.waitFor("document.activeElement?.matches('[role=menuitem]')");
      press(app, "Down");
      await app.waitFor(`document.activeElement === ${item}`, { label: "Settings selected" });
      press(app, "Enter");
    } else {
      // No opener on Start. Clicking a menu title deliberately leaves focus where it was.
      await app.ui("document.activeElement?.blur(); true");
      await clickOn(app, title);
      await app.waitFor(`!!${item}`, { label: "Settings item" });
      await app.waitFor(ANIMATIONS_DONE);
      await clickOn(app, { js: item });
    }
    await app.waitFor(SETTINGS_OPEN, { label: "Settings open" });
    const s = app.win("settings");
    await s.waitFor(SHOWN, { label: "Settings drawn" });
    await s.closeWindow();
    await app.waitFor(SETTINGS_CLOSED, { label: "Settings closed" });
    await app.settle();
    expect(await app.ui("!!document.querySelector('[role=menu]')")).toBe(false);
    if (via === "system menu") {
      expect(await app.ui(`document.activeElement === ${control}`)).toBe(true);
      return;
    }
    const target = via === "keyboard" ? title : "main.k-dock";
    expect(await app.ui(`document.activeElement?.matches('${target}')`)).toBe(true);
  },
);

describe.skipIf(!realExtraWindows())("Settings in its own window (#120)", () => {
  it("Ctrl+, opens Settings in its own window; again brings that one forward, never docked", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettingsWindow(app);
    expect(await s.title()).toBe("Settings");
    // nothing of Settings in the main window: no dialog, no dock tab
    expect(await app.ui(SHOWN)).toBe(false);
    expect(await app.ui("window.__kineticLayout?.openPanels?.() ?? []")).not.toContain("settings");
    // again, from main: the one window comes forward
    await app.ui("window.focus(); true");
    press(app, ",", ["control"]);
    await vi.waitFor(async () => expect(await s.focused()).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await app.ui(`${W}.keys().filter((k) => k === "settings").length`)).toBe(1);
  });

  it("no Done: the footer keeps its feedback slot only (P1 B)", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettingsWindow(app);
    expect(await s.ui("!!document.querySelector('[data-settings-done]')")).toBe(false);
    expect(await s.ui("!!document.querySelector('.k-settings-said')")).toBe(true);
  });

  it("Escape empties the search field first, then closes the window", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettingsWindow(app);
    press(s, "F", ["control"]);
    await vi.waitFor(
      async () =>
        expect(await s.ui("!!document.activeElement?.closest('[data-settings-search]')")).toBe(
          true,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    press(s, "Z");
    await vi.waitFor(
      async () =>
        expect(await s.ui("document.querySelector('[data-settings-search] input').value")).toBe(
          "z",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    press(s, "Escape");
    await vi.waitFor(
      async () =>
        expect(await s.ui("document.querySelector('[data-settings-search] input').value")).toBe(""),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await app.ui(SETTINGS_OPEN)).toBe(true);
    press(s, "Escape");
    await app.waitFor(SETTINGS_CLOSED, { label: "Settings closed" });
  });
  it("Escape in a number field mid-edit puts its value back and leaves the window open; the next closes it (review M1)", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettingsOn(app, RUNS);
    const before = await app.ui(value(RUNS));
    const FIELD = `[data-settings] [data-setting="${RUNS}"] input[type=text]`;
    await clickOn(s, FIELD);
    await editKey(s, "selectAll");
    typeText(s, "33");
    await s.waitFor(`document.querySelector('${FIELD}').value === '33'`, { label: "33 typed" });
    press(s, "Escape");
    await s.waitFor(`document.querySelector('${FIELD}').value === '${before}'`, {
      label: "the field shows its value again",
    });
    await app.settle();
    expect(await app.ui(SETTINGS_OPEN)).toBe(true);
    expect(await app.ui(value(RUNS))).toBe(before);
    press(s, "Escape");
    await app.waitFor(SETTINGS_CLOSED, { label: "the next Escape closed Settings" });
  });

  it("Ctrl+Z and Ctrl+Shift+Z in Settings undo and redo a setting; in main they undo the edit", async () => {
    const { a } = await openProjectCopy();
    // an edit in main first: the project's history has one entry
    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(FLAG)}, true).then(() => 0)`,
    );
    await a.whenSettled();
    const s = await openSettingsOn(a, INCLUDE);
    const SWITCH = `[data-settings] [data-setting="${INCLUDE}"] [role=switch]`;
    await clickOn(s, SWITCH);
    await a.waitFor(`${value(INCLUDE)} === false`, { label: "the switch is off" });
    // in Settings: Settings' own undo, never the project's
    press(s, "Z", ["control"]);
    await a.waitFor(`${value(INCLUDE)} === true`, { label: "Settings' Ctrl+Z undid the switch" });
    await a.whenSettled();
    expect(await a.ui(value(FLAG))).toBe(true);
    press(s, "Z", ["control", "shift"]);
    await a.waitFor(`${value(INCLUDE)} === false`, { label: "Ctrl+Shift+Z redid it" });
    // Ctrl+Y, the Windows twin, in Settings too (review I4)
    press(s, "Z", ["control"]);
    await a.waitFor(`${value(INCLUDE)} === true`, { label: "undone again" });
    press(s, "Y", ["control"]);
    await a.waitFor(`${value(INCLUDE)} === false`, { label: "Ctrl+Y redid it" });
    await s.waitFor(
      `document.querySelector('${SWITCH}').getAttribute('aria-checked') === 'false'`,
      {
        label: "the switch shows it",
      },
    );
    // in main: the project's edit, never the setting
    await a.focusMain();
    press(a, "Z", ["control"]);
    await a.waitFor(`${value(FLAG)} === false`, { label: "main's Ctrl+Z undid the edit" });
    await a.whenSettled();
    expect(await a.ui(value(INCLUDE))).toBe(false);
  });

  it("a project setting changed in Settings is undone by Ctrl+Z in main, and Settings follows", async () => {
    const { a, file } = await openProjectCopy();
    const s = await openSettingsOn(a, FLAG);
    const SWITCH = `[data-settings] [data-setting="${FLAG}"] [role=switch]`;
    expect(await s.ui("document.querySelector('[data-settings]')?.dataset.tab")).toBe("project");
    await clickOn(s, SWITCH);
    await a.waitFor(`${value(FLAG)} === true`, { label: "the project setting is on" });
    await a.whenSettled(); // written before it is read
    expect(JSON.parse(readFileSync(file, "utf8")).prefs).toEqual({ [FLAG]: true });
    // one history: main's Ctrl+Z takes it back, and the Project tab shows that at once
    await a.focusMain();
    press(a, "Z", ["control"]);
    await a.waitFor(`${value(FLAG)} === false`, { label: "main's Ctrl+Z undid it" });
    await s.waitFor(
      `document.querySelector('${SWITCH}').getAttribute('aria-checked') === 'false'`,
      {
        label: "Settings' Project tab follows",
      },
    );
    await a.whenSettled();
    // no phantom left in Settings' undo: its Ctrl+Z writes nothing and says why (review I3)
    const prefs = readFileSync(file, "utf8");
    press(s, "Z", ["control"]);
    await s.waitFor(
      "document.querySelector('[data-settings-said]')?.textContent?.startsWith('Test Flag not undone: you undid it in the main window')",
      { label: "the footer says who: you undid it in the main window (review I3)" },
    );
    await a.whenSettled();
    expect(await a.ui(value(FLAG))).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(prefs);
  });

  it("Reset All is one entry of Settings' undo: one Ctrl+Z puts every reset setting back (review I3)", async () => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsWindow(app);
    // two changes made in Settings, then Reset All
    await app.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(RUNS)}, 20).then(() => 0)`,
    );
    await app.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(INCLUDE)}, false).then(() => 0)`,
    );
    await app.whenSettled();
    await clickOn(s, "[data-settings-more]");
    await s.waitFor("!!document.querySelector('[role=menu] [role=menuitem]')");
    await s.ui(`([...document.querySelectorAll('[role=menu] [role=menuitem]')].find((e) =>
      e.textContent.startsWith("Reset All"))?.setAttribute("data-test-pick", ""), 0)`);
    await clickOn(s, "[data-test-pick]");
    await s.waitFor("!!document.querySelector('[data-confirm-ok]')", { label: "Reset All asks" });
    await clickOn(s, "[data-confirm-ok]");
    await app.waitFor(`${value(RUNS)} === 10 && ${value(INCLUDE)} === true`, {
      label: "both reset",
    });
    await s.waitFor("!document.querySelector('[data-confirm-ok]')");
    await app.whenSettled();
    press(s, "Z", ["control"]);
    await app.waitFor(`${value(RUNS)} === 20 && ${value(INCLUDE)} === false`, {
      label: "one Ctrl+Z undid Reset All",
    });
    // the footer's Undo offer went with it: one undo, not two
    await s.waitFor("!document.querySelector('[data-settings-undo]')", {
      label: "the footer's Undo is gone",
    });
  });

  it("its stylesheets keep in step with main's: added, changed and removed (R6)", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettingsWindow(app);
    const probe =
      "getComputedStyle(document.documentElement).getPropertyValue('--k-test-probe').trim()";
    const own = (js: string) =>
      s.ui(`((getComputedStyle) => ${js})(window.getComputedStyle.bind(window))`);
    expect(await own(probe)).toBe("");
    await app.ui(`(() => { const st = document.createElement('style'); st.id = 'k-test-probe';
      st.textContent = ':root { --k-test-probe: 1px; }'; document.head.append(st); return 0; })()`);
    await vi.waitFor(async () => expect(await own(probe)).toBe("1px"), { timeout: INPUT_WAIT_MS });
    await app.ui(
      "(document.getElementById('k-test-probe').textContent = ':root { --k-test-probe: 2px; }', 0)",
    );
    await vi.waitFor(async () => expect(await own(probe)).toBe("2px"), { timeout: INPUT_WAIT_MS });
    // a sheet main puts before another keeps that place here too, so the cascade is main's
    // (review M4): the later sheet still wins
    await app.ui(`(() => { const st = document.createElement('style'); st.id = 'k-test-early';
      st.textContent = ':root { --k-test-probe: 3px; }';
      document.head.insertBefore(st, document.getElementById('k-test-probe')); return 0; })()`);
    await vi.waitFor(
      async () =>
        expect(
          await s.own(
            "[...document.head.querySelectorAll('style')].some((e) => e.textContent.includes('3px'))",
          ),
        ).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await own(probe)).toBe("2px");
    await app.ui("(document.getElementById('k-test-early').remove(), 0)");
    await app.ui("(document.getElementById('k-test-probe').remove(), 0)");
    await vi.waitFor(async () => expect(await own(probe)).toBe(""), { timeout: INPUT_WAIT_MS });
  });

  it("its title is in the app's language, and follows a change while it is open (R7, review M2)", async () => {
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/locales");
    const locales = mkdtempSync(join(tmpdir(), "kinetic-locales-"));
    temps.push(locales);
    const xx = JSON.parse(readFileSync(join(fixtures, "xx.json"), "utf8"));
    writeFileSync(
      join(locales, "xx.json"),
      JSON.stringify({ ...xx, "settings.dialog.title": "Einstellungen" }),
    );
    const dir = newProfileDir();
    temps.push(dir);
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "kinetic.appearance.language": "xx" } }),
    );
    app = await launchApp({ size: [900, 650], userDataDir: dir, localesDir: locales });
    const s = await openSettingsWindow(app);
    expect(await s.title()).toBe("Einstellungen");
    // the language changed while it is open: the page loads it again (as at start), and the
    // window's title follows (windows/mount.ts, subscribeLocale)
    await app.ui(
      `window.__kineticTest.settings.setValue("kinetic.appearance.language", "en").then(() => 0)`,
    );
    await app.ui("window.__kineticTest.loadLanguage().then(() => 0)");
    await vi.waitFor(async () => expect(await s.title()).toBe("Settings"), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("a restart-needing change, then the window gone without its close: main asks, once (R8)", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettingsWindow(app);
    await app.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(RUNS)}, 20).then(() => 0)`,
    );
    await app.whenSettled();
    // main destroys it, as its close backstop does: no close request, no question in Settings
    await s.destroy();
    await app.waitFor(SETTINGS_CLOSED, { label: "Settings gone" });
    await app.waitFor(PROMPT, { label: "main asks to restart" });
    expect(
      await app.ui("document.querySelectorAll('[data-confirm-host] dialog[open]').length"),
    ).toBe(1);
    press(app, "Escape"); // Later
    await app.waitFor(`!${PROMPT}`, { label: "the question closed" });
    await app.whenSettled();
    expect(await app.ui(PROMPT)).toBe(false);
  });

  it("the window gone while its close question asks: main asks instead, once (review M8)", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettingsWindow(app);
    await app.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(RUNS)}, 20).then(() => 0)`,
    );
    await app.whenSettled();
    // the user's close: the question asks in Settings (P2 A)
    expect(await s.closeWindow()).toBe(true);
    await s.waitFor(PROMPT, { label: "Settings asks to restart" });
    // then the window goes under it (main's backstop, its page lost): the question goes with it
    await s.destroy();
    await app.waitFor(SETTINGS_CLOSED, { label: "Settings gone" });
    await app.waitFor(PROMPT, { label: "main asks to restart" });
    expect(
      await app.ui("document.querySelectorAll('[data-confirm-host] dialog[open]').length"),
    ).toBe(1);
    press(app, "Escape"); // Later
    await app.waitFor(`!${PROMPT}`, { label: "the question closed" });
    await app.whenSettled();
    expect(await app.ui(PROMPT)).toBe(false);
  });

  it("Export run from main's palette while Settings is open says so in main, not in Settings' footer (review I1, I7)", async () => {
    const out = mkdtempSync(join(tmpdir(), "kinetic-export-"));
    temps.push(out);
    app = await launchApp({ size: [1280, 800], settingsFile: join(out, "kinetic-settings.json") });
    const s = await openSettingsWindow(app);
    // back to main, as a click on it would; its palette runs the export
    await app.focusMain();
    await app.waitFor(`${W}.current() === "main"`, { label: "main is current" });
    press(app, "K", ["control"]);
    await app.waitFor("!!document.querySelector('[data-palette] input')");
    typeText(app, "export settings");
    await app.waitFor(
      "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')?.textContent?.startsWith('Export Settings')",
    );
    press(app, "Enter");
    // said after the file chooser's await: in main, where it ran
    await app.waitFor(TOAST_EXPORTED, { label: "the toast in main" });
    await app.whenSettled();
    expect(await s.ui(TOAST_EXPORTED)).toBe(false);
    expect(await s.ui("!!document.querySelector('[data-settings-said]')")).toBe(false);
  });

  it("the project's Ctrl+Z and Ctrl+Y work in every window but Settings: a pop-out's undo the edit (review I4)", async () => {
    const { a } = await openProjectCopy();
    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(FLAG)}, true).then(() => 0)`,
    );
    await a.whenSettled();
    expect(await a.ui(`${W}.openBlank("test.one", {})`)).toBe(true);
    const w = a.win("test.one");
    // raw-key: a lone Shift sent to the extra window focuses it, as the user's click would
    await w.input({ type: "keyDown", keyCode: "Shift" });
    await w.input({ type: "keyUp", keyCode: "Shift" });
    await a.waitFor(`${W}.current() === "test.one"`, { label: "the pop-out is current" });
    press(w, "Z", ["control"]);
    await a.waitFor(`${value(FLAG)} === false`, { label: "Ctrl+Z in the pop-out undid the edit" });
    press(w, "Y", ["control"]);
    await a.waitFor(`${value(FLAG)} === true`, { label: "Ctrl+Y in the pop-out redid it" });
  });

  it("at 200% Interface Size the window's minimum doubles with it, and Settings fits there (review I6)", async (ctx) => {
    app = await launchApp({ size: [1280, 800] });
    // a display with room for 1120×840 and a frame (on a smaller one the minimum is kept to its
    // work area: window-host's minFor, checked by the unit tests); Windows CI's is 1024×768
    const area = (await app.ui(
      "window.kinetic.windows.displays().then(ds => { const d = ds.find(x => x.hasMain) ?? ds[0]; return [d.workArea.width, d.workArea.height]; })",
    )) as [number, number];
    if (area[0] < 1120 + FRAME_ROOM_PX || area[1] < 840 + FRAME_ROOM_PX)
      ctx.skip(
        `the display's work area is ${area[0]}x${area[1]}, too small for 1120x840 and a frame`,
      );
    await app.ui(
      'window.__kineticTest.settings.setValue("kinetic.appearance.uiScale", 2).then(() => 0)',
    );
    await app.waitFor("window.devicePixelRatio >= 1.95", { label: "main zoomed to 200%" });
    const s = await openSettingsWindow(app);
    // asked for less than its minimum: it keeps the minimum page area (560×420) at 200%
    await s.setBounds({ ...(await s.bounds()), width: 400, height: 300 });
    await s.settle();
    const b = await s.bounds();
    expect(b.width).toBeGreaterThanOrEqual(1120);
    expect(b.height).toBeGreaterThanOrEqual(840);
    expect(await s.ui("window.innerWidth >= 559 && window.innerHeight >= 419")).toBe(true);
    expect(await s.ui(NO_OVERFLOW)).toBe("ok");
    // and back at 100% the minimum is the page area's again
    await app.ui(
      'window.__kineticTest.settings.setValue("kinetic.appearance.uiScale", 1).then(() => 0)',
    );
    await s.waitFor("window.devicePixelRatio < 1.05", { label: "Settings back at 100%" });
    await s.setBounds({ ...(await s.bounds()), width: 400, height: 300 });
    await s.settle();
    const small = await s.bounds();
    expect(small.width).toBeLessThan(1000);
    expect(await s.ui(NO_OVERFLOW)).toBe("ok");
  });
});

const TOAST_EXPORTED =
  "[...document.querySelectorAll('.k-toast-text')].some((t) => t.textContent === 'Settings exported')";

const INVALID = "kate";
const RESTART = "window.__kineticTest.api.runCommand('app.restart').then(() => 0)";
const SEARCH = "document.querySelector('[data-settings-search] input')";
const EDITOR_INPUT = `document.querySelector('${EDITOR_FIELD}')`;
const SUBMIT_EDITOR = `${EDITOR_INPUT}.dispatchEvent(new window.KeyboardEvent("keydown", {
  key: "Enter", bubbles: true, cancelable: true
}))`;
// A window going to the background can send focusout without changing its active element.
const BACKGROUND_EDITOR = `${EDITOR_INPUT}.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }))`;
// An offscreen document can clear focus without the focusout React listens for.
const BLUR_EDITOR = `(() => {
  const input = ${EDITOR_INPUT};
  let sent = false;
  const note = () => { sent = true; };
  input.addEventListener("focusout", note);
  input.blur();
  input.removeEventListener("focusout", note);
  if (!sent) input.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  return 0;
})()`;

// The field's input and focus also work in an offscreen document without a click target.
async function editorSettings(a: AppHarness) {
  await a.ui(`(window.__kineticTest.openSettings({ settingId: "${EDITOR}" }), 0)`);
  await a.waitFor(SETTINGS_OPEN, { label: "Settings opened" });
  const s = a.win("settings");
  await s.waitFor(`!!${EDITOR_INPUT}`, { label: "the editor command field" });
  return s;
}

// Late input can already be on its way. dispatchEvent can deliver it even to an inert field.
// Navigation, in contrast, must be possible only when the browser lets the search box take focus.
function enterText(field: string, text: string, requireFocus = false): string {
  return `(() => {
    const input = ${field};
    input.focus();
    if (${requireFocus} && document.activeElement !== input) return false;
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    set.call(input, ${JSON.stringify(text)});
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    return true;
  })()`;
}

it("a change to the same setting replaces typed text before blur or restart", async () => {
  app = await launchApp({ size: [900, 650] });
  const s = await editorSettings(app);
  for (const [draft, incoming] of [
    [TYPED, "code {file}"],
    [INVALID, TYPED],
  ] as const) {
    await s.ui(enterText(EDITOR_INPUT, draft));
    await app.ui(`window.kinetic.settings.set("machine", "${EDITOR}", "${incoming}")`);
    await s.waitFor(`${EDITOR_INPUT}.value === "${incoming}"`, { label: "outside value received" });
    await s.ui(BLUR_EDITOR);
    await app.whenSettled();
    expect(await app.ui(value(EDITOR))).toBe(incoming);
  }
  await app.ui(RESTART);
  expect((await app.restarts()).map((x) => x.step)).toEqual(["relaunch", "exit"]);
});

it("a saved or unchanged edit follows outside changes and reset, even on unmount", async () => {
  app = await launchApp({ size: [900, 650] });
  const s = await editorSettings(app);
  await s.ui(enterText(EDITOR_INPUT, TYPED));
  expect(await s.ui(SUBMIT_EDITOR)).toBe(false);
  await app.whenSettled();
  expect(await app.ui(value(EDITOR))).toBe(TYPED);
  await s.ui(enterText(EDITOR_INPUT, INVALID));
  await s.ui(enterText(EDITOR_INPUT, TYPED));
  await s.ui(SUBMIT_EDITOR);
  await app.ui(`window.kinetic.settings.set("machine", "${EDITOR}", "code {file}")`);
  await s.waitFor(`${EDITOR_INPUT}.value === 'code {file}'`, { label: "outside change" });
  // An outside write can also have supplied the same value while the user was typing.
  await s.ui(enterText(EDITOR_INPUT, TYPED));
  await app.ui(`window.kinetic.settings.set("machine", "${EDITOR}", "${TYPED}")`);
  await app.waitFor(`${value(EDITOR)} === "${TYPED}"`, { label: "matching outside change" });
  await s.ui(SUBMIT_EDITOR);
  await s.ui(`document.querySelector('[data-setting="${EDITOR}"] [data-reset]').click()`);
  await app.waitFor(`${value(EDITOR)} === ''`, { label: "editor reset" });
  expect(await s.ui(`${EDITOR_INPUT}.value`)).toBe("");
  await s.ui(enterText(SEARCH, "no such setting", true));
  await s.waitFor(`!${EDITOR_INPUT}`, { label: "editor unmounted" });
  await app.whenSettled();
  expect(await app.ui(value(EDITOR))).toBe("");
  // Closing the window still saves a new draft, even if a window switch left the field active.
  await s.ui(enterText(SEARCH, "", true));
  await s.waitFor(`!!${EDITOR_INPUT}`, { label: "editor mounted again" });
  expect(await s.ui(enterText(EDITOR_INPUT, TYPED, true))).toBe(true);
  await s.ui(BACKGROUND_EDITOR);
  expect(await app.ui(value(EDITOR))).toBe("");
  await app.ui(`${W}.close("settings")`);
  await app.whenSettled();
  expect(await app.ui(value(EDITOR))).toBe(TYPED);
});

it("Settings Undo replaces an invalid edit before restart", async () => {
  app = await launchApp({ size: [900, 650] });
  await app.ui(`window.__kineticTest.settings.setValue("${EDITOR}", "code {file}")`);
  const s = await editorSettings(app);
  await s.ui(enterText(EDITOR_INPUT, TYPED));
  await s.ui(SUBMIT_EDITOR);
  await app.whenSettled();
  expect(await app.ui(value(EDITOR))).toBe(TYPED);
  await s.ui(enterText(EDITOR_INPUT, INVALID));
  await s.ui(BLUR_EDITOR);
  await s.waitFor(`${EDITOR_INPUT}.getAttribute("aria-invalid") === "true"`, {
    label: "invalid edit",
  });
  await s.ui(`document.body.dispatchEvent(new window.KeyboardEvent("keydown", {
    key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true
  }))`);
  await s.waitFor(`${EDITOR_INPUT}.value === "code {file}"`, { label: "Undo replaced the draft" });
  await app.ui(RESTART);
  expect((await app.restarts()).map((x) => x.step)).toEqual(["relaunch", "exit"]);
});

it.each(["invalid", "newer", ...(process.platform === "win32" ? [] : ["failed", "retyped"])])(
  "restart respects Reset and any later typing (%s text, #286)",
  async (which) => {
    app = await launchApp({ size: [900, 650] });
    await app.ui(`window.__kineticTest.settings.setValue("${EDITOR}", "code {file}")`);
    const s = await editorSettings(app);
    const reset = () =>
      s.ui(`document.querySelector('[data-setting="${EDITOR}"] [data-reset]').click()`);
    await s.ui(enterText(EDITOR_INPUT, INVALID));
    await s.ui(SUBMIT_EDITOR);
    expect(await s.ui(`${EDITOR_INPUT}.getAttribute("aria-invalid")`)).toBe("true");
    await app.whenSettled();
    const file = join(app.userDataDir, "machine.json");
    if (which === "failed" || which === "retyped") {
      const saved = readFileSync(file);
      try {
        await app.holdWrites(true, "machine.json");
        try {
          await reset();
          if (which === "retyped") {
            await s.ui(enterText(EDITOR_INPUT, TYPED));
            await s.ui(enterText(EDITOR_INPUT, ""));
            await s.ui(SUBMIT_EDITOR);
          }
          rmSync(file);
          mkdirSync(file);
        } finally {
          await app.holdWrites(false);
        }
        await s.waitFor("!!document.querySelector('[data-settings-said=failed]')", {
          label: "Reset failed",
        });
        expect(await s.ui(`${EDITOR_INPUT}.value`)).toBe(which === "retyped" ? "" : INVALID);
        await s.ui(enterText(EDITOR_INPUT, TYPED));
        await s.ui(SUBMIT_EDITOR);
        await app.whenSettled();
        expect(await app.ui(value(EDITOR))).toBe("code {file}");
        expect(await s.ui(`${EDITOR_INPUT}.value`)).toBe(TYPED);
      } finally {
        removeTestDir(file);
        writeFileSync(file, saved);
      }
    }
    await app.holdWrites(true, "machine.json");
    try {
      await reset();
      if (which === "newer") await s.ui(enterText(EDITOR_INPUT, TYPED));
    } finally {
      await app.holdWrites(false);
    }
    await s.waitFor("!!document.querySelector('[data-settings-said=reset]')", {
      label: "Reset succeeded",
    });
    if (which === "invalid") {
      expect(await s.ui(`${EDITOR_INPUT}.value`)).toBe("");
      await s.ui(enterText(EDITOR_INPUT, INVALID));
      expect(await s.ui(`${EDITOR_INPUT}.hasAttribute("aria-invalid")`)).toBe(false);
      await s.ui(enterText(EDITOR_INPUT, ""));
    }
    await app.ui(RESTART);
    expect((await app.restarts()).map((x) => x.step)).toEqual(["relaunch", "exit"]);
    await app.whenSettled();
    expect(JSON.parse(readFileSync(file, "utf8")).values[EDITOR]).toBe(
      which === "newer" ? TYPED : undefined,
    );
  },
);

it.each([false, true])(
  "Import replaces an extension's text edit (later typing: %s)",
  async (late) => {
    const id = "test.grid.word";
    const dir = newProfileDir();
    temps.push(dir);
    const file = join(dir, "import.json");
    writeFileSync(
      file,
      JSON.stringify({
        kind: "kinetic-settings",
        version: 1,
        app: "0.0.0-test",
        values: { [id]: "imported" },
      }),
    );
    app = await launchApp({ size: [900, 650], settingsFile: file });
    await app.ui(`(() => { const api = window.__kineticTest.api;
    api.registerStrings("en", {
      "${id}.title": { text: "Word", slot: "label", note: "A settings row." },
    });
    api.registerSetting({ id: "${id}", section: "editing", scope: "user",
      kind: { type: "string", maxLength: 32 }, default: "", title: "${id}.title" });
    return 0; })()`);
    const s = await editorSettings(app);
    const input = `document.querySelector('[data-setting="${id}"] input[type=text]')`;
    await s.ui(enterText(input, "before"));
    await app.whenSettled();
    await app.holdWrites(true, "settings.json");
    try {
      await app.ui("(window.__kineticTest.api.runCommand('app.settings.import'), 0)");
      if (late) {
        await s.waitFor(`${input}.value === ""`, { label: "Import put the old edit aside" });
        await s.ui(enterText(input, "after"));
      }
    } finally {
      await app.holdWrites(false);
    }
    await app.waitFor(`${value(id)} === "imported"`, { label: "the imported word" });
    await app.ui(RESTART);
    expect((await app.restarts())[0]?.files).toMatchObject({
      settings: { values: { [id]: late ? "after" : "imported" } },
    });
  },
);

// A folder in the place of machine.json fails just the editor write (as in app-settings).
const failureTimes = [
  "before hiding",
  "after hiding",
  "after Enter",
  "after retyping",
  "after two submissions",
  "on Restart Now",
];
it.skipIf(process.platform === "win32").each(failureTimes)(
  "a write rejected %s leaves the latest Settings text available for retry (#286)",
  async (when) => {
    const a = await launchApp({ size: [900, 650], mode: "shown" });
    app = a;
    const s = await editorSettings(a);
    const question = when === "on Restart Now";
    if (question) await a.ui(`window.__kineticTest.settings.setValue("${RUNS}", 20)`);
    await s.ui(enterText(EDITOR_INPUT, INVALID));
    await a.ui(RESTART);
    expect(await s.ui(`${EDITOR_INPUT}.getAttribute("aria-invalid")`)).toBe("true");
    await a.whenSettled();
    const file = join(a.userDataDir, "machine.json");
    const saved = existsSync(file) ? readFileSync(file) : undefined;
    const fail = () => {
      rmSync(file, { force: true });
      mkdirSync(file);
    };
    const rejected = () =>
      s.waitFor("!!document.querySelector('[data-settings-said=failed]')", {
        label: "Settings reports a failed write",
      });
    const beforeHide = question || when === "before hiding";
    const twice = when === "after two submissions";
    const enter = twice || when === "after Enter" || when === "after retyping";
    const expected = when === "after retyping" ? "code {file}" : TYPED;
    await a.holdWrites(true, beforeHide ? "state.json" : "machine.json");
    try {
      if (enter) {
        await s.ui(enterText(EDITOR_INPUT, "code {file}"));
        expect(await s.ui(SUBMIT_EDITOR)).toBe(false);
        expect(await a.ui(value(EDITOR))).toBe("code {file}");
        await s.ui(enterText(EDITOR_INPUT, TYPED));
        if (twice) {
          await s.ui(SUBMIT_EDITOR);
          expect(await a.ui(value(EDITOR))).toBe(TYPED);
          await s.ui(enterText(EDITOR_INPUT, INVALID));
        }
        if (when === "after retyping") {
          await s.ui(enterText(EDITOR_INPUT, expected));
          await s.ui(SUBMIT_EDITOR);
        }
        fail();
      } else {
        await s.ui(enterText(EDITOR_INPUT, TYPED));
        if (beforeHide) fail();
        if (question) {
          await a.focusMain();
          await clickOn(a, "[data-status=restart] button");
          await a.waitFor(PROMPT, { label: "the restart question" });
          await a.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
          await clickOn(a, "[data-confirm-ok]");
        } else await a.ui(`(window.__restart = ${RESTART}, 0)`);
        if (beforeHide) {
          await rejected();
          expect((await a.windowShown()).hides).toBe(0);
        } else {
          await expect
            .poll(async () => (await a.windowShown()).hides, { timeout: OPEN_WAIT_MS })
            .toBe(1);
          fail();
        }
      }
      await a.holdWrites(false);
      if (question) await a.waitFor(`!${PROMPT}`, { label: "the restart question closed" });
      else if (!enter) await a.ui("window.__restart");
      await rejected();
      if (twice) await a.whenSettled();
    } finally {
      await a.holdWrites(false);
      removeTestDir(file);
      if (saved) writeFileSync(file, saved);
    }
    expect((await a.restarts()).map((x) => x.step)).toEqual([]);
    expect(await a.ui(value(EDITOR))).toBe("");
    if (twice) {
      await a.ui(RESTART);
      expect(await a.restarts()).toEqual([]);
      expect(await s.ui(`${EDITOR_INPUT}.value`)).toBe(INVALID);
      await s.ui(enterText(EDITOR_INPUT, TYPED));
    }
    expect(await s.ui(`${EDITOR_INPUT}.value`)).toBe(expected);
    expect(await s.ui(`document.activeElement === ${EDITOR_INPUT}`)).toBe(true);
    await a.ui(RESTART);
    expect((await a.restarts()).map((x) => x.step)).toEqual(["relaunch", "exit"]);
    expect(JSON.parse(readFileSync(file, "utf8")).values[EDITOR]).toBe(expected);
  },
);

it("direct restart pauses Settings navigation until a launch cancels it (#286)", async () => {
  const a = await launchApp({ size: [900, 650], mode: "shown" });
  app = a;
  const s = await editorSettings(a);
  await a.whenSettled();
  await a.holdWrites(true, "machine.json");
  try {
    expect(await s.ui(enterText(EDITOR_INPUT, TYPED, true))).toBe(true);
    await a.ui(`(window.__restart = ${RESTART}, 0)`);
    await expect.poll(async () => (await a.windowShown()).hides, { timeout: OPEN_WAIT_MS }).toBe(1);
    const inert = await s.ui(`!!${SEARCH}.closest("[inert]")`);
    const canSearch = await s.ui(`(${SEARCH}.focus(), document.activeElement === ${SEARCH})`);
    await a.launchArrives();
    await a.ui("window.__restart");
    expect(await a.restarts()).toEqual([]);
    expect(inert).toBe(true);
    expect(canSearch).toBe(false);
  } finally {
    await a.holdWrites(false);
  }
  await s.waitFor(`document.activeElement === ${EDITOR_INPUT}`, {
    label: "focus returned to Settings",
  });
  expect(await s.ui(enterText(SEARCH, "no such setting", true))).toBe(true);
  await s.waitFor(`!${EDITOR_INPUT}`, { label: "search filters out the editor" });
  expect(await s.ui(enterText(SEARCH, "", true))).toBe(true);
  await s.waitFor(`${EDITOR_INPUT}?.value === ${JSON.stringify(TYPED)}`, {
    label: "the saved editor",
  });
});

it.each([
  { action: "close", before: INVALID, late: [], submit: "none" },
  { action: "restart", before: INVALID, late: [], submit: "blur" },
  { action: "restart", before: TYPED, late: [], submit: "none" },
  { action: "restart", before: TYPED, late: [], submit: "Enter" },
  { action: "restart", before: TYPED, late: [], submit: "blur" },
  { action: "restart", before: "", late: [INVALID], submit: "none" },
  { action: "restart", before: "", late: [TYPED], submit: "none" },
  { action: "restart", before: "", late: [INVALID, TYPED], submit: "none" },
  { action: "restart", before: "", late: [INVALID, TYPED], submit: "Enter" },
  { action: "restart", before: "", late: [INVALID, TYPED], submit: "blur" },
  { action: "restart", before: "code {file}", late: [INVALID, TYPED], submit: "blur" },
])(
  "$action preserves Settings text (before $before, late $late, submit $submit) (#286)",
  async ({ action, before, late, submit }) => {
    const profile = newProfileDir();
    temps.push(profile);
    app = await launchApp({ size: [900, 650], userDataDir: profile });
    const s = await editorSettings(app);
    const field = EDITOR_INPUT;
    const type = (text: string) => s.ui(enterText(field, text));
    if (before) {
      await type(before);
      expect(await s.ui(`[document.activeElement === ${field}, ${field}.value]`)).toEqual([
        true,
        before,
      ]);
    }
    const submitText = async () => {
      if (submit === "Enter") expect(await s.ui(SUBMIT_EDITOR)).toBe(false);
      if (submit === "blur") await s.ui(BLUR_EDITOR);
    };
    if (action === "close") {
      expect(await app.closeWindow()).toBe(true);
    } else if (before === INVALID) {
      await submitText();
      await app.ui(RESTART);
    } else {
      // A restart writes state before hiding the windows. Hold that write and any earlier
      // setting still saving, so its acknowledgement lands after any new typing.
      await app.holdWrites(true);
      let pending: unknown;
      let navigated: unknown = false;
      try {
        if (!late.length) {
          if (submit === "blur") {
            await s.ui(BACKGROUND_EDITOR);
            expect(await app.ui(value(EDITOR))).toBe("");
            await s.ui(
              `${field}.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }))`,
            );
            expect(await s.ui(`${field}.value`)).toBe(before);
          }
          await submitText();
          expect(await app.ui(value(EDITOR))).toBe(submit === "none" ? "" : before);
        }
        await app.ui(`(window.__restart = ${RESTART}, 0)`);
        await app.ui("window.kinetic.state.get()");
        pending = await app.ui(value(EDITOR));
        for (const text of late) await type(text);
        if (late.length) {
          await submitText();
          expect(await s.ui(`!!${field}.closest("[inert]")`)).toBe(true);
          expect(await s.ui(`${field}.value`)).toBe(late.at(-1));
          expect(await app.ui(value(EDITOR))).toBe(before);
        }
        if (late.length && submit === "Enter")
          navigated = await s.ui(enterText(SEARCH, "no such setting", true));
      } finally {
        await app.holdWrites(false);
      }
      await app.ui("window.__restart");
      expect(navigated).toBe(false);
      expect(pending).toBe(before);
    }
    const text = late.at(-1) ?? before;
    if (text === INVALID || late.length > 0) {
      expect((await app.restarts()).map((x) => x.step)).toEqual([]);
      await s.waitFor(`document.activeElement === ${field}`, { label: "the focused field" });
      expect(await s.ui(`${field}.value`)).toBe(text);
      expect(await app.ui(value(EDITOR))).toBe(before === INVALID ? "" : before);
      if (late.length && submit === "blur") {
        // Restoring the windows must not submit the correction.
        await s.ui(BACKGROUND_EDITOR);
        expect(await s.ui(`document.activeElement === ${field}`)).toBe(true);
        expect(await app.ui(value(EDITOR))).toBe(before);
      }
      if (text === INVALID) {
        expect(await s.ui(`${field}.getAttribute("aria-invalid")`)).toBe("true");
        expect(
          await s.ui(
            `document.getElementById(${field}.getAttribute("aria-describedby").split(" ")[0]).textContent`,
          ),
        ).toContain("{file}");
        await type(TYPED);
      }
      expect(await s.ui(`${field}.hasAttribute("aria-invalid")`)).toBe(false);
      if (action !== "close") {
        await app.ui(RESTART);
      } else {
        const a = app;
        app = undefined;
        await a.closeToQuit();
      }
    }
    if (app) expect((await app.restarts()).map((x) => x.step)).toEqual(["relaunch", "exit"]);
    const machine = JSON.parse(readFileSync(join(profile, "machine.json"), "utf8"));
    expect(machine.values[EDITOR]).toBe(TYPED);
  },
);

describe.skipIf(!realExtraWindows())("Settings' window and the ending (Task 7)", () => {
  /** The ending's warnings in a launch's session logs: a page that didn't save, a write still
      running at the bound or late. None may be logged by a quit that went well. */
  const endingWarnings = (diagnostics: string) => {
    const dir = join(diagnostics, "logs");
    const out: string[] = [];
    for (const f of existsSync(dir) ? readdirSync(dir) : [])
      for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
        if (!line.trim()) continue;
        const e = JSON.parse(line) as { level?: string; msg?: string };
        if (e.level === "warn" && ENDING_WARNING.test(e.msg ?? "")) out.push(e.msg ?? "");
      }
    return out;
  };

  it("quit with Settings open keeps a typed value: typed, never blurred, the main window's X", async () => {
    const profile = newProfileDir();
    const diagnostics = mkdtempSync(join(tmpdir(), "kinetic-settings-quit-diag-"));
    temps.push(profile, diagnostics);
    app = await launchApp({ size: [900, 650], userDataDir: profile, diagnosticsDir: diagnostics });
    const s = await openSettingsOn(app, EDITOR);
    await clickOn(s, EDITOR_FIELD);
    typeText(s, TYPED);
    await s.waitFor(
      `document.querySelector('${EDITOR_FIELD}').value === ${JSON.stringify(TYPED)}`,
      {
        label: "the command typed",
      },
    );
    // never blurred, never Enter: only the ending can save it
    expect(await s.ui(`document.activeElement === document.querySelector('${EDITOR_FIELD}')`)).toBe(
      true,
    );
    expect(await app.ui(value(EDITOR))).toBe("");
    const a = app;
    app = undefined;
    await a.closeToQuit();
    expect(endingWarnings(diagnostics)).toEqual([]);
    app = await launchApp({ size: [900, 650], userDataDir: profile });
    expect(await app.ui(value(EDITOR))).toBe(TYPED);
    // the ending closed Settings without its question, and nothing reopens it
    expect(await app.windows()).toEqual([]);
  });
});

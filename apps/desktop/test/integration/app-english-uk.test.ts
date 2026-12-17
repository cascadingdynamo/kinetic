/**
 * English (UK) in the real window: the Language setting offers it by its name, a choice applies
 * after a restart (the setting's own rule), the tab menu then says "Maximise", and nothing in the
 * dock moves. The page says its language (#255): `<html lang>` and `dir` follow it, in the main
 * window and in an extra window. Uses the shipped language files
 * (apps/desktop/src/shared/strings/locales).
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  press,
  stepSelect,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { openSettingsWindow, SETTINGS_CLOSED } from "./settings-window.js";

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), "../../src/shared/strings/locales");
const LANGUAGE = "kinetic.appearance.language";
const L = "window.__kineticLayout";
const READY = `!!${L} && document.querySelectorAll('[data-dock] .k-tab').length > 0`;
const PANELS = ["checks", "preview", "inspector", "timeline"];

const apps: AppHarness[] = [];
let dir: string | undefined;
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup");
  if (dir) removeTestDir(dir);
  dir = undefined;
});

const start = async (userDataDir: string) => {
  const a = await launchApp({
    folder: EXAMPLE_PROJECT,
    size: [1280, 800],
    userDataDir,
    localesDir: LOCALES,
  });
  apps.push(a);
  await a.waitFor(READY);
  return a;
};
const stop = async (a: AppHarness) => {
  apps.splice(apps.indexOf(a), 1);
  await a.quit();
};

/** The rect of each panel's tab and of the dock itself. */
const RECTS = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); };
  const tabs = Object.fromEntries(${JSON.stringify(PANELS)}.map((id) =>
    [id, r(document.querySelector('[data-dock] .k-tab[data-panel="' + id + '"]'))]));
  return { dock: r(document.querySelector('[data-dock]')), tabs };
})()`;

/** `<html lang>` and `dir` of the main window and of an extra window opened now. */
async function pageLanguage(a: AppHarness): Promise<unknown> {
  const LANG = "[document.documentElement.lang, document.documentElement.dir]";
  const W = "window.__kineticWindows";
  await a.ui(`${W}.openBlank("test.lang")`);
  const both = { main: await a.ui(LANG), extra: await a.win("test.lang").ui(LANG) };
  await a.ui(`${W}.close("test.lang")`);
  return both;
}

const MENU_LABELS =
  "[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map(b => b.querySelector('.k-menu-label').textContent)";

/** An open menu's frame and rows: its box and each row's top and height inside it. */
const MENU_BOX = `(() => {
  const m = document.querySelector('[role=menu]').getBoundingClientRect();
  return {
    box: [m.width, m.height].map(Math.round),
    rows: [...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((r) => {
      const b = r.getBoundingClientRect();
      return [Math.round(b.top - m.top), Math.round(b.height)];
    }),
  };
})()`;

/** Right-clicks the Live Checks tab and returns the tab menu's labels and measures, then closes it. */
async function tabMenu(a: AppHarness): Promise<{ labels: string[]; box: unknown }> {
  await clickOn(a, '[data-dock] .k-tab[data-panel="checks"]', { button: "right" });
  await a.waitFor("!!document.querySelector('[role=menu] [role^=menuitem]')");
  await a.waitFor(ANIMATIONS_DONE, { label: "the menu finished opening" });
  const labels = (await a.ui(MENU_LABELS)) as string[];
  const box = await a.ui(MENU_BOX);
  press(a, "Escape");
  await a.waitFor("!document.querySelector('[role=menu]')");
  return { labels, box };
}

describe.skipIf(!realExtraWindows())("English (UK)", () => {
  it("is chosen in Settings, applies after a restart, says Maximise and moves nothing (dock, menu width and rows)", async () => {
    dir = newProfileDir();
    const first = await start(dir);
    const usMenu = await tabMenu(first);
    expect(usMenu.labels).toContain("Maximize");
    const before = await first.ui(RECTS);
    expect(await pageLanguage(first)).toEqual({ main: ["en", "ltr"], extra: ["en", "ltr"] });

    // Settings > Appearance > Language: both Englishes, each by name
    const s = await openSettingsWindow(first);
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=appearance]");
    const row = `[data-settings] [data-setting="${LANGUAGE}"]`;
    const select = `${row} select`;
    await s.waitFor(`!!document.querySelector('${select}')`);
    // the names are too long for a segmented control: a select, each option by name
    expect(
      await s.ui(
        `[...document.querySelectorAll('${select} option')].map(o => o.value + ':' + o.textContent)`,
      ),
    ).toEqual(["en:English (US)", "en-GB:English (UK)"]);
    await s.ui(`document.querySelector('${select}').focus()`);
    await stepSelect(s, `document.querySelector('${select}')`, "Down");
    await first.waitFor(
      `window.kinetic.settings.all().then(s => s.user[${JSON.stringify(LANGUAGE)}] === "en-GB")`,
    );
    // the setting applies after a restart: the running window is still US English.
    // Closing Settings asks to restart now, in Settings (P2 A); Later (Esc) keeps this run as it
    // is, and Settings closes
    press(s, "Escape");
    await s.waitFor("!!document.querySelector('[data-confirm-host] dialog[open]')", {
      label: "the restart question",
    });
    await s.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
    press(s, "Escape");
    await first.waitFor(SETTINGS_CLOSED, { label: "Settings closed after Later" });
    expect(await first.ui("!!document.querySelector('[data-confirm-host] dialog[open]')")).toBe(
      false,
    );
    expect((await tabMenu(first)).labels).toContain("Maximize");
    await stop(first);

    const second = await start(dir);
    const ukMenu = await tabMenu(second);
    expect(ukMenu.labels).toContain("Maximise");
    expect(ukMenu.labels).not.toContain("Maximize");
    // nothing moves: the same dock, tab for tab, and the same menu (width, height, every row)
    expect(await second.ui(RECTS)).toEqual(before);
    expect(ukMenu.box).toEqual(usMenu.box);
    // the page says its language, and a window opened from it too (#255)
    expect(await pageLanguage(second)).toEqual({ main: ["en-GB", "ltr"], extra: ["en-GB", "ltr"] });
  });
});

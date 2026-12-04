/**
 * English (UK) in the real window: the Language setting offers it by its name, a choice applies
 * after a restart (the setting's own rule), the tab menu then says "Maximise", and nothing in the
 * dock moves. Uses the shipped language files (apps/desktop/src/shared/strings/locales).
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  press,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), "../../src/shared/strings/locales");
const LANGUAGE = "kinetic.appearance.language";
const L = "window.__kineticLayout";
const READY = `!!${L} && document.querySelectorAll('[data-dock] .k-tab').length > 0`;
const PANELS = ["checks", "preview", "inspector", "timeline"];

const apps: AppHarness[] = [];
let dir: string | undefined;
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit();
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

/** Clicks a control as a pointer would (the page's coordinates are zoomed by Interface Size). */
async function click(a: AppHarness, selector: string) {
  const css = (await a.ui(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  })()`)) as [number, number] | null;
  if (!css) throw new Error(`nothing to click: ${selector}`);
  const zoom = await a.zoom();
  const at = { x: css[0] * zoom, y: css[1] * zoom };
  a.input({ type: "mouseMove", ...at });
  a.input({ type: "mouseDown", ...at, button: "left", clickCount: 1 });
  a.input({ type: "mouseUp", ...at, button: "left", clickCount: 1 });
}

/** The rect of each panel's tab and of the dock itself. */
const RECTS = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); };
  const tabs = Object.fromEntries(${JSON.stringify(PANELS)}.map((id) =>
    [id, r(document.querySelector('[data-dock] .k-tab[data-panel="' + id + '"]'))]));
  return { dock: r(document.querySelector('[data-dock]')), tabs };
})()`;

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
  const [x, y] = (await a.ui(`(() => {
    const r = document.querySelector('[data-dock] .k-tab[data-panel="checks"]').getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
  })()`)) as [number, number];
  a.input({ type: "mouseDown", x, y, button: "right", clickCount: 1 });
  a.input({ type: "mouseUp", x, y, button: "right", clickCount: 1 });
  await a.waitFor("!!document.querySelector('[role=menu] [role^=menuitem]')");
  await a.waitFor(ANIMATIONS_DONE, { label: "the menu finished opening" });
  const labels = (await a.ui(MENU_LABELS)) as string[];
  const box = await a.ui(MENU_BOX);
  press(a, "Escape");
  await a.waitFor("!document.querySelector('[role=menu]')");
  return { labels, box };
}

describe("English (UK)", () => {
  it("is chosen in Settings, applies after a restart, says Maximise and moves nothing (dock, menu width and rows)", async () => {
    dir = newProfileDir();
    const first = await start(dir);
    const usMenu = await tabMenu(first);
    expect(usMenu.labels).toContain("Maximize");
    const before = await first.ui(RECTS);

    // Settings > Appearance > Language: both Englishes, each by name
    press(first, ",", ["control"]);
    await first.waitFor("!!document.querySelector('[data-settings]')");
    await first.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    await click(first, "[data-settings] .k-seclist-item[data-value=appearance]");
    const row = `[data-settings] [data-setting="${LANGUAGE}"]`;
    const select = `${row} select`;
    await first.waitFor(`!!document.querySelector('${select}')`);
    // the names are too long for a segmented control: a select, each option by name
    expect(
      await first.ui(
        `[...document.querySelectorAll('${select} option')].map(o => o.value + ':' + o.textContent)`,
      ),
    ).toEqual(["en:English (US)", "en-GB:English (UK)"]);
    await first.ui(`document.querySelector('${select}').focus()`);
    press(first, "Down");
    await first.waitFor(
      `window.kinetic.settings.all().then(s => s.user[${JSON.stringify(LANGUAGE)}] === "en-GB")`,
    );
    // the setting applies after a restart: the running window is still US English
    press(first, "Escape");
    await first.waitFor("!document.querySelector('[data-settings]')");
    // closing Settings asks to restart now; Later (Esc) keeps this run as it is
    await first.waitFor("!!document.querySelector('[data-confirm-host] dialog[open]')", {
      label: "the restart question",
    });
    await first.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
    press(first, "Escape");
    await first.waitFor("!document.querySelector('[data-confirm-host] dialog[open]')", {
      label: "the restart question closed",
    });
    await first.waitFor(ANIMATIONS_DONE, { label: "the question finished closing" });
    expect((await tabMenu(first)).labels).toContain("Maximize");
    await stop(first);

    const second = await start(dir);
    const ukMenu = await tabMenu(second);
    expect(ukMenu.labels).toContain("Maximise");
    expect(ukMenu.labels).not.toContain("Maximize");
    // nothing moves: the same dock, tab for tab, and the same menu (width, height, every row)
    expect(await second.ui(RECTS)).toEqual(before);
    expect(ukMenu.box).toEqual(usMenu.box);
  });
});

/**
 * The Preview's safe zones in the real window (Task 14): the Safe Zones button and its chooser
 * menu, the overlay over the picture, Show Optional Areas (a user setting, also a row in
 * Settings), the set remembered per project (`.kinetic/prefs.json`), the user's library sets,
 * Show Safe Zones Folder, and no content shift. At 1280×800 and 2259×1271. Each test opens its
 * own copy of hello-short, so a remembered set never leaks into another test or the repo.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  press,
  tabInto,
  typeText,
  type WindowDriver,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { closeMenu, openMenu as openBarMenu } from "./menu-bar.js";
import { openSettingsOn, SETTINGS_CLOSED } from "./settings-window.js";
import { browseWait } from "./snapshot-timing.js";

const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup").catch(() => {});
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const STORE = "window.__kineticPreview.store.getState()";
const BUTTON = `document.querySelector('[aria-haspopup=menu][aria-label^="Safe Zones"]')`;
const MENU = `document.querySelector('[role=menu][aria-label="Safe Zones"]')`;
const LONG = "Agency brand kit for vertical stories and ads";

/** A user set for vertical video (the iPhone 17's screen), named `name`. */
const userSet = (name: string, extra: Record<string, unknown> = {}) => ({
  kineticSafeZones: 1,
  name,
  fit: "height",
  basis: "estimate",
  summary: "A test set.",
  screens: ["iphone-17"],
  regions: [
    {
      id: "bar",
      label: "Bar",
      h: null,
      v: { edge: "bottom", near: 0, far: 120 },
      src: "estimate",
    },
  ],
  ...extra,
});

function profile(files: Record<string, unknown> = {}): {
  dir: string;
  lib: string;
} {
  const dir = newProfileDir();
  dirs.push(dir);
  const lib = join(dir, "library", "safe-zones");
  if (Object.keys(files).length > 0) {
    mkdirSync(lib, { recursive: true });
    for (const [f, json] of Object.entries(files))
      writeFileSync(join(lib, f), JSON.stringify(json));
  }
  return { dir, lib };
}

/** A copy of hello-short in a temp folder (removed after the test). */
function projectCopy(name = "hello-short"): string {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-zones-"));
  dirs.push(dir);
  const proj = join(dir, name);
  copyExample(proj);
  return proj;
}

async function open(
  size: [number, number],
  userDataDir: string,
  folder = projectCopy(),
  mocks: Pick<Parameters<typeof launchApp>[0], "settingsFile" | "libraryDelayMs"> = {},
): Promise<AppHarness> {
  const a = await launchApp({ size, folder, userDataDir, ...mocks });
  apps.push(a);
  await a.waitFor(`${STORE}.project?.name === "hello-short"`, {
    label: "project open",
  });
  await a.waitFor("document.querySelector('[data-preview-canvas]')?.dataset.shown === '0'", {
    label: "first frame drawn",
  });
  return a;
}

const SHOW_OPTIONAL = "kinetic.preview.safeZones.showOptional";
const LAST_SET = "kinetic.preview.safeZones.lastSet";
const settingValue = (id: string) =>
  `window.__kineticTest.settings.getValue(${JSON.stringify(id)})`;
const storedUser = (id: string) =>
  `window.kinetic.settings.all().then((s) => s.user[${JSON.stringify(id)}] ?? null)`;

const openMenu = async (a: AppHarness) => {
  await a.ui(`${BUTTON}.click()`);
  await a.waitFor(`!!${MENU} && getComputedStyle(${MENU}).visibility !== "hidden"`, {
    label: "Safe Zones menu open",
  });
};
/** Clicks the menu item whose label is `label`; the menu closes. */
const choose = async (a: AppHarness, label: string) => {
  await openMenu(a);
  await a.ui(
    `[...${MENU}.querySelectorAll('[role^=menuitem]')].find((i) => i.querySelector('.k-menu-label').textContent === ${JSON.stringify(label)}).click()`,
  );
  await a.waitFor(`!${MENU}`, { label: "menu closed" });
  await a.settle();
};
const rect = (js: string) =>
  `(() => { const r = ${js}.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(","); })()`;
/** The toolbar, every button in it, the Safe Zones button and the picture, as one string. */
const LAYOUT = `[${rect("document.querySelector('[data-transport-bar]')")},
  ...[...document.querySelectorAll('[data-transport-bar] button')].map((b) => ${rect("b")}),
  ${rect(BUTTON)}, ${rect("document.querySelector('[data-preview-canvas]')")}].join(" | ")`;

for (const size of [
  [1280, 800],
  [2259, 1271],
] as [number, number][]) {
  describe(`safe zones at ${size[0]}×${size[1]}`, () => {
    it("choosing Reels draws the overlay over the picture; no Live Check appears", async () => {
      const a = await open(size, profile().dir);
      const checks = await a.ui("document.querySelector('[data-status=checks]')?.dataset.count");
      expect(await a.ui(`${BUTTON}.getAttribute("aria-label")`)).toBe("Safe Zones: None");
      await choose(a, "Reels");
      expect(await a.ui(`${STORE}.view.safeZones`)).toEqual({
        set: "reels",
        viewer: null,
        crop: true,
      });
      expect(await a.ui(`${BUTTON}.getAttribute("aria-label")`)).toBe("Safe Zones: Reels");
      await a.waitFor("!!document.querySelector('[data-safe-zones=reels]')", {
        label: "overlay drawn",
      });
      expect(await a.ui(rect("document.querySelector('[data-safe-zones=reels]')"))).toBe(
        await a.ui(rect("document.querySelector('[data-preview-canvas]')")),
      );
      expect(await a.ui("document.querySelectorAll('[data-safe-line]').length")).toBe(2);
      expect(await a.ui("document.querySelectorAll('[data-safe-crop] line').length")).toBe(2);
      expect(await a.ui("document.querySelector('[data-safe-zones] text')")).toBe(null);
      // guidance only: nothing is checked against the zones
      expect(await a.ui("document.querySelector('[data-status=checks]')?.dataset.count")).toBe(
        checks,
      );
      expect(await a.errors()).toEqual([]);
    }, 90000);

    it("the menu: one fixed width, checks in their own column, toggles off with None", async () => {
      const a = await open(size, profile({ "kit.json": userSet(LONG) }).dir);
      await openMenu(a);
      const items = (await a.ui(
        `[...${MENU}.querySelectorAll('[role^=menuitem]')].map((i) => [i.getAttribute('role'), i.querySelector('.k-menu-label').textContent, i.getAttribute('aria-checked'), i.getAttribute('aria-disabled'), i.getAttribute('aria-description')])`,
      )) as (string | null)[][];
      expect(items).toEqual([
        ["menuitemradio", "None", "true", null, null],
        ["menuitemradio", "TikTok", "false", null, null],
        ["menuitemradio", "Shorts", "false", null, null],
        ["menuitemradio", "Reels", "false", null, null],
        ["menuitemradio", LONG, "false", null, "From kit.json in the safe zones folder"],
        ["menuitemcheckbox", "Crop Marks", "true", "true", "Choose a set first."],
        ["menuitemcheckbox", "Show Optional Areas", "true", "true", "Choose a set first."],
        ["menuitem", "Edit Safe Zones…", null, null, null],
        [
          "menuitem",
          "Show Safe Zones Folder",
          null,
          null,
          "Add a set file here to list it in this menu.",
        ],
      ]);
      const width = await a.ui(`${MENU}.getBoundingClientRect().width`);
      const cssWidth = await a.ui(
        `parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k-menu-chooser-w'))`,
      );
      expect(width).toBe(cssWidth);
      // the long name is cut, its full words in the tooltip
      expect(
        await a.ui(
          `(() => { const l = [...${MENU}.querySelectorAll('.k-menu-label')].find((x) => x.textContent === ${JSON.stringify(LONG)}); return l.scrollWidth > l.clientWidth; })()`,
        ),
      ).toBe(true);
      await a.ui(
        `${MENU}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
      );
      await a.waitFor(`!${MENU}`);
      // with a set chosen the toggles explain themselves, and the width is the same
      await choose(a, "Reels");
      await openMenu(a);
      expect(await a.ui(`${MENU}.getBoundingClientRect().width`)).toBe(width);
      const crop = `[...${MENU}.querySelectorAll('[role=menuitemcheckbox]')][0]`;
      expect(await a.ui(`${crop}.getAttribute('aria-disabled')`)).toBe(null);
      expect(await a.ui(`${crop}.getAttribute('aria-description')`)).toBe(
        "Mark where screens crop the video.",
      );
    }, 90000);

    it("no content shift: toolbar, buttons and picture stay put across every choice", async () => {
      const a = await open(size, profile({ "kit.json": userSet(LONG) }).dir);
      const before = await a.ui(LAYOUT);
      for (const label of ["TikTok", "Shorts", "Reels", LONG, "Reels"]) {
        await choose(a, label);
        expect(await a.ui(LAYOUT), label).toBe(before);
      }
      for (const toggle of [
        "Crop Marks",
        "Show Optional Areas",
        "Crop Marks",
        "Show Optional Areas",
      ]) {
        await choose(a, toggle);
        expect(await a.ui(LAYOUT), toggle).toBe(before);
      }
      await choose(a, LONG);
      expect(await a.ui(`${BUTTON}.getAttribute("aria-label")`)).toBe(`Safe Zones: ${LONG}`);
      expect(
        await a.ui(
          `(() => { const c = ${BUTTON}.querySelector('.k-iconbtn-caption'); return c.scrollWidth > c.clientWidth; })()`,
        ),
      ).toBe(true);
      await choose(a, "None");
      expect(await a.ui(LAYOUT)).toBe(before);
    }, 120000);

    it("Show Optional Areas adds and removes the hatching, and is remembered after a relaunch", async () => {
      const { dir } = profile();
      const folder = projectCopy();
      const a = await open(size, dir, folder);
      await choose(a, "Reels");
      await a.waitFor("!!document.querySelector('[data-safe-hatch]')", {
        label: "hatched",
      });
      await choose(a, "Show Optional Areas");
      await a.waitFor("!document.querySelector('[data-safe-hatch]')", {
        label: "hatch gone",
      });
      expect(await a.ui("document.querySelectorAll('[data-safe-line]').length")).toBe(1);
      await a.whenSettled();
      await a.quit();
      apps.splice(apps.indexOf(a), 1);
      expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).values).toMatchObject({
        [SHOW_OPTIONAL]: false,
      });
      expect(JSON.parse(readFileSync(join(dir, "state.json"), "utf8"))).not.toHaveProperty(
        "safeZonesShowOptional",
      );
      const b = await open(size, dir, folder);
      await b.waitFor(`${settingValue(SHOW_OPTIONAL)} === false`, {
        label: "remembered",
      });
      // the project's set comes back with it
      await b.waitFor("!!document.querySelector('[data-safe-zones=reels]')", {
        label: "Reels remembered",
      });
      expect(await b.ui("document.querySelector('[data-safe-hatch]')")).toBe(null);
      await choose(b, "Show Optional Areas");
      await b.waitFor("!!document.querySelector('[data-safe-hatch]')", {
        label: "hatched again",
      });
    }, 120000);
  });
}

describe("safe zones: library and keyboard", () => {
  it("the menu bar's View menu lists no safe-zone item; Ctrl+K still finds every one", async () => {
    const { dir } = profile({
      "kit.json": userSet("Brand Kit"),
      "later.json": userSet("Later Kit"),
    });
    const a = await open([1280, 800], dir);
    const view = (await openBarMenu(a, "View")).map((i) => i.label);
    expect(view.length).toBeGreaterThan(0);
    expect(view.filter((t) => /safe zones/i.test(t))).toEqual([]);
    await closeMenu(a);
    press(a, "K", ["control"]);
    await a.waitFor("!!document.querySelector('[data-palette]')", {
      label: "palette open",
    });
    typeText(a, "safe zones");
    await a.waitFor(
      "[...document.querySelectorAll('[data-palette] [role=option]')].some((o) => o.textContent.includes('Safe Zones: Later Kit'))",
      { label: "palette lists the user set" },
    );
    const found = (await a.ui(
      "[...document.querySelectorAll('[data-palette] [role=option]')].map((o) => o.textContent)",
    )) as string[];
    // (Crop Marks and Show Optional Areas are listed only once a set is chosen)
    for (const name of ["None", "TikTok", "Shorts", "Reels", "Brand Kit"])
      expect(
        found.some((t) => t.includes(`Safe Zones: ${name}`)),
        name,
      ).toBe(true);
    expect(found.some((t) => t.includes("Show Safe Zones Folder"))).toBe(true);
    expect(found.some((t) => t.includes("Edit Safe Zones…"))).toBe(true);
  }, 90000);

  it("a user set file appears in the menu, also one dropped in while the app runs", async () => {
    const { dir, lib } = profile({ "kit.json": userSet("Brand Kit") });
    const a = await open([1280, 800], dir);
    await openMenu(a);
    const labels = `[...${MENU}.querySelectorAll('.k-menu-label')].map((l) => l.textContent)`;
    expect(await a.ui(labels)).toContain("Brand Kit");
    expect(await a.ui(`${MENU}.querySelectorAll('.k-menu-badge').length`)).toBe(1);
    await a.ui(
      `${MENU}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
    );
    await a.waitFor(`!${MENU}`);
    const later = userSet("Later Kit", {
      fit: "cover",
      screens: ["tablet"],
      devices: [
        {
          id: "tablet",
          name: "Tablet",
          w: 1080,
          h: 1440,
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
          src: "estimate",
        },
      ],
    });
    writeFileSync(join(lib, "later.json"), JSON.stringify(later));
    // The library read done before the menu opens. The chooser waits only 150 ms for its own
    // read, and a read that ends later leaves the open menu as it is (the next test pins that).
    // Under load that read takes longer, so the menu would open on the old list, and no wait
    // here could ever see the new row while it stays open.
    await a.ui("window.__kineticPreview.reloadZoneLibrary().then(() => true)");
    await openMenu(a);
    expect(await a.ui(labels), "new file listed").toContain("Later Kit");
    await a.ui(
      `${MENU}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
    );
    await a.waitFor(`!${MENU}`);
    await choose(a, "Later Kit");
    await a.waitFor("!!document.querySelector('[data-safe-zones=\"user.later\"]')", {
      label: "user set drawn",
    });
    // The 3:4 tablet cuts 240 px off both ends of the 1080×1920 example.
    expect(
      await a.ui(
        `[...document.querySelectorAll('[data-safe-crop] line')].map(l =>
          ['x1', 'y1', 'x2', 'y2'].map(k => Number(l.getAttribute(k))))`,
      ),
    ).toEqual([
      [0, 240, 1080, 240],
      [0, 1680, 1080, 1680],
    ]);
  }, 90000);

  it("a library read that ends while the chooser is open moves no row; the next open shows it", async () => {
    const { dir, lib } = profile({ "kit.json": userSet("Brand Kit") });
    const a = await open([1280, 800], dir);
    await openMenu(a);
    const rows = `[...${MENU}.querySelectorAll('[role^=menuitem]')].map((i) => ${rect("i")}).join(" | ")`;
    const labels = `[...${MENU}.querySelectorAll('.k-menu-label')].map((l) => l.textContent)`;
    const before = await a.ui(rows);
    writeFileSync(join(lib, "later.json"), JSON.stringify(userSet("Later Kit")));
    // a slow read that ends after the menu opened (the 150 ms wait ran out)
    await a.ui("window.__kineticPreview.reloadZoneLibrary()");
    await a.settle();
    expect(await a.ui(rows)).toBe(before);
    expect(await a.ui(labels)).not.toContain("Later Kit");
    await a.ui(
      `${MENU}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
    );
    await a.waitFor(`!${MENU}`);
    await openMenu(a);
    expect(await a.ui(labels)).toContain("Later Kit");
  }, 90000);

  /** The menu's rows and top edge, to tell whether anything moved. */
  const LOOK = `JSON.stringify({ labels: [...${MENU}.querySelectorAll('[role^=menuitem]')].map((i) => i.textContent), top: Math.round(${MENU}.getBoundingClientRect().top) })`;
  const MENU_SHOWN = `!!${MENU} && getComputedStyle(${MENU}).visibility !== "hidden"`;
  /** The editor, with two user sets and the library's reads held `delays` ms (first read, then
      each later one; see launchApp's libraryDelayMs). */
  const slowLibrary = async (delays: (number | "hold")[]) => {
    const files = { "a.json": userSet("Mine A"), "b.json": userSet("Mine B") };
    const { dir, lib } = profile(files);
    const a = await launchApp({
      size: [1280, 800],
      folder: EXAMPLE_PROJECT,
      userDataDir: dir,
      libraryDelayMs: delays,
    });
    apps.push(a);
    await a.waitFor(`${STORE}.project?.name === "hello-short"`, { label: "project open" });
    // Which read the first open shows must not race FIRST_WAIT_MS: a loaded runner (Windows CI)
    // can take longer than 1.5 s to answer a read held 300 ms, and the chooser then opens, as
    // designed, with the built-ins.
    await a.ui(`window.__kineticPreview.zoneChooserWait.firstMs = 60000; 0`);
    return Object.assign(a, { lib });
  };
  /** Opens the chooser by a click and gives back how it looked when it first showed. */
  const firstLook = async (a: AppHarness) => {
    await a.ui(`${BUTTON}.click()`);
    await a.waitFor(MENU_SHOWN, { label: "Safe Zones menu open" });
    const first = (await a.ui(LOOK)) as string;
    expect(first).toContain("Mine A");
    expect(first).toContain("Mine B");
    return first;
  };

  it("the first open shows your sets while the launch's library read is still out, and no row moves after", async () => {
    // The launch's read is held until the menu is open (a clock would race the launch, which
    // on a slow disk takes longer than any wait chosen here); the chooser's own read on open
    // 400 ms (over FRESH_WAIT_MS, inside FIRST_WAIT_MS). It used to open with the built-ins
    // alone and keep them.
    const a = await slowLibrary(["hold", 400]);
    const first = await firstLook(a);
    // the launch's read lands later: the open menu stays as it was
    await a.releaseLibraryReads();
    await a.whenSettled();
    expect(await a.ui(LOOK)).toBe(first);
  }, 90000);

  it("the first open takes the launch's read when it lands first, while the chooser's own read is slow", async () => {
    // launch read nearly done (300 ms), the chooser's own read 2 s (over FIRST_WAIT_MS)
    const a = await slowLibrary([300, 2000]);
    const first = await firstLook(a);
    await a.whenSettled();
    expect(await a.ui(LOOK)).toBe(first);
  }, 90000);

  it("a click on the button while the chooser is open doesn't change its list", async () => {
    const a = await slowLibrary([0]);
    const first = await firstLook(a);
    // a set dropped in now must wait for the next open
    writeFileSync(join(a.lib, "c.json"), JSON.stringify(userSet("Mine C")));
    await a.ui(`${BUTTON}.click()`);
    await a.whenSettled();
    if (await a.ui(MENU_SHOWN)) expect(await a.ui(LOOK)).toBe(first);
    else expect(await a.ui(`!!${MENU}`)).toBe(false);
  }, 90000);

  it("two clicks while the chooser waits: one busy spell, one open, and no row moves", async () => {
    // The launch's read held (until after both clicks), the first click's read 300 ms, any
    // later read 1.4 s: a second click that read again would bring in the set added below into
    // the open menu.
    const a = await slowLibrary(["hold", 300, 1400]);
    // every change of the button's busy state, in order
    await a.ui(`(() => { window.__busy = []; const b = ${BUTTON};
      new MutationObserver(() => window.__busy.push(b.getAttribute('aria-busy'))).observe(b, { attributeFilter: ['aria-busy'] });
      return 0; })()`);
    await a.ui(`${BUTTON}.click()`);
    await a.waitFor(`${BUTTON}.getAttribute('aria-busy') === 'true'`, { label: "busy" });
    await a.ui(`${BUTTON}.click()`);
    await a.waitFor(MENU_SHOWN, { label: "Safe Zones menu open" });
    const first = (await a.ui(LOOK)) as string;
    expect(first).toContain("Mine A");
    writeFileSync(join(a.lib, "c.json"), JSON.stringify(userSet("Mine C")));
    // the launch's read lands now, with the set added: the open menu stays as it was
    await a.releaseLibraryReads();
    await a.whenSettled();
    expect(await a.ui(LOOK)).toBe(first);
    expect(await a.ui("window.__busy")).toEqual(["true", null]);
  }, 90000);

  it("a long chooser scrolls inside the space above the button, never covering it", async () => {
    const files: Record<string, unknown> = {};
    for (let i = 10; i < 50; i++) files[`set-${i}.json`] = userSet(`Set ${i}`);
    const a = await open([1280, 800], profile(files).dir);
    // The chooser's list is fixed while it is open, and it waits only FRESH_WAIT_MS for its
    // fresh read: under load it opened while the launch's own library read was still out, with
    // the built-ins alone (no scroll). Let that read land first.
    await a.whenSettled();
    await openMenu(a);
    const m = (await a.ui(
      `(() => { const r = ${MENU}.getBoundingClientRect(); const b = ${BUTTON}.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, buttonTop: b.top, scroll: ${MENU}.scrollHeight > ${MENU}.clientHeight }; })()`,
    )) as { top: number; bottom: number; buttonTop: number; scroll: boolean };
    expect(m.scroll).toBe(true);
    expect(m.top).toBeGreaterThanOrEqual(0);
    expect(m.bottom).toBeLessThanOrEqual(m.buttonTop);
    // the last item can be reached: the keyboard scrolls it into view
    await a.ui(`[...${MENU}.querySelectorAll('[role^=menuitem]')].at(-1).focus()`);
    await a.settle();
    expect(
      await a.ui(
        `(() => { const i = [...${MENU}.querySelectorAll('[role^=menuitem]')].at(-1).getBoundingClientRect(); const r = ${MENU}.getBoundingClientRect(); return i.top >= r.top && i.bottom <= r.bottom; })()`,
      ),
    ).toBe(true);
  }, 90000);

  it("Show Safe Zones Folder makes the missing folder (and opens no file manager in tests)", async () => {
    const { dir, lib } = profile();
    const a = await open([1280, 800], dir);
    expect(existsSync(lib)).toBe(false);
    await choose(a, "Show Safe Zones Folder");
    // A missing library is empty too. Wait for the folder command itself (#354).
    await a.whenSettled();
    expect(await a.ui("window.kinetic.library.safeZones()")).toEqual([]);
    expect(existsSync(lib)).toBe(true);
    expect(await a.errors()).toEqual([]);
  }, 90000);

  it("the keyboard: Enter or Up opens with the first item, Escape gives focus back", async () => {
    const a = await open([1280, 800], profile().dir);
    for (const key of ["Enter", "ArrowUp"]) {
      // Reached with the keyboard: Enter acts on a control only when the keyboard focused it (the
      // Space rule); after Escape the focus is back on it, still a keyboard focus.
      await tabInto(a, '[aria-haspopup=menu][aria-label^="Safe Zones"]');
      press(a, key === "Enter" ? "Enter" : "Up");
      await a.waitFor(
        `document.activeElement?.getAttribute('role') === 'menuitemradio' && document.activeElement.textContent === 'None'`,
        { label: `${key} opened the menu on None` },
      );
      press(a, "Escape");
      await a.waitFor(`!${MENU} && document.activeElement === ${BUTTON}`, {
        label: "focus back on the button",
      });
    }
  }, 90000);
});

const PICK = "document.querySelector('dialog[open] [data-zone-choices] select')";
const EDITOR = "document.querySelector('dialog[open] .k-zone-editor')";
const NAME = "document.querySelector('dialog[open] .k-zone-set input')";
const ALERT = "document.querySelector('dialog[open][role=alertdialog]')";
const ROWS = "document.querySelectorAll('dialog[open] [data-zone-row]').length";
const editorButton = (text: string) =>
  `[...document.querySelectorAll('dialog[open]:not([role=alertdialog]) button')].find(b => b.textContent.trim() === ${JSON.stringify(text)})`;
const clickEditor = async (a: AppHarness, text: string) => {
  const button = editorButton(text);
  await a.waitFor(`!!${button} && !${button}.disabled`, { label: `${text} available` });
  await a.ui(`${button}.focus(); ${button}.click()`);
  await a.settle();
};
const openPicker = async (a: AppHarness) => {
  await choose(a, "Edit Safe Zones…");
  await a.waitFor(`!!${PICK} && !${PICK}.disabled`, { label: "safe zone choices loaded" });
};
const edit = async (a: AppHarness, value: string) => {
  await openPicker(a);
  await a.ui(
    `${PICK}.value = ${JSON.stringify(value)}; ${PICK}.dispatchEvent(new Event("change", { bubbles: true }))`,
  );
  await clickEditor(a, "Open Editor");
  await a.waitFor(`!!${EDITOR} && !${PICK}`, { label: "draft open" });
};

/** Check the actual kit controls. Scrollbars belong to the list unless the window is too short. */
const editorGeometry = async (a: AppHarness) => {
  await a.whenSettled();
  await a.waitFor(ANIMATIONS_DONE);
  return a.ui(`(() => {
    const root = ${EDITOR};
    const side = root.querySelector(".k-zone-sidebar");
    const header = root.closest("dialog").querySelector(".k-dialog-head");
    const middle = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    const list = side.querySelector(".k-zone-list");
    const rows = [...side.querySelectorAll("[data-zone-row]")];
    const visible = rows.filter(r => r.offsetTop < list.scrollTop + list.clientHeight &&
      r.offsetTop + r.offsetHeight > list.scrollTop);
    return {
      headerAligned: Math.abs(middle(header.querySelector(".k-dialog-title")) - middle(${NAME})) <= 1,
      cutLabels: [...side.querySelectorAll(".k-inline-num-name")]
        .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent),
      overflow: side.scrollWidth > side.clientWidth + 1 || side.scrollHeight > side.clientHeight + 1,
      fullRows: visible.every(r => r.offsetTop >= list.scrollTop &&
        r.offsetTop + r.offsetHeight <= list.scrollTop + list.clientHeight),
      enoughRows: visible.length >= Math.min(3, rows.length),
    };
  })()`);
};

describe("editing Safe Zones", () => {
  it("creates a set, keeps Undo local, protects a draft on quit and keeps the preview choice", async () => {
    const { dir } = profile();
    const a = await open([1280, 800], dir);
    await choose(a, "Reels");
    await edit(a, "new");
    expect(await a.ui(`${NAME}.value`)).toBe("Untitled");
    expect(await a.ui(`${editorButton("Save")}.disabled`)).toBe(true);
    await clickEditor(a, "Add Area");
    await a.waitFor(`${ROWS} === 1`);
    press(a, "Z", ["control"]);
    await a.waitFor(`${ROWS} === 0`, { label: "local undo" });
    press(a, "Z", ["control", "shift"]);
    await a.waitFor(`${ROWS} === 1`, { label: "local redo" });
    press(a, "K", ["control"]);
    await a.whenSettled();
    expect(await a.ui(`!!${EDITOR} && !document.querySelector("[data-palette]")`)).toBe(true);
    expect(await a.closeWindow()).toBe(true);
    await a.waitFor(`${ALERT}?.textContent.includes("Quit without saving changes?")`);
    expect(
      await a.ui(`document.getElementById(${ALERT}.getAttribute("aria-describedby"))?.textContent`),
    ).toBe("You have unsaved changes in Safe Zones.");
    press(a, "Escape");
    await a.waitFor(`!${ALERT} && ${ROWS} === 1`);
    await clickEditor(a, "Save");
    await a.waitFor(`!${EDITOR}`, { label: "draft saved" });
    expect(await a.ui(`${STORE}.view.safeZones.set`)).toBe("reels");
    expect(await a.ui("window.kinetic.library.safeZones()")).toMatchObject([
      { json: { name: "Untitled", regions: [{ label: "Area 1" }] } },
    ]);
    await choose(a, "Untitled");
    expect(await a.ui(`${BUTTON}.getAttribute("aria-label")`)).toBe("Safe Zones: Untitled");
    expect(await a.errors()).toEqual([]);
  }, 90000);

  it("leaves an external edit intact and the draft open for export to a new file", async () => {
    const { dir, lib } = profile({ "kit.json": userSet("My Kit") });
    const out = join(dir, "export.json");
    const a = await open([1280, 800], dir, projectCopy(), { settingsFile: out });
    await edit(a, "user.kit");
    await clickEditor(a, "Add Area");
    const external = userSet("Changed elsewhere");
    const target = join(lib, "kit.json");
    writeFileSync(target, JSON.stringify(external));
    await clickEditor(a, "Save");
    await a.waitFor(
      "document.querySelector('dialog[open] [role=alert]')?.textContent.includes('Reopen')",
    );
    await a.whenSettled();
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(external);
    await clickEditor(a, "Export");
    await a.waitFor(
      "document.querySelector('dialog[open] .k-dialogfoot [role=status]')?.textContent.includes('Exported')",
    );
    await a.whenSettled();
    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({
      name: "My Kit",
      regions: [{ label: "Bar" }, { label: "Area 2" }],
    });
    press(a, "Escape");
    await a.waitFor(`${ALERT}?.textContent.includes("Discard changes")`);
    press(a, "Escape");
    await a.waitFor(`!${ALERT} && ${ROWS} === 2`);
    expect(await a.errors()).toEqual([]);
  }, 90000);

  it("imports a draft without writing it and saves a new file only on request", async () => {
    const { dir } = profile();
    const input = join(dir, "incoming.json");
    const incoming = userSet("Incoming");
    writeFileSync(input, JSON.stringify(incoming));
    const a = await open([1280, 800], dir, projectCopy(), { settingsFile: input });
    await openPicker(a);
    await clickEditor(a, "Import");
    await a.waitFor(`${NAME}?.value === "Incoming"`);
    expect(await a.ui("window.kinetic.library.safeZones()")).toEqual([]);
    await clickEditor(a, "Add Area");
    await clickEditor(a, "Save");
    await a.waitFor(`!${EDITOR}`);
    await a.whenSettled();
    expect(JSON.parse(readFileSync(input, "utf8"))).toEqual(incoming);
    expect(await a.ui("window.kinetic.library.safeZones()")).toMatchObject([
      { json: { name: "Incoming", regions: [{ label: "Bar" }, { label: "Area 2" }] } },
    ]);
    expect(await a.errors()).toEqual([]);
  }, 90000);

  it("returns focus after a cancelled picker and closing a built-in copy without saving", async () => {
    const a = await open([1280, 800], profile().dir, projectCopy(), {
      // Startup and Preview read normally. Keep the editor's own list pending during Import.
      libraryDelayMs: [0, 0, "hold"],
    });
    const importing = editorButton("Import");
    await choose(a, "Edit Safe Zones…");
    try {
      await a.waitFor(`${PICK}?.disabled && !${importing}?.disabled`);
      await clickEditor(a, "Import");
      await a.waitFor(`!${importing}.disabled`, { label: "file picker cancelled" });
      expect(await a.ui(`document.activeElement === ${importing} && ${PICK}.disabled`)).toBe(true);
    } finally {
      await a.releaseLibraryReads();
    }
    await a.waitFor(`!!${PICK} && !${PICK}.disabled`);
    expect(await a.ui(`document.activeElement === ${importing}`)).toBe(true);
    press(a, "Escape");
    await a.waitFor(`!${PICK}`);
    await tabInto(a, '[aria-haspopup=menu][aria-label^="Safe Zones"]');
    press(a, "Enter");
    await a.waitFor(`!!${MENU}`);
    press(a, "End");
    press(a, "Up");
    press(a, "Enter");
    await a.waitFor(`!!${PICK} && !${PICK}.disabled`);
    await a.ui(
      `${PICK}.value = "tiktok-ios"; ${PICK}.dispatchEvent(new Event("change", { bubbles: true }))`,
    );
    await clickEditor(a, "Open Editor");
    await a.waitFor(`${NAME}?.value === "Copy of TikTok (iPhone)"`);
    const expected = {
      headerAligned: true,
      cutLabels: [],
      overflow: false,
      fullRows: true,
      enoughRows: true,
    };
    expect(await editorGeometry(a)).toEqual(expected);
    await a.resize(960, 620);
    expect(await editorGeometry(a)).toEqual(expected);
    // Simulate wider system digits without depending on a particular font being installed.
    await a.ui(`${EDITOR}.style.fontSize = "var(--k-text-lg)"`);
    expect(await editorGeometry(a)).toEqual(expected);
    await a.ui(`${EDITOR}.style.removeProperty("font-size")`);
    await clickEditor(a, "Screens");
    expect(await editorGeometry(a)).toEqual(expected);
    await clickEditor(a, "Export");
    await a.waitFor(`!!${EDITOR} && !${editorButton("Save")}.disabled`);
    press(a, "Escape");
    await a.waitFor(`!${EDITOR} && document.activeElement === ${BUTTON}`, {
      label: "focus restored",
    });
    expect(await a.ui("window.kinetic.library.safeZones()")).toEqual([]);
    expect(await a.errors()).toEqual([]);
  }, 90000);

  it("keeps an area drawn over selected text or interrupted, and drops one only on Escape", async () => {
    const a = await open([1280, 800], profile().dir);
    await edit(a, "new");
    await a.waitFor(ANIMATIONS_DONE);
    const screen = "document.querySelector('dialog[open] [data-zone-screen]')";
    const at = (x: number, y: number) =>
      a.ui(
        `(() => { const r = ${screen}.getBoundingClientRect(); return [Math.round(r.left + r.width * ${x}), Math.round(r.top + r.height * ${y})]; })()`,
      ) as Promise<[number, number]>;
    const rows = (n: number, label: string) => a.waitFor(`${ROWS} === ${n}`, { label });

    // text selected first: a press on it must draw, not start a native drag
    await a.ui("getSelection().selectAllChildren(document.querySelector('dialog[open]')); 0");
    await a.drag(await at(0.1, 0.1), await at(0.4, 0.2));
    await rows(1, "drawn over selected text");

    // Left is already chosen, since X Offset is measured from it. Pressing it still moves the area.
    const left = "document.querySelector('dialog[open] [role=radio][data-value=left]')";
    const gap = `Math.round(document.querySelector('dialog[open] [data-zone-area]').getBoundingClientRect().left - ${screen}.getBoundingClientRect().left)`;
    expect(await a.ui(`${left}.getAttribute("aria-checked")`)).toBe("true");
    for (const key of ["Space", "Enter"]) {
      await a.ui(`${left}.focus(); 0`);
      press(a, key);
      await a.waitFor(`${gap} === 0`, { label: `${key} moves the area to the left side` });
      press(a, "Z", ["control"]);
      await a.waitFor(`${gap} > 0`, { label: "one undo puts it back" });
    }

    expect(
      await a.ui(
        `${screen}.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true }))`,
      ),
    ).toBe(false);

    // the button came up where the page never heard it
    const from = await at(0.1, 0.4);
    const to = await at(0.4, 0.5);
    a.press(from);
    a.moveHeld(to, { steps: 5 });
    await a.settle();
    // a few pixels on: the browser may drop a move that goes nowhere
    a.input({ type: "mouseMove", x: to[0] + 4, y: to[1] + 4 });
    await a.settle();
    a.release(to);
    await a.settle();
    await rows(2, "kept after a lost release");
    press(a, "Z", ["control"]);
    await rows(1, "one undo removes it");

    a.press(from);
    a.moveHeld(to, { steps: 5 });
    await a.settle();
    await a.ui("window.dispatchEvent(new Event('blur')); 0");
    a.release(to);
    await a.settle();
    await rows(2, "kept when the window loses focus");

    await a.drag(await at(0.1, 0.7), await at(0.4, 0.8), { esc: true });
    expect(await a.ui(`!!${EDITOR} && !${ALERT} && ${ROWS}`)).toBe(2);
    expect(await a.errors()).toEqual([]);
  }, 90000);

  // On macOS, Chromium stamps a mouse event with the buttons held when it handles it, so the last
  // drag move can arrive saying no button is held, which drops the capture before the release.
  it("lands every drawing, move and resize whose last move arrives after the release", async () => {
    const a = await open([1280, 800], profile().dir);
    await edit(a, "new");
    await a.waitFor(ANIMATIONS_DONE);
    const screen = "document.querySelector('dialog[open] [data-zone-screen]')";
    const area = "document.querySelector('dialog[open] [data-zone-area][data-selected=true]')";
    const at = (x: number, y: number) =>
      a.ui(
        `(() => { const r = ${screen}.getBoundingClientRect(); return [Math.round(r.left + r.width * ${x}), Math.round(r.top + r.height * ${y})]; })()`,
      ) as Promise<[number, number]>;
    const box = () =>
      a.ui(
        `(() => { const r = ${area}.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); })()`,
      ) as Promise<number[]>;
    /** A real drag whose final move says no button is held, as macOS can deliver it. */
    const lateDrag = async (from: [number, number], to: [number, number], steps: number) => {
      a.press(from);
      a.moveHeld([to[0] - 6, to[1] - 6], { steps });
      a.input({ type: "mouseMove", x: to[0], y: to[1] });
      a.release(to);
      await a.settle();
    };
    for (const steps of [1, 3, 10]) {
      await a.ui(`${editorButton("Delete Area")}?.click(); 0`);
      await a.waitFor(`${ROWS} === 0`, { label: "no area" });
      await lateDrag(await at(0.3, 0.3), await at(0.7, 0.6), steps);
      await a.waitFor(`${ROWS} === 1`, { label: `drawn in ${steps} moves` });
      for (const handle of ["move", "nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
        const before = await box();
        const [l, t, r, b] = before as [number, number, number, number];
        const x = handle.includes("w") ? l : handle.includes("e") ? r : Math.round((l + r) / 2);
        const y = handle.includes("n") ? t : handle.includes("s") ? b : Math.round((t + b) / 2);
        const from: [number, number] =
          handle === "move" ? [Math.round((l + r) / 2), Math.round((t + b) / 2)] : [x, y];
        await lateDrag(from, [from[0] + 20, from[1] + 20], steps);
        const after = await box();
        expect(after, `${handle} in ${steps} moves`).not.toEqual(before);
        press(a, "Z", ["control"]);
        await a.waitFor(
          `(() => { const r = ${area}.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round).join(); })() === ${JSON.stringify(before.join())}`,
          {
            label: `one undo puts the ${handle} back`,
          },
        );
      }
    }
    expect(await a.errors()).toEqual([]);
  }, 120000);

  it("keeps a move interrupted by losing focus as one change, and drops one only on Escape", async () => {
    const a = await open([1280, 800], profile().dir);
    await edit(a, "new");
    await a.waitFor(ANIMATIONS_DONE);
    const screen = "document.querySelector('dialog[open] [data-zone-screen]')";
    const area = "document.querySelector('dialog[open] [data-zone-area][data-selected=true]')";
    const at = (x: number, y: number) =>
      a.ui(
        `(() => { const r = ${screen}.getBoundingClientRect(); return [Math.round(r.left + r.width * ${x}), Math.round(r.top + r.height * ${y})]; })()`,
      ) as Promise<[number, number]>;
    const left = `Math.round(${area}.getBoundingClientRect().left)`;
    await a.drag(await at(0.3, 0.3), await at(0.6, 0.6));
    await a.waitFor(`${ROWS} === 1`);
    const start = (await a.ui(left)) as number;
    const middle = await at(0.45, 0.45);
    await a.drag(middle, [middle[0] + 30, middle[1]], { esc: true });
    expect(await a.ui(left)).toBe(start);
    a.press(middle);
    a.moveHeld([middle[0] + 30, middle[1]], { steps: 5 });
    await a.settle();
    await a.ui("window.dispatchEvent(new Event('blur')); 0");
    a.release([middle[0] + 30, middle[1]]);
    await a.settle();
    await a.waitFor(`${left} === ${start + 30}`, { label: "kept where the move was" });
    press(a, "Z", ["control"]);
    await a.waitFor(`${left} === ${start}`, { label: "one undo puts it back" });
    expect(await a.errors()).toEqual([]);
  }, 90000);
});

describe("text in dialogs", () => {
  /** The words in the open dialogs that a drag could select, fields aside. */
  const SELECTABLE = `[...document.querySelectorAll('dialog[open] *')].filter((e) =>
    !e.closest('input, textarea, select') &&
    [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) &&
    getComputedStyle(e).userSelect !== 'none').map((e) => e.textContent)`;
  /** The fields whose text can't be selected. */
  const LOCKED = `[...document.querySelectorAll('dialog[open] .k-input')].filter((e) =>
    getComputedStyle(e).userSelect !== 'text').length`;
  const expectText = async (a: AppHarness, dialog: string) => {
    expect(await a.ui(SELECTABLE), dialog).toEqual([]);
    expect(await a.ui(LOCKED), dialog).toBe(0);
  };

  it("can't be selected in any in-window dialog, and fields can", async () => {
    const a = await open([1280, 800], profile().dir);
    for (const id of ["app.palette", "app.shortcuts", "file.new", "file.snapshots"]) {
      await a.ui(`window.__kineticTest.api.runCommand('${id}').then(() => 0)`);
      await a.waitFor("!!document.querySelector('dialog[open]')", { label: `${id} open` });
      // Only this one fills in after it opens. Its rows are the last text to come: the preview
      // main then reads is a picture, and reading it takes longer than whenSettled's bound on a
      // slow disk.
      if (id === "file.snapshots")
        await a.waitFor(
          "!!document.querySelector('[data-snapshots] .k-seclist-item')",
          browseWait("the open's copy taken and listed", 2),
        );
      await a.settle();
      await expectText(a, id);
      press(a, "Escape");
      await a.waitFor("!document.querySelector('dialog[open]')", { label: `${id} closed` });
    }
    await openPicker(a);
    await expectText(a, "safe zone picker");
    press(a, "Escape");
    await a.waitFor(`!${PICK}`);
    await edit(a, "new");
    await clickEditor(a, "Add Area");
    await a.waitFor(ANIMATIONS_DONE);
    await expectText(a, "safe zone editor");
    const across = (el: string) =>
      a.ui(
        `(() => { const r = ${el}.getBoundingClientRect(), y = Math.round(r.top + r.height / 2); return [[Math.round(r.left + 4), y], [Math.round(r.right - 4), y]]; })()`,
      ) as Promise<[[number, number], [number, number]]>;
    // a real drag, over the title and then in a field
    await a.ui("getSelection().removeAllRanges(); 0");
    await a.drag(...(await across("document.querySelector('dialog[open] .k-dialog-title')")));
    expect(await a.ui("getSelection().toString()")).toBe("");
    await a.drag(...(await across(NAME)));
    expect(await a.ui(`${NAME}.selectionEnd - ${NAME}.selectionStart`)).toBeGreaterThan(0);
    press(a, "Escape");
    await a.waitFor(`!!${ALERT}`, { label: "the discard question" });
    await expectText(a, "question");
    expect(await a.errors()).toEqual([]);
  }, 90000);
});

const shots = process.env.KINETIC_LOOK_SHOTS;
describe.skipIf(!shots)("safe zones screenshots", () => {
  it("captures the real Safe Zones editor at normal and compact sizes", async () => {
    const a = await open([1280, 800], profile().dir);
    await edit(a, "tiktok-ios");
    for (const [width, height] of [
      [1280, 800],
      [960, 620],
    ] as const) {
      await a.resize(width, height);
      await a.whenSettled();
      await a.waitFor(ANIMATIONS_DONE);
      mkdirSync(shots as string, { recursive: true });
      writeFileSync(join(shots as string, `editor-${width}.png`), await a.capture());
    }
    await clickEditor(a, "Cancel");
  }, 90000);
  it("saves the button (None, Reels, a long name), the menu and the Reels overlay", async () => {
    const a = await open([1280, 800], profile({ "kit.json": userSet(LONG) }).dir);
    await a.ui(`${STORE}.setFrame(200)`);
    await a.waitFor("document.querySelector('[data-preview-canvas]')?.dataset.shown === '200'");
    const save = async (name: string, of?: string) => {
      await a.settle();
      await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
      const r = of
        ? ((await a.ui(
            `(() => { const r = ${of}.getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`,
          )) as { x: number; y: number; width: number; height: number })
        : undefined;
      mkdirSync(shots as string, { recursive: true });
      writeFileSync(join(shots as string, `task-14-${name}.png`), await a.capture(r));
    };
    const bar = "document.querySelector('[data-transport-bar]')";
    await save("button-none", bar);
    await choose(a, "Reels");
    await save("button-reels", bar);
    await save("overlay-reels");
    await openMenu(a);
    await save("menu-open");
    await a.ui(
      `${MENU}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
    );
    await a.waitFor(`!${MENU}`);
    await choose(a, LONG);
    await save("button-long", bar);
  }, 90000);
});

describe("safe zones: registered settings (Task 18)", () => {
  const ROW = `[data-settings] [data-setting="${SHOW_OPTIONAL}"]`;
  const SWITCH = `${ROW} [role=switch]`;
  const openSettings = async (a: AppHarness) => {
    const s = await openSettingsOn(a, SHOW_OPTIONAL);
    await s.waitFor(`!!document.querySelector('${ROW}')`, { label: "Settings on the row" });
    return s;
  };
  const closeSettings = async (a: AppHarness, s: WindowDriver) => {
    await s.closeWindow();
    await a.waitFor(SETTINGS_CLOSED, { label: "Settings closed" });
  };
  const switchOn = (s: WindowDriver) =>
    s.ui(`document.querySelector('${SWITCH}').getAttribute('aria-checked')`);

  it.skipIf(!realExtraWindows())(
    "the chooser's Show Optional Areas and the Settings row are one setting, both ways",
    async () => {
      const a = await open([1280, 800], profile().dir);
      let s = await openSettings(a);
      // the App tab's Preview section, with this one row
      expect(
        await s.ui(
          "document.querySelector('[data-settings] .k-seclist-item[aria-selected=true]')?.dataset.value",
        ),
      ).toBe("preview");
      expect(await s.ui(`document.querySelector('${ROW} .k-settings-label').textContent`)).toBe(
        "Show Optional Areas",
      );
      // the Preview section's rows: this one, Mute Preview Sound and Show Time Ruler (#178)
      expect(
        await s.ui("document.querySelectorAll('[data-settings] .k-settings-row').length"),
      ).toBe(3);
      expect(await switchOn(s)).toBe("true");
      await closeSettings(a, s);
      await choose(a, "Reels");
      await choose(a, "Show Optional Areas");
      await a.waitFor(`${settingValue(SHOW_OPTIONAL)} === false`, {
        label: "off",
      });
      s = await openSettings(a);
      expect(await switchOn(s)).toBe("false");
      await s.ui(`document.querySelector('${SWITCH}').click()`);
      await s.waitFor(
        `document.querySelector('${SWITCH}').getAttribute('aria-checked') === 'true'`,
        {
          label: "row on",
        },
      );
      // saved: on is the default, so main may keep it as true or as no value at all
      await a.waitFor(`${storedUser(SHOW_OPTIONAL)}.then((v) => v !== false)`, {
        label: "saved",
      });
      expect(await a.ui(settingValue(SHOW_OPTIONAL))).toBe(true);
      await closeSettings(a, s);
      await a.waitFor("!!document.querySelector('[data-safe-hatch]')", {
        label: "hatched again",
      });
      await openMenu(a);
      expect(
        await a.ui(
          `[...${MENU}.querySelectorAll('[role^=menuitem]')].find((i) => i.querySelector('.k-menu-label').textContent === 'Show Optional Areas').getAttribute('aria-checked')`,
        ),
      ).toBe("true");
      expect(await a.errors()).toEqual([]);
    },
    120000,
  );

  it.skipIf(!realExtraWindows())(
    "Ctrl+K lists the row as a setting; Settings search finds it by its safe-zone words",
    async () => {
      const a = await open([1280, 800], profile().dir);
      press(a, "K", ["control"]);
      await a.waitFor("!!document.querySelector('[data-palette] input')", {
        label: "palette open",
      });
      typeText(a, "optional");
      // filtered, a setting's row says where it is in Settings in its tooltip (its described words)
      const items = `[...document.querySelectorAll('[data-palette] [role=option]')].map(e => [e.querySelector('.k-menu-row-name').textContent, document.getElementById(e.id + '-tip')?.textContent ?? ''])`;
      await a.waitFor(`${items}.some(([, tip]) => tip.startsWith('In Settings at'))`, {
        label: "the setting's palette entry",
      });
      const rows = (await a.ui(items)) as [string, string][];
      expect(
        rows.some(
          ([name, tip]) => name === "Show Optional Areas" && tip.startsWith("In Settings at"),
        ),
      ).toBe(true);
      press(a, "Escape");
      await a.waitFor("!document.querySelector('[data-palette]')", {
        label: "palette closed",
      });
      const s = await openSettingsOn(a);
      press(s, "F", ["control"]);
      await s.waitFor(
        "document.activeElement === document.querySelector('[data-settings-search] input')",
        { label: "search focused" },
      );
      typeText(s, "hatching");
      await s.waitFor(`!!document.querySelector('${ROW}')`, {
        label: "found by a keyword",
      });
      expect(
        await s.ui("document.querySelectorAll('[data-settings] .k-settings-row').length"),
      ).toBe(1);
    },
    90000,
  );

  it("each project remembers its own set in .kinetic/prefs.json; project.json is untouched", async () => {
    const { dir } = profile();
    const first = projectCopy();
    const second = projectCopy();
    const json = (p: string) => readFileSync(join(p, "project.json"), "utf8");
    const before = [json(first), json(second)];
    const a = await open([1280, 800], dir, first);
    await choose(a, "Reels");
    await a.waitFor(`${settingValue(LAST_SET)} === "reels"`, {
      label: "remembered",
    });
    const reopen = async (folder: string) => {
      await a.ui(`window.kinetic.project.open(${JSON.stringify(folder)}).then(() => 0)`);
      await a.waitFor(`${STORE}.project?.dir === ${JSON.stringify(folder)}`, {
        label: "opened",
      });
      await a.settle();
    };
    await reopen(second);
    // nothing chosen in the second
    await a.waitFor(`${STORE}.view.safeZones.set === null`, {
      label: "None in the second",
    });
    expect(await a.ui(`${BUTTON}.getAttribute("aria-label")`)).toBe("Safe Zones: None");
    await reopen(first);
    await a.waitFor(`${STORE}.view.safeZones.set === "reels"`, {
      label: "Reels in the first",
    });
    await a.waitFor("!!document.querySelector('[data-safe-zones=reels]')", {
      label: "drawn",
    });
    await reopen(second);
    await a.waitFor(`${STORE}.view.safeZones.set === null`, {
      label: "None again",
    });
    expect(await a.ui("document.querySelector('[data-safe-zones]')")).toBe(null);
    await a.whenSettled(); // the prefs write is on disk before it is read
    expect(JSON.parse(readFileSync(join(first, ".kinetic", "prefs.json"), "utf8")).values).toEqual({
      [LAST_SET]: "reels",
    });
    expect(existsSync(join(second, ".kinetic", "prefs.json"))).toBe(false);
    expect([json(first), json(second)]).toEqual(before);
    // a relaunch on the first brings Reels back
    await a.quit();
    apps.splice(apps.indexOf(a), 1);
    const b = await open([1280, 800], dir, first);
    await b.waitFor(`${STORE}.view.safeZones.set === "reels"`, {
      label: "Reels after a relaunch",
    });
    expect(await b.ui(`${BUTTON}.getAttribute("aria-label")`)).toBe("Safe Zones: Reels");
    expect(await b.errors()).toEqual([]);
  }, 150000);

  it("opening a project with a remembered set never shows None first (Task 18 review, M1)", async () => {
    const other = projectCopy();
    const remembered = projectCopy("zones-first");
    const a = await open([1280, 800], profile().dir, other);
    const switchTo = async (folder: string) => {
      await a.ui(`window.kinetic.project.open(${JSON.stringify(folder)}).then(() => 0)`);
      await a.waitFor(`${STORE}.project?.dir === ${JSON.stringify(folder)}`, {
        label: "opened",
      });
      await a.settle();
    };
    await switchTo(remembered);
    await choose(a, "Reels");
    await a.waitFor(`${settingValue(LAST_SET)} === "reels"`, {
      label: "remembered",
    });
    await switchTo(other);
    await a.waitFor(`${STORE}.view.safeZones.set === null`, {
      label: "None in the other",
    });
    // from here on, every change to the page records which project it shows and the button's name
    await a.ui(`(() => {
      window.__zonesSeen = [];
      const note = () => window.__zonesSeen.push([
        document.body.textContent.includes("zones-first"),
        ${BUTTON}?.getAttribute("aria-label") ?? null,
      ]);
      new MutationObserver(note).observe(document.body, {
        subtree: true, childList: true, attributes: true, characterData: true,
      });
      return 0;
    })()`);
    await switchTo(remembered);
    await a.waitFor(`${STORE}.view.safeZones.set === "reels"`, {
      label: "Reels",
    });
    await a.waitFor("!!document.querySelector('[data-safe-zones=reels]')", {
      label: "drawn",
    });
    const seen = (await a.ui("window.__zonesSeen")) as [boolean, string | null][];
    const shown = seen.filter(([first]) => first).map(([, label]) => label);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((l) => l !== "Safe Zones: Reels")).toEqual([]);
    expect(await a.errors()).toEqual([]);
  }, 120000);
});

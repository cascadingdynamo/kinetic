/**
 * Running a command from the palette (Ctrl+K) that opens another overlay, in the real window: the
 * new overlay stays open with the keyboard where it says. A real Enter is a keyDown, a char (the
 * keypress, which activates a focused button) and a keyUp; the keypress must not reach the overlay
 * the command just opened.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  press,
  tabInto,
  typeText,
  type WindowDriver,
} from "./app-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { FIRST_CONTROL, MENU_ROW } from "./menu-bar.js";
import { settingsWindow } from "./settings-window.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});
const until = (a: Pick<AppHarness, "waitFor">, js: string) => a.waitFor(js);
/** Two animation frames: any late close or focus move has happened. */
const frames = (a: AppHarness) =>
  a.ui("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))");
const OPTIONS_COUNT = "document.querySelectorAll('[data-palette] [role=option]').length";
const PALETTE = "!!document.querySelector('[data-palette]')";
const SETTINGS = "!!document.querySelector('[data-settings]')";
const SHORTCUTS = "!!document.querySelector('[data-shortcut-list]')";
const UI_SCALE = "kinetic.appearance.uiScale";
const CONTROL = `[data-settings] [data-setting="${UI_SCALE}"] input`;
const SAVE_FIELD = "[data-save-preset] input";
const SAVED = `window.kinetic.settings.all().then(s => (s.user["kinetic.layout.presets"] ?? []).some(x => x.name === 'Mine'))`;
const FOCUSED_TEXT = "document.activeElement?.textContent";
const FOCUSED_ITEM =
  "document.activeElement?.closest('[role=menuitem]')?.querySelector('.k-menu-label')?.textContent";
const ACTIVE =
  "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')?.textContent";

/** Ctrl+K, the query typed, until `title` is the highlighted result. */
async function find(a: AppHarness, query: string, title: string) {
  press(a, "K", ["control"]);
  await until(a, "!!document.querySelector('[data-palette] input')");
  typeText(a, query);
  await until(a, `${ACTIVE} === ${JSON.stringify(title)}`);
}

/** Settings' window is open on Interface Size, its control holds the keyboard and is in view;
    main's palette closed. Returns Settings' window. */
async function onInterfaceSize(a: AppHarness): Promise<WindowDriver> {
  const s = await settingsWindow(a, { animations: false });
  await until(s, `document.activeElement === document.querySelector('${CONTROL}')`);
  await s.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
  await s.settle();
  expect(await s.ui(SETTINGS)).toBe(true);
  expect(await a.ui(PALETTE)).toBe(false);
  expect(await s.ui(`document.activeElement === document.querySelector('${CONTROL}')`)).toBe(true);
  expect(
    await s.ui(`(() => {
      const r = document.querySelector('${CONTROL}').getBoundingClientRect();
      const p = document.querySelector('.k-settings-pane').getBoundingClientRect();
      return r.top >= p.top && r.bottom <= p.bottom && r.height > 0;
    })()`),
  ).toBe(true);
  return s;
}

describe("palette → another overlay", () => {
  it.skipIf(!realExtraWindows()).each([
    ["no project", undefined],
    ["a project open", EXAMPLE_PROJECT],
  ])(
    "with %s: 'interface size' + Enter opens Settings on it, keyboard in its control",
    async (_, folder) => {
      app = await launchApp({ size: [1280, 800], ...(folder ? { folder } : {}) });
      if (folder) await until(app, "!!window.__kineticPreview?.store.getState().project");
      await find(app, "interface size", "Interface Size");
      press(app, "Enter");
      await onInterfaceSize(app);
    },
  );

  it.skipIf(!realExtraWindows())("a click on the entry opens Settings on it", async () => {
    app = await launchApp({ size: [1280, 800] });
    await find(app, "interface size", "Interface Size");
    await clickOn(app, "[data-palette] .k-menu-row--active");
    await onInterfaceSize(app);
  });

  it("'keyboard shortcuts' + Enter opens the shortcut list, and it stays open", async () => {
    app = await launchApp({ size: [1280, 800] });
    await find(app, "keyboard shortcuts", "Keyboard Shortcuts");
    press(app, "Enter");
    await until(app, SHORTCUTS);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    await frames(app);
    expect(await app.ui(SHORTCUTS)).toBe(true);
    expect(await app.ui(PALETTE)).toBe(false);
    // the keyboard is in the list's dialog
    expect(await app.ui("!!document.activeElement?.closest('dialog[open]')")).toBe(true);
  });

  it("Tab and Shift+Tab stay in the field, in the list stage and in the ask stage", async () => {
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(app, "!!window.__kineticPreview?.store.getState().project");
    const IN_FIELD = "document.activeElement?.matches('[data-palette] input')";
    await find(app, "go to frame", "Go to Frame…");
    press(app, "Tab");
    press(app, "Tab", ["shift"]);
    await frames(app);
    expect(await app.ui(PALETTE)).toBe(true);
    expect(await app.ui(IN_FIELD)).toBe(true);
    press(app, "Enter");
    await until(app, "!!document.querySelector('[data-palette-ask]')");
    press(app, "Tab");
    press(app, "Tab", ["shift"]);
    await frames(app);
    expect(await app.ui(IN_FIELD)).toBe(true);
  });

  it("with no project open, a project-only command is not listed and search finds nothing; opening a project lists it (#174)", async () => {
    // Owner (2026-12-05): leave such rows out until a project is open, with no label or note.
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] input')");
    typeText(app, "save layout");
    await app.settle();
    await frames(app);
    const TITLES =
      "[...document.querySelectorAll('[data-palette] .k-menu-row')].map((r) => r.textContent)";
    expect(await app.ui(`${TITLES}.some((t) => t.includes('Save Layout Preset'))`)).toBe(false);
    expect(await app.ui(`document.body.textContent.includes('Open a project first')`)).toBe(false);
    // the list is live: a project opening adds the row while the palette stays open
    const example = JSON.stringify(EXAMPLE_PROJECT);
    await app.ui(`window.kinetic.project.open(${example}).then(() => 0)`);
    await until(app, `${TITLES}.some((t) => t.includes('Save Layout Preset'))`);
    expect(await app.ui(PALETTE)).toBe(true);
  });

  it("project rows coming and going keep the highlight on its entry, the box where it is and the row in view (#174)", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] input')");
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    await frames(app);
    const STORE = "window.__kineticPreview.store.getState()";
    const BOX = "JSON.stringify(document.querySelector('[data-palette]').getBoundingClientRect())";
    const LIST = "document.querySelector('[data-palette] [role=listbox]')";
    const ROW_ACTIVE = "document.querySelector('[data-palette] .k-menu-row--active')";
    // the highlighted row is fully inside the list's scrolling box
    const IN_VIEW = `(() => { const r = ${ROW_ACTIVE}.getBoundingClientRect(); const l = ${LIST}.getBoundingClientRect(); return r.top >= l.top - 0.5 && r.bottom <= l.bottom + 0.5; })()`;
    // a row that is not project-only: the list starts with the Settings group
    for (let i = 0; i < 3; i++) press(app, "Down");
    await frames(app);
    const name = await app.ui(ACTIVE);
    const box = await app.ui(BOX);
    expect(await app.ui(IN_VIEW)).toBe(true);
    // a project opens while the palette is open: rows appear
    const rowsBefore = (await app.ui(OPTIONS_COUNT)) as number;
    await app.ui(`window.kinetic.project.open(${JSON.stringify(EXAMPLE_PROJECT)}).then(() => 0)`);
    await until(app, `${OPTIONS_COUNT} > ${rowsBefore}`);
    await frames(app);
    expect(await app.ui(ACTIVE)).toBe(name);
    expect(await app.ui(BOX)).toBe(box);
    expect(await app.ui(IN_VIEW)).toBe(true);
    // the project closes: the rows go again, the same things hold
    await app.ui(`${STORE}.closeProject(); 0`);
    await until(
      app,
      "![...document.querySelectorAll('[data-palette] .k-menu-row-name')].some((n) => n.textContent === 'Save Layout Preset…')",
    );
    await frames(app);
    expect(await app.ui(ACTIVE)).toBe(name);
    expect(await app.ui(BOX)).toBe(box);
    expect(await app.ui(IN_VIEW)).toBe(true);
  });

  it("with a project open: saving a layout from the palette activates nothing and leaves the keyboard on the page", async () => {
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(app, "!!window.__kineticPreview?.store.getState().project");
    // a button holds the keyboard: an Enter keypress landing on it would press it (open its menu)
    await tabInto(app, FIRST_CONTROL);
    await find(app, "save layout", "Save Layout Preset…");
    press(app, "Enter");
    await until(app, `document.activeElement === document.querySelector('${SAVE_FIELD}')`);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    typeText(app, "Mine");
    press(app, "Enter");
    await until(app, SAVED);
    await until(app, "!document.querySelector('[data-save-preset]')");
    await app.settle();
    await frames(app);
    expect(await app.ui("document.querySelectorAll('[role=menu]').length")).toBe(0);
    expect(await app.ui("!!document.querySelector('dialog[open]')")).toBe(false);
    expect(await app.ui(PALETTE)).toBe(false);
    // the save dialog's opener (the palette's field) is gone: the keyboard goes to the active
    // panel, never to the page's body (with no project open the command can't run, #174)
    expect(await app.ui("document.activeElement === document.body")).toBe(false);
    expect(await app.ui("!!document.activeElement?.closest('[data-dock]')")).toBe(true);
  });

  it.skipIf(!MENU_ROW)(
    "a held Enter that saves in a dialog's field never reaches the button that opened it",
    async () => {
      // Save Layout Preset… needs an open project (#174)
      app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
      await until(app, "!!window.__kineticPreview?.store.getState().project");
      // the Layout menu's title holds the keyboard; its menu opens the dialog
      await tabInto(app, ".k-menubar-btn");
      for (let i = 0; i < 12 && (await app.ui(FOCUSED_TEXT)) !== "Layout"; i++) {
        press(app, "Tab");
        await app.settle();
      }
      expect(await app.ui(FOCUSED_TEXT)).toBe("Layout");
      press(app, "Enter");
      await until(app, "!!document.querySelector('[role=menu]')");
      for (let i = 0; i < 24 && (await app.ui(FOCUSED_ITEM)) !== "Save Layout Preset…"; i++) {
        press(app, "Down");
        await app.settle();
      }
      expect(await app.ui(FOCUSED_ITEM)).toBe("Save Layout Preset…");
      press(app, "Enter");
      await until(app, `document.activeElement === document.querySelector('${SAVE_FIELD}')`);
      await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
      typeText(app, "Mine");
      // raw-key: a held Enter, its auto-repeats (each with its keypress), then its keyup
      app.input({ type: "keyDown", keyCode: "Return" });
      app.input({ type: "char", keyCode: "\r" });
      for (let i = 0; i < 3; i++) {
        app.input({ type: "keyDown", keyCode: "Return", modifiers: ["isautorepeat"] });
        app.input({ type: "char", keyCode: "\r", modifiers: ["isautorepeat"] });
      }
      app.input({ type: "keyUp", keyCode: "Return" });
      await until(app, SAVED);
      await until(app, "!document.querySelector('[data-save-preset]')");
      await app.settle();
      await frames(app);
      // the keyboard is back on Layout, which the repeats did not press again
      expect(await app.ui(FOCUSED_TEXT)).toBe("Layout");
      expect(await app.ui("document.querySelectorAll('[role=menu]').length")).toBe(0);
      expect(await app.ui("!!document.querySelector('dialog[open]')")).toBe(false);
    },
  );
});

describe("a setting row", () => {
  // Review Focus 5: a setting's value changes while its row is shown; the dim value updates in
  // place without moving the title.
  it("a setting row's value updates in place; the title does not move", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] input')");
    typeText(app, "interface");
    await until(app, `${ACTIVE} === "Interface Size"`);
    const ROW = "document.querySelector('[data-palette] .k-menu-row--active')";
    const VALUE = `${ROW}?.querySelector('.k-menu-row-value')?.textContent`;
    // the title's edges and the keys' right edge within the row, in CSS pixels: Interface
    // Size zooms the whole window, so the row's place on screen may change, never the slots in
    // it. The title's right edge moves if the value's width changes or the value moves.
    const EDGES = `(() => { const row = ${ROW}; const x0 = row.getBoundingClientRect().left;
      const t = row.querySelector('.k-menu-row-name').getBoundingClientRect();
      const c = row.querySelector('.k-keycaps').getBoundingClientRect();
      return [t.left - x0, t.right - x0, c.right - x0]; })()`;
    await until(app, `${VALUE} === "100%"`);
    const before = (await app.ui(EDGES)) as number[];
    await app.ui(`window.kinetic.settings.set("user", "kinetic.appearance.uiScale", 1.1)`);
    await app.waitFor(`${VALUE} === "110%"`);
    const after = (await app.ui(EDGES)) as number[];
    // within half a pixel: the zoomed layout rounds to device pixels (8 reads 7.997 at 110%)
    for (const [i, x] of after.entries())
      expect(Math.abs(x - (before[i] as number)), String(i)).toBeLessThan(0.5);
    expect(await app.ui(ACTIVE)).toBe("Interface Size");
  });
});

describe("an entry that goes while it is highlighted", () => {
  // Review Focus 3: a recent project list rebuilt, an extension stopped
  it("a row whose command unregisters while highlighted: the highlight moves to a live row and Enter runs that row", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => {
      const api = window.__kineticTest.api;
      window.__ran = [];
      window.__offGone = api.registerCommand({ id: 'test.gone', title: 'Zqx Gone', category: 'View', run: () => window.__ran.push('gone') });
      api.registerCommand({ id: 'test.stay', title: 'Zqx Stay', category: 'View', run: () => window.__ran.push('stay') });
      return 0;
    })()`);
    await find(app, "zqx", "Zqx Gone");
    await app.ui("window.__offGone(), 0");
    await until(app, `${ACTIVE} === "Zqx Stay"`);
    press(app, "Enter");
    await until(app, "window.__ran.join() === 'stay'");
    await until(app, `!${PALETTE}`);
  });
});

describe.skipIf(!MENU_ROW)("a held Enter on a menu item", () => {
  it("runs it once, and its repeats never reach the menu title it came from", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(
      "window.__kineticTest.api.registerCommand({ id: 'test.count', title: 'Count Once', category: 'View', run: () => { window.__runs = (window.__runs ?? 0) + 1; } }), 0",
    );
    await tabInto(app, ".k-menubar-btn");
    for (let i = 0; i < 12 && (await app.ui(FOCUSED_TEXT)) !== "View"; i++) {
      press(app, "Tab");
      await app.settle();
    }
    expect(await app.ui(FOCUSED_TEXT)).toBe("View");
    press(app, "Enter");
    await until(app, "!!document.querySelector('[role=menu]')");
    for (let i = 0; i < 30 && (await app.ui(FOCUSED_ITEM)) !== "Count Once"; i++) {
      press(app, "Down");
      await app.settle();
    }
    expect(await app.ui(FOCUSED_ITEM)).toBe("Count Once");
    // raw-key: Enter goes down and stays down: its keypress chooses the item
    app.input({ type: "keyDown", keyCode: "Return" });
    app.input({ type: "char", keyCode: "\r" });
    await until(app, "window.__runs === 1 && !document.querySelector('[role=menu]')");
    expect(await app.ui(FOCUSED_TEXT)).toBe("View");
    // from here on, count the key events that reach View, the opener the keyboard went back to:
    // a repeat that got there would press it (and open the menu again)
    await app.ui(`(() => { window.__atOpener = 0; const b = document.activeElement;
      for (const t of ["keydown", "keypress"]) b.addEventListener(t, () => window.__atOpener++);
      return 0; })()`);
    // raw-key: the held Enter's repeats (each with its keypress), then its keyup
    for (let i = 0; i < 2; i++) {
      app.input({ type: "keyDown", keyCode: "Return", modifiers: ["isautorepeat"] });
      app.input({ type: "char", keyCode: "\r", modifiers: ["isautorepeat"] });
    }
    app.input({ type: "keyUp", keyCode: "Return" });
    await app.settle();
    await frames(app);
    expect(await app.ui("window.__atOpener")).toBe(0);
    expect(await app.ui("document.querySelectorAll('[role=menu]').length")).toBe(0);
    expect(await app.ui("window.__runs")).toBe(1);
    expect(await app.ui(FOCUSED_TEXT)).toBe("View");
  });
});

/**
 * The palette's rows are the kit Menu row (#132; owner's picks, 2026-12-04): "Left gutter: a check
 * for on/off and one-of commands, or the kind icon." "On the right: shortcut key caps, flush
 * right, with fixed Ctrl/Alt/Shift/key slots and never truncated." "No middle column."
 */
describe("the palette's Menu rows", () => {
  const ROWS = "[...document.querySelectorAll('[data-palette] [role=option]')]";
  /** Each row's title left x, and each key slot's left x, rounded to the pixel. */
  const COLUMNS = `(() => {
    const rows = ${ROWS};
    const x = (el) => Math.round(el.getBoundingClientRect().left * 2) / 2;
    const slot = (s) => [...new Set(rows.map((r) => x(r.querySelector('[data-slot=' + s + ']'))))];
    return { n: rows.length, title: [...new Set(rows.map((r) => x(r.querySelector('.k-menu-row-name'))))],
      ctrl: slot('ctrl'), alt: slot('alt'), shift: slot('shift'), key: slot('key') };
  })()`;
  const open = async (a: AppHarness) => {
    press(a, "K", ["control"]);
    await until(a, "!!document.querySelector('[data-palette] [role=option]')");
  };

  it("The zig-zag in today's palette is fixed by the Menu row.", async () => {
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(app, "!!window.__kineticPreview?.store.getState().project");
    await open(app);
    for (const query of ["", "s"]) {
      if (query) {
        const n = (await app.ui(`${ROWS}.length`)) as number;
        const done = app.expectChange(`${ROWS}.length < ${n}`);
        typeText(app, query);
        await done;
      }
      const c = (await app.ui(COLUMNS)) as Record<string, number[] | number>;
      expect(c.n, query).toBeGreaterThan(5);
      // every title starts at the same x, and every modifier slot is at the same x down the list
      expect(c.title, `${query}: title`).toHaveLength(1);
      expect(c.ctrl, `${query}: ctrl`).toHaveLength(1);
      expect(c.alt, `${query}: alt`).toHaveLength(1);
      expect(c.shift, `${query}: shift`).toHaveLength(1);
      expect(c.key, `${query}: key`).toHaveLength(1);
    }
    // "Nothing in the palette ever shows a restart badge or restart wording."
    expect(await app.ui("document.querySelector('[data-palette]').textContent")).not.toMatch(
      /restart/i,
    );
  });

  it("The area shows only as quiet section headers in the unfiltered list, and in the tooltip when filtered.", async () => {
    // a project open: Loop Playback is a Preview command, offered only with a project
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(app, "!!window.__kineticPreview?.store.getState().project");
    await open(app);
    const HEADS = "[...document.querySelectorAll('[data-palette] .k-palette-head')]";
    expect(await app.ui(`${HEADS}.length`)).toBeGreaterThan(1);
    // a header is not an option: the arrows and screen readers' option counts skip it
    expect(await app.ui(`${HEADS}.every((h) => h.getAttribute('role') === 'presentation')`)).toBe(
      true,
    );
    // APG "Listbox with grouped options": each area is a group in the listbox, named by its
    // header, holding that area's options
    expect(
      await app.ui(`(() => {
        const list = document.querySelector('[data-palette] [role=listbox]');
        const groups = [...list.children];
        return groups.length > 1 && groups.every((g) => g.getAttribute('role') === 'group'
          && document.getElementById(g.getAttribute('aria-labelledby'))?.parentElement === g
          && g.querySelectorAll('[role=option]').length > 0)
          && groups.reduce((n, g) => n + g.querySelectorAll('[role=option]').length, 0)
            === list.querySelectorAll('[role=option]').length;
      })()`),
    ).toBe(true);
    // each area once, in the order of the list
    const heads = (await app.ui(`${HEADS}.map((h) => h.textContent)`)) as string[];
    expect(new Set(heads).size).toBe(heads.length);
    typeText(app, "loop");
    await until(app, `${ACTIVE} === "Loop Playback"`);
    expect(await app.ui(`${HEADS}.length`)).toBe(0);
    // filtered: a flat list, options only, no groups
    expect(
      await app.ui(
        "[...document.querySelector('[data-palette] [role=listbox]').children].every((c) => c.querySelector('[role=option]') || c.getAttribute('role') === 'option')",
      ),
    ).toBe(true);
    expect(await app.ui("document.querySelectorAll('[data-palette] [role=group]').length")).toBe(0);
    // filtered, the row's tooltip (its described words) names the area
    expect(
      await app.ui(`(() => { const row = document.querySelector('[data-palette] .k-menu-row--active');
        return document.getElementById(row.id + '-tip')?.textContent ?? ''; })()`),
    ).toContain("Playback");
  });

  it("Unavailable rows are dimmed with their reason for panel-bound commands", async () => {
    app = await launchApp({ size: [1280, 800] });
    // a test panel that is registered but never opened: not on screen
    await app.ui(`(() => {
      window.__ran = [];
      const t = window.__kineticTest;
      t.registerPanel({ id: 'test.closed', title: 'Closed', component: () => null, defaultPlacement: 'right' });
      const reg = t.commands.registerCommand;
      reg({ id: 'test.live', title: 'Zqx A Live', category: 'View', run: () => window.__ran.push('live') });
      reg({ id: 'test.bound', title: 'Zqx B Bound', category: 'View', needsPanel: 'test.closed', run: () => window.__ran.push('bound') });
      return 0;
    })()`);
    await find(app, "zqx", "Zqx A Live");
    press(app, "Down");
    await until(app, `${ACTIVE} === "Zqx B Bound"`);
    const ROW = "document.querySelector('[data-palette] .k-menu-row--active')";
    expect(await app.ui(`${ROW}.getAttribute('aria-disabled')`)).toBe("true");
    expect(await app.ui(`${ROW}.classList.contains('k-menu-row--dimmed')`)).toBe(true);
    expect(await app.ui(`${ROW}.getAttribute('aria-description')`)).toBe(
      "Needs the Closed panel on screen",
    );
    press(app, "Enter");
    await app.settle();
    await frames(app);
    expect(await app.ui(PALETTE)).toBe(true);
    expect(await app.ui("window.__ran.length")).toBe(0);
    expect(await app.ui(ACTIVE)).toBe("Zqx B Bound");
  });

  it("the highlight follows the entry, not its place, when the list rebuilds", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => {
      const api = window.__kineticTest.api;
      window.__offOne = api.registerCommand({ id: 'test.one', title: 'Zqx 1', category: 'View', run: () => {} });
      api.registerCommand({ id: 'test.two', title: 'Zqx 2', category: 'View', run: () => {} });
      api.registerCommand({ id: 'test.three', title: 'Zqx 3', category: 'View', run: () => {} });
      return 0;
    })()`);
    await find(app, "zqx", "Zqx 1");
    press(app, "Down");
    await until(app, `${ACTIVE} === "Zqx 2"`);
    await app.ui("window.__offOne(), 0");
    await until(app, `${ROWS}.length === 2`);
    expect(await app.ui(ACTIVE)).toBe("Zqx 2");
  });

  it("a check follows the app while the palette is open", async () => {
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(app, "!!window.__kineticPreview?.store.getState().project");
    await find(app, "loop playback", "Loop Playback");
    const CHECKED =
      "document.querySelector('[data-palette] .k-menu-row--active').getAttribute('aria-checked')";
    const was = await app.ui(CHECKED);
    expect(["true", "false"]).toContain(was);
    await app.ui(
      "(() => { const s = window.__kineticPreview.store.getState(); s.setLoop(!s.playback.loop); return 0; })()",
    );
    await until(app, `${CHECKED} === ${JSON.stringify(was === "true" ? "false" : "true")}`);
  });

  it("a row added above a group keeps that group's element (keyed by its header)", async () => {
    app = await launchApp({ size: [1280, 800] });
    await open(app);
    const GROUPS = "[...document.querySelectorAll('[data-palette] [role=group]')]";
    // mark each group's element; a remounted group loses its mark
    await app.ui(`(${GROUPS}.forEach((g) => { g.__mark = true; }), 0)`);
    const n = (await app.ui(`${ROWS}.length`)) as number;
    const done = app.expectChange(`${ROWS}.length === ${n + 1}`);
    await app.ui(
      "window.__kineticTest.api.registerCommand({ id: 'test.added', title: 'Zqx Added', category: 'File', run: () => {} }), 0",
    );
    await done;
    // a group after File's moved down a row, yet it is the same element
    expect(
      await app.ui(
        `${GROUPS}.filter((g) => !g.__mark).map((g) => g.querySelector('.k-palette-head').textContent)`,
      ),
    ).toEqual([]);
  });

  it("Focus Mode (Ctrl+B's command) turned on with the palette open checks its row", async () => {
    // toggleFocus says the check changed once, after Focus Mode is on: a notify sent while the
    // state still read off would leave the row unchecked. Ctrl+B itself can't be pressed here:
    // the palette's field is a text field, which keeps its keys, so the command runs as an
    // extension or agent would run it.
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(app, "!!window.__kineticPreview?.store.getState().project");
    await find(app, "focus mode", "Focus Mode");
    const CHECKED =
      "document.querySelector('[data-palette] .k-menu-row--active').getAttribute('aria-checked')";
    expect(await app.ui(CHECKED)).toBe("false");
    // what Focus Mode reads at each notice: a row re-read then shows what it says
    await app.ui(`(window.__said = [], window.__kineticTest.commands.subscribeCommandStates(
      () => window.__said.push(window.__kineticLayout.inFocusMode())), 0)`);
    await app.ui("window.__kineticTest.api.runCommand('layout.toggleFocus').then(() => 0)");
    await until(app, `${CHECKED} === "true"`);
    expect(await app.ui("window.__said")).toEqual([true]);
    expect(await app.ui(PALETTE)).toBe(true);
  });
});

/**
 * The sheet's place and height (#132). Owner: the top is anchored and never moves; the list
 * grows downward as an overlay, so nothing in the app shifts; no title bar or X; Esc and a click
 * outside close it. "Rows can probably be a setting bc it depends on users screen size and
 * orientation, so it's a nice option. 6-14 default 8?"
 */
describe("the palette's place and height", () => {
  const ROWS_ID = "kinetic.appearance.paletteRows";
  const FIELD_TOP = "document.querySelector('[data-palette] input').getBoundingClientRect().top";
  const LIST = "document.querySelector('[data-palette] [role=listbox]')";
  const LIST_H = `${LIST}?.getBoundingClientRect().height`;
  const OPTIONS = "document.querySelectorAll('[data-palette] [role=option]').length";
  const token = (name: string) =>
    `parseFloat(getComputedStyle(document.documentElement).getPropertyValue('${name}'))`;
  const ROW_H = token("--k-control-h");
  /** The list is `n` rows tall, to the half pixel. */
  const listIs = (n: number) => `Math.abs(${LIST_H} - ${n} * ${ROW_H}) < 0.5`;
  const open = async (a: AppHarness) => {
    press(a, "K", ["control"]);
    await until(a, "!!document.querySelector('[data-palette] [role=option]')");
    await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
  };
  const withProject = async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(a, "!!window.__kineticPreview?.store.getState().project");
    // the panels mounting, the Compact notice and any slide are done: a "before" read is stable
    await a.whenSettled();
    return a;
  };

  it("the top is anchored and never moves", async () => {
    app = await withProject();
    await open(app);
    const top = (await app.ui(FIELD_TOP)) as number;
    const all = (await app.ui(OPTIONS)) as number;
    typeText(app, "loop");
    await until(app, `${OPTIONS} === 1`);
    expect(await app.ui(FIELD_TOP)).toBe(top);
    for (let i = 0; i < 4; i++) press(app, "Backspace");
    await until(app, `${OPTIONS} === ${all}`);
    expect(await app.ui(FIELD_TOP)).toBe(top);
  });

  it("one result to none: the sheet's bottom edge stays", async () => {
    app = await withProject();
    await open(app);
    const BOTTOM =
      "document.querySelector('[data-palette]').closest('.k-dialog-sheet').getBoundingClientRect().bottom";
    typeText(app, "loop");
    await until(app, `${OPTIONS} === 1`);
    const bottom = (await app.ui(BOTTOM)) as number;
    typeText(app, "zq");
    await until(app, "!!document.querySelector('.k-palette-empty')");
    expect(await app.ui(BOTTOM)).toBe(bottom);
  });

  it("the sheet grows downward over the app, capped at 8 rows", async () => {
    app = await withProject();
    const DOCK = "JSON.stringify(document.querySelector('[data-dock]').getBoundingClientRect())";
    const dock = await app.ui(DOCK);
    await open(app);
    // the empty query lists more than 8 rows' worth: the cap is a height, headers count in it
    expect(await app.ui(listIs(8))).toBe(true);
    expect(await app.ui(`${LIST}.scrollHeight > ${LIST}.clientHeight`)).toBe(true);
    // an overlay: nothing outside the dialog changed its box
    expect(await app.ui(DOCK)).toBe(dock);
  });

  it("the setting changes the cap (applies live)", async () => {
    app = await withProject();
    await open(app);
    expect(await app.ui(listIs(8))).toBe(true);
    const top = (await app.ui(FIELD_TOP)) as number;
    await app.ui(`window.kinetic.settings.set("user", "${ROWS_ID}", 12)`);
    await until(app, listIs(12));
    expect(await app.ui(FIELD_TOP)).toBe(top);
  });

  it("a short window clamps the list; the field stays where it was (Review Focus 2)", async () => {
    app = await withProject();
    // 14 rows: more than an 800×420 window has room for
    await app.ui(`window.kinetic.settings.set("user", "${ROWS_ID}", 14)`);
    await open(app);
    await until(app, listIs(14));
    const top = (await app.ui(FIELD_TOP)) as number;
    await app.resize(800, 420);
    const SHEET_BOTTOM =
      "document.querySelector('[data-palette]').closest('.k-dialog-sheet').getBoundingClientRect().bottom";
    await until(
      app,
      `innerHeight < 500 && ${SHEET_BOTTOM} <= innerHeight - ${token("--k-palette-bottom")} + 0.5`,
    );
    expect(await app.ui(`${LIST_H} >= ${ROW_H} - 0.5`)).toBe(true);
    expect(await app.ui(`${LIST_H} < 14 * ${ROW_H}`)).toBe(true);
    expect(await app.ui(FIELD_TOP)).toBe(top);
  });

  // owner: hide the visible "Search Commands" label; the field keeps it as its name
  it("the field is named Search Commands, and no visible label takes up height", async () => {
    app = await launchApp({ size: [1280, 800] });
    await open(app);
    const INPUT = "document.querySelector('[data-palette] input')";
    // its accessible name: the one label it has (no aria-label or aria-labelledby in its place)
    expect(
      await app.ui(`(() => {
        const i = ${INPUT};
        return [...i.labels].map(l => l.textContent).join('|') +
          (i.hasAttribute('aria-label') || i.hasAttribute('aria-labelledby') ? '+other' : '');
      })()`),
    ).toBe("Search Commands");
    // the label takes no room: the field's box starts where the palette starts
    expect(
      await app.ui(`(() => {
        const l = ${INPUT}.labels[0].getBoundingClientRect();
        const box = ${INPUT}.closest('.k-field-box') ?? ${INPUT};
        const p = document.querySelector('[data-palette]').getBoundingClientRect();
        return l.height <= 1 && l.width <= 1 && Math.abs(box.getBoundingClientRect().top - p.top) < 0.5;
      })()`),
    ).toBe(true);
  });

  it("no title bar or X", async () => {
    app = await launchApp({ size: [1280, 800] });
    await open(app);
    const DIALOG = "document.querySelector('[data-palette]').closest('dialog')";
    expect(await app.ui(`${DIALOG}.querySelector('.k-dialog-head, h2, button') === null`)).toBe(
      true,
    );
    // the title still names it
    expect(await app.ui(`${DIALOG}.getAttribute('aria-label')`)).toBeTruthy();
  });

  it("A click outside closes the list stage too.", async () => {
    app = await launchApp({ size: [1280, 800] });
    await open(app);
    // below the sheet, on the backdrop
    const at = (await app.ui(`(() => {
      const r = document.querySelector('[data-palette]').closest('.k-dialog-sheet').getBoundingClientRect();
      return [r.left + r.width / 2, (r.bottom + innerHeight) / 2];
    })()`)) as [number, number];
    const zoom = await app.zoom();
    const [x, y] = [at[0] * zoom, at[1] * zoom];
    const done = app.expectChange(`!${PALETTE}`);
    app.input({ type: "mouseMove", x, y });
    // raw-click: a click on the backdrop below the sheet: a point, not an element's centre
    app.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    app.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await done;
  });
});

/**
 * The ask stage (#132, owner's look A): a row that asks turns the palette's search field into the
 * value field in the same place, the command's name as a chip at its start. Back (Backspace on an
 * already-empty field, or a click on the chip) returns to the list as it was; Esc and Ctrl+K close
 * everything; the Enter cap is a button for touch.
 */
describe("the ask stage", () => {
  const STORE = "window.__kineticPreview.store.getState()";
  const FRAME = `${STORE}.playback.frame`;
  const L = "window.__kineticLayout";
  const ASK = "[data-palette-ask]";
  const ASK_INPUT = `${ASK} input`;
  const CHIP = `document.querySelector('${ASK} .k-field-prefix')`;
  const ENTER_CAP = `document.querySelector('${ASK} .k-field-enter')`;
  const SEARCH = "document.querySelector('[data-palette] [role=combobox]')";
  const DIALOGS = "document.querySelectorAll('dialog[open]').length";
  /** An element's accessible name as the field gets it: its aria-label, else its labels' text. */
  const NAME_OF = `(e) => e.getAttribute("aria-label") ?? [...(e.labels ?? [])].map((l) => l.textContent).join(" ")`;
  /** The ask stage holds the keyboard with `value` in its field, all selected. */
  const asking = (value: string) => `(() => { const i = document.activeElement;
    return !!i?.matches('${ASK_INPUT}') && i.value === ${JSON.stringify(value)}
      && i.selectionStart === 0 && i.selectionEnd === i.value.length; })()`;
  /** The list holds the keyboard with `query`, and `title` highlighted. */
  const listing = (query: string, title: string) => `(() => { const i = document.activeElement;
    return !!i && i === ${SEARCH} && i.value === ${JSON.stringify(query)}
      && !document.querySelector('${ASK}') && ${ACTIVE} === ${JSON.stringify(title)}; })()`;

  const withProject = async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(a, "!!window.__kineticPreview?.store.getState().project");
    await a.whenSettled();
    await a.ui(`${STORE}.setFrame(120), 0`);
    await until(a, `${FRAME} === 120`);
    return a;
  };
  /** Ctrl+K, "go to", Down to Go to Frame… (not the first "go to" row, so Back's return to the
      highlighted row is seen). */
  const toGoToFrame = async (a: AppHarness) => {
    press(a, "K", ["control"]);
    await until(a, "!!document.querySelector('[data-palette] input')");
    typeText(a, "go to");
    const NAMES =
      "[...document.querySelectorAll('[data-palette] [role=option] .k-menu-row-name')].map((e) => e.textContent)";
    // the query is all typed and filtered: Go to Frame… is listed, the first row highlighted
    await until(
      a,
      `${SEARCH}?.value === "go to" && ${NAMES}.includes("Go to Frame…") && ${ACTIVE} === ${NAMES}[0]`,
    );
    // how far down it is, from the list order; then that many Downs
    const steps = (await a.ui(`${NAMES}.indexOf("Go to Frame…")`)) as number;
    expect(steps).toBeGreaterThan(0);
    for (let i = 0; i < steps; i++) press(a, "Down");
    await a.waitFor(`${ACTIVE} === "Go to Frame…"`, { label: "Go to Frame… is highlighted" });
  };
  /** Ctrl+K, "go to", Go to Frame…, Enter: the ask stage. Returns the list field's top, read
      before Enter. */
  const askFromList = async (a: AppHarness) => {
    await toGoToFrame(a);
    await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    const top = (await a.ui(`${SEARCH}.getBoundingClientRect().top`)) as number;
    press(a, "Enter");
    await a.waitFor(asking("120"), { label: "the ask stage holds 120, selected" });
    return top;
  };

  it("look A, the command's name as a chip in the field", async () => {
    app = await withProject();
    const top = await askFromList(app);
    expect(await app.ui(`${CHIP}.textContent`)).toBe("Go to Frame");
    // the chip is the field's name said again: hidden from assistive technology
    expect(await app.ui(`${CHIP}.getAttribute('aria-hidden')`)).toBe("true");
    // the field's top equals the list stage's; one sheet, still named Command Palette
    expect(
      await app.ui(`document.querySelector('${ASK} .k-field-box').getBoundingClientRect().top`),
    ).toBe(top);
    expect(await app.ui(DIALOGS)).toBe(1);
    expect(
      await app.ui(`document.querySelector('${ASK}').closest('dialog').getAttribute('aria-label')`),
    ).toBe("Command Palette");
    // a new input, so the change is heard: "Go to Frame, editing, 120, selected"
    expect(await app.ui(`(${NAME_OF})(document.activeElement)`)).toBe("Go to Frame, editing");
  });

  it("Backspace on an empty field goes back", async () => {
    app = await withProject();
    await askFromList(app);
    press(app, "Backspace");
    await until(app, `document.querySelector('${ASK_INPUT}')?.value === ''`);
    press(app, "Backspace");
    await app.waitFor(listing("go to", "Go to Frame…"), {
      label: "the list as it was: 'go to', Go to Frame… highlighted",
    });
    expect(await app.ui(DIALOGS)).toBe(1);
    expect(await app.ui(FRAME)).toBe(120);
  });

  it("a held Backspace clears the field and stays in the ask stage", async () => {
    app = await withProject();
    await askFromList(app);
    press(app, "End");
    // raw-key: a held key's repeats (Backspace held to clear "120", then on past the empty field)
    app.input({ type: "keyDown", keyCode: "Backspace" });
    for (let i = 0; i < 6; i++)
      app.input({ type: "keyDown", keyCode: "Backspace", modifiers: ["isautorepeat"] });
    app.input({ type: "keyUp", keyCode: "Backspace" });
    await until(app, `document.querySelector('${ASK_INPUT}')?.value === ''`);
    await app.settle();
    expect(await app.ui(`document.activeElement?.matches('${ASK_INPUT}')`)).toBe(true);
    expect(await app.ui(`${SEARCH} === null`)).toBe(true);
  });

  it("a click on the chip goes back", async () => {
    app = await withProject();
    await askFromList(app);
    await clickOn(app, { js: CHIP });
    await app.waitFor(listing("go to", "Go to Frame…"), { label: "back on the list" });
  });

  it("Esc closes everything", async () => {
    app = await withProject();
    await askFromList(app);
    typeText(app, "45");
    press(app, "Escape");
    await until(app, `${DIALOGS} === 0`);
    await app.settle();
    expect(await app.ui(FRAME)).toBe(120);
  });

  it("Ctrl+K in the ask stage closes it", async () => {
    app = await withProject();
    await askFromList(app);
    typeText(app, "45");
    press(app, "K", ["control"]);
    await until(app, `${DIALOGS} === 0`);
    await app.settle();
    expect(await app.ui(FRAME)).toBe(120);
  });

  it("Back from a G-opened ask shows a fresh list", async () => {
    app = await withProject();
    await app.ui(`${L}.closePanel("preview")`);
    await until(app, `!${L}.openPanels().includes("preview")`);
    press(app, "G");
    await app.waitFor(asking("120"), { label: "G asks in the palette" });
    press(app, "Backspace");
    await until(app, `document.querySelector('${ASK_INPUT}')?.value === ''`);
    press(app, "Backspace");
    const FIRST =
      "document.querySelector('[data-palette] [role=option] .k-menu-row-name')?.textContent";
    await app.waitFor(
      `(() => { const i = document.activeElement;
        return !!i && i === ${SEARCH} && i.value === '' && ${ACTIVE} === ${FIRST}; })()`,
      { label: "a fresh list: empty query, the first row highlighted" },
    );
  });

  it("a held Enter on the row moves to the ask stage and applies nothing", async () => {
    app = await withProject();
    await toGoToFrame(app);
    // raw-key: a held Enter, its auto-repeats (each with its keypress), then its keyup
    app.input({ type: "keyDown", keyCode: "Return" });
    app.input({ type: "char", keyCode: "\r" });
    for (let i = 0; i < 3; i++) {
      app.input({ type: "keyDown", keyCode: "Return", modifiers: ["isautorepeat"] });
      app.input({ type: "char", keyCode: "\r", modifiers: ["isautorepeat"] });
    }
    app.input({ type: "keyUp", keyCode: "Return" });
    await app.waitFor(asking("120"), { label: "the ask stage holds 120" });
    await app.settle();
    await frames(app);
    expect(await app.ui(asking("120"))).toBe(true);
    expect(await app.ui(DIALOGS)).toBe(1);
  });

  it("Enter is a real button for touch", async () => {
    app = await withProject();
    await askFromList(app);
    // pointer-only: the keyboard has Enter
    expect(
      await app.ui(`[${ENTER_CAP}.tabIndex, ${ENTER_CAP}.getAttribute('aria-hidden')]`),
    ).toEqual([-1, "true"]);
    typeText(app, "240");
    await until(app, `document.querySelector('${ASK_INPUT}')?.value === '240'`);
    await clickOn(app, { js: ENTER_CAP });
    await until(app, `${FRAME} === 240`);
    await until(app, `${DIALOGS} === 0`);
  });

  it("invalid text: the error takes the hint's place, is announced, and the stage stays", async () => {
    app = await withProject();
    await askFromList(app);
    const LINE = `document.querySelector('${ASK} .k-field-error--line')`;
    const BOX = `JSON.stringify(${LINE}.getBoundingClientRect())`;
    const hint = (await app.ui(`${LINE}.textContent`)) as string;
    const box = await app.ui(BOX);
    typeText(app, "12x");
    press(app, "Enter");
    await until(
      app,
      `document.querySelector('${ASK_INPUT}').getAttribute('aria-invalid') === 'true'`,
    );
    const error = (await app.ui(`${LINE}.textContent`)) as string;
    expect(error).not.toBe(hint);
    expect(await app.ui(BOX)).toBe(box);
    await app.waitFor(
      `[...document.querySelectorAll('[role=alert]')].some((e) => e.textContent === ${JSON.stringify(error)})`,
      { label: "the error is announced" },
    );
    expect(await app.ui(`${CHIP}.textContent`)).toBe("Go to Frame");
    expect(await app.ui(FRAME)).toBe(120);
  });

  it("the project closes while it asks: the palette closes, nothing applies, and Ctrl+K lists afresh (Review Focus 4)", async () => {
    app = await withProject();
    await askFromList(app);
    typeText(app, "45");
    await until(app, `document.querySelector(${JSON.stringify(ASK_INPUT)}).value === "45"`);
    await app.ui(
      `window.__sets = []; window.__kineticPreview.store.subscribe((s, p) => { if (s.playback.frame !== p.playback.frame) window.__sets.push(s.playback.frame); }); ${STORE}.closeProject(); 0`,
    );
    press(app, "Enter");
    await until(app, `${DIALOGS} === 0`);
    await frames(app);
    expect(await app.ui("window.__sets.includes(45)")).toBe(false);
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] [role=option]')");
    expect(await app.ui(`${SEARCH}.value`)).toBe("");
    expect(await app.ui(`document.querySelector('${ASK}') === null`)).toBe(true);
  });
});

/**
 * The action line (#132, owner: "a fixed-height line under the list says what Enter does for the
 * highlighted row, in plain words. For an unavailable row it gives the reason.").
 */
describe("the action line", () => {
  const LINE = "document.querySelector('[data-palette] .k-palette-action')";
  const WORDS = `${LINE}?.querySelector('.k-palette-action-words')?.textContent`;
  const CAP = `${LINE}?.querySelector('.k-palette-action-key')`;
  const ROW = "document.querySelector('[data-palette] .k-menu-row--active')";
  const HEIGHT = `${LINE}?.getBoundingClientRect().height`;
  const withProject = async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await until(a, "!!window.__kineticPreview?.store.getState().project");
    return a;
  };

  it("a fixed-height line under the list says what Enter does for the highlighted row, in plain words", async () => {
    app = await withProject();
    await press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] [role=option]')");
    for (let i = 0; i < 200 && (await app.ui(ACTIVE)) !== "Loop Playback"; i++) {
      const seen = (await app.ui(ACTIVE)) as string;
      const moved = app.expectChange(`${ACTIVE} !== ${JSON.stringify(seen)}`);
      press(app, "Down");
      await moved;
    }
    await until(app, `${WORDS} === "Turns Loop Playback on"`);
    // measured at rest: mid-animation a height reads a hair off (32.00001 on a Retina screen)
    await app.waitFor(ANIMATIONS_DONE, { label: "the palette at rest" });
    const height = (await app.ui(HEIGHT)) as number;
    expect(height).toBeGreaterThan(0);
    // under the list, and the key shown for the row that runs
    expect(
      await app.ui(
        `${LINE}.getBoundingClientRect().top >= document.querySelector('[data-palette] [role=listbox]').getBoundingClientRect().bottom`,
      ),
    ).toBe(true);
    expect(await app.ui(`getComputedStyle(${CAP}).visibility`)).toBe("visible");
    // the next row's words, the same height
    const next = app.expectChange(`${WORDS} !== "Turns Loop Playback on"`);
    press(app, "Down");
    await next;
    await app.waitFor(ANIMATIONS_DONE, { label: "the palette at rest" });
    expect(await app.ui(HEIGHT)).toBe(height);
    // no results: an empty line, the same height
    const none = app.expectChange("!!document.querySelector('[data-palette] .k-palette-empty')");
    typeText(app, "zzqqxx");
    await none;
    await app.waitFor(ANIMATIONS_DONE, { label: "the palette at rest" });
    expect(await app.ui(WORDS)).toBe("");
    expect(await app.ui(HEIGHT)).toBe(height);
    expect(await app.ui(`getComputedStyle(${CAP}).visibility`)).toBe("hidden");
  });

  it("for an unavailable row it gives the reason, and its Enter key is hidden with its box kept", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => {
      const t = window.__kineticTest;
      t.registerPanel({ id: 'test.closed', title: 'Closed', component: () => null, defaultPlacement: 'right' });
      const reg = t.commands.registerCommand;
      reg({ id: 'test.live', title: 'Zqx A Live', category: 'View', run: () => {} });
      reg({ id: 'test.bound', title: 'Zqx B Bound', category: 'View', needsPanel: 'test.closed', run: () => {} });
      return 0;
    })()`);
    await find(app, "zqx", "Zqx A Live");
    await until(app, `${WORDS} === "Runs Zqx A Live"`);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    const box = (await app.ui(`JSON.stringify(${CAP}.getBoundingClientRect())`)) as string;
    const height = (await app.ui(HEIGHT)) as number;
    const done = app.expectChange(`${ACTIVE} === "Zqx B Bound"`);
    press(app, "Down");
    await done;
    await until(app, `${WORDS} === "Needs the Closed panel on screen"`);
    expect(await app.ui(`getComputedStyle(${CAP}).visibility`)).toBe("hidden");
    expect(await app.ui(`JSON.stringify(${CAP}.getBoundingClientRect())`)).toBe(box);
    expect(await app.ui(HEIGHT)).toBe(height);
    // the line is hidden from assistive technology; the row says the same words once
    expect(await app.ui(`${LINE}.closest('[aria-hidden=true]') !== null`)).toBe(true);
    expect(await app.ui(`${ROW}.getAttribute('aria-description')`)).toBe(await app.ui(WORDS));
  });

  it("its end fades only when its words are cut: a short line has no mask, a long one does, and back (owner report)", async () => {
    app = await launchApp({ size: [1280, 800] });
    const long = `Zqx B ${"Very Long Command Title ".repeat(8).trim()}`;
    await app.ui(`(() => {
      const reg = window.__kineticTest.commands.registerCommand;
      reg({ id: 'test.short', title: 'Zqx A Short', category: 'View', run: () => {} });
      reg({ id: 'test.long', title: ${JSON.stringify(long)}, category: 'View', run: () => {} });
      return 0;
    })()`);
    const WORDS_EL = `${LINE}.querySelector('.k-palette-action-words')`;
    const look = async () =>
      (await app?.ui(`(() => {
        const w = ${WORDS_EL};
        const r = w.getBoundingClientRect();
        return { fade: w.dataset.cutFade, mask: getComputedStyle(w).maskImage !== "none", height: r.height, cut: w.scrollWidth > w.clientWidth };
      })()`)) as { fade: string; mask: boolean; height: number; cut: boolean };
    await find(app, "zqx", "Zqx A Short");
    await until(app, `${WORDS} === "Runs Zqx A Short"`);
    const short = await look();
    expect(short).toMatchObject({ fade: "whole", mask: false, cut: false });
    // the long one: cut, so its end fades
    const moved = app.expectChange(`${WORDS} === ${JSON.stringify(`Runs ${long}`)}`);
    press(app, "Down");
    await moved;
    await until(app, `${WORDS_EL}.dataset.cutFade === "cut"`);
    const cut = await look();
    expect(cut).toMatchObject({ fade: "cut", mask: true, cut: true });
    // the fade moves nothing
    expect(cut.height).toBe(short.height);
    // back to the short one: the fade goes
    const back = app.expectChange(`${WORDS} === "Runs Zqx A Short"`);
    press(app, "Up");
    await back;
    await until(app, `${WORDS_EL}.dataset.cutFade === "whole"`);
    expect(await look()).toMatchObject({ fade: "whole", mask: false, height: short.height });
  });

  it("the line is aria-hidden, and the highlighted option's aria-description equals its words", async () => {
    app = await withProject();
    await find(app, "loop playback", "Loop Playback");
    await until(app, `${WORDS} === "Turns Loop Playback on"`);
    expect(await app.ui(`${LINE}.getAttribute('aria-hidden')`)).toBe("true");
    expect(await app.ui(`${ROW}.getAttribute('aria-description')`)).toBe("Turns Loop Playback on");
  });

  it("the ask stage has no action line", async () => {
    app = await withProject();
    await find(app, "go to frame", "Go to Frame…");
    await until(app, `!!${LINE}`);
    const asking = app.expectChange("!!document.querySelector('[data-palette-ask]')");
    press(app, "Enter");
    await asking;
    expect(await app.ui(`${LINE} === null`)).toBe(true);
  });

  it("a setting row's line is 'Opens Settings at Interface Size' (not its tooltip's words), and no row in the sheet says restart", async () => {
    app = await withProject();
    await find(app, "interface size", "Interface Size");
    await until(app, `${WORDS} === "Opens Settings at Interface Size"`);
    // the tooltip names the section; the screen reader joins both, so they must differ
    const tip = (await app.ui(
      `(() => { const row = ${ROW}; return document.getElementById(row.id + '-tip')?.textContent ?? ''; })()`,
    )) as string;
    expect(tip).toBe("In Settings at Appearance");
    expect(tip).not.toBe(await app.ui(WORDS));
    // every row highlighted in turn, from a fresh list
    press(app, "Escape");
    await until(app, `!${PALETTE}`);
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] [role=option]')");
    const n = (await app.ui(
      "document.querySelectorAll('[data-palette] [role=option]').length",
    )) as number;
    for (let i = 0; i < n; i++) {
      const seen = (await app.ui(ACTIVE)) as string;
      expect(
        await app.ui("document.querySelector('[data-palette]').textContent"),
        seen,
      ).not.toMatch(/restart/i);
      if (i === n - 1) break;
      const done = app.expectChange(`${ACTIVE} !== ${JSON.stringify(seen)}`);
      press(app, "Down");
      await done;
    }
  });
});

/**
 * Owner's words: "Picking a setting opens Settings at that setting, with the cue." The control's
 * own focus ring fades in once (opacity only, one running animation on the ring); after it, the
 * ring is the plain focus ring. With reduced motion the ring is there and nothing animates.
 */
describe.skipIf(!realExtraWindows())("a setting picked in the palette", () => {
  /** Records every cue ring that appears in Settings' window (its animations' properties), set
      up in main before Enter is pressed: the window does not exist yet, so main looks into it
      every few ms once it does. */
  const WATCH = `(() => {
    window.__rings = [];
    clearInterval(window.__ringPoll);
    window.__ringPoll = setInterval(() => {
      const doc = window.__kineticWindows.get("settings")?.document;
      if (!doc?.body) return;
      for (const el of doc.querySelectorAll('[data-cue-ring]')) {
        if (el.__seen) continue;
        el.__seen = true;
        const anims = el.getAnimations();
        window.__rings.push(anims.map((a) => ({
          state: a.playState,
          props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))]
            .filter((k) => !["offset", "easing", "composite", "computedOffset"].includes(k)),
        })));
      }
    }, 4);
    return true;
  })()`;
  const PLAIN_RING = `(() => { const s = getComputedStyle(document.querySelector('${CONTROL}'));
    return [s.outlineStyle, s.outlineWidth, document.querySelectorAll('[data-cue-ring]').length]; })()`;

  it("Picking a setting opens Settings at that setting, with the cue.", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.reducedMotion(false);
    await app.ui(WATCH);
    await find(app, "interface", "Interface Size");
    press(app, "Enter");
    const s = await onInterfaceSize(app);
    await until(app, "window.__rings.length > 0");
    expect(await app.ui("window.__rings")).toEqual([[{ state: "running", props: ["opacity"] }]]);
    await s.waitFor(ANIMATIONS_DONE, { label: "the cue finished" });
    await until(s, "document.querySelectorAll('[data-cue-ring]').length === 0");
    expect(await s.ui(PLAIN_RING)).toEqual(["solid", "2px", 0]);
  });

  it("with reduced motion the ring is there and nothing animates", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.reducedMotion(true);
    await app.ui(WATCH);
    await find(app, "interface", "Interface Size");
    press(app, "Enter");
    const s = await onInterfaceSize(app);
    await app.whenSettled();
    expect(await app.ui("window.__rings.length")).toBe(0);
    expect(await s.ui(PLAIN_RING)).toEqual(["solid", "2px", 0]);
  });

  it("Settings are not adjusted in the palette.", async () => {
    app = await launchApp({ size: [1280, 800] });
    const VALUE = `window.kinetic.settings.all().then(s => s.user[${JSON.stringify(UI_SCALE)}] ?? null)`;
    const before = await app.ui(VALUE);
    await find(app, "interface", "Interface Size");
    press(app, "Enter");
    await onInterfaceSize(app);
    expect(await app.ui(VALUE)).toEqual(before);
  });
});

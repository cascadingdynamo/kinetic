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
  EXAMPLE_PROJECT,
  launchApp,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});
const until = (a: AppHarness, js: string) => a.waitFor(js);
/** Two animation frames: any late close or focus move has happened. */
const frames = (a: AppHarness) =>
  a.ui("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))");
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

/** Settings is open on Interface Size, its control holds the keyboard and is in view. */
async function onInterfaceSize(a: AppHarness) {
  await until(a, SETTINGS);
  await until(a, `document.activeElement === document.querySelector('${CONTROL}')`);
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
  await frames(a);
  expect(await a.ui(SETTINGS)).toBe(true);
  expect(await a.ui(PALETTE)).toBe(false);
  expect(await a.ui(`document.activeElement === document.querySelector('${CONTROL}')`)).toBe(true);
  expect(
    await a.ui(`(() => {
      const r = document.querySelector('${CONTROL}').getBoundingClientRect();
      const p = document.querySelector('.k-settings-pane').getBoundingClientRect();
      return r.top >= p.top && r.bottom <= p.bottom && r.height > 0;
    })()`),
  ).toBe(true);
}

describe("palette → another overlay", () => {
  it.each([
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

  it("a click on the entry opens Settings on it", async () => {
    app = await launchApp({ size: [1280, 800] });
    await find(app, "interface size", "Interface Size");
    const css = (await app.ui(`(() => {
      const r = document.querySelector('[data-palette] .k-menu-row--active').getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`)) as [number, number];
    const zoom = await app.zoom();
    const [x, y] = [css[0] * zoom, css[1] * zoom];
    app.input({ type: "mouseMove", x, y });
    app.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    app.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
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

  it.each([
    ["no project", undefined],
    ["a project open", EXAMPLE_PROJECT],
  ])(
    "with %s: saving a layout from the palette activates nothing and leaves the keyboard on the page",
    async (_, folder) => {
      app = await launchApp({ size: [1280, 800], ...(folder ? { folder } : {}) });
      if (folder) await until(app, "!!window.__kineticPreview?.store.getState().project");
      // a button holds the keyboard: an Enter keypress landing on it would open its menu
      await tabInto(app, ".k-menubar-btn");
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
      // panel, or with no project to the main region, never to the page's body
      expect(await app.ui("document.activeElement === document.body")).toBe(false);
      const where = folder ? "[data-dock]" : "main";
      expect(await app.ui(`!!document.activeElement?.closest(${JSON.stringify(where)})`)).toBe(
        true,
      );
    },
  );

  it("a held Enter that saves in a dialog's field never reaches the button that opened it", async () => {
    app = await launchApp({ size: [1280, 800] });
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
  });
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

describe("a held Enter on a menu item", () => {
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
    // a repeat that got there would press it (and, past the menu bar's 300 ms guard against a
    // click reopening the menu it just closed, open the menu again)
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
    app.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    app.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await done;
  });
});

/**
 * Settings in its own window (Ctrl+,; plan Task 6, #120). Set KINETIC_LOOK_SHOTS=<folder> to save
 * a screenshot of it. The window is a real one only on the private display or GitHub's Windows
 * runner (extra-windows.ts); elsewhere the tests that drive it skip.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { snapshotName } from "../../src/main/snapshots.js";
import { copyExample, removeExampleCopy } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  type AppInput,
  clickOn,
  closeProject,
  EXAMPLE_PROJECT,
  editKey,
  INPUT_WAIT_MS,
  launchApp,
  needsFullSize,
  newProfileDir,
  press,
  typeText,
  type WindowDriver,
} from "./app-harness.js";
import { removeTestDir, runCli } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { FIRST_CONTROL } from "./menu-bar.js";
import {
  grownToMinimum,
  NO_OVERFLOW,
  openSettingsOn,
  openSettingsWindow,
  SETTINGS_CLOSED,
  SETTINGS_MIN,
  SETTINGS_OPEN,
  SETTINGS_SHOWN,
  settingsWindow,
  sizeSettings,
} from "./settings-window.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});
/** The main window or Settings' (`app.win("settings")`): what these tests drive in either. */
type Page = Pick<WindowDriver, "ui" | "zoom" | "waitFor" | "settle"> & {
  input(ev: AppInput): unknown;
};
const until = (a: Pick<Page, "waitFor">, js: string) => a.waitFor(js);
/** Tests of Settings itself: they need its window to be a real one. */
const inWindow = describe.skipIf(!realExtraWindows());
const shots = process.env.KINETIC_LOOK_SHOTS;

/** The question of the kit's `confirm` (a real dialog in the page): waits for it, then answers. */
const ASKING = "!!document.querySelector('[data-confirm-host] dialog[open] [data-confirm-ok]')";
const NOT_ASKING = "!document.querySelector('[data-confirm-host] dialog[open]')";
async function answer(a: Page, how: "action" | "cancel") {
  await until(a, ASKING);
  await a.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
  await clickOn(a, how === "action" ? "[data-confirm-ok]" : "[data-confirm-cancel]");
  await until(a, NOT_ASKING);
}
/** Main is dimmed while Settings asks (P3 A: the blocked layer, read in main). */
const BLOCKED = "!!document.querySelector('[data-blocked]')";

/** Picks the ⋯ menu item that starts with `words`, once it is enabled (a change just made can
    reach the menu a frame later) and the menu has finished opening (a click measured while it
    moves can miss). */
async function pickMore(a: Page, words: string) {
  await clickOn(a, "[data-settings-more]");
  const item = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((e) => e.textContent.startsWith(${JSON.stringify(words)}))`;
  await until(a, `!!${item} && ${item}.getAttribute('aria-disabled') !== 'true'`);
  await a.waitFor(ANIMATIONS_DONE, { label: "the menu finished opening" });
  await a.ui(`(${item}.setAttribute('data-test-pick', ''), 0)`);
  await clickOn(a, "[data-test-pick]");
}

/** In Settings' window `s`: Output's Include Output switched off, and stored so in main. */
async function changeInclude(main: AppHarness, s: Page) {
  await clickOn(s, "[data-settings] .k-seclist-item[data-value=output]");
  await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
  await clickOn(s, `${row(INCLUDE)} [role=switch]`);
  await until(main, `${stored("user", INCLUDE)}.then(v => v === false)`);
}

/** Settings' window sizes: its default, and a large one. */
const SIZES: [number, number][] = [
  [760, 560],
  [1400, 900],
];
const UI_SCALE = "kinetic.appearance.uiScale";
const EDITOR = "kinetic.editing.editorCommand";
const INCLUDE = "kinetic.output.reportIncludeOutput";
const SYSTEM = "kinetic.output.reportIncludeSystem";
const row = (id: string) => `[data-settings] [data-setting="${id}"]`;
const stored = (scope: "user" | "machine", id: string) =>
  `window.kinetic.settings.all().then(s => s.${scope}[${JSON.stringify(id)}] ?? null)`;
const toastCount = (words: string) =>
  `window.__kineticTest.toasts().filter(t => t.includes(${JSON.stringify(words)})).length`;

/** Saves a screenshot (settings-<task>-<name>.png) once animations are done, when asked to. */
async function shot(a: Page & Pick<WindowDriver, "capture">, name: string, task = "t16") {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
  await a.settle();
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, `settings-${task}-${name}.png`), await a.capture());
}

/** Clicks the reset of setting `id`'s row as a user does: the pointer over the row first, which
    shows it (with the keyboard in the row it shows anyway, but only while Settings' window has
    the system's focus). */
async function clickReset(s: Page, id: string) {
  await hover(s, row(id));
  await until(s, resetShown(id));
  await clickOn(s, `${row(id)} [data-reset]`);
}

/** Moves the pointer to the middle of `selector` (window coordinates). */
async function hover(a: Page, selector: string) {
  // A window can still be laying out a search result or a translated label.
  // Re-aim only if we missed the element. Tooltip text and delay are tested separately.
  const target = `document.querySelector(${JSON.stringify(selector)})`;
  await a.settle();
  await vi.waitFor(
    async () => {
      const css = (await a.ui(`(() => {
      const r = ${target}?.getBoundingClientRect();
      return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
    })()`)) as [number, number] | null;
      if (!css) throw new Error(`nothing to hover: ${selector}`);
      const zoom = await a.zoom();
      await a.input({ type: "mouseMove", x: css[0] * zoom, y: css[1] * zoom });
      await a.settle();
      expect(await a.ui(`${target}?.matches(':hover')`), selector).toBe(true);
    },
    { timeout: INPUT_WAIT_MS },
  );
}

const tooltip = "document.querySelector('[role=tooltip]')?.textContent ?? null";

/** "ok" when nothing in Settings marks a value as changed from its default: no dot, no changed
    attribute, no count badge beside a section while not searching (owner, 2026-12-03). */
const NO_CHANGED_MARK = `(() => {
  const d = document.querySelector('[data-settings]');
  const mark = d.querySelector('[data-changed], [data-changed-dot], .k-settings-dot');
  if (mark) return 'marked: ' + mark.outerHTML.slice(0, 80);
  const count = d.querySelector('.k-seclist-item .k-badge-count');
  return count ? 'section count: ' + count.textContent : 'ok';
})()`;

/** Whether the reset button of the row of setting `id` can be seen (and so clicked or reached by Tab). */
const resetShown = (id: string) =>
  `(() => { const b = document.querySelector('${row(id)} [data-reset]'); return !!b && getComputedStyle(b).visibility === 'visible'; })()`;

/** Where everything is (rounded px): `frame` is the window's content, its header row and the
    App | Project switch in it, the section list (every item's title and badge slot), the pane and the footer
    (and its feedback slot); `rows` every slot of every row shown. */
const LAYOUT = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(","); };
  const d = document.querySelector('[data-settings]');
  const dialog = d.closest('.k-settings-window');
  const frame = {
    dialog: r(dialog),
    tabs: [d.querySelector('.k-settings-tabs'), ...d.querySelector('.k-settings-tabs').children].map(r).join(" | "),
    bar: r(d.querySelector('.k-settings-bar')),
    nav: r(d.querySelector('.k-settings-nav')),
    pane: r(d.querySelector('.k-settings-pane')),
    said: r(dialog.querySelector('.k-settings-said')),
    foot: r(dialog.querySelector('.k-settings-foot')),
  };
  for (const item of d.querySelectorAll('.k-seclist-item'))
    frame['section ' + item.dataset.value] = [item, ...item.children].map(r).join(" | ");
  const rows = {};
  for (const row of d.querySelectorAll('.k-settings-row'))
    rows[row.dataset.setting ?? row.textContent] = [...row.children].map(r).join(" | ");
  return { frame, rows };
})()`;
type Layout = { frame: Record<string, string>; rows: Record<string, string> };

/** "ok" when the footer's feedback slot is what a click at its middle reaches (no toast or
    anything else over it). */
const FOOT_CLEAR = `(() => {
  const b = document.querySelector('.k-settings-said').getBoundingClientRect();
  const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  return hit?.closest('.k-settings-foot') ? 'ok' : 'covered by ' + (hit?.className ?? 'nothing');
})()`;

/** "ok" when the header row, the section list and the pane fit their boxes sideways. */
const FRAME_FITS = `(() => {
  const d = document.querySelector('[data-settings]');
  const head = d.querySelector('.k-settings-bar');
  for (const [name, e] of [['head', head], ['nav', d.querySelector('.k-settings-nav')]])
    if (e.scrollWidth > e.clientWidth) return name + ' overflows';
  for (const e of head.querySelectorAll('*'))
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible')
      return 'head text overflows: ' + e.className;
  const box = head.getBoundingClientRect();
  for (const e of head.querySelectorAll('*')) {
    const b = e.getBoundingClientRect();
    if (b.width > 0 && (b.right > box.right + 0.5 || b.left < box.left - 0.5)) return 'outside the head: ' + e.className;
  }
  return 'ok';
})()`;

/** "ok" when Settings' header is one row at the window's top: App | Project, the search, ⋯, left
    to right in that order, each one control tall on one line inside it, the search no narrower
    than its least width, the row one control and its padding tall (the sections start under it). */
const ONE_ROW = `(() => {
  const d = document.querySelector('[data-settings]');
  const bar = d.querySelector('.k-settings-bar');
  if (d.closest('.k-settings-window').firstElementChild !== d || d.firstElementChild !== bar)
    return 'something above the header row';
  const css = getComputedStyle(bar);
  const px = (name) => parseFloat(css.getPropertyValue(name));
  const parts = ['.k-settings-tabs', '[data-settings-search]', '[data-settings-more]'].map((q) => bar.querySelector(q));
  if (parts.some((p) => !p)) return 'a part is missing';
  const box = bar.getBoundingClientRect();
  const b = parts.map((p) => p.getBoundingClientRect());
  for (const [i, r] of b.entries()) {
    if (Math.abs(r.height - px('--k-control-h')) > 0.5) return 'part ' + i + ' is ' + r.height + ' tall';
    if (Math.abs(r.top - b[0].top) > 0.5) return 'part ' + i + ' is on another line';
    if (r.left < box.left - 0.5 || r.right > box.right + 0.5) return 'part ' + i + ' is outside the row';
    if (i > 0 && r.left < b[i - 1].right) return 'part ' + i + ' overlaps the one before';
  }
  if (b[1].width < px('--k-headrow-search-min-w') - 0.5) return 'the search is ' + b[1].width + ' wide';
  const tall = px('--k-control-h') + 2 * px('--k-space-2') + px('--k-line-w');
  if (Math.abs(box.height - tall) > 0.5) return 'the row is ' + box.height + ' tall, not ' + tall;
  if (Math.abs(d.querySelector('.k-settings-nav').getBoundingClientRect().top - box.bottom) > 0.5)
    return 'the sections do not start under the row';
  return 'ok';
})()`;

inWindow("Settings' header", () => {
  it.each([
    [760, 560],
    [SETTINGS_MIN.width, SETTINGS_MIN.height],
  ])(
    "is one row at %i×%i: App | Project, the search, ⋯; Tab goes through them in that order",
    async (w, h) => {
      app = await launchApp({ size: [1280, 800] });
      const s = await openSettingsWindow(app);
      await sizeSettings(s, w, h);
      await s.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
      expect(await s.ui(ONE_ROW)).toBe("ok");
      expect(await s.ui(FRAME_FITS)).toBe("ok");
      // App | Project keeps its titles whole in English, even at the least width
      expect(
        await s.ui(
          "[...document.querySelectorAll('.k-settings-tabs [role=radio]')].some((e) => e.scrollWidth > e.clientWidth)",
        ),
      ).toBe(false);
      // the keyboard: the switch, then the search, then ⋯
      await s.ui(
        "(document.querySelector('.k-settings-tabs [role=radio][aria-checked=true]').focus(), 0)",
      );
      press(s, "Tab");
      await until(s, "!!document.activeElement?.closest('[data-settings-search]')");
      press(s, "Tab");
      await until(s, "document.activeElement?.matches('[data-settings-more]') === true");
      await shot(s, `header-${w}`, "header");
    },
  );
});

inWindow.each(SIZES)("Settings' window at %i×%i", (w, h) => {
  it("Interface Size 150% applies live and persists; Reset brings 100%, its Undo in the footer restores 150%", async () => {
    app = await launchApp({ size: [1280, 800] });
    const base = (await app.ui("window.devicePixelRatio")) as number;
    const s = await openSettingsWindow(app);
    await sizeSettings(s, w, h);
    // the keyboard starts in Settings, in its search field
    expect(await s.ui("!!document.activeElement?.closest('[data-settings-search]')")).toBe(true);
    await clickOn(s, `${row(UI_SCALE)} input[inputmode=decimal]`);
    await editKey(s, "selectAll");
    for (const ch of "150") press(s, ch);
    press(s, "Enter");
    await until(s, `document.querySelector('${row(UI_SCALE)} input[type=range]')?.value === '150'`);
    await until(app, `window.devicePixelRatio / ${base} > 1.45`);
    await until(app, `${stored("user", UI_SCALE)}.then(v => v === 1.5)`);
    await until(s, `!!document.querySelector('${row(UI_SCALE)} [data-reset]')`);
    // a window smaller than the minimum at 150% grows to it (review I6)
    await grownToMinimum(s, 1.5);
    await s.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    // at 150% everything still fits the window: nothing sticks out, nothing covers the footer
    expect(await s.ui(NO_OVERFLOW)).toBe("ok");
    expect(await s.ui(FRAME_FITS)).toBe("ok");
    expect(await s.ui(FOOT_CLEAR)).toBe("ok");
    await shot(s, `150-${w}`);
    const before = (await s.ui(LAYOUT)) as Layout;
    await clickReset(s, UI_SCALE);
    await until(app, `${stored("user", UI_SCALE)}.then(v => v === null)`);
    await until(app, `window.devicePixelRatio / ${base} < 1.05`);
    // the keyboard carries on in the row's control (the reset button went)
    expect(await s.ui(`!!document.activeElement?.closest('${row(UI_SCALE)}')`)).toBe(true);
    // said once, in the footer's reserved slot, never as a toast
    await until(
      s,
      "document.querySelector('[data-settings-said=reset]')?.textContent?.includes('Interface Size reset')",
    );
    expect(await app.ui(toastCount("reset"))).toBe(0);
    expect(await s.ui(FOOT_CLEAR)).toBe("ok");
    await shot(s, `footer-undo-${w}`);
    await clickOn(s, "[data-settings-undo]");
    await until(app, `${stored("user", UI_SCALE)}.then(v => v === 1.5)`);
    await until(app, `window.devicePixelRatio / ${base} > 1.45`);
    await until(s, "!document.querySelector('[data-settings-said=reset]')");
    // the button went: the focus is in the search field; and back at 150% everything is where it was
    expect(await s.ui("!!document.activeElement?.closest('[data-settings-search]')")).toBe(true);
    await s.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    expect(await s.ui(LAYOUT)).toEqual(before);
  });

  it("no shift: section and tab switches, changes, resets, the footer, an error line move nothing", async () => {
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    const s = await openSettingsWindow(app);
    await sizeSettings(s, w, h);
    await s.settle();
    expect(await s.ui(FOOT_CLEAR)).toBe("ok");
    await shot(s, `app-${w}`);
    const appLayout = (await s.ui(LAYOUT)) as Layout;
    // every section: the same frame, only the rows differ
    for (const id of [
      "startup",
      "editing",
      "codeEditor",
      "preview",
      "agents",
      "output",
      "updates",
      "appearance",
    ]) {
      await clickOn(s, `[data-settings] .k-seclist-item[data-value=${id}]`);
      await until(s, `document.querySelector('.k-settings-pane')?.dataset.section === '${id}'`);
      expect(((await s.ui(LAYOUT)) as Layout).frame).toEqual(appLayout.frame);
    }
    expect(await s.ui(LAYOUT)).toEqual(appLayout);
    // Project tab: the same window, header row and App | Project in it, nav box, pane and footer
    await clickOn(s, ".k-settings-tabs [role=radio][data-value=project]");
    await until(s, "document.querySelector('[data-settings]')?.dataset.tab === 'project'");
    const { frame: project } = (await s.ui(LAYOUT)) as Layout;
    for (const k of ["dialog", "tabs", "bar", "nav", "pane", "said", "foot"])
      expect(project[k], k).toBe(appLayout.frame[k]);
    // Video: size (two boxes), frame rate and length edited in place, background shown
    const boxes = (await s.ui(
      "[...document.querySelectorAll('[data-settings] .k-settings-pane [role=spinbutton]')].map(e => e.value)",
    )) as string[];
    expect(boxes.map(Number).every((n) => Number.isInteger(n) && n > 0)).toBe(true);
    expect(boxes).toHaveLength(4);
    const video = (await s.ui(
      "[...document.querySelectorAll('[data-settings] .k-settings-value')].map(e => e.textContent)",
    )) as string[];
    expect(video[0]).toMatch(/^#[0-9a-f]{6}/i);
    await shot(s, `project-${w}`);
    await clickOn(s, ".k-settings-tabs [role=radio][data-value=app]");
    await until(s, "document.querySelector('[data-settings]')?.dataset.tab === 'app'");
    expect(await s.ui(LAYOUT)).toEqual(appLayout);

    // Output: a change marks nothing (no dot, no section count) and its reset shows only on
    // hover or with the focus in the row; a reset says so in the footer; nothing moves
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=output]");
    await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
    const output = (await s.ui(LAYOUT)) as Layout;
    await clickOn(s, `${row(INCLUDE)} [role=switch]`);
    await until(s, `!!document.querySelector('${row(INCLUDE)} [data-reset]')`);
    expect(await s.ui(NO_CHANGED_MARK)).toBe("ok");
    expect(await s.ui(LAYOUT)).toEqual(output);
    await shot(s, `changed-${w}`);
    await clickReset(s, INCLUDE);
    await until(s, `!document.querySelector('${row(INCLUDE)} [data-reset]')`);
    await until(s, "!!document.querySelector('[data-settings-said=reset]')");
    expect(await s.ui(LAYOUT)).toEqual(output);

    // Editing: a command without {file} shows the error line and is not saved; nothing moves
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=editing]");
    await until(s, `!!document.querySelector('${row(EDITOR)}')`);
    const editing = (await s.ui(LAYOUT)) as Layout;
    await clickOn(s, `${row(EDITOR)} input`);
    for (const ch of "kate") press(s, ch);
    press(s, "Enter");
    await until(
      s,
      `document.querySelector('${row(EDITOR)} .k-field-error')?.textContent?.includes('{file}')`,
    );
    expect(await s.ui(LAYOUT)).toEqual(editing);
    expect(await app.ui(stored("machine", EDITOR))).toBe(null);
    await shot(s, `error-${w}`);
    // the editor list fills a known command, which saves and clears the error
    await clickOn(s, `${row(EDITOR)} [data-editor-presets]`);
    await until(s, "!!document.querySelector('[role=menu] [role=menuitem]')");
    await clickOn(s, "[role=menu] [role=menuitem]:first-child");
    await until(
      s,
      `document.querySelector('${row(EDITOR)} input')?.value === 'kate --line {line} {file}'`,
    );
    await until(app, `${stored("machine", EDITOR)}.then(v => v === 'kate --line {line} {file}')`);
    await until(s, `!document.querySelector('${row(EDITOR)} .k-field-error-text')`);
    expect(await s.ui(LAYOUT)).toEqual(editing);
    // a text row's reset: the field empties, nothing moves
    await clickReset(s, EDITOR);
    await until(app, `${stored("machine", EDITOR)}.then(v => v === null)`);
    await until(s, `document.querySelector('${row(EDITOR)} input')?.value === ''`);
    expect(await s.ui(LAYOUT)).toEqual(editing);
    expect(await s.ui(NO_OVERFLOW)).toBe("ok");
    expect(await s.ui(FRAME_FITS)).toBe("ok");
  });
});

inWindow("Settings", () => {
  it("Project is greyed out without a project, its reason in the tooltip; the ⋯ menu", async () => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsWindow(app);
    expect(
      await s.ui(
        "document.querySelector('.k-settings-tabs [role=radio][data-value=project]').getAttribute('aria-disabled')",
      ),
    ).toBe("true");
    await hover(s, ".k-settings-tabs [role=radio][data-value=project]");
    await until(s, `(${tooltip}) === 'Open a project to change its settings.'`);
    await shot(s, "project-disabled");
    // Layout (presets only, managed from the Layout menu) has no section here
    expect(
      await s.ui("[...document.querySelectorAll('.k-seclist-item')].map(e => e.dataset.value)"),
    ).toEqual([
      "appearance",
      "startup",
      "editing",
      "codeEditor",
      "preview",
      "agents",
      "output",
      "updates",
    ]);
    await clickOn(s, "[data-settings-more]");
    await until(s, "!!document.querySelector('[role=menu] [role=menuitem]')");
    expect(
      await s.ui(
        "[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(e => [e.textContent, e.getAttribute('aria-disabled')])",
      ),
    ).toEqual([
      [expect.stringContaining("Reset Appearance"), "true"],
      [expect.stringContaining("Reset All"), "true"],
      [expect.stringContaining("Export Settings…"), null],
      [expect.stringContaining("Import Settings…"), null],
    ]);
    await shot(s, "more-menu");
  });

  it("opens on a setting with the keyboard in it; Escape closes and focus goes back", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`document.querySelector(${JSON.stringify(FIRST_CONTROL)}).focus()`);
    const s = await openSettingsOn(app, EDITOR);
    await until(s, `document.activeElement === document.querySelector('${row(EDITOR)} input')`);
    expect(
      await s.ui("document.querySelector('.k-seclist-item[aria-selected=true]')?.dataset.value"),
    ).toBe("editing");
    press(s, "Escape");
    await until(app, SETTINGS_CLOSED);
    // main's keyboard is where it was
    await until(
      app,
      `document.activeElement === document.querySelector(${JSON.stringify(FIRST_CONTROL)})`,
    );
  });

  it("the keyboard in a row's control shows the row's description, as a hover does", async () => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsWindow(app);
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=editing]");
    await until(s, `!!document.querySelector('${row(EDITOR)}')`);
    // a click on the section, then Tab: the keyboard reaches the field
    press(s, "Tab");
    await until(s, `document.activeElement === document.querySelector('${row(EDITOR)} input')`);
    await until(s, `(${tooltip}) === "Kinetic fills in {file} and {line}."`);
    await shot(s, "keyboard-description");
    // Escape closes the tip first; Settings stays
    press(s, "Escape");
    await until(s, `(${tooltip}) === null`);
    await s.settle();
    expect(await s.ui(SETTINGS_SHOWN)).toBe(true);
    // a click into the field shows nothing of itself
    press(s, "Tab", ["shift"]);
    await clickOn(s, `${row(EDITOR)} input`);
    await s.settle();
    expect(await s.ui(tooltip)).toBe(null);
    // back with the keyboard: the tip again, until the field shows its error line (never covered)
    press(s, "Tab", ["shift"]);
    press(s, "Tab");
    await until(s, `(${tooltip}) === "Kinetic fills in {file} and {line}."`);
    for (const ch of "kate") press(s, ch);
    press(s, "Enter");
    await until(s, `!!document.querySelector('${row(EDITOR)} .k-field-error-text')`);
    await until(s, `(${tooltip}) === null`);
    await s.settle();
    expect(await s.ui(tooltip)).toBe(null);
    // with no tip to close, Escape closes Settings
    press(s, "Escape");
    await until(app, SETTINGS_CLOSED);
  });

  it("a changed setting is not marked; its reset shows on hover or with the focus in the row, and Tab reaches it", async () => {
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { [INCLUDE]: false } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir });
      const s = await openSettingsOn(app, INCLUDE);
      await until(
        s,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [role=switch]')`,
      );
      await s.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
      // nothing says the value differs from its default; a setting at its default has no reset
      expect(await s.ui(NO_CHANGED_MARK)).toBe("ok");
      expect(await s.ui(`!!document.querySelector('${row(SYSTEM)} [data-reset]')`)).toBe(false);
      const away = "[data-settings] .k-settings-bar";
      await hover(s, away);
      const layout = (await s.ui(LAYOUT)) as Layout;
      // the keyboard in the control: shown, and Tab goes on to it (it keeps itself shown)
      await until(s, resetShown(INCLUDE));
      press(s, "Tab");
      await until(
        s,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [data-reset]')`,
      );
      expect(await s.ui(resetShown(INCLUDE))).toBe(true);
      // the focus and the pointer elsewhere: hidden, out of the Tab order, its slot kept
      press(s, "Tab");
      await until(s, `!document.activeElement?.closest('${row(INCLUDE)}')`);
      await until(s, `!${resetShown(INCLUDE)}`);
      expect(await s.ui(LAYOUT)).toEqual(layout);
      await shot(s, "reset-at-rest", "fix-0.8.1");
      // the pointer over the row: shown; away again: hidden
      await hover(s, `${row(INCLUDE)} .k-settings-label`);
      await until(s, resetShown(INCLUDE));
      expect(await s.ui(LAYOUT)).toEqual(layout);
      await shot(s, "reset-hover", "fix-0.8.1");
      await hover(s, away);
      await until(s, `!${resetShown(INCLUDE)}`);
      // back with Shift+Tab: the hidden button is skipped, the control gets the focus, and shows it
      press(s, "Tab", ["shift"]);
      await until(
        s,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [role=switch]')`,
      );
      await until(s, resetShown(INCLUDE));
      expect(await s.ui(LAYOUT)).toEqual(layout);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
    }
  });

  it("the focus on reset stays in the row when the value goes back to its default by another route", async () => {
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { [INCLUDE]: false } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir });
      const s = await openSettingsOn(app, INCLUDE);
      const control = `document.querySelector('${row(INCLUDE)} [role=switch]')`;
      await until(s, `document.activeElement === ${control}`);
      press(s, "Tab");
      await until(
        s,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [data-reset]')`,
      );
      // reset elsewhere (as another window or a file change would): main tells the page
      await app.ui(`window.kinetic.settings.reset("user", ${JSON.stringify(INCLUDE)})`);
      await until(s, `!document.querySelector('${row(INCLUDE)} [data-reset]')`);
      await until(s, `document.activeElement === ${control}`);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
    }
  });

  // a window too narrow to hold this label beside its switch (in a wider one the label column
  // takes the room the label needs: the owner, 2026-12-06); a translated label, longer than an
  // English one may be (32 characters), which all fit at Settings' least size
  it("a label cut by a narrower window gets its whole words as a tooltip; first open measures too", async () => {
    const WORDS = "Systeminformationen in jeden Fehlerbericht aufnehmen";
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/locales");
    const locales = mkdtempSync(join(tmpdir(), "kinetic-locales-"));
    const xx = JSON.parse(readFileSync(join(fixtures, "xx.json"), "utf8"));
    writeFileSync(
      join(locales, "xx.json"),
      JSON.stringify({ ...xx, "settings.output.reportIncludeSystem.title": WORDS }),
    );
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "kinetic.appearance.language": "xx" } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: locales });
      const s = await openSettingsOn(app, SYSTEM);
      await sizeSettings(s, 1400, 900);
      const label = `${row(SYSTEM)} .k-settings-label`;
      const cut = `(() => { const e = document.querySelector('${label}'); return !!e && e.scrollWidth > e.clientWidth; })()`;
      await until(s, `!!document.querySelector('${label}')`);
      expect(await s.ui(cut)).toBe(false);
      await sizeSettings(s, SETTINGS_MIN.width, SETTINGS_MIN.height);
      await until(s, cut);
      // the label now wears its tooltip (the pointer comes after, as a hover would)
      const tipped = `!!document.querySelector('${label}')?.closest('.k-tip-anchor')`;
      await until(s, tipped);
      await hover(s, label);
      await until(s, `(${tooltip}) === ${JSON.stringify(WORDS)}`);
      // closed, then opened again at its kept narrow size: measured once it shows
      press(s, "Escape");
      await until(app, SETTINGS_CLOSED);
      const again = await openSettingsOn(app, SYSTEM);
      await until(again, `!!document.querySelector('${label}')`);
      expect(await again.ui(cut)).toBe(true);
      await until(again, tipped);
      await hover(again, label);
      await until(again, `(${tooltip}) === ${JSON.stringify(WORDS)}`);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
      removeTestDir(locales);
    }
  });

  it("Undo in the footer, then Escape at once: the undone reset never comes back as a toast", async () => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsWindow(app);
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=output]");
    await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
    await clickOn(s, `${row(INCLUDE)} [role=switch]`);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await clickReset(s, INCLUDE);
    await until(s, "!!document.querySelector('[data-settings-undo]')");
    await clickOn(s, "[data-settings-undo]");
    press(s, "Escape");
    await until(app, SETTINGS_CLOSED);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await s.settle();
    expect(await app.ui(toastCount("Include Output reset"))).toBe(0);
  });

  it("a row with no tip to close (no description, label whole): one Escape closes", async () => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsWindow(app);
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=appearance]");
    press(s, "Tab");
    await until(s, `!!document.activeElement?.closest('${row(UI_SCALE)}')`);
    await s.settle();
    expect(await s.ui(tooltip)).toBe(null);
    press(s, "Escape");
    await until(app, SETTINGS_CLOSED);
  });

  it("undo, then close: nothing is said again as a toast", async () => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsWindow(app);
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=output]");
    await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
    await clickOn(s, `${row(INCLUDE)} [role=switch]`);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await clickReset(s, INCLUDE);
    await until(s, "!!document.querySelector('[data-settings-undo]')");
    await clickOn(s, "[data-settings-undo]");
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await s.closeWindow();
    await until(app, SETTINGS_CLOSED);
    await app.settle();
    expect(
      await app.ui("window.__kineticTest.toasts().filter(t => !t.includes('Compact')).length"),
    ).toBe(0);
  });

  it("closing with an Undo still offered in the footer raises no toast", async () => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsWindow(app);
    await clickOn(s, "[data-settings] .k-seclist-item[data-value=output]");
    await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
    await clickOn(s, `${row(INCLUDE)} [role=switch]`);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await clickReset(s, INCLUDE);
    await until(s, "!!document.querySelector('[data-settings-undo]')");
    await s.closeWindow();
    await until(app, SETTINGS_CLOSED);
    await app.settle();
    expect(await app.ui(toastCount("reset"))).toBe(0);
    // reopened: the footer starts empty
    const again = await openSettingsWindow(app);
    expect(await again.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
  });

  describe("Reset All asks first", () => {
    it("Cancel and Escape change nothing; Cancel has the focus", async () => {
      app = await launchApp({ size: [1280, 800] });
      const s = await openSettingsWindow(app);
      await changeInclude(app, s);
      await pickMore(s, "Reset All");
      await until(s, ASKING);
      await s.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      expect(await s.ui("document.activeElement?.hasAttribute('data-confirm-cancel')")).toBe(true);
      expect(await s.ui("document.querySelector('[data-confirm-host] h2')?.textContent")).toBe(
        "Reset all settings?",
      );
      // asked in Settings; main is dimmed meanwhile (P3 A), and only that
      expect(await app.ui(BLOCKED)).toBe(true);
      expect(await app.ui("!!document.querySelector('[data-confirm-host] dialog[open]')")).toBe(
        false,
      );
      await clickOn(s, "[data-confirm-cancel]");
      await until(s, NOT_ASKING);
      await until(app, `!${BLOCKED}`);
      expect(await app.ui(`${stored("user", INCLUDE)}.then(v => v)`)).toBe(false);
      expect(await s.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
      // Escape: closes the question only, Settings stays
      await pickMore(s, "Reset All");
      await until(s, ASKING);
      await s.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      press(s, "Escape");
      await until(s, NOT_ASKING);
      expect(await s.ui(SETTINGS_SHOWN)).toBe(true);
      expect(await app.ui(`${stored("user", INCLUDE)}.then(v => v)`)).toBe(false);
      // the focus is back on the ⋯ button that started the question
      expect(await s.ui("document.activeElement?.hasAttribute('data-settings-more')")).toBe(true);
      expect(await s.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
    });
    it("the action resets and offers Undo; another change takes the offer away; closing says nothing", async () => {
      app = await launchApp({ size: [1280, 800] });
      const s = await openSettingsWindow(app);
      await changeInclude(app, s);
      await pickMore(s, "Reset All");
      await answer(s, "action");
      await until(app, `${stored("user", INCLUDE)}.then(v => v === null)`);
      await until(s, "!!document.querySelector('[data-settings-undo]')");
      // another setting changes: it is the newest, so the Undo offer goes
      await clickOn(s, `${row(SYSTEM)} [role=switch]`);
      await until(app, `${stored("user", SYSTEM)}.then(v => v === false)`);
      await until(s, "!document.querySelector('[data-settings-undo]')");
      await s.closeWindow();
      await until(app, SETTINGS_CLOSED);
      await app.settle();
      expect(await app.ui(toastCount("reset"))).toBe(0);
    });
  });

  describe("the kit's confirmation with a Don't ask again setting", () => {
    const ID = "test.editing.askBeforeTestDelete";
    // no project is open, so the edit itself is refused (an error toast): the question is what is tested
    const start = () =>
      app?.ui(`(() => {
        const k = window.__kineticTest;
        const ask = {
          id: "${ID}", section: "editing", scope: "user", kind: { type: "boolean" },
          default: true, title: "settings.editing.editorCommand.title", since: "0.7.0",
        };
        k.settings.registerSetting(ask);
        window.__asked = [];
        window.__ask = () => k.confirmEdit({
          title: "Delete 3 clips?", action: "Delete", askSetting: ask,
          edit: { type: "setProjectPref", payload: { id: "kinetic.test.x", value: 1 } },
        }).then(() => { window.__asked.push("done"); }, (e) => { window.__asked.push(String(e)); });
        return 0;
      })()`);
    const ask = () => app?.ui("(window.__ask(), 0)");
    it("Cancel with the box ticked changes nothing; Delete with it ticked stops the question", async () => {
      app = await launchApp({ size: [1280, 800] });
      await start();
      await ask();
      await until(app, ASKING);
      await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      // the box starts unticked
      expect(
        await app.ui("document.querySelector('[data-confirm-host] input[type=checkbox]').checked"),
      ).toBe(false);
      await clickOn(app, "[data-confirm-host] .k-checkbox");
      await until(
        app,
        "document.querySelector('[data-confirm-host] input[type=checkbox]').checked",
      );
      await clickOn(app, "[data-confirm-cancel]");
      await until(app, "window.__asked.length === 1");
      // cancelled: nothing applied, nothing said
      expect(await app.ui("window.__asked[0]")).toBe("done");
      expect(await app.ui(`window.__kineticTest.settings.getValue("${ID}")`)).toBe(true);
      // asked again, ticked, confirmed: answers true and the setting goes off
      await ask();
      await until(app, ASKING);
      await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      await clickOn(app, "[data-confirm-host] .k-checkbox");
      await until(
        app,
        "document.querySelector('[data-confirm-host] input[type=checkbox]').checked",
      );
      await clickOn(app, "[data-confirm-ok]");
      await until(app, "window.__asked.length === 2");
      await until(app, `window.__kineticTest.settings.getValue("${ID}") === false`);
      // now it shows nothing and applies the edit
      await ask();
      await until(app, "window.__asked.length === 3");
      expect(await app.ui(NOT_ASKING)).toBe(true);
    });
  });

  describe("an open question holds what opened it", () => {
    const confirmFocused = "!!document.activeElement?.closest('[data-confirm-host]')";
    it("Ctrl+, and a close of the window leave Settings and the question open; after Cancel, Escape closes Settings", async () => {
      app = await launchApp({ size: [1280, 800] });
      const s = await openSettingsWindow(app);
      await changeInclude(app, s);
      await pickMore(s, "Reset All");
      await until(s, ASKING);
      await s.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      // Ctrl+, in Settings and in main (behind its dim layer) changes nothing; the question
      // keeps the focus
      press(s, ",", ["control"]);
      press(app, ",", ["control"]);
      await s.settle();
      expect(await s.ui(SETTINGS_SHOWN)).toBe(true);
      expect(await s.ui(ASKING)).toBe(true);
      expect(await s.ui(confirmFocused)).toBe(true);
      // app-modal: a shortcut (F11, Full Screen) does nothing behind the question
      press(s, "F11");
      press(s, "k", ["control"]);
      await s.settle();
      expect(await app.ui("window.kinetic.window.isFullScreen()")).toBe(false);
      expect(await s.ui(ASKING)).toBe(true);
      expect(await s.ui(SETTINGS_SHOWN)).toBe(true);
      // the OS asking either window to close: held, the question brought forward, nothing answered
      await s.ui("document.querySelector('[data-confirm-ok]').focus()");
      expect(await s.closeWindow()).toBe(true);
      expect(await app.closeWindow()).toBe(true);
      await s.settle();
      expect(await app.ui(SETTINGS_OPEN)).toBe(true);
      expect(await s.ui(ASKING)).toBe(true);
      expect(await s.ui(confirmFocused)).toBe(true);
      expect(await app.ui(`${stored("user", INCLUDE)}.then(v => v)`)).toBe(false);
      // Cancel releases the hold: Settings closes again (Escape)
      await clickOn(s, "[data-confirm-cancel]");
      await until(s, NOT_ASKING);
      press(s, "Escape");
      await until(app, SETTINGS_CLOSED);
    });
  });

  describe("Reset All is for Kinetic's own settings", () => {
    const SNAP = "test.grid.snap";
    const snapOn = () => `window.__kineticTest.settings.getValue("${SNAP}") === true`;
    const resetAllDisabled = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].some(
      (e) => e.textContent.startsWith("Reset All") && e.getAttribute("aria-disabled") === "true")`;
    it("an extension setting is kept by Reset All, greyed out when only it changed, and reset by its own section's Reset", async () => {
      app = await launchApp({ size: [1280, 800] });
      await app.ui(`(() => { const api = window.__kineticTest.api;
        api.registerStrings("en", {
          "test.grid.title": { text: "Grid", slot: "title", note: "A settings section." },
          "test.grid.snap.title": { text: "Snap to Grid", slot: "label", note: "A settings row." },
        });
        api.registerSettingsSection({ id: "test.grid", title: "test.grid.title", tab: "app" });
        api.registerSetting({ id: "${SNAP}", section: "test.grid", scope: "user",
          kind: { type: "boolean" }, default: false, title: "test.grid.snap.title" });
        return 0; })()`);
      const s = await openSettingsWindow(app);
      await clickOn(s, "[data-settings] .k-seclist-item[data-value='test.grid']");
      await until(s, `!!document.querySelector('${row(SNAP)} [role=switch]')`);
      await clickOn(s, `${row(SNAP)} [role=switch]`);
      await until(app, snapOn());
      // only the extension's setting differs: Reset All is greyed out
      await clickOn(s, "[data-settings-more]");
      await until(s, "!!document.querySelector('[role=menu] [role=menuitem]')");
      await until(s, resetAllDisabled);
      press(s, "Escape");
      await until(s, "!document.querySelector('[role=menu]')");
      // a Kinetic setting changes too: Reset All resets it and leaves the extension's
      await clickOn(s, "[data-settings] .k-seclist-item[data-value=output]");
      await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
      await clickOn(s, `${row(INCLUDE)} [role=switch]`);
      await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
      await pickMore(s, "Reset All");
      await answer(s, "action");
      await until(app, `${stored("user", INCLUDE)}.then(v => v === null)`);
      expect(await app.ui(snapOn())).toBe(true);
      // the extension's own section reset still works
      await clickOn(s, "[data-settings] .k-seclist-item[data-value='test.grid']");
      await until(s, `!!document.querySelector('${row(SNAP)} [role=switch]')`);
      await pickMore(s, "Reset Grid");
      await until(app, `window.__kineticTest.settings.getValue("${SNAP}") === false`);
    });
  });

  describe("the language has no row reset", () => {
    const LANG = "kinetic.appearance.language";
    const SHIPPED = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../src/shared/strings/locales",
    );
    it("no reset on hover or focus for Language; Interface Size has one; Reset All and Reset Appearance reset both", async () => {
      const dir = newProfileDir();
      writeFileSync(
        join(dir, "settings.json"),
        JSON.stringify({ version: 2, values: { [LANG]: "en-GB", [UI_SCALE]: 1.5 } }),
      );
      try {
        app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: SHIPPED });
        const a = await openSettingsWindow(app);
        await clickOn(a, "[data-settings] .k-seclist-item[data-value=appearance]");
        await until(a, `!!document.querySelector('${row(LANG)}')`);
        // the row really is changed (en-GB is not the default), so a missing reset means the
        // setting has none, not that it is at its default
        await until(a, `document.querySelector('${row(LANG)} select')?.value === "en-GB"`);
        await hover(a, row(LANG));
        await a.settle();
        expect(await a.ui(`!!document.querySelector('${row(LANG)} [data-reset]')`)).toBe(false);
        expect(await a.ui(`!!document.querySelector('${row(LANG)} .k-settings-reset')`)).toBe(true);
        await a.ui(
          `document.querySelector('${row(LANG)} select, ${row(LANG)} [role=radio]')?.focus()`,
        );
        await a.settle();
        expect(await a.ui(`!!document.querySelector('${row(LANG)} [data-reset]')`)).toBe(false);
        await hover(a, row(UI_SCALE));
        await until(a, `!!document.querySelector('${row(UI_SCALE)} [data-reset]')`);
        await pickMore(a, "Reset All");
        await answer(a, "action");
        await until(app, `${stored("user", UI_SCALE)}.then(v => v === null)`);
        await until(app, `${stored("user", LANG)}.then(v => v === null)`);
      } finally {
        await app?.quit("cleanup");
        app = undefined;
        removeTestDir(dir);
      }
    });
    it("Reset Appearance resets the language too", async () => {
      const dir = newProfileDir();
      writeFileSync(
        join(dir, "settings.json"),
        JSON.stringify({ version: 2, values: { [LANG]: "en-GB", [UI_SCALE]: 1.5 } }),
      );
      try {
        app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: SHIPPED });
        const a = await openSettingsWindow(app);
        await clickOn(a, "[data-settings] .k-seclist-item[data-value=appearance]");
        await until(a, `!!document.querySelector('${row(LANG)}')`);
        await pickMore(a, "Reset Appearance");
        await until(app, `${stored("user", UI_SCALE)}.then(v => v === null)`);
        await until(app, `${stored("user", LANG)}.then(v => v === null)`);
      } finally {
        await app?.quit("cleanup");
        app = undefined;
        removeTestDir(dir);
      }
    });
  });

  describe("the kit's confirmation: description, safe button and busy state", () => {
    it("its sentence is the dialog's description; Later is focused; a running action keeps it open", async () => {
      app = await launchApp({ size: [1280, 800] });
      await app.ui(`(() => {
        window.__answers = [];
        window.__ask = () => window.__kineticTest.confirm({
          title: "Restart now?", body: "Kinetic restarts to use the new language.",
          action: "Restart", cancel: "Later", busy: "Saving…",
          run: () => new Promise((resolve) => { window.__finish = resolve; }),
        }).then((yes) => window.__answers.push(yes));
        return 0;
      })()`);
      await app.ui("(window.__ask(), 0)");
      await until(app, ASKING);
      await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      // a screen reader hears the sentence with the title
      expect(
        await app.ui(`(() => {
          const d = document.querySelector('[data-confirm-host] dialog');
          return document.getElementById(d.getAttribute('aria-describedby'))?.textContent;
        })()`),
      ).toBe("Kinetic restarts to use the new language.");
      // the safe button has the focus, named Later
      expect(
        await app.ui(
          "document.activeElement?.hasAttribute('data-confirm-cancel') && document.activeElement.textContent",
        ),
      ).toBe("Later");
      await clickOn(app, "[data-confirm-ok]");
      await until(app, "document.querySelector('[data-confirm-ok]').disabled");
      await until(
        app,
        "document.querySelector('[data-confirm-host] [role=status]')?.textContent === 'Saving…'",
      );
      // announced as busy to assistive technology; the question is an alert dialog; the focus
      // is kept in the dialog although Cancel is now disabled
      expect(
        await app.ui(`(() => {
          const d = document.querySelector('[data-confirm-host] dialog');
          return [d.getAttribute('role'), d.getAttribute('aria-busy'), d.contains(document.activeElement),
            document.activeElement?.disabled === true,
            d.querySelector('[role=status]')?.textContent];
        })()`),
      ).toEqual(["alertdialog", "true", true, false, "Saving…"]);
      expect(
        await app.ui("document.querySelector('[data-confirm-ok]').textContent.includes('Saving…')"),
      ).toBe(true);
      // the X stays in place but can't be used; Escape does nothing while it runs
      expect(
        await app.ui(
          "document.querySelector('[data-confirm-host] .k-dialog-head button:last-of-type').disabled",
        ),
      ).toBe(true);
      // a second Escape too: Chromium closes a modal dialog on it without asking, so the kit
      // opens it again
      for (let i = 0; i < 3; i++) {
        press(app, "Escape");
        await app.settle();
      }
      expect(await app.ui(ASKING)).toBe(true);
      expect(await app.ui("document.querySelector('[data-confirm-host] dialog').open")).toBe(true);
      await app.ui("(window.__finish(), 0)");
      await until(app, NOT_ASKING);
      await until(app, "window.__answers.length === 1");
      expect(await app.ui("window.__answers[0]")).toBe(true);
    });
  });

  describe("Import Settings asks after the file is chosen, only if it would replace something", () => {
    it("a file that matches every current value says so, with no question and no Undo", async () => {
      const dir = newProfileDir();
      const out = mkdtempSync(join(tmpdir(), "kinetic-export-"));
      const file = join(out, "kinetic-settings.json");
      writeFileSync(
        join(dir, "settings.json"),
        JSON.stringify({ version: 2, values: { [UI_SCALE]: 1.25 } }),
      );
      writeFileSync(
        file,
        JSON.stringify({ kind: "kinetic-settings", version: 1, values: { [UI_SCALE]: 1.25 } }),
      );
      try {
        app = await launchApp({ size: [1280, 800], userDataDir: dir, settingsFile: file });
        const s = await openSettingsWindow(app);
        await pickMore(s, "Import Settings");
        await until(
          s,
          "document.querySelector('[data-settings-said=done]')?.textContent?.startsWith('Nothing to import: your settings already match the file')",
        );
        expect(await s.ui(NOT_ASKING)).toBe(true);
        expect(await s.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
      } finally {
        await app?.quit("cleanup");
        app = undefined;
        removeTestDir(dir);
        removeTestDir(out);
      }
    });
    it("with every setting at its default it runs at once, no question", async () => {
      const dir = newProfileDir();
      const out = mkdtempSync(join(tmpdir(), "kinetic-export-"));
      const file = join(out, "kinetic-settings.json");
      try {
        app = await launchApp({ size: [1280, 800], userDataDir: dir, settingsFile: file });
        writeFileSync(
          file,
          JSON.stringify({ kind: "kinetic-settings", version: 1, values: { [UI_SCALE]: 1.5 } }),
        );
        const s = await openSettingsWindow(app);
        await pickMore(s, "Import Settings");
        // nothing the user set would be replaced: it imports, and no question came
        await until(
          s,
          "document.querySelector('.k-settings-said')?.dataset.settingsSaid === 'done'",
        );
        expect(await s.ui(NOT_ASKING)).toBe(true);
        expect(
          await app.ui("window.__kineticTest.settings.getValue('kinetic.appearance.uiScale')"),
        ).toBe(1.5);
      } finally {
        await app?.quit("cleanup");
        app = undefined;
        removeTestDir(dir);
        removeTestDir(out);
      }
    });
    it("Cancel and Escape apply nothing: the chosen file changes no setting", async () => {
      const dir = newProfileDir();
      const out = mkdtempSync(join(tmpdir(), "kinetic-export-"));
      const file = join(out, "kinetic-settings.json");
      writeFileSync(
        join(dir, "settings.json"),
        JSON.stringify({ version: 2, values: { [UI_SCALE]: 1.25 } }),
      );
      try {
        app = await launchApp({ size: [1280, 800], userDataDir: dir, settingsFile: file });
        // a file that would replace the stored 1.25
        writeFileSync(
          file,
          JSON.stringify({ kind: "kinetic-settings", version: 1, values: { [UI_SCALE]: 1.5 } }),
        );
        const s = await openSettingsWindow(app);
        await pickMore(s, "Import Settings");
        await until(s, ASKING);
        expect(await s.ui("document.querySelector('[data-confirm-host] h2')?.textContent")).toBe(
          "Import settings?",
        );
        // asked in Settings, where its ⋯ menu is, though it asks after the file is read (F3):
        // main only dims
        expect(await app.ui(NOT_ASKING)).toBe(true);
        expect(await app.ui(BLOCKED)).toBe(true);
        await s.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
        await clickOn(s, "[data-confirm-cancel]");
        await until(s, NOT_ASKING);
        await pickMore(s, "Import Settings");
        await until(s, ASKING);
        await s.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
        press(s, "Escape");
        await until(s, NOT_ASKING);
        await s.settle();
        // nothing was applied: nothing said in the footer, nothing changed
        expect(
          await s.ui("document.querySelector('.k-settings-said').dataset.settingsSaid ?? null"),
        ).toBe(null);
        expect(await s.ui(SETTINGS_SHOWN)).toBe(true);
        expect(
          await app.ui("window.__kineticTest.settings.getValue('kinetic.appearance.uiScale')"),
        ).toBe(1.25);
      } finally {
        await app?.quit("cleanup");
        app = undefined;
        removeTestDir(dir);
        removeTestDir(out);
      }
    });
  });

  it("a footer message cut by its slot shows it whole as its tooltip", async () => {
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/locales");
    const locales = mkdtempSync(join(tmpdir(), "kinetic-locales-"));
    const xx = JSON.parse(readFileSync(join(fixtures, "xx.json"), "utf8"));
    const LONG =
      "{setting} wurde auf den Standardwert zurückgesetzt, und alle anderen Einstellungen blieben so, wie sie vorher waren";
    writeFileSync(join(locales, "xx.json"), JSON.stringify({ ...xx, "settings.reset.done": LONG }));
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        version: 2,
        values: { "kinetic.appearance.language": "xx", [INCLUDE]: false },
      }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: locales });
      const s = await openSettingsOn(app, INCLUDE);
      await until(s, `!!document.querySelector('${row(INCLUDE)} [data-reset]')`);
      await s.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
      await clickReset(s, INCLUDE);
      await until(s, "!!document.querySelector('[data-settings-said=reset] .k-notice-text')");
      const text = "[data-settings-said=reset] .k-notice-text";
      expect(
        await s.ui(
          `(() => { const e = document.querySelector('${text}'); return e.scrollWidth > e.clientWidth; })()`,
        ),
      ).toBe(true);
      await hover(s, text);
      await until(s, `(${tooltip})?.endsWith('so, wie sie vorher waren') === true`);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
      removeTestDir(locales);
    }
  });

  it("a segmented choice measures its cut titles again when the window is resized", async () => {
    // App | Project with long titles (a translation): cut in a narrow window, with tooltips
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/locales");
    const locales = mkdtempSync(join(tmpdir(), "kinetic-locales-"));
    const xx = JSON.parse(readFileSync(join(fixtures, "xx.json"), "utf8"));
    const APP_TAB = "Einstellungen des Programms und aller seiner Erweiterungen und Fenster";
    writeFileSync(
      join(locales, "xx.json"),
      JSON.stringify({
        ...xx,
        "settings.dialog.tab.app": APP_TAB,
        "settings.dialog.tab.project":
          "Einstellungen des geöffneten Projekts und seiner Kompositionen",
      }),
    );
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      // titles long enough to be cut at the window's minimum (its minimum is in page pixels at
      // any Interface Size, review I6)
      JSON.stringify({ version: 2, values: { "kinetic.appearance.language": "xx" } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: locales });
      const s = await openSettingsWindow(app);
      const seg = ".k-settings-tabs [role=radio][data-value=app]";
      const isCut = `(() => { const e = document.querySelector(${JSON.stringify(seg)}); return e.scrollWidth > e.clientWidth; })()`;
      const tipped = `document.querySelector(${JSON.stringify(seg)}).parentElement.classList.contains('k-tip-anchor')`;
      await sizeSettings(s, 1280, 800);
      await s.settle();
      expect(await s.ui(isCut)).toBe(false);
      expect(await s.ui(tipped)).toBe(false);
      // a narrow window cuts the title: measured again, its tooltip is now the whole title
      await sizeSettings(s, 560, 700);
      await until(s, isCut);
      await until(s, tipped);
      await hover(s, seg);
      await until(s, `(${tooltip}) === ${JSON.stringify(APP_TAB)}`);
      expect(await s.ui(FRAME_FITS)).toBe("ok");
      // wide again: whole, and no tooltip
      await hover(s, ".k-settings-said");
      await until(s, `(${tooltip}) === null`);
      await sizeSettings(s, 1280, 800);
      await until(s, `!${isCut}`);
      await until(s, `!${tipped}`);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
      removeTestDir(locales);
    }
  });

  it("an extension's setting gets a row with the extension badge, its owner in the tooltip", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => { const api = window.__kineticTest.api;
      api.registerStrings("en", {
        "test.grid.title": { text: "Grid", slot: "title", note: "A settings section." },
        "test.grid.snap.title": { text: "Snap to Grid", slot: "label", note: "A settings row." },
      });
      api.registerSettingsSection({ id: "test.grid", title: "test.grid.title", tab: "app" });
      api.registerSetting({ id: "test.grid.snap", section: "test.grid", scope: "user",
        kind: { type: "boolean" }, default: false, title: "test.grid.snap.title" });
      return 0; })()`);
    const s = await openSettingsOn(app, "test.grid.snap");
    await until(s, `!!document.querySelector('${row("test.grid.snap")}')`);
    await s.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    const badge = `${row("test.grid.snap")} [data-badge=extension]`;
    expect(await s.ui(`!!document.querySelector('${badge}')`)).toBe(true);
    await hover(s, badge);
    await until(s, `(${tooltip}) === 'Added by the extension “test”'`);
    await shot(s, "extension");
  });

  it("long translations (a label, a section, App | Project, an option) are cut or fit; nothing overflows", async () => {
    const LONG = "Schnittstellenvergrößerungsvoreinstellungsauswahl aller Ausgaben";
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/locales");
    const locales = mkdtempSync(join(tmpdir(), "kinetic-locales-"));
    const xx = JSON.parse(readFileSync(join(fixtures, "xx.json"), "utf8"));
    writeFileSync(
      join(locales, "xx.json"),
      JSON.stringify({
        ...xx,
        "settings.output.reportIncludeOutput.title": LONG,
        "settings.section.output": "Ausgabeprotokollierungseinstellungen",
        "settings.dialog.tab.app": "Programmeinstellungen",
        "settings.dialog.tab.project": "Projekteinstellungen",
      }),
    );
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "kinetic.appearance.language": "xx" } }),
    );
    try {
      // Settings' window at its least size: the label column is as wide as the longest label until
      // the values need the room, so a label is cut only in a window too narrow for both (the
      // dialog this test was written for had a fixed width, which cut it at any window size)
      for (const size of [[SETTINGS_MIN.width, SETTINGS_MIN.height]] as const) {
        app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: locales });
        const s = await openSettingsOn(app, INCLUDE);
        await sizeSettings(s, size[0], size[1]);
        await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
        await s.settle();
        expect(await s.ui(NO_OVERFLOW)).toBe("ok");
        const label = `${row(INCLUDE)} .k-settings-label`;
        expect(
          await s.ui(
            `(() => { const e = document.querySelector('${label}'); return e.scrollWidth > e.clientWidth; })()`,
          ),
        ).toBe(true);
        // every row's label column is as wide as before: the long one is cut, not widened
        expect(
          new Set(
            (await s.ui(
              "[...document.querySelectorAll('[data-settings] .k-settings-row')].map(r => Math.round(r.children[1].getBoundingClientRect().width))",
            )) as number[],
          ).size,
        ).toBe(1);
        // the switch is named by the whole label
        expect(
          await s.ui(
            `document.getElementById(document.querySelector('${row(INCLUDE)} [role=switch]').getAttribute('aria-labelledby')).textContent`,
          ),
        ).toBe(LONG);
        await hover(s, label);
        await until(s, `(${tooltip}) === ${JSON.stringify(LONG)}`);
        expect(await s.ui(FRAME_FITS)).toBe("ok");
        // App | Project's long titles: the header stays one row, the search at its least width
        expect(await s.ui(ONE_ROW)).toBe("ok");
        await shot(s, `long-label-${size[0]}`);
        // an extension's segmented choice with long translated option titles fits its column
        await app.ui(`(() => { const api = window.__kineticTest.api;
          api.registerStrings("en", {
            "test.mode.title": { text: "Mode", slot: "title", note: "A settings section." },
            "test.mode.pick.title": { text: "Pick", slot: "label", note: "A settings row." },
            "test.mode.pick.a": { text: "Fast", slot: "label", note: "An option." },
            "test.mode.pick.b": { text: "Even", slot: "label", note: "An option." },
            "test.mode.pick.c": { text: "Slow", slot: "label", note: "An option." },
          });
          api.registerStrings("xx", {
            "test.mode.pick.a": { text: "Höchstgeschwindigkeitsmodus mit vollständiger Vorschau aller Ebenen", slot: "label", note: "An option." },
            "test.mode.pick.b": { text: "Gleichmäßigkeitsmodus mit gleichbleibender Bildrate für alle", slot: "label", note: "An option." },
            "test.mode.pick.c": { text: "Langsamkeitsmodus mit sparsamer Vorschau und wenig Speicher", slot: "label", note: "An option." },
          });
          api.registerSettingsSection({ id: "test.mode", title: "test.mode.title", tab: "app" });
          api.registerSetting({ id: "test.mode.pick", section: "test.mode", scope: "user",
            kind: { type: "enum", options: [{ value: "a", title: "test.mode.pick.a" },
              { value: "b", title: "test.mode.pick.b" }, { value: "c", title: "test.mode.pick.c" }] },
            default: "a", title: "test.mode.pick.title" });
          return 0; })()`);
        await clickOn(s, "[data-settings] .k-seclist-item[data-value='test.mode']");
        // options too long for the row's column: a select, every title whole in it
        await until(s, `!!document.querySelector('${row("test.mode.pick")} select')`);
        expect(
          await s.ui(
            `[...document.querySelectorAll('${row("test.mode.pick")} select option')].map(o => o.textContent)`,
          ),
        ).toEqual([
          "Höchstgeschwindigkeitsmodus mit vollständiger Vorschau aller Ebenen",
          "Gleichmäßigkeitsmodus mit gleichbleibender Bildrate für alle",
          "Langsamkeitsmodus mit sparsamer Vorschau und wenig Speicher",
        ]);
        expect(await s.ui(NO_OVERFLOW)).toBe("ok");
        expect(await s.ui(FRAME_FITS)).toBe("ok");
        await shot(s, `long-option-${size[0]}`);
        await app.quit();
        app = undefined;
      }
    } finally {
      // a failed check leaves the app running: its profile can't be removed while it runs
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
      removeTestDir(locales);
    }
  });

  it.skipIf(process.platform === "win32")(
    "a failed save says so once, in Settings' footer: no toast, not main's notice either",
    async () => {
      app = await launchApp({ size: [1280, 800] });
      const s = await openSettingsWindow(app);
      await clickOn(s, "[data-settings] .k-seclist-item[data-value=output]");
      await until(s, `!!document.querySelector('${row(INCLUDE)}')`);
      // only settings.json can't be written (a folder in its place): a read-only user data
      // folder would also fail main's own writes (the window's bounds, saved 300 ms after a
      // move or resize), whose failure is main's notice: a toast this test must not see
      const file = join(app.userDataDir, "settings.json");
      const saved = existsSync(file) ? readFileSync(file) : undefined;
      rmSync(file, { force: true });
      mkdirSync(file);
      try {
        await clickOn(s, `${row(INCLUDE)} [role=switch]`);
        // the notice shown, not the whole slot: its screen reader line holds the same words
        // until it clears, a moment later (VisuallyHidden.tsx `Announce`)
        await until(
          s,
          "document.querySelector('[data-settings-said=failed] .k-notice')?.textContent === \"Couldn't save Include Output. Check that the disk has space and isn't read-only.\"",
        );
        await s.settle();
        expect(await app.ui(toastCount("Couldn't save"))).toBe(0);
        expect(await s.ui(FOOT_CLEAR)).toBe("ok");
        await shot(s, "footer-failed");
        // the switch shows the value in use again
        await until(
          s,
          `document.querySelector('${row(INCLUDE)} [role=switch]').getAttribute('aria-checked') === 'true'`,
        );
      } finally {
        removeTestDir(file);
        if (saved) writeFileSync(file, saved);
      }
    },
  );
});

/** Where Settings' frame is while searching (rounded px): the window's content, the ⋯ line, the
    search field and its X's place, the ⋯ button, the section list and each item (title and badge
    slot), the pane and the footer. */
const SEARCH_FRAME = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(","); };
  const d = document.querySelector('[data-settings]');
  const out = {
    dialog: r(d.closest('.k-settings-window')),
    bar: r(d.querySelector('.k-settings-bar')),
    search: r(d.querySelector('[data-settings-search] input')),
    clear: r(d.querySelector('[data-settings-search] .k-searchfield-clear')),
    more: r(d.querySelector('[data-settings-more]')),
    nav: r(d.querySelector('.k-settings-nav')),
    pane: r(d.querySelector('.k-settings-pane')),
    foot: r(d.closest('.k-settings-window').querySelector('.k-settings-foot')),
  };
  for (const item of d.querySelectorAll('.k-seclist-item'))
    out['section ' + item.dataset.value] = [item, ...item.children].map(r).join(" | ");
  return out;
})()`;
const SEARCH_INPUT = "[data-settings-search] input";
/** Each section's badge count while searching ("" for none). */
const SECTION_COUNTS = `Object.fromEntries([...document.querySelectorAll('[data-settings] .k-seclist-item')].map(e => [e.dataset.value, e.querySelector('.k-badge-count')?.textContent ?? '']))`;
const FOUND_ROWS =
  "[...document.querySelectorAll('[data-settings] .k-settings-pane [data-setting]')].map(e => e.dataset.setting)";
const GROUPS =
  "[...document.querySelectorAll('[data-settings] [data-group]')].map(e => e.dataset.group)";

async function typeEach(a: Page, text: string, each?: () => Promise<void>) {
  for (const ch of text) {
    typeText(a, ch);
    if (each) await each();
  }
}

inWindow("settings search (plan Task 17)", () => {
  it.each(SIZES)(
    "at %i×%i: Ctrl+F, results by section with counts, @changed, no match; nothing moves",
    async (w, h) => {
      app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
      const a = await openSettingsWindow(app);
      await sizeSettings(a, w, h);
      await a.settle();
      // Use only visible sections. The registry also holds sections with no visible rows.
      const blankCounts = (await a.ui(SECTION_COUNTS)) as Record<string, string>;
      expect(Object.values(blankCounts).every((count) => count === "")).toBe(true);
      // a change first, for @changed
      await clickOn(a, "[data-settings] .k-seclist-item[data-value=output]");
      await until(a, `!!document.querySelector('${row(INCLUDE)}')`);
      await clickOn(a, `${row(INCLUDE)} [role=switch]`);
      await until(a, `!!document.querySelector('${row(INCLUDE)} [data-reset]')`);
      const frame = await a.ui(SEARCH_FRAME);
      press(a, "F", ["control"]);
      await until(a, `document.activeElement === document.querySelector('${SEARCH_INPUT}')`);
      // each keystroke: the window, the field, the ⋯ button and the section list stay put
      const same = async () => {
        await a.settle();
        expect(await a.ui(SEARCH_FRAME)).toEqual(frame);
      };
      await typeEach(a, "size", same);
      await until(a, `document.querySelector('${SEARCH_INPUT}').value === 'size'`);
      expect(await a.ui(GROUPS)).toEqual(["appearance", "output"]);
      expect(await a.ui(FOUND_ROWS)).toEqual([UI_SCALE, "kinetic.output.runSizeMb"]);
      expect(await a.ui(SECTION_COUNTS)).toEqual({
        ...blankCounts,
        appearance: "1",
        output: "1",
      });
      // the field is a search box; each group is named by its title
      expect(await a.ui(`document.querySelector('${SEARCH_INPUT}').getAttribute('role')`)).toBe(
        "searchbox",
      );
      expect(
        await a.ui(
          "[...document.querySelectorAll('[data-group]')].map(g => [g.getAttribute('aria-label'), document.getElementById(g.getAttribute('aria-labelledby'))?.textContent])",
        ),
      ).toEqual([
        [null, "Appearance"],
        [null, "Output"],
      ]);
      // choosing a section with no match moves nothing
      const rowsAt = `[...document.querySelectorAll('[data-settings] .k-settings-pane > *, [data-settings] .k-settings-pane [data-setting]')].map(e => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(','); })`;
      const before = await a.ui(rowsAt);
      await clickOn(a, "[data-settings] .k-seclist-item[data-value=editing]");
      await a.settle();
      expect(await a.ui(rowsAt)).toEqual(before);
      expect(await a.ui(SEARCH_FRAME)).toEqual(frame);
      await clickOn(a, SEARCH_INPUT);
      press(a, "End");
      await hover(a, "[data-settings] .k-seclist-item[data-value=output]");
      await until(a, `(${tooltip}) === '1 match'`);
      expect(await a.ui(NO_OVERFLOW)).toBe("ok");
      await shot(a, `search-${w}`, "t17");
      // Escape in the field empties it; Settings stays, the section shows again
      press(a, "Escape");
      await until(a, `document.querySelector('${SEARCH_INPUT}').value === ''`);
      await until(a, "!document.querySelector('[data-settings][data-searching]')");
      expect(await a.ui(SETTINGS_SHOWN)).toBe(true);
      expect(await a.ui(SEARCH_FRAME)).toEqual(frame);
      // @changed: only the changed setting
      await typeEach(a, "@changed", same);
      await until(a, `JSON.stringify(${FOUND_ROWS}) === '["${INCLUDE}"]'`);
      expect(await a.ui(SECTION_COUNTS)).toEqual({
        ...blankCounts,
        output: "1",
      });
      await shot(a, `changed-${w}`, "t17");
      // no match: one line in the pane
      await editKey(a, "selectAll");
      await typeEach(a, "zzz", same);
      await until(a, "!!document.querySelector('[data-settings] .k-settings-pane .k-empty')");
      expect(await a.ui("document.querySelector('.k-settings-pane .k-empty').textContent")).toBe(
        "No matching settings",
      );
      expect(await a.ui(SECTION_COUNTS)).toEqual({
        ...blankCounts,
      });
      expect(await a.ui(FRAME_FITS)).toBe("ok");
      await shot(a, `nomatch-${w}`, "t17");
      // the X empties it too, and the field keeps the keyboard
      await clickOn(a, "[data-settings-search] [data-search-clear]");
      await until(a, `document.querySelector('${SEARCH_INPUT}').value === ''`);
      expect(
        await a.ui(`document.activeElement === document.querySelector('${SEARCH_INPUT}')`),
      ).toBe(true);
      expect(await a.ui(SEARCH_FRAME)).toEqual(frame);
      // the Project tab: the video facts are found by their words
      await clickOn(a, ".k-settings-tabs [role=radio][data-value=project]");
      await until(a, "document.querySelector('[data-settings]')?.dataset.tab === 'project'");
      await clickOn(a, SEARCH_INPUT);
      await typeEach(a, "fps");
      await until(a, `JSON.stringify(${GROUPS}) === '["video"]'`);
      // the Frame Rate row, with its box
      expect(
        await a.ui(
          "[...document.querySelectorAll('.k-settings-pane .k-settings-row')].map(r => r.querySelectorAll('[role=spinbutton]').length)",
        ),
      ).toEqual([1]);
      // an empty field: Escape closes Settings
      press(a, "Escape");
      await until(a, `document.querySelector('${SEARCH_INPUT}').value === ''`);
      press(a, "Escape");
      await until(app, SETTINGS_CLOSED);
    },
  );

  it("a palette entry per setting, in the Settings group, opens Settings on it", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] input')");
    await typeEach(app, "size");
    await until(
      app,
      "[...document.querySelectorAll('[data-palette] [role=option]')].some(e => e.textContent.includes('Interface Size'))",
    );
    // filtered, a setting's row says where it is in Settings in its tooltip (its described words)
    const items = (await app.ui(
      "[...document.querySelectorAll('[data-palette] [role=option]')].map(e => [e.querySelector('.k-menu-row-name').textContent, document.getElementById(e.id + '-tip')?.textContent ?? ''])",
    )) as [string, string][];
    expect(items).toContainEqual(["Interface Size", "In Settings at Appearance"]);
    expect(
      items.some(([n, tip]) => n === "Run Size Limit" && tip.startsWith("In Settings at")),
    ).toBe(true);
    await shot(app, "palette", "t17");
    await editKey(app, "selectAll");
    await typeEach(app, "Interface Size");
    await until(
      app,
      "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')?.textContent === 'Interface Size'",
    );
    press(app, "Enter");
    const s = await settingsWindow(app);
    await until(
      s,
      `document.activeElement === document.querySelector('${row(UI_SCALE)} input[type=range]') || document.activeElement === document.querySelector('${row(UI_SCALE)} input')`,
    );
  });

  it("at a 560 px wide window a row's choice that would be cut is a select, and the search line fits", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => { const api = window.__kineticTest.api;
      api.registerStrings("en", {
        "test.pace.title": { text: "Pace", slot: "title", note: "A settings section." },
        "test.pace.pick.title": { text: "Pick", slot: "label", note: "A settings row." },
        "test.pace.pick.a": { text: "Fast", slot: "label", note: "An option." },
        "test.pace.pick.b": { text: "Even", slot: "label", note: "An option." },
        "test.pace.pick.c": { text: "Slow", slot: "label", note: "An option." },
        "test.pace.pick.d": { text: "Off", slot: "label", note: "An option." },
      });
      api.registerSettingsSection({ id: "test.pace", title: "test.pace.title", tab: "app" });
      api.registerSetting({ id: "test.pace.pick", section: "test.pace", scope: "user",
        kind: { type: "enum", options: [{ value: "a", title: "test.pace.pick.a" },
          { value: "b", title: "test.pace.pick.b" }, { value: "c", title: "test.pace.pick.c" },
          { value: "d", title: "test.pace.pick.d" }] },
        default: "a", title: "test.pace.pick.title" });
      return 0; })()`);
    const s = await openSettingsOn(app, "test.pace.pick");
    await sizeSettings(s, 560, 700);
    await until(s, `!!document.querySelector('${row("test.pace.pick")} select')`);
    // measured, nothing sticks out
    await s.settle();
    expect(await s.ui(NO_OVERFLOW)).toBe("ok");
    expect(await s.ui(FRAME_FITS)).toBe("ok");
    expect(
      await s.ui(`(() => {
        const bar = document.querySelector('.k-settings-bar');
        return bar.scrollWidth > bar.clientWidth ? 'bar overflows' : 'ok';
      })()`),
    ).toBe("ok");
    // a choice whose segments would be cut is a select there, the row no taller
    const pick = row("test.pace.pick");
    expect(await s.ui(`!!document.querySelector('${pick} select')`)).toBe(true);
    expect(await s.ui(`!!document.querySelector('${pick} [role=radiogroup]')`)).toBe(false);
    const height = `Math.round(document.querySelector('${pick}').getBoundingClientRect().height)`;
    const narrowHeight = await s.ui(height);
    await shot(s, "narrow-560", "t17");
    // wider: the segments again, the row as tall; the keyboard moves with the control
    await s.ui(`document.querySelector('${pick} select').focus()`);
    await sizeSettings(s, 1280, 800);
    await s.settle();
    await until(s, `!!document.querySelector('${pick} [role=radiogroup]')`);
    expect(await s.ui(`!!document.querySelector('${pick} select')`)).toBe(false);
    expect(await s.ui(height)).toBe(narrowHeight);
    await until(s, `!!document.activeElement?.closest('${pick} [role=radiogroup]')`);
    await sizeSettings(s, 560, 700);
    await until(s, `document.activeElement === document.querySelector('${pick} select')`);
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
      await until(app, `${toasts("Xx: 1 séttîngs wéré ünüsàblé")} === 1`);
      expect(await app.ui(toasts("1 setting had an unusable value; it uses its default"))).toBe(0);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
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
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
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
      await app.whenSettled(); // the toast can come before the file is flushed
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
      // every value was reset: nothing the user set would be replaced, so no question
      await app.ui("(window.__kineticTest.api.runCommand('app.settings.import'), 0)");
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
      await clickOn(app, "[data-test-undo]");
      await until(app, toastText("Import undone"));
      await until(app, `${stored("user", UI)}.then(v => v === "null")`);
      await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1`);
      expect(await app.ui(stored("user", REPORT))).toBe("null");
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
      removeTestDir(out);
    }
  });

  it.skipIf(!realExtraWindows())(
    "from Settings' ⋯ menu: it stays open, each result and Undo in its footer, no toast",
    async () => {
      const dir = newProfileDir();
      const out = mkdtempSync(join(tmpdir(), "kinetic-export-"));
      const file = join(out, "kinetic-settings.json");
      writeFileSync(
        join(dir, "settings.json"),
        JSON.stringify({ version: 2, values: { [UI]: 1.25 } }),
      );
      const said = (kind: string, words: string) =>
        `document.querySelector('[data-settings-said=${kind}]')?.textContent?.startsWith(${JSON.stringify(words)})`;
      try {
        app = await launchApp({ size: [1280, 800], userDataDir: dir, settingsFile: file });
        const s = await openSettingsWindow(app);
        await pickMore(s, "Export Settings");
        await until(s, said("done", "Settings exported"));
        await app.whenSettled(); // the notice can come before the file is flushed
        expect(JSON.parse(readFileSync(file, "utf8")).values).toEqual({ [UI]: 1.25 });
        // the same message again is said again: the live region is emptied, then filled
        await s.ui(`(() => {
        const region = document.querySelector('.k-settings-said [role=status]');
        window.__said = [];
        new MutationObserver(() => window.__said.push(region.textContent)).observe(region, {
          childList: true, characterData: true, subtree: true,
        });
        return 0;
      })()`);
        await pickMore(s, "Export Settings");
        await until(
          s,
          `(() => { const s = window.__said ?? []; const i = s.indexOf(""); return i >= 0 && s.slice(i + 1).includes("Settings exported"); })()`,
        );
        // import over a reset Interface Size: Settings stays, the result and its Undo in the footer
        await app.ui(`window.kinetic.settings.reset("user", "${UI}").then(() => 0)`);
        await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1`);
        // every setting is at its default here, so nothing could be lost: no question
        await pickMore(s, "Import Settings");
        await until(s, said("done", "Settings imported"));
        await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1.25`);
        expect(await s.ui(SETTINGS_SHOWN)).toBe(true);
        expect(await s.ui("!!document.querySelector('[data-settings-undo]')")).toBe(true);
        expect(await s.ui(FOOT_CLEAR)).toBe("ok");
        await s.settle();
        expect(await app.ui(toastCount("Settings"))).toBe(0);
        await shot(s, "import-footer");
        // its Undo: the import is undone, said in the footer, the focus in the search field
        await clickOn(s, "[data-settings-undo]");
        await until(s, said("done", "Import undone"));
        await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1`);
        await until(s, "!!document.activeElement?.closest('[data-settings-search]')");
        expect(await app.ui(toastCount("Import"))).toBe(0);
      } finally {
        await app?.quit("cleanup");
        app = undefined;
        removeTestDir(dir);
        removeTestDir(out);
      }
    },
  );
});

describe("what agents may do (Settings > Agents, #103)", () => {
  const EDITING = "kinetic.agents.editing";
  const EXPORTING = "kinetic.agents.exporting";
  const OUTSIDE = "kinetic.agents.outsideFiles";
  // in the page, not by the pointer: this runs where the extra windows are off-screen too (no
  // layout there to aim at, and a choice with no room is a select in place of segments)
  const click = (s: Page, selector: string) =>
    s.ui(`(document.querySelector(${JSON.stringify(selector)}).click(), 0)`);
  /** A row's choices, each with whether it is the one chosen. */
  const choices = (id: string) => `(() => {
    const r = document.querySelector('${row(id)}');
    const select = r.querySelector('select');
    return select
      ? [...select.options].map((o) => [o.textContent, o.selected])
      : [...r.querySelectorAll('[role=radio]')].map((e) => [e.textContent, e.getAttribute('aria-checked') === 'true']);
  })()`;
  const pick = (s: Page, id: string, words: string) =>
    s.ui(`(() => {
      const r = document.querySelector('${row(id)}');
      const select = r.querySelector('select');
      const named = (e) => e.textContent === ${JSON.stringify(words)};
      if (select) {
        select.selectedIndex = [...select.options].findIndex(named);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else [...r.querySelectorAll('[role=radio]')].find(named).click();
      return 0;
    })()`);

  it("a choice in its row stops a real kinetic apply; export, import, the row's reset and Reset All carry it", async () => {
    const dir = newProfileDir();
    const tmp = mkdtempSync(join(tmpdir(), "kinetic-agents-"));
    const file = join(tmp, "kinetic-settings.json");
    const project = join(tmp, "project");
    copyExample(project);
    const batch = join(tmp, "batch.json");
    const edit = [{ type: "setClipMeta", payload: { clip: "chart", name: "C" } }];
    writeFileSync(batch, JSON.stringify(edit));
    /** The refusal's code, or "ran": what an agent's dry run gets with this profile. */
    const agent = async () => {
      const r = await runCli(["apply", project, batch, "--dry-run", "--json"], {
        cwd: tmp,
        env: { KINETIC_USER_DATA: dir, KINETIC_DIAGNOSTICS_DIR: join(tmp, "diagnostics") },
      });
      return (JSON.parse(r.stdout) as { refused?: { code: string } }).refused?.code ?? "ran";
    };
    /** Waits until the app uses `value` and has written it. */
    const inUse = async (a: AppHarness, id: string, value: string) => {
      await until(a, `window.__kineticTest.settings.getValue("${id}") === "${value}"`);
      await a.whenSettled();
    };
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, settingsFile: file });
      await app.ui(`(window.__kineticTest.openSettings({ settingId: "${EDITING}" }), 0)`);
      await until(app, SETTINGS_OPEN);
      const s = app.win("settings");
      await until(s, `!!document.querySelector('${row(EDITING)}')`);
      // the rows the registry makes, each a choice of three with its name and the default chosen
      for (const id of [EDITING, EXPORTING, OUTSIDE])
        expect(await s.ui(choices(id)), id).toEqual([
          ["Allowed", id !== OUTSIDE],
          ["Ask First", id === OUTSIDE],
          ["Blocked", false],
        ]);
      // and Agent Work (#401), Edit Directly or Prepare Draft
      expect(await s.ui("document.querySelectorAll('[data-settings] [data-setting]').length")).toBe(
        4,
      );
      expect(await agent()).toBe("ran");

      await pick(s, EDITING, "Blocked");
      await inUse(app, EDITING, "blocked");
      await until(s, `${choices(EDITING)}.find((c) => c[1])?.[0] === "Blocked"`);
      expect(await agent()).toBe("agentAccess.blocked");
      await pick(s, EXPORTING, "Ask First");
      await inUse(app, EXPORTING, "ask");
      await pick(s, OUTSIDE, "Allowed");
      await inUse(app, OUTSIDE, "readAndSave");

      // settings export carries them all
      await app.ui("window.__kineticTest.api.runCommand('app.settings.export').then(() => 0)");
      await app.whenSettled();
      expect(JSON.parse(readFileSync(file, "utf8")).values).toEqual({
        [EDITING]: "blocked",
        [EXPORTING]: "ask",
        [OUTSIDE]: "readAndSave",
      });

      // the row's reset brings the default back, and only there
      await click(s, `${row(EDITING)} [data-reset]`);
      await inUse(app, EDITING, "allowed");
      expect(await app.ui(`window.__kineticTest.settings.getValue("${EXPORTING}")`)).toBe("ask");
      expect(await agent()).toBe("ran");

      // import brings the file's back
      await app.ui("(window.__kineticTest.api.runCommand('app.settings.import'), 0)");
      await inUse(app, EDITING, "blocked");
      expect(await agent()).toBe("agentAccess.blocked");

      // Reset All brings every default back
      await click(s, "[data-settings-more]");
      const item =
        "[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(e => e.textContent.startsWith('Reset All'))";
      await until(s, `!!${item}`);
      await s.ui(`(${item}.click(), 0)`);
      await until(s, ASKING);
      await click(s, "[data-confirm-ok]");
      await inUse(app, EDITING, "allowed");
      await inUse(app, EXPORTING, "allowed");
      await inUse(app, OUTSIDE, "ask");
      expect(await agent()).toBe("ran");
      expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).values).toEqual({});
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
      removeTestDir(tmp);
    }
  }, 120_000);
});

describe("Copy AI App Setup (Settings > Agents, #429)", () => {
  it("puts the setup the command prints on the real clipboard; greyed once no project is open", async () => {
    const dir = newProfileDir();
    const project = copyExample();
    const BUTTON = "document.querySelector('[data-action=\"app.copyAiSetup\"] button')";
    const pending = "setup-copy-pending";
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, folder: project });
      const s = await openSettingsOn(app, "kinetic.agents.editing");
      await until(s, `${BUTTON}?.getAttribute("aria-disabled") === null`);
      // a marker first, so the copy is known to have landed when it is gone
      await app.ui(`window.kinetic.clipboard.writeText("${pending}").then(() => 0)`);
      await s.ui(`(${BUTTON}.click(), 0)`);
      await until(
        s,
        `document.querySelector('[data-settings-said=done]')?.textContent?.startsWith("AI app setup copied")`,
      );
      const copied = JSON.parse(await app.clipboardText()).mcpServers.kinetic;
      const r = await runCli(["mcp", project, "--config"], { cwd: dirname(project) });
      const printed = JSON.parse(r.stdout).mcpServers.kinetic;
      // the same program, project and (on Windows) go-between; the script is the test's own
      expect(copied.command).toBe(printed.command);
      expect(copied.args.slice(-2)).toEqual(printed.args.slice(-2));
      expect(copied.args).toHaveLength(printed.args.length);
      if (process.platform === "win32") {
        expect(copied.args[0]).toBe(printed.args[0]);
        expect(existsSync(copied.args[0])).toBe(true);
        expect(copied.env.ELECTRON_RUN_AS_NODE).toBe("1");
      }
      // the picture for review: CI uploads this folder (an off-screen extra window has no pixels)
      if (realExtraWindows()) {
        await s.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
        await s.settle();
        const out = join(dirname(fileURLToPath(import.meta.url)), "../kit-snapshots/out");
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, "settings-copy-ai-setup.png"), await s.capture());
      }

      // found by search, and counted in its section's badge
      await s.ui(`document.querySelector('${SEARCH_INPUT}').focus()`);
      typeText(s, "ai app setup");
      await until(s, `!!document.querySelector('[data-group=agents]') && !!${BUTTON}`);
      expect(((await s.ui(SECTION_COUNTS)) as Record<string, string>).agents).toBe("1");
      press(s, "Escape");
      await until(s, "!document.querySelector('[data-settings][data-searching]')");

      // greyed in place: the focus stays on it, and the reason is heard there
      await until(s, `!!${BUTTON}`);
      await s.ui(`${BUTTON}.focus()`);
      await closeProject(app);
      await until(s, `${BUTTON}?.getAttribute("aria-disabled") === "true"`);
      expect(await s.ui(`document.activeElement === ${BUTTON}`)).toBe(true);
      expect(
        await s.ui(
          `document.getElementById(${BUTTON}.getAttribute("aria-describedby"))?.textContent`,
        ),
      ).toBe("Open a project first");
      await app.ui(`window.kinetic.clipboard.writeText("${pending}").then(() => 0)`);
      await s.ui(`(${BUTTON}.click(), 0)`);
      await app.whenSettled();
      expect(await app.clipboardText()).toBe(pending);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
      removeExampleCopy(project);
    }
  });
});

describe("a choice whose stored value can't be used", () => {
  it("shows none chosen, with a reset; the first choice of any kind counts, the default too", async () => {
    const dir = newProfileDir();
    const ID = "kinetic.agents.editing";
    const file = join(dir, "settings.json");
    const chosen = `(() => {
      const r = document.querySelector('${row("kinetic.agents.editing")}');
      const select = r.querySelector('select');
      return select ? select.value : r.querySelector('[role=radio][aria-checked=true]')?.dataset.value ?? "";
    })()`;
    const reset = `!!document.querySelector('${row("kinetic.agents.editing")} [data-reset]')`;
    const values = () => JSON.parse(readFileSync(file, "utf8")).values as Record<string, unknown>;
    try {
      // the last: a damaged file, which Kinetic replaces at its start
      for (const how of ["pick", "reset", "damaged"]) {
        const bad = JSON.stringify({ version: 2, values: { [ID]: "nonsense" } });
        writeFileSync(file, how === "damaged" ? "{" : bad);
        app = await launchApp({ size: [1280, 800], userDataDir: dir });
        await app.ui(`(window.__kineticTest.openSettings({ settingId: "${ID}" }), 0)`);
        await until(app, SETTINGS_OPEN);
        const s = app.win("settings");
        await until(s, `!!document.querySelector('${row(ID)}')`);
        expect(await s.ui(chosen)).toBe("");
        expect(await s.ui(reset)).toBe(true);
        if (how === "reset")
          await s.ui(`(document.querySelector('${row(ID)} [data-reset]').click(), 0)`);
        else
          await s.ui(`(() => {
            const r = document.querySelector('${row(ID)}');
            const select = r.querySelector('select');
            if (select) {
              select.value = "allowed";
              select.dispatchEvent(new Event("change", { bubbles: true }));
            } else r.querySelector('[data-value=allowed]').click();
            return 0;
          })()`);
        await until(s, `${chosen} === "allowed" && !${reset}`);
        await app.whenSettled();
        expect(values()).toEqual(
          how === "damaged"
            ? {
                "kinetic.agents.exporting": "choose again",
                "kinetic.agents.outsideFiles": "choose again",
              }
            : {},
        );
        await app.quit();
        app = undefined;
      }
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
    }
  }, 60_000);
});

inWindow("the Agents section", () => {
  it.each(SIZES)("fits the window at %i×%i, its choices as segments", async (w, h) => {
    app = await launchApp({ size: [1280, 800] });
    const s = await openSettingsOn(app, "kinetic.agents.editing");
    await sizeSettings(s, w, h);
    expect(await s.ui(NO_OVERFLOW)).toBe("ok");
    // the section's own choices (App | Project in the header row is not one of them): three
    // rows of three, and Agent Work's two (#401)
    expect(
      await s.ui(
        `document.querySelectorAll('[data-settings] .k-settings-pane [role=radio]').length`,
      ),
    ).toBe(11);
    await shot(s, `agents-${w}`, "103");
  });
});

inWindow("the cue on a setting", () => {
  it("Settings opened by hand (Ctrl+,) has no cue: no ring is drawn over any control", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.reducedMotion(false);
    const s = await openSettingsWindow(app);
    await app.whenSettled();
    expect(await s.ui("document.querySelectorAll('[data-cue-ring]').length")).toBe(0);
    // the keyboard starts in the search field
    expect(await s.ui("!!document.activeElement?.closest('[data-settings-search]')")).toBe(true);
  });

  it("a setting low in a scrolled section: the ring sits over the control's own focus box (within 1 px)", async () => {
    // Settings at its smallest at Interface Size 150%, with an extension's section too long for
    // it (no built-in one is: the minimum is in page pixels, review I6), so the section has to
    // scroll to bring its last setting into view. The palette sends it there while it is open: a
    // reopened window's late first configure (kwin under load) can put its opening size back.
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { [UI_SCALE]: 1.5 } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir });
      await app.reducedMotion(false);
      const short = await openSettingsWindow(app);
      // its smallest at 150% (560×420 page px: the minimum scales with Interface Size, I6)
      await sizeSettings(short, 840, 630);
      await app.ui(`(() => { const api = window.__kineticTest.api;
        const strings = { "test.long.title": { text: "Long", slot: "title", note: "A settings section." } };
        for (let i = 1; i <= 12; i++)
          strings["test.long.r" + i + ".title"] = { text: "Long Row " + i, slot: "label", note: "A settings row." };
        api.registerStrings("en", strings);
        api.registerSettingsSection({ id: "test.long", title: "test.long.title", tab: "app" });
        for (let i = 1; i <= 12; i++)
          api.registerSetting({ id: "test.long.r" + i, section: "test.long", scope: "user",
            kind: { type: "boolean" }, default: false, title: "test.long.r" + i + ".title" });
        return 0; })()`);
      const id = "test.long.r12";
      press(app, "K", ["control"]);
      await until(app, "!!document.querySelector('[data-palette] input')");
      typeText(app, "long row 12");
      await until(
        app,
        "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')?.textContent?.length > 0",
      );
      // The cue lasts --k-dur (150 ms) and then goes: under load the look below can come later
      // than that, and find no ring (stress runs did). A long cue from here on (main's sheet,
      // copied into Settings, R6): the ring's place is what this test checks, not its timing.
      await app.ui(`(() => { const st = document.createElement('style');
        st.textContent = ':root { --k-dur: 8s; }'; document.head.append(st); return 0; })()`);
      await vi.waitFor(
        async () =>
          expect(
            await short.own(
              "getComputedStyle(document.documentElement).getPropertyValue('--k-dur').trim()",
            ),
          ).toBe("8s"),
        { timeout: INPUT_WAIT_MS },
      );
      press(app, "Enter");
      const s = await settingsWindow(app, { animations: false });
      const control = `document.querySelector('[data-settings] [data-setting="${id}"] input, [data-settings] [data-setting="${id}"] button')`;
      await until(s, `document.activeElement === ${control}`);
      // bounded: a ring that never shows (or came and went before the first look) answers null,
      // so the test says so instead of running into its own timeout
      const read = `new Promise((resolve) => { const until = performance.now() + ${INPUT_WAIT_MS};
        const poll = () => { if (document.querySelector('[data-cue-ring]')) resolve(measure()); else if (performance.now() > until) resolve(null); else requestAnimationFrame(poll); };
        const measure = () => {
        const ring = document.querySelector('[data-cue-ring]');
        const pane = document.querySelector('.k-settings-pane');
        if (!ring) return null;
        const a = ring.getBoundingClientRect();
        const b = document.activeElement.getBoundingClientRect();
        return { scrolled: pane.scrollTop, room: pane.scrollHeight + '/' + pane.clientHeight, dx: a.left - b.left, dy: a.top - b.top, dw: a.width - b.width, dh: a.height - b.height };
        }; poll(); })`;
      const got = (await s.ui(read)) as {
        scrolled: number;
        room: string;
        dx: number;
        dy: number;
        dw: number;
        dh: number;
      } | null;
      expect(got, `the ring is drawn within ${INPUT_WAIT_MS} ms`).not.toBeNull();
      expect(got?.scrolled, `the pane scrolled (${got?.room})`).toBeGreaterThan(0);
      for (const d of [got?.dx, got?.dy, got?.dw, got?.dh])
        expect(Math.abs(d ?? 99)).toBeLessThanOrEqual(1);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(dir);
    }
  });
});

inWindow("a question inside an action (Task 21 review)", () => {
  const KEPT = "kinetic.project.snapshotsKept";
  /** The open questions' titles, bottom first (each host holds one). */
  const TITLES = `[...document.querySelectorAll('[data-confirm-host] dialog[open] h2')].map(e => e.textContent)`;
  /** Answers the top question with its action button. */
  async function actOnTop(a: Page) {
    await a.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
    await a.ui(`(() => {
      // the mark on a question answered before goes first: only the top one has it
      for (const e of document.querySelectorAll('[data-test-top-ok]')) e.removeAttribute('data-test-top-ok');
      const top = [...document.querySelectorAll('[data-confirm-host] dialog[open]')].at(-1);
      top?.querySelector('[data-confirm-ok]')?.setAttribute('data-test-top-ok', '');
      return 0;
    })()`);
    await clickOn(a, "[data-test-top-ok]");
  }

  it("Reset All with a guarded setting asks the guard's question over it and completes", async () => {
    const proj = copyExample();
    try {
      app = await launchApp({ size: [1280, 800], folder: proj });
      const k = "window.__kineticTest.settings";
      // raising Snapshots Kept asks nothing; then the project has more snapshots than the default
      await app.ui(`${k}.setValue("${KEPT}", 40).then(() => 0)`);
      await until(app, `${k}.getValue("${KEPT}") === 40`);
      const snaps = join(proj, ".kinetic", "snapshots");
      const now = Date.now();
      for (let n = 100; n < 135; n++)
        mkdirSync(join(snaps, snapshotName(n, now)), { recursive: true });
      await until(app, "window.kinetic.project.snapshotCount().then(n => n > 30)");
      const s = await openSettingsWindow(app);
      await clickOn(s, ".k-settings-tabs [role=radio][data-value=project]");
      await until(s, "document.querySelector('[data-settings]')?.dataset.tab === 'project'");
      await pickMore(s, "Reset All");
      await until(s, `${TITLES}.length === 1`);
      await actOnTop(s);
      // the reset asks Snapshots Kept's guard: shown over the busy Reset All, not queued behind it
      await until(s, `${TITLES}.length === 2`);
      expect(await s.ui(TITLES)).toEqual(["Reset all settings?", "Delete old snapshots?"]);
      await actOnTop(s);
      await until(s, NOT_ASKING);
      await until(app, `${k}.getValue("${KEPT}") === 30`);
      // Settings is still open and usable: Escape closes it
      expect(await app.ui(SETTINGS_OPEN)).toBe(true);
      press(s, "Escape");
      await until(app, SETTINGS_CLOSED);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeExampleCopy(proj);
    }
  });

  it("a guarded number asks once per edit, never once per arrow step (field and slider)", async () => {
    const proj = copyExample();
    try {
      app = await launchApp({ size: [1280, 800], folder: proj });
      const k = "window.__kineticTest.settings";
      await app.ui(`${k}.setValue("${KEPT}", 40).then(() => 0)`);
      await until(app, `${k}.getValue("${KEPT}") === 40`);
      const snaps = join(proj, ".kinetic", "snapshots");
      const now = Date.now();
      for (let n = 100; n < 135; n++)
        mkdirSync(join(snaps, snapshotName(n, now)), { recursive: true });
      await until(app, "window.kinetic.project.snapshotCount().then(n => n >= 35)");
      // the 35 made here and the open's own, which runs on after the open: on a slow disk it can
      // end after the 35 are counted, and the question then names one more
      await app.snapshotsTaken();
      const count = (await app.ui("window.kinetic.project.snapshotCount()")) as number;
      const s = await openSettingsWindow(app);
      await clickOn(s, ".k-settings-tabs [role=radio][data-value=project]");
      await until(s, "document.querySelector('[data-settings]')?.dataset.tab === 'project'");
      await clickOn(s, "[data-settings] .k-seclist-item[data-value=snapshots]");
      await until(s, `!!document.querySelector('${row(KEPT)} input[inputmode=decimal]')`);
      // the field: eight steps down, below the snapshots there, ask nothing
      await clickOn(s, `${row(KEPT)} input[inputmode=decimal]`);
      for (let i = 0; i < 8; i++) press(s, "Down");
      await until(
        s,
        `document.querySelector('${row(KEPT)} input[inputmode=decimal]')?.value === '32'`,
      );
      await s.settle();
      expect(await s.ui(TITLES)).toEqual([]);
      expect(await app.ui(`${k}.getValue("${KEPT}")`)).toBe(40);
      // Enter ends the edit: one question, counted with the next snapshot
      press(s, "Enter");
      await until(s, `${TITLES}.length === 1`);
      expect(
        await s.ui("document.querySelector('[data-confirm-host] dialog[open]')?.textContent"),
      ).toContain(`The ${count + 1 - 32} oldest snapshots`);
      await answer(s, "cancel");
      await until(app, `${k}.getValue("${KEPT}") === 40`);
      // the slider: arrow presses move it and ask nothing; leaving it asks once
      await clickOn(s, `${row(KEPT)} input[inputmode=decimal]`);
      press(s, "Tab", ["shift"]);
      await until(s, "document.activeElement?.type === 'range'");
      // the declined edit put the field back: leaving it asked nothing
      expect(
        await s.ui(`document.querySelector('${row(KEPT)} input[inputmode=decimal]')?.value`),
      ).toBe("40");
      for (let i = 0; i < 8; i++) press(s, "Down");
      await until(s, `document.querySelector('${row(KEPT)} input[type=range]')?.value === '32'`);
      await s.settle();
      expect(await s.ui(TITLES)).toEqual([]);
      press(s, "Tab");
      await until(s, `${TITLES}.length === 1`);
      await answer(s, "cancel");
      await until(s, NOT_ASKING);
      expect(await s.ui(TITLES)).toEqual([]);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeExampleCopy(proj);
    }
  });

  it("a confirm asked inside another's action is answered, and the first one finishes", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => {
      const k = window.__kineticTest;
      window.__nested = [];
      k.confirm({
        title: "Outer?", action: "Go", busy: "Going",
        run: async () => {
          window.__nested.push(await k.confirm({ title: "Inner?", action: "Yes" }));
          return true;
        },
      }).then((v) => window.__nested.push(v));
      return 0;
    })()`);
    await until(app, `${TITLES}.length === 1`);
    await actOnTop(app);
    await until(app, `${TITLES}.length === 2`);
    await actOnTop(app);
    await until(app, "window.__nested.length === 2");
    expect(await app.ui("window.__nested")).toEqual([true, true]);
    await until(app, NOT_ASKING);
  });
});

/**
 * "ok" when a section's actions are set apart from its settings: the space between the last
 * setting's control and the first action is at least twice the space between two settings (with
 * only one setting shown, twice its row's own padding). Else what is wrong.
 */
const ACTION_GAP = `(() => {
  const space = (a, b) =>
    b.children[1].getBoundingClientRect().top - a.children[1].getBoundingClientRect().bottom;
  for (const grid of document.querySelectorAll('[data-settings] .k-settings-rows')) {
    const settings = [...grid.querySelectorAll('.k-settings-row:not([data-action])')];
    const action = grid.querySelector('.k-settings-row[data-action]');
    const last = settings.at(-1);
    if (!last || !action) continue;
    const st = getComputedStyle(last);
    const between = settings.length > 1
      ? space(settings.at(-2), last)
      : parseFloat(st.paddingTop) + parseFloat(st.paddingBottom);
    const above = space(last, action);
    if (above < 2 * between)
      return 'the action ' + action.dataset.action + ' looks like part of the setting above it: ' +
        above + ' px between them, at least ' + 2 * between + ' needed (twice the ' + between +
        ' px between two settings)';
  }
  return 'ok';
})()`;

/**
 * The row grid of a section, by class (the owner, 2026-12-06): no label is cut while there is
 * room (the label column is as wide as the longest label needs, and gives up room only when the
 * values truly need it), every row's value
 * starts at one left edge, and the last used column (the resets, else the badges) ends at the
 * pane's edge, but for the focus ring's 4 px before the scrollbar gutter. An action's row can never
 * use a badge or a reset, so it has neither: its button starts at the same left edge and stays
 * inside the pane's, set apart from the settings above (ACTION_GAP). "ok" or what is wrong.
 */
const ROW_GRID = `(() => {
  const pane = document.querySelector('[data-settings] .k-settings-pane');
  const edge = pane.getBoundingClientRect().left + pane.clientWidth - 4;
  const rows = [...pane.querySelectorAll('.k-settings-row')];
  if (rows.length === 0) return 'no rows';
  for (const l of pane.querySelectorAll('.k-settings-label'))
    if (l.scrollWidth > l.clientWidth) return 'label cut: ' + l.textContent;
  const lefts = new Set(rows.map((r) => Math.round(r.children[1].getBoundingClientRect().left)));
  if (lefts.size !== 1) return 'values start at ' + [...lefts].join(', ');
  for (const r of rows) {
    if (r.matches('[data-action]')) {
      const b = r.querySelector('button').getBoundingClientRect();
      if (Math.abs(b.left - [...lefts][0]) >= 1) return 'action starts at ' + b.left;
      if (b.right >= edge + 1) return 'action ends at ' + b.right + ', the edge is ' + edge;
      continue;
    }
    const used = [...r.querySelectorAll('.k-settings-states .k-badge-group, .k-settings-reset')]
      .filter((e) => e.getClientRects().length > 0)
      .map((e) => e.getBoundingClientRect().right);
    const right = Math.max(...used);
    if (Math.abs(right - edge) >= 1) return 'last column ends at ' + right + ', the edge is ' + edge;
  }
  return ${ACTION_GAP};
})()`;

/**
 * "ok" when every row's value starts, to the eye, at one x (±1 px): the leftmost thing seen in
 * the value cell, a bordered or filled box's border box (a select, a slider, a swatch, a switch)
 * or a borderless value's first character (a number, a text), measured with a Range. A fill the
 * same colour as the pane is not seen. Else the rows and their starts.
 */
const VISIBLE_STARTS = `(() => {
  const pane = document.querySelector('[data-settings] .k-settings-pane');
  const seen = (c) => c && c !== 'transparent' && !/rgba\\([^)]*,\\s*0\\)$/.test(c);
  // what the pane shows behind its rows: the first fill up from it
  let paneBg = 'transparent';
  for (let e = pane; e && !seen(paneBg); e = e.parentElement) paneBg = getComputedStyle(e).backgroundColor;
  const shown = (el) => {
    for (let e = el; e && e !== pane; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (st.visibility === 'hidden' || st.display === 'none' || st.opacity === '0') return false;
      if (e.classList.contains('k-visually-hidden')) return false;
    }
    return true;
  };
  const starts = [];
  for (const row of pane.querySelectorAll('.k-settings-row')) {
    const cell = row.children[1];
    let x = Infinity;
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = walker.currentNode; n; n = walker.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        const i = n.data.search(/\\S/);
        if (i < 0 || !shown(n.parentElement)) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        const b = r.getBoundingClientRect();
        if (b.width > 0) x = Math.min(x, b.left);
        continue;
      }
      if (!shown(n)) continue;
      const st = getComputedStyle(n);
      const b = n.getBoundingClientRect();
      if (b.width <= 1 || b.height <= 1) continue;
      const border = parseFloat(st.borderLeftWidth) > 0 && seen(st.borderLeftColor);
      const fill = seen(st.backgroundColor) && st.backgroundColor !== paneBg;
      const drawn = n.matches('input[type=range]');
      if (border || fill || drawn) x = Math.min(x, b.left);
      if (n.matches('input:not([type=range])') && n.value) {
        // an input's text: its padding and alignment decide where its first character is
        const pad = parseFloat(st.paddingLeft) + parseFloat(st.borderLeftWidth);
        const c = document.createElement('canvas').getContext('2d');
        c.font = st.font;
        const w = c.measureText(n.value).width;
        const inner = b.width - pad - parseFloat(st.paddingRight) - parseFloat(st.borderRightWidth);
        const left = st.textAlign === 'right' || st.textAlign === 'end' ? b.left + pad + inner - w : b.left + pad;
        x = Math.min(x, left);
      }
    }
    starts.push([row.querySelector('.k-settings-label')?.textContent, Math.round(x * 10) / 10]);
  }
  const xs = starts.map((s) => s[1]);
  return Math.max(...xs) - Math.min(...xs) <= 1 ? 'ok' : JSON.stringify(starts);
})()`;

/** "ok" when no section name in the list is cut, or the first one cut. */
const NAV_WHOLE = `(() => {
  for (const e of document.querySelectorAll('[data-settings] .k-seclist-title'))
    if (e.scrollWidth > e.clientWidth) return 'cut: ' + e.textContent;
  return 'ok';
})()`;
const NAV_WIDTH =
  "Math.round(document.querySelector('[data-settings] .k-settings-nav').getBoundingClientRect().width * 100) / 100";

inWindow("the settings row grid", () => {
  it.for([1, 2])(
    "at Interface Size %dx (Settings 760×560 at 1x, 1280×840 at 2x) no App or Project label or section name is cut, values share a left edge, the last column is at the edge, and the section list keeps its width",
    async (zoom, ctx) => {
      app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
      // what is measured is room in a 1280×800 window: not in one a smaller screen shrank
      await needsFullSize(app, [1280, 800], ctx);
      await app.waitFor("!!window.__kineticPreview.store.getState().project", {
        label: "the project opened",
      });
      if (zoom !== 1) {
        const base = (await app.ui("window.devicePixelRatio")) as number;
        await app.ui(`window.kinetic.window.setZoom(${zoom})`);
        await app.waitFor(`Math.abs(window.devicePixelRatio / ${base} - ${zoom}) < 0.05`, {
          label: "the interface size applied",
        });
      }
      const s = await openSettingsWindow(app);
      // the width the dialog had in a 1280×800 main window: 760 at 1x, 640 at 2x (the height at
      // 2x is Settings' minimum there)
      if (zoom === 1) await sizeSettings(s, 760, 560);
      else await sizeSettings(s, 1280, 2 * SETTINGS_MIN.height);
      const navWidth = await s.ui(NAV_WIDTH);
      for (const tab of ["app", "project"]) {
        await clickOn(s, `.k-settings-tabs [role=radio][data-value=${tab}]`);
        await until(s, `document.querySelector('[data-settings]')?.dataset.tab === '${tab}'`);
        await s.settle();
        expect([tab, await s.ui(NAV_WHOLE)]).toEqual([tab, "ok"]);
        // the list is as wide on both tabs: switching moves nothing
        expect([tab, await s.ui(NAV_WIDTH)]).toEqual([tab, navWidth]);
        const sections = (await s.ui(
          "[...document.querySelectorAll('[data-settings] .k-seclist-item')].map(e => e.dataset.value)",
        )) as string[];
        expect(sections.length).toBeGreaterThan(1);
        for (const id of sections) {
          await clickOn(s, `[data-settings] .k-seclist-item[data-value=${id}]`);
          await until(
            s,
            `document.querySelector('[data-settings] .k-settings-pane')?.dataset.section === '${id}'`,
          );
          await s.settle();
          expect([id, await s.ui(NAV_WIDTH)]).toEqual([id, navWidth]);
          if (
            await s.ui(
              "!!document.querySelector('[data-settings] .k-settings-pane .k-settings-row')",
            )
          ) {
            expect([id, await s.ui(ROW_GRID)]).toEqual([id, "ok"]);
            expect([id, await s.ui(VISIBLE_STARTS)]).toEqual([id, "ok"]);
            expect([id, await s.ui(NO_OVERFLOW)]).toEqual([id, "ok"]);
          }
          await shot(s, `grid-${zoom}x-${id}`, "r3");
        }
      }
      // in search results too: "p" finds settings of Agents and its action
      await clickOn(s, ".k-settings-tabs [role=radio][data-value=app]");
      await until(s, "document.querySelector('[data-settings]')?.dataset.tab === 'app'");
      await s.ui(`document.querySelector('${SEARCH_INPUT}').focus()`);
      typeText(s, "p");
      await until(
        s,
        "!!document.querySelector('[data-group=agents] [data-setting]') && !!document.querySelector('[data-group=agents] [data-action]')",
      );
      await s.settle();
      expect(await s.ui(ACTION_GAP)).toBe("ok");
    },
  );
});

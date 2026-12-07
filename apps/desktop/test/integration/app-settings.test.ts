/**
 * The Settings dialog in the real window (Ctrl+,). Set KINETIC_LOOK_SHOTS=<folder> to save a
 * screenshot of it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { snapshotName } from "../../src/main/snapshots.js";
import { copyExample, removeExampleCopy } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  needsFullSize,
  newProfileDir,
  press,
  typeText,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});
const until = (a: AppHarness, js: string) => a.waitFor(js);
const DIALOG = "!!document.querySelector('[data-settings]')";
const shots = process.env.KINETIC_LOOK_SHOTS;

/** The question of the kit's `confirm` (a real dialog in the page): waits for it, then answers. */
const ASKING = "!!document.querySelector('[data-confirm-host] dialog[open] [data-confirm-ok]')";
const NOT_ASKING = "!document.querySelector('[data-confirm-host] dialog[open]')";
async function answer(a: AppHarness, how: "action" | "cancel") {
  await until(a, ASKING);
  await a.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
  await clickOn(a, how === "action" ? "[data-confirm-ok]" : "[data-confirm-cancel]");
  await until(a, NOT_ASKING);
}

/** Picks the ⋯ menu item that starts with `words`. */
async function pickMore(a: AppHarness, words: string) {
  await clickOn(a, "[data-settings-more]");
  await until(a, "!!document.querySelector('[role=menu] [role=menuitem]')");
  await a.ui(`(() => {
    const item = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(
      (e) => e.textContent.startsWith(${JSON.stringify(words)}),
    );
    item?.setAttribute('data-test-pick', '');
    return 0;
  })()`);
  await clickOn(a, "[data-test-pick]");
}

const SIZES: [number, number][] = [
  [1280, 800],
  [2259, 1271],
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
async function shot(a: AppHarness, name: string, task = "t16") {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
  await a.settle();
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, `settings-${task}-${name}.png`), await a.capture());
}

async function openDialog(a: AppHarness) {
  press(a, ",", ["control"]);
  await until(a, DIALOG);
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
}

/** Moves the pointer to the middle of `selector` (window coordinates). */
async function hover(a: AppHarness, selector: string) {
  const css = (await a.ui(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  })()`)) as [number, number] | null;
  if (!css) throw new Error(`nothing to hover: ${selector}`);
  const zoom = await a.zoom();
  a.input({ type: "mouseMove", x: css[0] * zoom, y: css[1] * zoom });
}

const tooltip = "document.querySelector('[role=tooltip]')?.textContent ?? null";

/** "ok" when nothing in the dialog marks a value as changed from its default: no dot, no changed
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

/** Where everything is (rounded px): `frame` is the dialog, its header controls, the ⋯ line,
    the section list (every item's title and badge slot), the pane and the footer (its feedback
    slot and Done); `rows` every slot of every row shown. */
const LAYOUT = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(","); };
  const d = document.querySelector('[data-settings]');
  const dialog = d.closest('dialog');
  const frame = {
    dialog: r(dialog),
    head: [...dialog.querySelector('.k-dialog-head').children].map(r).join(" | "),
    bar: r(d.querySelector('.k-settings-bar')),
    nav: r(d.querySelector('.k-settings-nav')),
    pane: r(d.querySelector('.k-settings-pane')),
    said: r(dialog.querySelector('.k-settings-said')),
    done: r(dialog.querySelector('[data-settings-done]')),
  };
  for (const item of d.querySelectorAll('.k-seclist-item'))
    frame['section ' + item.dataset.value] = [item, ...item.children].map(r).join(" | ");
  const rows = {};
  for (const row of d.querySelectorAll('.k-settings-row'))
    rows[row.dataset.setting ?? row.textContent] = [...row.children].map(r).join(" | ");
  return { frame, rows };
})()`;
type Layout = { frame: Record<string, string>; rows: Record<string, string> };

/** "ok" when Done is what a click at its middle reaches (no toast or anything else over it). */
const DONE_CLEAR = `(() => {
  const b = document.querySelector('[data-settings-done]').getBoundingClientRect();
  const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  return hit?.closest('[data-settings-done]') ? 'ok' : 'covered by ' + (hit?.className ?? 'nothing');
})()`;

/** "ok" when the header, the section list and the pane fit their boxes sideways. */
const FRAME_FITS = `(() => {
  const d = document.querySelector('[data-settings]');
  const head = d.closest('dialog').querySelector('.k-dialog-head');
  for (const [name, e] of [['head', head], ['nav', d.querySelector('.k-settings-nav')], ['bar', d.querySelector('.k-settings-bar')]])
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

/** True when nothing in the dialog sticks out sideways (no cut-off control, no side scroll). */
const NO_OVERFLOW = `(() => {
  const d = document.querySelector('[data-settings]');
  const pane = d.querySelector('.k-settings-pane');
  if (pane.scrollWidth > pane.clientWidth) return 'pane scrolls sideways';
  const box = pane.getBoundingClientRect();
  for (const e of pane.querySelectorAll('.k-settings-row > *')) {
    const b = e.getBoundingClientRect();
    if (b.right > box.right + 0.5 || b.left < box.left - 0.5) return 'outside: ' + e.className;
  }
  // no text runs out of its box unclipped (a cut title ends in an ellipsis instead)
  for (const e of pane.querySelectorAll('*'))
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible')
      return 'text overflows: ' + e.className;
  return 'ok';
})()`;

describe.each(SIZES)("settings dialog at %i×%i", (w, h) => {
  it("Interface Size 150% applies live and persists; Reset brings 100%, its Undo in the footer restores 150%", async () => {
    app = await launchApp({ size: [w, h] });
    const base = (await app.ui("window.devicePixelRatio")) as number;
    await openDialog(app);
    // the dialog is modal: focus is inside it
    expect(await app.ui("!!document.activeElement?.closest('dialog')")).toBe(true);
    await clickOn(app, `${row(UI_SCALE)} input[inputmode=decimal]`);
    press(app, "A", ["control"]);
    for (const ch of "150") press(app, ch);
    press(app, "Enter");
    await until(
      app,
      `document.querySelector('${row(UI_SCALE)} input[type=range]')?.value === '150'`,
    );
    await until(app, `window.devicePixelRatio / ${base} > 1.45`);
    await until(app, `${stored("user", UI_SCALE)}.then(v => v === 1.5)`);
    await until(app, `!!document.querySelector('${row(UI_SCALE)} [data-reset]')`);
    await app.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    // at 150% the dialog is clamped to the window: nothing sticks out, nothing covers Done
    expect(await app.ui(NO_OVERFLOW)).toBe("ok");
    expect(await app.ui(FRAME_FITS)).toBe("ok");
    expect(await app.ui(DONE_CLEAR)).toBe("ok");
    await shot(app, `150-${w}`);
    const before = (await app.ui(LAYOUT)) as Layout;
    await clickOn(app, `${row(UI_SCALE)} [data-reset]`);
    await until(app, `${stored("user", UI_SCALE)}.then(v => v === null)`);
    await until(app, `window.devicePixelRatio / ${base} < 1.05`);
    // the keyboard carries on in the row's control (the reset button went)
    expect(await app.ui(`!!document.activeElement?.closest('${row(UI_SCALE)}')`)).toBe(true);
    // said once, in the footer's reserved slot, never as a toast
    await until(
      app,
      "document.querySelector('[data-settings-said=reset]')?.textContent?.includes('Interface Size reset')",
    );
    expect(await app.ui(toastCount("reset"))).toBe(0);
    expect(await app.ui(DONE_CLEAR)).toBe("ok");
    await shot(app, `footer-undo-${w}`);
    await clickOn(app, "[data-settings-undo]");
    await until(app, `${stored("user", UI_SCALE)}.then(v => v === 1.5)`);
    await until(app, `window.devicePixelRatio / ${base} > 1.45`);
    await until(app, "!document.querySelector('[data-settings-said=reset]')");
    // the button went: the focus is on Done; and back at 150% everything is where it was
    expect(await app.ui("!!document.activeElement?.matches('[data-settings-done]')")).toBe(true);
    await app.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    expect(await app.ui(LAYOUT)).toEqual(before);
  });

  it("no shift: section and tab switches, changes, resets, the footer, an error line move nothing", async () => {
    app = await launchApp({ size: [w, h], folder: EXAMPLE_PROJECT });
    await openDialog(app);
    expect(await app.ui(DONE_CLEAR)).toBe("ok");
    await shot(app, `app-${w}`);
    const appLayout = (await app.ui(LAYOUT)) as Layout;
    // every section: the same frame, only the rows differ
    for (const id of ["editing", "output", "appearance"]) {
      await clickOn(app, `[data-settings] .k-seclist-item[data-value=${id}]`);
      await until(app, `document.querySelector('.k-settings-pane')?.dataset.section === '${id}'`);
      expect(((await app.ui(LAYOUT)) as Layout).frame).toEqual(appLayout.frame);
    }
    expect(await app.ui(LAYOUT)).toEqual(appLayout);
    // Project tab: the same dialog, header, ⋯ line, nav box, pane and footer
    await clickOn(app, ".k-dialog-head [role=radio][data-value=project]");
    await until(app, "document.querySelector('[data-settings]')?.dataset.tab === 'project'");
    const { frame: project } = (await app.ui(LAYOUT)) as Layout;
    for (const k of ["dialog", "head", "bar", "nav", "pane", "said", "done"])
      expect(project[k], k).toBe(appLayout.frame[k]);
    // Video: size (two boxes), frame rate and length edited in place, background shown
    const boxes = (await app.ui(
      "[...document.querySelectorAll('[data-settings] .k-settings-pane [role=spinbutton]')].map(e => e.value)",
    )) as string[];
    expect(boxes.map(Number).every((n) => Number.isInteger(n) && n > 0)).toBe(true);
    expect(boxes).toHaveLength(4);
    const video = (await app.ui(
      "[...document.querySelectorAll('[data-settings] .k-settings-value')].map(e => e.textContent)",
    )) as string[];
    expect(video[0]).toMatch(/^#[0-9a-f]{6}/i);
    await shot(app, `project-${w}`);
    await clickOn(app, ".k-dialog-head [role=radio][data-value=app]");
    await until(app, "document.querySelector('[data-settings]')?.dataset.tab === 'app'");
    expect(await app.ui(LAYOUT)).toEqual(appLayout);

    // Output: a change marks nothing (no dot, no section count) and its reset shows only on
    // hover or with the focus in the row; a reset says so in the footer; nothing moves
    await clickOn(app, "[data-settings] .k-seclist-item[data-value=output]");
    await until(app, `!!document.querySelector('${row(INCLUDE)}')`);
    const output = (await app.ui(LAYOUT)) as Layout;
    await clickOn(app, `${row(INCLUDE)} [role=switch]`);
    await until(app, `!!document.querySelector('${row(INCLUDE)} [data-reset]')`);
    expect(await app.ui(NO_CHANGED_MARK)).toBe("ok");
    expect(await app.ui(LAYOUT)).toEqual(output);
    await shot(app, `changed-${w}`);
    await clickOn(app, `${row(INCLUDE)} [data-reset]`);
    await until(app, `!document.querySelector('${row(INCLUDE)} [data-reset]')`);
    await until(app, "!!document.querySelector('[data-settings-said=reset]')");
    expect(await app.ui(LAYOUT)).toEqual(output);

    // Editing: a command without {file} shows the error line and is not saved; nothing moves
    await clickOn(app, "[data-settings] .k-seclist-item[data-value=editing]");
    await until(app, `!!document.querySelector('${row(EDITOR)}')`);
    const editing = (await app.ui(LAYOUT)) as Layout;
    await clickOn(app, `${row(EDITOR)} input`);
    for (const ch of "kate") press(app, ch);
    press(app, "Enter");
    await until(
      app,
      `document.querySelector('${row(EDITOR)} .k-field-error')?.textContent?.includes('{file}')`,
    );
    expect(await app.ui(LAYOUT)).toEqual(editing);
    expect(await app.ui(stored("machine", EDITOR))).toBe(null);
    await shot(app, `error-${w}`);
    // the editor list fills a known command, which saves and clears the error
    await clickOn(app, `${row(EDITOR)} [data-editor-presets]`);
    await until(app, "!!document.querySelector('[role=menu] [role=menuitem]')");
    await clickOn(app, "[role=menu] [role=menuitem]:first-child");
    await until(
      app,
      `document.querySelector('${row(EDITOR)} input')?.value === 'kate --line {line} {file}'`,
    );
    await until(app, `${stored("machine", EDITOR)}.then(v => v === 'kate --line {line} {file}')`);
    await until(app, `!document.querySelector('${row(EDITOR)} .k-field-error-text')`);
    expect(await app.ui(LAYOUT)).toEqual(editing);
    // a text row's reset: the field empties, nothing moves
    await clickOn(app, `${row(EDITOR)} [data-reset]`);
    await until(app, `${stored("machine", EDITOR)}.then(v => v === null)`);
    await until(app, `document.querySelector('${row(EDITOR)} input')?.value === ''`);
    expect(await app.ui(LAYOUT)).toEqual(editing);
    expect(await app.ui(NO_OVERFLOW)).toBe("ok");
    expect(await app.ui(FRAME_FITS)).toBe("ok");
  });
});

describe("settings dialog", () => {
  it("Project is greyed out without a project, its reason in the tooltip; the ⋯ menu", async () => {
    app = await launchApp({ size: [1280, 800] });
    await openDialog(app);
    expect(
      await app.ui(
        "document.querySelector('.k-dialog-head [role=radio][data-value=project]').getAttribute('aria-disabled')",
      ),
    ).toBe("true");
    await hover(app, ".k-dialog-head [role=radio][data-value=project]");
    await until(app, `(${tooltip}) === 'Open a project to change its settings.'`);
    await shot(app, "project-disabled");
    // Layout (presets only, managed from the Layout menu) has no section here
    expect(
      await app.ui("[...document.querySelectorAll('.k-seclist-item')].map(e => e.dataset.value)"),
    ).toEqual(["appearance", "editing", "preview", "output"]);
    await clickOn(app, "[data-settings-more]");
    await until(app, "!!document.querySelector('[role=menu] [role=menuitem]')");
    expect(
      await app.ui(
        "[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(e => [e.textContent, e.getAttribute('aria-disabled')])",
      ),
    ).toEqual([
      [expect.stringContaining("Reset Appearance"), "true"],
      [expect.stringContaining("Reset All"), "true"],
      [expect.stringContaining("Export Settings…"), null],
      [expect.stringContaining("Import Settings…"), null],
    ]);
    await shot(app, "more-menu");
  });

  it("opens on a setting with the keyboard in it; Escape closes and focus goes back", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui("document.querySelector('.k-menubar-btn').focus()");
    await app.ui(`window.__kineticTest.openSettings({ settingId: ${JSON.stringify(EDITOR)} })`);
    await until(app, DIALOG);
    await until(app, `document.activeElement === document.querySelector('${row(EDITOR)} input')`);
    expect(
      await app.ui("document.querySelector('.k-seclist-item[aria-selected=true]')?.dataset.value"),
    ).toBe("editing");
    press(app, "Escape");
    await until(app, `!${DIALOG}`);
    await until(app, "document.activeElement === document.querySelector('.k-menubar-btn')");
  });

  it("the keyboard in a row's control shows the row's description, as a hover does", async () => {
    app = await launchApp({ size: [1280, 800] });
    await openDialog(app);
    await clickOn(app, "[data-settings] .k-seclist-item[data-value=editing]");
    await until(app, `!!document.querySelector('${row(EDITOR)}')`);
    // a click on the section, then Tab: the keyboard reaches the field
    press(app, "Tab");
    await until(app, `document.activeElement === document.querySelector('${row(EDITOR)} input')`);
    await until(app, `(${tooltip}) === "Kinetic fills in {file} and {line}."`);
    await shot(app, "keyboard-description");
    // Escape closes the tip first; the dialog stays
    press(app, "Escape");
    await until(app, `(${tooltip}) === null`);
    await app.settle();
    expect(await app.ui(DIALOG)).toBe(true);
    // a click into the field shows nothing of itself
    press(app, "Tab", ["shift"]);
    await clickOn(app, `${row(EDITOR)} input`);
    await app.settle();
    expect(await app.ui(tooltip)).toBe(null);
    // back with the keyboard: the tip again, until the field shows its error line (never covered)
    press(app, "Tab", ["shift"]);
    press(app, "Tab");
    await until(app, `(${tooltip}) === "Kinetic fills in {file} and {line}."`);
    for (const ch of "kate") press(app, ch);
    press(app, "Enter");
    await until(app, `!!document.querySelector('${row(EDITOR)} .k-field-error-text')`);
    await until(app, `(${tooltip}) === null`);
    await app.settle();
    expect(await app.ui(tooltip)).toBe(null);
    // with no tip to close, Escape closes the dialog
    press(app, "Escape");
    await until(app, `!${DIALOG}`);
  });

  it("a changed setting is not marked; its reset shows on hover or with the focus in the row, and Tab reaches it", async () => {
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { [INCLUDE]: false } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir });
      await app.ui(`window.__kineticTest.openSettings({ settingId: ${JSON.stringify(INCLUDE)} })`);
      await until(
        app,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [role=switch]')`,
      );
      await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
      // nothing says the value differs from its default; a setting at its default has no reset
      expect(await app.ui(NO_CHANGED_MARK)).toBe("ok");
      expect(await app.ui(`!!document.querySelector('${row(SYSTEM)} [data-reset]')`)).toBe(false);
      const away = "[data-settings] .k-settings-bar";
      await hover(app, away);
      const layout = (await app.ui(LAYOUT)) as Layout;
      // the keyboard in the control: shown, and Tab goes on to it (it keeps itself shown)
      await until(app, resetShown(INCLUDE));
      press(app, "Tab");
      await until(
        app,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [data-reset]')`,
      );
      expect(await app.ui(resetShown(INCLUDE))).toBe(true);
      // the focus and the pointer elsewhere: hidden, out of the Tab order, its slot kept
      press(app, "Tab");
      await until(app, `!document.activeElement?.closest('${row(INCLUDE)}')`);
      await until(app, `!${resetShown(INCLUDE)}`);
      expect(await app.ui(LAYOUT)).toEqual(layout);
      await shot(app, "reset-at-rest", "fix-0.8.1");
      // the pointer over the row: shown; away again: hidden
      await hover(app, `${row(INCLUDE)} .k-settings-label`);
      await until(app, resetShown(INCLUDE));
      expect(await app.ui(LAYOUT)).toEqual(layout);
      await shot(app, "reset-hover", "fix-0.8.1");
      await hover(app, away);
      await until(app, `!${resetShown(INCLUDE)}`);
      // back with Shift+Tab: the hidden button is skipped, the control gets the focus, and shows it
      press(app, "Tab", ["shift"]);
      await until(
        app,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [role=switch]')`,
      );
      await until(app, resetShown(INCLUDE));
      expect(await app.ui(LAYOUT)).toEqual(layout);
    } finally {
      await app?.quit();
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
      await app.ui(`window.__kineticTest.openSettings({ settingId: ${JSON.stringify(INCLUDE)} })`);
      const control = `document.querySelector('${row(INCLUDE)} [role=switch]')`;
      await until(app, `document.activeElement === ${control}`);
      press(app, "Tab");
      await until(
        app,
        `document.activeElement === document.querySelector('${row(INCLUDE)} [data-reset]')`,
      );
      // reset elsewhere (as another window or a file change would): main tells the page
      await app.ui(`window.kinetic.settings.reset("user", ${JSON.stringify(INCLUDE)})`);
      await until(app, `!document.querySelector('${row(INCLUDE)} [data-reset]')`);
      await until(app, `document.activeElement === ${control}`);
    } finally {
      await app?.quit();
      app = undefined;
      removeTestDir(dir);
    }
  });

  // a window too narrow for the dialog to hold this label beside its switch (in a wider one the
  // label column takes the room the label needs: the owner, 2026-12-06)
  const NARROW: [number, number] = [380, 700];
  it("a label cut by a narrower window gets its whole words as a tooltip; first open measures too", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`window.__kineticTest.openSettings({ settingId: ${JSON.stringify(SYSTEM)} })`);
    const label = `${row(SYSTEM)} .k-settings-label`;
    const cut = `(() => { const e = document.querySelector('${label}'); return !!e && e.scrollWidth > e.clientWidth; })()`;
    await until(app, `!!document.querySelector('${label}')`);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    expect(await app.ui(cut)).toBe(false);
    await app.resize(...NARROW);
    await until(app, cut);
    // the label now wears its tooltip (the pointer comes after, as a hover would)
    const tipped = `!!document.querySelector('${label}')?.closest('.k-tip-anchor')`;
    await until(app, tipped);
    await hover(app, label);
    await until(app, `(${tooltip}) === 'Include System Info'`);
    await app.quit();
    // opened in a narrow window from the start: measured once it shows
    app = await launchApp({ size: NARROW });
    await app.ui(`window.__kineticTest.openSettings({ settingId: ${JSON.stringify(SYSTEM)} })`);
    await until(app, `!!document.querySelector('${label}')`);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    expect(await app.ui(cut)).toBe(true);
    await until(app, `!!document.querySelector('${label}')?.closest('.k-tip-anchor')`);
    await hover(app, label);
    await until(app, `(${tooltip}) === 'Include System Info'`);
  });

  it("Undo in the footer, then Escape at once: the undone reset never comes back as a toast", async () => {
    app = await launchApp({ size: [1280, 800] });
    await openDialog(app);
    await clickOn(app, "[data-settings] .k-seclist-item[data-value=output]");
    await until(app, `!!document.querySelector('${row(INCLUDE)}')`);
    await clickOn(app, `${row(INCLUDE)} [role=switch]`);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await clickOn(app, `${row(INCLUDE)} [data-reset]`);
    await until(app, "!!document.querySelector('[data-settings-undo]')");
    await clickOn(app, "[data-settings-undo]");
    press(app, "Escape");
    await until(app, `!${DIALOG}`);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await app.settle();
    expect(await app.ui(toastCount("Include Output reset"))).toBe(0);
  });

  it("a row with no tip to close (no description, label whole): one Escape closes", async () => {
    app = await launchApp({ size: [1280, 800] });
    await openDialog(app);
    await clickOn(app, "[data-settings] .k-seclist-item[data-value=appearance]");
    press(app, "Tab");
    await until(app, `!!document.activeElement?.closest('${row(UI_SCALE)}')`);
    await app.settle();
    expect(await app.ui(tooltip)).toBe(null);
    press(app, "Escape");
    await until(app, `!${DIALOG}`);
  });

  it("undo, then close: nothing is said again as a toast", async () => {
    app = await launchApp({ size: [1280, 800] });
    await openDialog(app);
    await clickOn(app, "[data-settings] .k-seclist-item[data-value=output]");
    await until(app, `!!document.querySelector('${row(INCLUDE)}')`);
    await clickOn(app, `${row(INCLUDE)} [role=switch]`);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await clickOn(app, `${row(INCLUDE)} [data-reset]`);
    await until(app, "!!document.querySelector('[data-settings-undo]')");
    await clickOn(app, "[data-settings-undo]");
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await clickOn(app, "[data-settings-done]");
    await until(app, `!${DIALOG}`);
    await app.settle();
    expect(
      await app.ui("window.__kineticTest.toasts().filter(t => !t.includes('Compact')).length"),
    ).toBe(0);
  });

  it("closing with an Undo still offered in the footer raises no toast", async () => {
    app = await launchApp({ size: [1280, 800] });
    await openDialog(app);
    await clickOn(app, "[data-settings] .k-seclist-item[data-value=output]");
    await until(app, `!!document.querySelector('${row(INCLUDE)}')`);
    await clickOn(app, `${row(INCLUDE)} [role=switch]`);
    await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
    await clickOn(app, `${row(INCLUDE)} [data-reset]`);
    await until(app, "!!document.querySelector('[data-settings-undo]')");
    await clickOn(app, "[data-settings-done]");
    await until(app, `!${DIALOG}`);
    await app.settle();
    expect(await app.ui(toastCount("reset"))).toBe(0);
    // reopened: the footer starts empty
    await openDialog(app);
    expect(await app.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
  });

  describe("Reset All asks first", () => {
    const changeInclude = async (a: AppHarness) => {
      await clickOn(a, "[data-settings] .k-seclist-item[data-value=output]");
      await until(a, `!!document.querySelector('${row(INCLUDE)}')`);
      await clickOn(a, `${row(INCLUDE)} [role=switch]`);
      await until(a, `${stored("user", INCLUDE)}.then(v => v === false)`);
    };
    it("Cancel and Escape change nothing; Cancel has the focus", async () => {
      app = await launchApp({ size: [1280, 800] });
      await openDialog(app);
      await changeInclude(app);
      await pickMore(app, "Reset All");
      await until(app, ASKING);
      await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      expect(await app.ui("document.activeElement?.hasAttribute('data-confirm-cancel')")).toBe(
        true,
      );
      expect(await app.ui("document.querySelector('[data-confirm-host] h2')?.textContent")).toBe(
        "Reset all settings?",
      );
      await clickOn(app, "[data-confirm-cancel]");
      await until(app, NOT_ASKING);
      expect(await app.ui(`${stored("user", INCLUDE)}.then(v => v)`)).toBe(false);
      expect(await app.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
      // Escape: closes the question only, the Settings dialog stays
      await pickMore(app, "Reset All");
      await until(app, ASKING);
      await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      press(app, "Escape");
      await until(app, NOT_ASKING);
      expect(await app.ui(DIALOG)).toBe(true);
      expect(await app.ui(`${stored("user", INCLUDE)}.then(v => v)`)).toBe(false);
      // the focus is back on the ⋯ button that started the question
      expect(await app.ui("document.activeElement?.hasAttribute('data-settings-more')")).toBe(true);
      expect(await app.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
    });
    it("the action resets and offers Undo; another change takes the offer away; closing says nothing", async () => {
      app = await launchApp({ size: [1280, 800] });
      await openDialog(app);
      await changeInclude(app);
      await pickMore(app, "Reset All");
      await answer(app, "action");
      await until(app, `${stored("user", INCLUDE)}.then(v => v === null)`);
      await until(app, "!!document.querySelector('[data-settings-undo]')");
      // another setting changes: it is the newest, so the Undo offer goes
      await clickOn(app, `${row(SYSTEM)} [role=switch]`);
      await until(app, `${stored("user", SYSTEM)}.then(v => v === false)`);
      await until(app, "!document.querySelector('[data-settings-undo]')");
      await clickOn(app, "[data-settings-done]");
      await until(app, `!${DIALOG}`);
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
    const changeInclude = async (a: AppHarness) => {
      await clickOn(a, "[data-settings] .k-seclist-item[data-value=output]");
      await until(a, `!!document.querySelector('${row(INCLUDE)}')`);
      await clickOn(a, `${row(INCLUDE)} [role=switch]`);
      await until(a, `${stored("user", INCLUDE)}.then(v => v === false)`);
    };
    const confirmFocused = "!!document.activeElement?.closest('[data-confirm-host]')";
    it("Ctrl+, and a close of the window leave Settings and the question open; after Cancel, Escape closes Settings", async () => {
      app = await launchApp({ size: [1280, 800] });
      await openDialog(app);
      await changeInclude(app);
      await pickMore(app, "Reset All");
      await until(app, ASKING);
      await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
      // Ctrl+, would toggle Settings off: held; the question keeps the focus
      press(app, ",", ["control"]);
      await app.settle();
      expect(await app.ui(DIALOG)).toBe(true);
      expect(await app.ui(ASKING)).toBe(true);
      expect(await app.ui(confirmFocused)).toBe(true);
      // app-modal: a shortcut (F11, Full Screen) does nothing behind the question
      press(app, "F11");
      press(app, "k", ["control"]);
      await app.settle();
      expect(await app.ui("window.kinetic.window.isFullScreen()")).toBe(false);
      expect(await app.ui(ASKING)).toBe(true);
      expect(await app.ui(DIALOG)).toBe(true);
      // the OS asking the window to close: held, the question brought forward, nothing answered
      await app.ui("document.querySelector('[data-confirm-ok]').focus()");
      expect(await app.closeWindow()).toBe(true);
      await app.settle();
      expect(await app.ui(ASKING)).toBe(true);
      expect(await app.ui(confirmFocused)).toBe(true);
      expect(await app.ui(`${stored("user", INCLUDE)}.then(v => v)`)).toBe(false);
      // Cancel releases the hold: Settings closes again (Escape)
      await clickOn(app, "[data-confirm-cancel]");
      await until(app, NOT_ASKING);
      press(app, "Escape");
      await until(app, `!${DIALOG}`);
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
      await openDialog(app);
      await clickOn(app, "[data-settings] .k-seclist-item[data-value='test.grid']");
      await until(app, `!!document.querySelector('${row(SNAP)} [role=switch]')`);
      await clickOn(app, `${row(SNAP)} [role=switch]`);
      await until(app, snapOn());
      // only the extension's setting differs: Reset All is greyed out
      await clickOn(app, "[data-settings-more]");
      await until(app, "!!document.querySelector('[role=menu] [role=menuitem]')");
      await until(app, resetAllDisabled);
      press(app, "Escape");
      await until(app, "!document.querySelector('[role=menu]')");
      // a Kinetic setting changes too: Reset All resets it and leaves the extension's
      await clickOn(app, "[data-settings] .k-seclist-item[data-value=output]");
      await until(app, `!!document.querySelector('${row(INCLUDE)}')`);
      await clickOn(app, `${row(INCLUDE)} [role=switch]`);
      await until(app, `${stored("user", INCLUDE)}.then(v => v === false)`);
      await pickMore(app, "Reset All");
      await answer(app, "action");
      await until(app, `${stored("user", INCLUDE)}.then(v => v === null)`);
      expect(await app.ui(snapOn())).toBe(true);
      // the extension's own section reset still works
      await clickOn(app, "[data-settings] .k-seclist-item[data-value='test.grid']");
      await until(app, `!!document.querySelector('${row(SNAP)} [role=switch]')`);
      await pickMore(app, "Reset Grid");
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
        const a = app;
        await openDialog(a);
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
        await until(a, `${stored("user", UI_SCALE)}.then(v => v === null)`);
        await until(a, `${stored("user", LANG)}.then(v => v === null)`);
      } finally {
        await app?.quit();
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
        const a = app;
        await openDialog(a);
        await clickOn(a, "[data-settings] .k-seclist-item[data-value=appearance]");
        await until(a, `!!document.querySelector('${row(LANG)}')`);
        await pickMore(a, "Reset Appearance");
        await until(a, `${stored("user", UI_SCALE)}.then(v => v === null)`);
        await until(a, `${stored("user", LANG)}.then(v => v === null)`);
      } finally {
        await app?.quit();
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
        await openDialog(app);
        await pickMore(app, "Import Settings");
        await until(
          app,
          "document.querySelector('[data-settings-said=done]')?.textContent?.startsWith('Nothing to import: your settings already match the file')",
        );
        expect(await app.ui(NOT_ASKING)).toBe(true);
        expect(await app.ui("!!document.querySelector('[data-settings-undo]')")).toBe(false);
      } finally {
        await app?.quit();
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
        await openDialog(app);
        await pickMore(app, "Import Settings");
        // nothing the user set would be replaced: it imports, and no question came
        await until(
          app,
          "document.querySelector('.k-settings-said')?.dataset.settingsSaid === 'done'",
        );
        expect(await app.ui(NOT_ASKING)).toBe(true);
        expect(
          await app.ui("window.__kineticTest.settings.getValue('kinetic.appearance.uiScale')"),
        ).toBe(1.5);
      } finally {
        await app?.quit();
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
        await openDialog(app);
        await pickMore(app, "Import Settings");
        await until(app, ASKING);
        expect(await app.ui("document.querySelector('[data-confirm-host] h2')?.textContent")).toBe(
          "Import settings?",
        );
        await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
        await clickOn(app, "[data-confirm-cancel]");
        await until(app, NOT_ASKING);
        await pickMore(app, "Import Settings");
        await until(app, ASKING);
        await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
        press(app, "Escape");
        await until(app, NOT_ASKING);
        await app.settle();
        // nothing was applied: nothing said in the footer, nothing changed
        expect(
          await app.ui("document.querySelector('.k-settings-said').dataset.settingsSaid ?? null"),
        ).toBe(null);
        expect(await app.ui(DIALOG)).toBe(true);
        expect(
          await app.ui("window.__kineticTest.settings.getValue('kinetic.appearance.uiScale')"),
        ).toBe(1.25);
      } finally {
        await app?.quit();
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
      await app.ui(`window.__kineticTest.openSettings({ settingId: ${JSON.stringify(INCLUDE)} })`);
      await until(app, `!!document.querySelector('${row(INCLUDE)} [data-reset]')`);
      await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
      await clickOn(app, `${row(INCLUDE)} [data-reset]`);
      await until(app, "!!document.querySelector('[data-settings-said=reset] .k-notice-text')");
      const text = "[data-settings-said=reset] .k-notice-text";
      expect(
        await app.ui(
          `(() => { const e = document.querySelector('${text}'); return e.scrollWidth > e.clientWidth; })()`,
        ),
      ).toBe(true);
      await hover(app, text);
      await until(app, `(${tooltip})?.endsWith('so, wie sie vorher waren') === true`);
    } finally {
      await app?.quit();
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
    const APP_TAB = "Einstellungen des Programms";
    writeFileSync(
      join(locales, "xx.json"),
      JSON.stringify({
        ...xx,
        "settings.dialog.tab.app": APP_TAB,
        "settings.dialog.tab.project": "Einstellungen des Projekts",
      }),
    );
    const dir = newProfileDir();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "kinetic.appearance.language": "xx" } }),
    );
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, localesDir: locales });
      await openDialog(app);
      const seg = ".k-dialog-head [role=radio][data-value=app]";
      const isCut = `(() => { const e = document.querySelector(${JSON.stringify(seg)}); return e.scrollWidth > e.clientWidth; })()`;
      const tipped = `document.querySelector(${JSON.stringify(seg)}).parentElement.classList.contains('k-tip-anchor')`;
      expect(await app.ui(isCut)).toBe(false);
      expect(await app.ui(tipped)).toBe(false);
      // a narrow window cuts the title: measured again, its tooltip is now the whole title
      await app.resize(560, 700);
      await until(app, isCut);
      await until(app, tipped);
      await hover(app, seg);
      await until(app, `(${tooltip}) === ${JSON.stringify(APP_TAB)}`);
      expect(await app.ui(FRAME_FITS)).toBe("ok");
      // wide again: whole, and no tooltip
      await hover(app, "[data-settings-done]");
      await until(app, `(${tooltip}) === null`);
      await app.resize(1280, 800);
      await until(app, `!${isCut}`);
      await until(app, `!${tipped}`);
    } finally {
      await app?.quit();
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
    await app.ui("window.__kineticTest.openSettings({ settingId: 'test.grid.snap' })");
    await until(app, `!!document.querySelector('${row("test.grid.snap")}')`);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    const badge = `${row("test.grid.snap")} [data-badge=extension]`;
    expect(await app.ui(`!!document.querySelector('${badge}')`)).toBe(true);
    await hover(app, badge);
    await until(app, `(${tooltip}) === 'Added by the extension “test”'`);
    await shot(app, "extension");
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
      for (const size of SIZES) {
        app = await launchApp({ size, userDataDir: dir, localesDir: locales });
        await app.ui(
          `window.__kineticTest.openSettings({ settingId: ${JSON.stringify(INCLUDE)} })`,
        );
        await until(app, `!!document.querySelector('${row(INCLUDE)}')`);
        await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
        expect(await app.ui(NO_OVERFLOW)).toBe("ok");
        const label = `${row(INCLUDE)} .k-settings-label`;
        expect(
          await app.ui(
            `(() => { const e = document.querySelector('${label}'); return e.scrollWidth > e.clientWidth; })()`,
          ),
        ).toBe(true);
        // every row's label column is as wide as before: the long one is cut, not widened
        expect(
          new Set(
            (await app.ui(
              "[...document.querySelectorAll('[data-settings] .k-settings-row')].map(r => Math.round(r.children[1].getBoundingClientRect().width))",
            )) as number[],
          ).size,
        ).toBe(1);
        // the switch is named by the whole label
        expect(
          await app.ui(
            `document.getElementById(document.querySelector('${row(INCLUDE)} [role=switch]').getAttribute('aria-labelledby')).textContent`,
          ),
        ).toBe(LONG);
        await hover(app, label);
        await until(app, `(${tooltip}) === ${JSON.stringify(LONG)}`);
        expect(await app.ui(FRAME_FITS)).toBe("ok");
        await shot(app, `long-label-${size[0]}`);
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
            "test.mode.pick.a": { text: "Höchstgeschwindigkeitsmodus", slot: "label", note: "An option." },
            "test.mode.pick.b": { text: "Gleichmäßigkeitsmodus", slot: "label", note: "An option." },
            "test.mode.pick.c": { text: "Langsamkeitsmodus", slot: "label", note: "An option." },
          });
          api.registerSettingsSection({ id: "test.mode", title: "test.mode.title", tab: "app" });
          api.registerSetting({ id: "test.mode.pick", section: "test.mode", scope: "user",
            kind: { type: "enum", options: [{ value: "a", title: "test.mode.pick.a" },
              { value: "b", title: "test.mode.pick.b" }, { value: "c", title: "test.mode.pick.c" }] },
            default: "a", title: "test.mode.pick.title" });
          return 0; })()`);
        await clickOn(app, "[data-settings] .k-seclist-item[data-value='test.mode']");
        // options too long for the row's column: a select, every title whole in it
        await until(app, `!!document.querySelector('${row("test.mode.pick")} select')`);
        expect(
          await app.ui(
            `[...document.querySelectorAll('${row("test.mode.pick")} select option')].map(o => o.textContent)`,
          ),
        ).toEqual(["Höchstgeschwindigkeitsmodus", "Gleichmäßigkeitsmodus", "Langsamkeitsmodus"]);
        expect(await app.ui(NO_OVERFLOW)).toBe("ok");
        expect(await app.ui(FRAME_FITS)).toBe("ok");
        await shot(app, `long-option-${size[0]}`);
        await app.quit();
        app = undefined;
      }
    } finally {
      removeTestDir(dir);
      removeTestDir(locales);
    }
  });

  it.skipIf(process.platform === "win32")(
    "a failed save says so once, in the dialog's footer: no toast, not main's notice either",
    async () => {
      app = await launchApp({ size: [1280, 800] });
      await openDialog(app);
      await clickOn(app, "[data-settings] .k-seclist-item[data-value=output]");
      await until(app, `!!document.querySelector('${row(INCLUDE)}')`);
      // only settings.json can't be written (a folder in its place): a read-only user data
      // folder would also fail main's own writes (the window's bounds, saved 300 ms after a
      // move or resize), whose failure is main's notice: a toast this test must not see
      const file = join(app.userDataDir, "settings.json");
      const saved = existsSync(file) ? readFileSync(file) : undefined;
      rmSync(file, { force: true });
      mkdirSync(file);
      try {
        await clickOn(app, `${row(INCLUDE)} [role=switch]`);
        // the notice shown, not the whole slot: its screen reader line holds the same words
        // until it clears, a moment later (VisuallyHidden.tsx `Announce`)
        await until(
          app,
          "document.querySelector('[data-settings-said=failed] .k-notice')?.textContent === \"Couldn't save Include Output. Check that the disk has space and isn't read-only.\"",
        );
        await app.settle();
        expect(await app.ui(toastCount("Couldn't save"))).toBe(0);
        expect(await app.ui(DONE_CLEAR)).toBe("ok");
        await shot(app, "footer-failed");
        // the switch shows the value in use again
        await until(
          app,
          `document.querySelector('${row(INCLUDE)} [role=switch]').getAttribute('aria-checked') === 'true'`,
        );
      } finally {
        removeTestDir(file);
        if (saved) writeFileSync(file, saved);
      }
    },
  );
});

/** Where the dialog's frame is while searching (rounded px): the dialog, the ⋯ line, the search
    field and its X's place, the ⋯ button, the section list and each item (title and badge slot),
    the pane and the footer. */
const SEARCH_FRAME = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(","); };
  const d = document.querySelector('[data-settings]');
  const out = {
    dialog: r(d.closest('dialog')),
    bar: r(d.querySelector('.k-settings-bar')),
    search: r(d.querySelector('[data-settings-search] input')),
    clear: r(d.querySelector('[data-settings-search] .k-searchfield-clear')),
    more: r(d.querySelector('[data-settings-more]')),
    nav: r(d.querySelector('.k-settings-nav')),
    pane: r(d.querySelector('.k-settings-pane')),
    done: r(d.closest('dialog').querySelector('[data-settings-done]')),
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

async function typeEach(a: AppHarness, text: string, each?: () => Promise<void>) {
  for (const ch of text) {
    typeText(a, ch);
    if (each) await each();
  }
}

describe("settings search (plan Task 17)", () => {
  it.each(SIZES)(
    "at %i×%i: Ctrl+F, results by section with counts, @changed, no match; nothing moves",
    async (w, h) => {
      app = await launchApp({ size: [w, h], folder: EXAMPLE_PROJECT });
      const a = app;
      await openDialog(a);
      // a change first, for @changed
      await clickOn(a, "[data-settings] .k-seclist-item[data-value=output]");
      await until(a, `!!document.querySelector('${row(INCLUDE)}')`);
      await clickOn(a, `${row(INCLUDE)} [role=switch]`);
      await until(a, `!!document.querySelector('${row(INCLUDE)} [data-reset]')`);
      const frame = await a.ui(SEARCH_FRAME);
      press(a, "F", ["control"]);
      await until(a, `document.activeElement === document.querySelector('${SEARCH_INPUT}')`);
      // each keystroke: the dialog, the field, the ⋯ button and the section list stay put
      const same = async () => {
        await a.settle();
        expect(await a.ui(SEARCH_FRAME)).toEqual(frame);
      };
      await typeEach(a, "size", same);
      await until(a, `document.querySelector('${SEARCH_INPUT}').value === 'size'`);
      expect(await a.ui(GROUPS)).toEqual(["appearance", "output"]);
      expect(await a.ui(FOUND_ROWS)).toEqual([UI_SCALE, "kinetic.output.runSizeMb"]);
      expect(await a.ui(SECTION_COUNTS)).toEqual({
        appearance: "1",
        editing: "",
        preview: "",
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
      // Escape in the field empties it; the dialog stays, the section shows again
      press(a, "Escape");
      await until(a, `document.querySelector('${SEARCH_INPUT}').value === ''`);
      await until(a, "!document.querySelector('[data-settings][data-searching]')");
      expect(await a.ui(DIALOG)).toBe(true);
      expect(await a.ui(SEARCH_FRAME)).toEqual(frame);
      // @changed: only the changed setting
      await typeEach(a, "@changed", same);
      await until(a, `JSON.stringify(${FOUND_ROWS}) === '["${INCLUDE}"]'`);
      expect(await a.ui(SECTION_COUNTS)).toEqual({
        appearance: "",
        editing: "",
        preview: "",
        output: "1",
      });
      await shot(a, `changed-${w}`, "t17");
      // no match: one line in the pane
      press(a, "A", ["control"]);
      await typeEach(a, "zzz", same);
      await until(a, "!!document.querySelector('[data-settings] .k-settings-pane .k-empty')");
      expect(await a.ui("document.querySelector('.k-settings-pane .k-empty').textContent")).toBe(
        "No matching settings",
      );
      expect(await a.ui(SECTION_COUNTS)).toEqual({
        appearance: "",
        editing: "",
        preview: "",
        output: "",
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
      await clickOn(a, ".k-dialog-head [role=radio][data-value=project]");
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
      // an empty field: Escape closes the dialog
      press(a, "Escape");
      await until(a, `document.querySelector('${SEARCH_INPUT}').value === ''`);
      press(a, "Escape");
      await until(a, `!${DIALOG}`);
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
    press(app, "A", ["control"]);
    await typeEach(app, "Interface Size");
    await until(
      app,
      "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')?.textContent === 'Interface Size'",
    );
    press(app, "Enter");
    await until(app, DIALOG);
    await until(
      app,
      `document.activeElement === document.querySelector('${row(UI_SCALE)} input[type=range]') || document.activeElement === document.querySelector('${row(UI_SCALE)} input')`,
    );
  });

  it("at a 560 px wide window a row's choice that would be cut is a select, and the search line fits", async () => {
    app = await launchApp({ size: [560, 700] });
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
    await app.ui("window.__kineticTest.openSettings({ settingId: 'test.pace.pick' })");
    await until(app, `!!document.querySelector('${row("test.pace.pick")} select')`);
    await app.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
    // measured, nothing sticks out
    await app.settle();
    expect(await app.ui(NO_OVERFLOW)).toBe("ok");
    expect(await app.ui(FRAME_FITS)).toBe("ok");
    expect(
      await app.ui(`(() => {
        const bar = document.querySelector('.k-settings-bar');
        return bar.scrollWidth > bar.clientWidth ? 'bar overflows' : 'ok';
      })()`),
    ).toBe("ok");
    // a choice whose segments would be cut is a select there, the row no taller
    const pick = row("test.pace.pick");
    expect(await app.ui(`!!document.querySelector('${pick} select')`)).toBe(true);
    expect(await app.ui(`!!document.querySelector('${pick} [role=radiogroup]')`)).toBe(false);
    const height = `Math.round(document.querySelector('${pick}').getBoundingClientRect().height)`;
    const narrowHeight = await app.ui(height);
    await shot(app, "narrow-560", "t17");
    // wider: the segments again, the row as tall; the keyboard moves with the control
    await app.ui(`document.querySelector('${pick} select').focus()`);
    await app.resize(1280, 800);
    await app.settle();
    await until(app, `!!document.querySelector('${pick} [role=radiogroup]')`);
    expect(await app.ui(`!!document.querySelector('${pick} select')`)).toBe(false);
    expect(await app.ui(height)).toBe(narrowHeight);
    await until(app, `!!document.activeElement?.closest('${pick} [role=radiogroup]')`);
    await app.resize(560, 700);
    await until(app, `document.activeElement === document.querySelector('${pick} select')`);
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
      await app?.quit();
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
      await app?.quit();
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
      await app?.quit();
      app = undefined;
      removeTestDir(dir);
      removeTestDir(out);
    }
  });

  it("from the Settings dialog's ⋯ menu: it stays open, each result and Undo in its footer, no toast", async () => {
    const dir = newProfileDir();
    const out = mkdtempSync(join(tmpdir(), "kinetic-export-"));
    const file = join(out, "kinetic-settings.json");
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { [UI]: 1.25 } }),
    );
    const said = (kind: string, words: string) =>
      `document.querySelector('[data-settings-said=${kind}]')?.textContent?.startsWith(${JSON.stringify(words)})`;
    /** Picks the ⋯ menu's item that starts with `words`. */
    const pick = async (a: AppHarness, words: string) => {
      await clickOn(a, "[data-settings-more]");
      await until(a, "!!document.querySelector('[role=menu] [role=menuitem]')");
      await a.ui(`(() => {
        const item = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(
          (e) => e.textContent.startsWith(${JSON.stringify(words)}),
        );
        item?.setAttribute('data-test-pick', '');
        return 0;
      })()`);
      await clickOn(a, "[data-test-pick]");
    };
    try {
      app = await launchApp({ size: [1280, 800], userDataDir: dir, settingsFile: file });
      await openDialog(app);
      await pick(app, "Export Settings");
      await until(app, said("done", "Settings exported"));
      await app.whenSettled(); // the notice can come before the file is flushed
      expect(JSON.parse(readFileSync(file, "utf8")).values).toEqual({ [UI]: 1.25 });
      // the same message again is said again: the live region is emptied, then filled
      await app.ui(`(() => {
        const region = document.querySelector('.k-settings-said [role=status]');
        window.__said = [];
        new MutationObserver(() => window.__said.push(region.textContent)).observe(region, {
          childList: true, characterData: true, subtree: true,
        });
        return 0;
      })()`);
      await pick(app, "Export Settings");
      await until(
        app,
        `(() => { const s = window.__said ?? []; const i = s.indexOf(""); return i >= 0 && s.slice(i + 1).includes("Settings exported"); })()`,
      );
      // import over a reset Interface Size: the dialog stays, the result and its Undo in the footer
      await app.ui(`window.kinetic.settings.reset("user", "${UI}").then(() => 0)`);
      await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1`);
      // every setting is at its default here, so nothing could be lost: no question
      await pick(app, "Import Settings");
      await until(app, said("done", "Settings imported"));
      await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1.25`);
      expect(await app.ui(DIALOG)).toBe(true);
      expect(await app.ui("!!document.querySelector('[data-settings-undo]')")).toBe(true);
      expect(await app.ui(DONE_CLEAR)).toBe("ok");
      await app.settle();
      expect(await app.ui(toastCount("Settings"))).toBe(0);
      await shot(app, "import-footer");
      // its Undo: the import is undone, said in the footer, the focus on Done
      await clickOn(app, "[data-settings-undo]");
      await until(app, said("done", "Import undone"));
      await until(app, `window.__kineticTest.settings.getValue("${UI}") === 1`);
      await until(app, "document.activeElement === document.querySelector('[data-settings-done]')");
      expect(await app.ui(toastCount("Import"))).toBe(0);
    } finally {
      await app?.quit();
      app = undefined;
      removeTestDir(dir);
      removeTestDir(out);
    }
  });
});

describe("the cue on a setting", () => {
  it("Settings opened by hand (Ctrl+,) has no cue: no ring is drawn over any control", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.reducedMotion(false);
    await openDialog(app);
    await app.whenSettled();
    expect(await app.ui("document.querySelectorAll('[data-cue-ring]').length")).toBe(0);
    expect(
      await app.ui("document.activeElement === document.querySelector('[data-settings-done]')"),
    ).toBe(true);
  });

  it("a setting low in a scrolled section: the ring sits over the control's own focus box (within 1 px)", async () => {
    // a short window, so the Output section has to scroll to bring its last setting into view
    app = await launchApp({ size: [1100, 330] });
    await app.reducedMotion(false);
    const id = "kinetic.output.reportIncludeSystem";
    press(app, "K", ["control"]);
    await until(app, "!!document.querySelector('[data-palette] input')");
    typeText(app, "include system info");
    await until(
      app,
      "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')?.textContent?.length > 0",
    );
    press(app, "Enter");
    await until(app, DIALOG);
    const control = `document.querySelector('[data-settings] [data-setting="${id}"] input, [data-settings] [data-setting="${id}"] button')`;
    await until(app, `document.activeElement === ${control}`);
    const read = `new Promise((resolve) => { const poll = () => { if (document.querySelector('[data-cue-ring]')) resolve(measure()); else requestAnimationFrame(poll); };
      const measure = () => {
      const ring = document.querySelector('[data-cue-ring]');
      const pane = document.querySelector('.k-settings-pane');
      if (!ring) return null;
      const a = ring.getBoundingClientRect();
      const b = document.activeElement.getBoundingClientRect();
      return { scrolled: pane.scrollTop, room: pane.scrollHeight + '/' + pane.clientHeight, dx: a.left - b.left, dy: a.top - b.top, dw: a.width - b.width, dh: a.height - b.height };
      }; poll(); })`;
    const got = (await app.ui(read)) as {
      scrolled: number;
      room: string;
      dx: number;
      dy: number;
      dw: number;
      dh: number;
    } | null;
    expect(got, "the ring is drawn").not.toBeNull();
    expect(got?.scrolled, `the pane scrolled (${got?.room})`).toBeGreaterThan(0);
    for (const d of [got?.dx, got?.dy, got?.dw, got?.dh])
      expect(Math.abs(d ?? 99)).toBeLessThanOrEqual(1);
  });
});

describe("a question inside an action (Task 21 review)", () => {
  const KEPT = "kinetic.project.snapshotsKept";
  /** The open questions' titles, bottom first (each host holds one). */
  const TITLES = `[...document.querySelectorAll('[data-confirm-host] dialog[open] h2')].map(e => e.textContent)`;
  /** Answers the top question with its action button. */
  async function actOnTop(a: AppHarness) {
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
      await openDialog(app);
      await clickOn(app, ".k-dialog-head [role=radio][data-value=project]");
      await until(app, "document.querySelector('[data-settings]')?.dataset.tab === 'project'");
      await pickMore(app, "Reset All");
      await until(app, `${TITLES}.length === 1`);
      await actOnTop(app);
      // the reset asks Snapshots Kept's guard: shown over the busy Reset All, not queued behind it
      await until(app, `${TITLES}.length === 2`);
      expect(await app.ui(TITLES)).toEqual(["Reset all settings?", "Delete old snapshots?"]);
      await actOnTop(app);
      await until(app, NOT_ASKING);
      await until(app, `${k}.getValue("${KEPT}") === 30`);
      // Settings is still open and usable: Done closes it
      expect(await app.ui(DIALOG)).toBe(true);
      await clickOn(app, "[data-settings-done]");
      await until(app, `!${DIALOG}`);
    } finally {
      await app?.quit();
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
      await openDialog(app);
      await clickOn(app, ".k-dialog-head [role=radio][data-value=project]");
      await until(app, "document.querySelector('[data-settings]')?.dataset.tab === 'project'");
      await clickOn(app, "[data-settings] .k-seclist-item[data-value=snapshots]");
      await until(app, `!!document.querySelector('${row(KEPT)} input[inputmode=decimal]')`);
      // the field: eight steps down, below the snapshots there, ask nothing
      await clickOn(app, `${row(KEPT)} input[inputmode=decimal]`);
      for (let i = 0; i < 8; i++) press(app, "Down");
      await until(
        app,
        `document.querySelector('${row(KEPT)} input[inputmode=decimal]')?.value === '32'`,
      );
      await app.settle();
      expect(await app.ui(TITLES)).toEqual([]);
      expect(await app.ui(`${k}.getValue("${KEPT}")`)).toBe(40);
      // Enter ends the edit: one question, counted with the next snapshot
      press(app, "Enter");
      await until(app, `${TITLES}.length === 1`);
      expect(
        await app.ui("document.querySelector('[data-confirm-host] dialog[open]')?.textContent"),
      ).toContain(`The ${count + 1 - 32} oldest snapshots`);
      await answer(app, "cancel");
      await until(app, `${k}.getValue("${KEPT}") === 40`);
      // the slider: arrow presses move it and ask nothing; leaving it asks once
      await clickOn(app, `${row(KEPT)} input[inputmode=decimal]`);
      press(app, "Tab", ["shift"]);
      await until(app, "document.activeElement?.type === 'range'");
      // the declined edit put the field back: leaving it asked nothing
      expect(
        await app.ui(`document.querySelector('${row(KEPT)} input[inputmode=decimal]')?.value`),
      ).toBe("40");
      for (let i = 0; i < 8; i++) press(app, "Down");
      await until(app, `document.querySelector('${row(KEPT)} input[type=range]')?.value === '32'`);
      await app.settle();
      expect(await app.ui(TITLES)).toEqual([]);
      press(app, "Tab");
      await until(app, `${TITLES}.length === 1`);
      await answer(app, "cancel");
      await until(app, NOT_ASKING);
      expect(await app.ui(TITLES)).toEqual([]);
    } finally {
      await app?.quit();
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
 * The row grid of a section, by class (the owner, 2026-12-06): no label is cut while there is
 * room (the label column is as wide as the longest label needs, and gives up room only when the
 * values truly need it), every row's value
 * starts at one left edge, and the last used column (the resets, else the badges) ends at the
 * pane's edge, but for the focus ring's 4 px before the scrollbar gutter. "ok" or what is wrong.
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
    const used = [...r.querySelectorAll('.k-settings-states .k-badge-group, .k-settings-reset')]
      .filter((e) => e.getClientRects().length > 0)
      .map((e) => e.getBoundingClientRect().right);
    const right = Math.max(...used);
    if (Math.abs(right - edge) >= 1) return 'last column ends at ' + right + ', the edge is ' + edge;
  }
  return 'ok';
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

describe("the settings row grid", () => {
  it.for([1, 2])(
    "at Interface Size %dx in 1280×800 no App or Project label or section name is cut, values share a left edge, the last column is at the edge, and the section list keeps its width",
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
      await openDialog(app);
      const navWidth = await app.ui(NAV_WIDTH);
      for (const tab of ["app", "project"]) {
        await clickOn(app, `.k-dialog-head [role=radio][data-value=${tab}]`);
        await until(app, `document.querySelector('[data-settings]')?.dataset.tab === '${tab}'`);
        await app.settle();
        expect([tab, await app.ui(NAV_WHOLE)]).toEqual([tab, "ok"]);
        // the list is as wide on both tabs: switching moves nothing
        expect([tab, await app.ui(NAV_WIDTH)]).toEqual([tab, navWidth]);
        const sections = (await app.ui(
          "[...document.querySelectorAll('[data-settings] .k-seclist-item')].map(e => e.dataset.value)",
        )) as string[];
        expect(sections.length).toBeGreaterThan(1);
        for (const id of sections) {
          await clickOn(app, `[data-settings] .k-seclist-item[data-value=${id}]`);
          await until(
            app,
            `document.querySelector('[data-settings] .k-settings-pane')?.dataset.section === '${id}'`,
          );
          await app.settle();
          expect([id, await app.ui(NAV_WIDTH)]).toEqual([id, navWidth]);
          if (
            await app.ui(
              "!!document.querySelector('[data-settings] .k-settings-pane .k-settings-row')",
            )
          ) {
            expect([id, await app.ui(ROW_GRID)]).toEqual([id, "ok"]);
            expect([id, await app.ui(VISIBLE_STARTS)]).toEqual([id, "ok"]);
            expect([id, await app.ui(NO_OVERFLOW)]).toEqual([id, "ok"]);
          }
          await shot(app, `grid-${zoom}x-${id}`, "r3");
        }
      }
    },
  );
});

/**
 * The dock in the real window: presets, persistence, the Window and Layout menus, maximise,
 * the tab menu, the Compact suggestion and the dividers. Set KINETIC_LOOK_SHOTS=<folder> to save
 * screenshots of the Edit preset and of the open tab menu.
 *
 * The tests are defined here and run by two files, one window size each (app-layout-small and
 * app-layout-large), so the CI shards can put them in different places: as one file, this suite
 * took 1733 s of a 1779 s shard (issue #179).
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  needsFullSize,
  newProfileDir,
  press,
  RECORD_STRIP,
  STRIP_FRAMES,
  STRIP_NOW,
  shiftedFrames,
  typeText,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { layoutSettled } from "./layout-settled.js";
import { chooseMenuItem, closeMenu, openMenu } from "./menu-bar.js";

const apps: AppHarness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup");
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const until = (a: AppHarness, js: string) => a.waitFor(js);
function dblclick(a: AppHarness, x: number, y: number) {
  for (const clickCount of [1, 2]) {
    // raw-click: a double click at a measured point of a divider, not at an element's centre
    a.input({ type: "mouseDown", x, y, button: "left", clickCount });
    a.input({ type: "mouseUp", x, y, button: "left", clickCount });
  }
}
const shots = process.env.KINETIC_LOOK_SHOTS;
/**
 * Every toast the page has raised: a notice shown at launch can time out (TOAST_MS) before the
 * launch's first-frame wait is over, so launch notices are read here, not on the screen.
 */
const RAISED = "window.__kineticTest.toasts()";
async function shot(a: AppHarness, name: string) {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, name), await a.capture());
}
const tmpUserData = () => {
  const d = newProfileDir();
  dirs.push(d);
  return d;
};

type Rect = { x: number; y: number; w: number; h: number };
const L = "window.__kineticLayout";
const READY = `!!${L} && document.querySelectorAll('[data-dock] .k-tab').length > 0`;
/** The rect of the group holding panel `id` (null when it is not shown). */
const groupRect = (id: string) =>
  `(() => { const t = document.querySelector('[data-dock] .k-tab[data-panel="${id}"]');
     const g = t && t.closest('.dv-groupview'); if (!g) return null;
     const r = g.getBoundingClientRect(); if (!r.width) return null;
     return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
const tabSelector = (id: string) => `[data-dock] .k-tab[data-panel="${id}"]`;
const OPEN = `${L}.openPanels().slice().sort()`;
/** The id of the group holding panel `id`, from the serialized layout. */
const GROUP_OF = (id: string) =>
  `(() => { const find = (n) => n.type === "leaf" ? (n.data.views.includes("${id}") ? n.data.id : null)
     : n.data.map(find).find(Boolean); return find(${L}.serialize().grid.root); })()`;
const off = (a: Rect, b: Rect) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h));
/** Panel `id`'s group rect once the slide is over (`whenSettled`: no slide waiting or running,
    no animation). */
async function settledRect(a: AppHarness, id: string): Promise<Rect> {
  await a.whenSettled();
  const r = await layoutSettled(a, `[data-dock] .dv-groupview:has(.k-tab[data-panel="${id}"])`);
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

const barLabels = async (a: AppHarness, title: string) =>
  (await openMenu(a, title)).map((i) => i.label);
async function menuLabels(a: AppHarness): Promise<string[]> {
  return (await a.ui(
    // the label, not the check an on/off item (Window's Full Screen) draws
    "[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map(b => b.querySelector('.k-menu-label').textContent)",
  )) as string[];
}
async function clickMenuItem(a: AppHarness, label: string) {
  const ok = await a.ui(
    `(() => { const b = [...document.querySelectorAll('[role=menu] [role^=menuitem]')]
       .find(b => b.querySelector('.k-menu-label').textContent === ${JSON.stringify(label)});
       if (!b || b.getAttribute('aria-disabled') === 'true') return false; b.click(); return true; })()`,
  );
  expect(ok, `menu item "${label}"`).toBe(true);
}
async function rightClickTab(a: AppHarness, id: string) {
  await clickOn(a, tabSelector(id), { button: "right" });
  await until(a, "!!document.querySelector('[role=menu]')");
}
const presets = (a: AppHarness) =>
  a.ui(
    `window.kinetic.settings.all().then(s => s.user["kinetic.layout.presets"] ?? [])`,
  ) as Promise<unknown[]>;
/** Moves the keyboard to a menu item: arrows down to it. */
async function focusByKeys(a: AppHarness, label: string) {
  const at = "document.activeElement?.closest('[role=menuitem]')?.firstChild?.textContent";
  for (let i = 0; i < 24 && (await a.ui(at)) !== label; i++) {
    const was = await a.ui(at);
    press(a, "Down");
    await until(a, `${at} !== ${JSON.stringify(was)}`);
  }
  expect(await a.ui(at), `menu item "${label}"`).toBe(label);
}
/** Picks a menu item with the keyboard: arrows down to it, then Enter. */
async function chooseByKeys(a: AppHarness, label: string) {
  await focusByKeys(a, label);
  // a button acts on Enter's keypress, which press sends
  press(a, "Enter");
}
/** Clicks a menu item with the mouse, at its centre. */
async function clickMenuItemWithMouse(a: AppHarness, label: string) {
  await clickOn(a, {
    js: `[...document.querySelectorAll('[role=menu] [role=menuitem]')]
    .find(b => b.firstChild.textContent === ${JSON.stringify(label)})`,
  });
}
const PLAYING = "window.__kineticPreview.store.getState().playback.playing";
/** The drop with these words in the planner's list for panel `pid` (the menus' words). */
const DROP = (pid: string, label: string) =>
  `${L}.targets(${JSON.stringify(pid)}).find((t) => t.label === ${JSON.stringify(label)}).drop`;
/** Panel `pid` as the last tab of group `group`. */
const LAST_TAB = (pid: string, group: string) =>
  `${L}.targets(${JSON.stringify(pid)}).filter((t) => t.drop.k === "tab" && t.drop.group === ${JSON.stringify(group)}).at(-1).drop`;
/** The slot the overlay drew (its planned box, `data-rect`), or null. */
const SLOT = `(() => { const e = document.querySelector('.k-drag-overlay .k-drag-slot');
  if (!e) return null; const [x, y, w, h] = e.dataset.rect.split(',').map(Number); return { x, y, w, h }; })()`;
/** The drop's result sentence, in the overlay's polite live region. */
const SAID = `document.querySelector('.k-drag-layer [role=status]')?.textContent ?? ''`;

export const defineLayoutTests = (sizes: readonly (readonly [number, number])[]): void => {
  describe.each(sizes)("layout at %ix%i", (width, height) => {
    const start = async (userDataDir?: string) => {
      const a = await launchApp({
        folder: EXAMPLE_PROJECT,
        size: [width, height],
        ...(userDataDir ? { userDataDir } : {}),
      });
      apps.push(a);
      await until(a, READY);
      return a;
    };
    const relaunch = async (a: AppHarness) => {
      const dir = a.userDataDir;
      apps.splice(apps.indexOf(a), 1);
      await a.quit();
      return start(dir);
    };

    it("Edit preset at large size shows Live Checks with Assets behind it, Preview, Inspector, Timeline", async () => {
      const a = await start();
      // panel contents render a moment after their tabs
      await until(a, "!!document.querySelector('[data-panel-body=timeline]')");
      expect(await a.ui(OPEN)).toEqual(["assets", "checks", "inspector", "preview", "timeline"]);
      const [pr, pv, ins, tl] = (await Promise.all(
        ["checks", "preview", "inspector", "timeline"].map((id) => a.ui(groupRect(id))),
      )) as Rect[];
      if (!pr || !pv || !ins || !tl) throw new Error("a panel is not shown");
      expect(pr.x + pr.w).toBeLessThanOrEqual(pv.x + 1);
      expect(pv.x + pv.w).toBeLessThanOrEqual(ins.x + 1);
      expect(pv.w).toBeGreaterThan(pr.w);
      expect(tl.y).toBeGreaterThanOrEqual(pv.y + pv.h - 1);
      expect(tl.w).toBeGreaterThan(pr.w + pv.w + ins.w - 4); // full width
      // every panel of the preset is the real one: no placeholder is left
      expect(await a.ui("document.querySelectorAll('[data-placeholder]').length")).toBe(0);
      await shot(a, `task-7-edit-${width}x${height}.png`);
    });

    it("layout saved and restored across relaunch", async () => {
      const a = await start(tmpUserData());
      await a.ui(`${L}.closePanel("inspector")`);
      await until(
        a,
        `window.kinetic.state.get().then(s => !!s.layout && !s.layout.panels.inspector)`,
      );
      const b = await relaunch(a);
      expect(await b.ui(OPEN)).toEqual(["assets", "checks", "preview", "timeline"]);
    });

    it.each([
      ["a quit", (a: AppHarness) => a.quit()],
      ["closing the window", (a: AppHarness) => a.closeToQuit()],
    ])(
      "a layout change made just before %s is kept (the ending saves the page's autosave)",
      async (_by, end) => {
        const a = await start(tmpUserData());
        await a.whenSettled();
        // the autosave is held, so only the ending (endRun asks the page) can write this change
        await a.ui(`(${L}.holdAutosave(true), ${L}.closePanel("inspector"))`);
        const dir = a.userDataDir;
        apps.splice(apps.indexOf(a), 1);
        await end(a);
        const b = await start(dir);
        expect(await b.ui(OPEN)).toEqual(["assets", "checks", "preview", "timeline"]);
      },
    );

    it("corrupt saved layout → Edit preset + notice", async () => {
      const dir = tmpUserData();
      writeFileSync(
        join(dir, "settings.json"),
        JSON.stringify({ version: 1, layout: { grid: { root: { type: "branch", data: [] } } } }),
      );
      const a = await start(dir);
      expect(await a.ui(OPEN)).toEqual(["assets", "checks", "inspector", "preview", "timeline"]);
      await until(a, `${RAISED}.some((t) => t.includes("Couldn't read the saved layout"))`);
    });

    it("an old saved layout with a problems panel restores it as checks", async () => {
      const dir = tmpUserData();
      const leaf = (id: string, views: string[], size: number) => ({
        type: "leaf",
        data: { views, activeView: views[0], id },
        size,
      });
      const panel = (id: string, title: string) => ({ id, contentComponent: id, title });
      const old = {
        grid: {
          root: {
            type: "branch",
            size: 800,
            data: [
              {
                type: "branch",
                size: 500,
                data: [
                  leaf("2", ["problems"], 300),
                  leaf("1", ["preview"], 700),
                  leaf("3", ["inspector"], 280),
                ],
              },
              leaf("4", ["timeline"], 300),
            ],
          },
          width: 1280,
          height: 800,
          orientation: "VERTICAL",
        },
        panels: {
          problems: panel("problems", "Problems"),
          preview: panel("preview", "Preview"),
          inspector: panel("inspector", "Inspector"),
          timeline: panel("timeline", "Timeline"),
        },
        activeGroup: "1",
      };
      writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, layout: old }));
      const a = await start(dir);
      expect(await a.ui(OPEN)).toEqual(["checks", "inspector", "preview", "timeline"].sort());
      expect(
        await a.ui(
          `document.querySelector('[data-dock] .k-tab[data-panel="checks"]')?.textContent`,
        ),
      ).toContain("Live Checks");
      // The saved layout was kept, not replaced by the Edit preset plus a notice.
      expect(
        await a.ui(`${RAISED}.some((t) => t.includes("Couldn't read the saved layout"))`),
      ).toBe(false);
    });

    it("an unreadable settings file is reset with a notice, shown once", async () => {
      const dir = tmpUserData();
      writeFileSync(join(dir, "settings.json"), "{ not json");
      const a = await start(dir);
      const NOTICE = `${RAISED}.filter((t) => t.includes("settings.json was damaged; reset to defaults"))`;
      await until(a, `${NOTICE}.length >= 1`);
      expect(await a.ui(`${NOTICE}.length`)).toBe(1);
      expect(await a.ui("window.kinetic.settings.notice()")).toBeNull();
    });

    // chmod 0o000 makes nothing unreadable on Windows (nor for root)
    it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
      "a settings file the app may not read → the app starts with defaults and says so",
      async () => {
        const dir = tmpUserData();
        const file = join(dir, "settings.json");
        writeFileSync(file, JSON.stringify({ version: 1, uiScale: 1.5 }));
        chmodSync(file, 0o000);
        try {
          const a = await start(dir);
          await until(a, `${RAISED}.some((t) => t.includes("Couldn't read your settings"))`);
          expect(
            await a.ui(
              `window.kinetic.settings.all().then(s => s.user["kinetic.appearance.uiScale"])`,
            ),
          ).toBeUndefined();
        } finally {
          chmodSync(file, 0o644);
        }
      },
    );

    it("Window menu reopens a closed panel", async () => {
      const a = await start();
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="checks"] .k-tab-close button').click()`,
      );
      await until(a, `!${L}.openPanels().includes("checks")`);
      expect(await barLabels(a, "Window")).toEqual(
        expect.arrayContaining([
          "Show Preview",
          "Show Live Checks",
          "Show Inspector",
          "Show Timeline",
        ]),
      );
      await chooseMenuItem(a, "Window", "Show Live Checks");
      await until(a, `${L}.openPanels().includes("checks")`);
      expect(await a.ui(groupRect("checks"))).not.toBeNull();
    });

    it("a real click on a tab's close button closes its panel; a double-click on it does not maximise", async () => {
      const a = await start();
      const closeBtn = (id: string) =>
        `document.querySelector('[data-dock] .k-tab[data-panel="${id}"] .k-tab-close button')`;
      // a double-click on the button is the button's own: the group is not maximised
      await a.ui(
        `${closeBtn("preview")}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0 })), 0`,
      );
      await a.settle();
      expect(await a.ui(`${L}.isMaximized("preview")`)).toBe(false);
      expect(await a.ui(`${L}.openPanels().includes("preview")`)).toBe(true);
      await clickOn(a, { js: closeBtn("checks") });
      await until(a, `!${L}.openPanels().includes("checks")`);
    });

    it("Shift+F10 on a keyboard-focused tab opens its tab menu", async () => {
      const a = await start();
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="checks"]').closest('.dv-tab').focus()`,
      );
      press(a, "F10", ["shift"]);
      await until(a, "!!document.querySelector('[role=menu]')");
      expect(await menuLabels(a)).toContain("Close");
      // the menu's Close names the key that closes a focused tab
      expect(
        await a.ui(`[...document.querySelectorAll('[role=menu] [role=menuitem]')]
        .find(b => b.firstChild.textContent === 'Close')?.querySelector('.k-kbd')?.textContent`),
      ).toBe("Delete");
    });

    it("Delete on a focused tab closes it; focus goes to the tab its group now shows", async () => {
      const a = await start();
      // Compact stacks Live Checks, Assets and Inspector in one group
      expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
      await a.ui(`${L}.closePanel("assets")`);
      await a.settle();
      const stack = (await a.ui(
        `[...document.querySelector('.k-tab[data-panel="checks"]').closest('.dv-groupview').querySelectorAll('.k-tab')].map(t => t.dataset.panel)`,
      )) as string[];
      expect(stack.slice().sort()).toEqual(["checks", "inspector"]);
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="checks"]').closest('.dv-tab').focus()`,
      );
      press(a, "Delete");
      await until(a, `!${L}.openPanels().includes("checks")`);
      await until(a, "!!document.activeElement?.closest('.dv-tab')");
      expect(
        await a.ui(`(() => { const t = document.activeElement.closest('.dv-tab');
        return [t.querySelector('.k-tab').dataset.panel, t.classList.contains('dv-active-tab'), t === document.activeElement]; })()`),
      ).toEqual(["inspector", true, true]);
    });

    it("holding Delete on a focused tab closes that one tab, not the dock", async () => {
      const a = await start();
      expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
      await a.settle();
      const before = (await a.ui(OPEN)) as string[];
      // record what the page sees, to check that Electron's auto-repeat arrives as e.repeat
      await a.ui(
        "window.__repeats = []; window.addEventListener('keydown', (e) => { if (e.key === 'Delete') window.__repeats.push(e.repeat); }, true); 0",
      );
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="timeline"]').closest('.dv-tab').focus()`,
      );
      // raw-key: a held key, its auto-repeats, then its keyup
      a.input({ type: "keyDown", keyCode: "Delete" });
      for (let i = 0; i < 4; i++)
        a.input({ type: "keyDown", keyCode: "Delete", modifiers: ["isautorepeat"] });
      a.input({ type: "keyUp", keyCode: "Delete" });
      await until(a, "window.__repeats.length === 5");
      await a.settle();
      expect(await a.ui("window.__repeats")).toEqual([false, true, true, true, true]);
      expect(await a.ui(OPEN)).toEqual(before.filter((p) => p !== "timeline"));
    });

    it("a touch tap on a hidden tab's close spot shows the tab and closes nothing", async () => {
      const a = await start();
      expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
      await a.settle();
      const hidden = (await a.ui(
        "document.querySelector('[data-dock] .dv-tab:not(.dv-active-tab) .k-tab')?.dataset.panel",
      )) as string;
      expect(hidden).toBeTruthy();
      const TAB = `document.querySelector('[data-dock] .k-tab[data-panel="${hidden}"]').closest('.dv-tab')`;
      // the tap's press: Dockview shows the tab on pointerdown, which reveals the close button
      await a.ui(`(() => { const b = ${TAB}.querySelector('.k-tab-close button').getBoundingClientRect();
      window.__spot = [b.left + b.width / 2, b.top + b.height / 2];
      const at = document.elementFromPoint(...window.__spot);
      at.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true,
        pointerType: 'touch', isPrimary: true, pointerId: 7, button: 0, buttons: 1,
        clientX: window.__spot[0], clientY: window.__spot[1] }));
      return 0; })()`);
      await until(
        a,
        `${TAB}.classList.contains('dv-active-tab') && getComputedStyle(${TAB}.querySelector('.k-tab-close')).visibility === 'visible'`,
      );
      // the tap's release and click are aimed afterwards, at whatever is now under the finger
      await a.ui(`(() => { const at = document.elementFromPoint(...window.__spot);
      const o = { bubbles: true, cancelable: true, composed: true, clientX: window.__spot[0], clientY: window.__spot[1] };
      at.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'touch', isPrimary: true, pointerId: 7, button: 0 }));
      at.dispatchEvent(new MouseEvent('click', { ...o, button: 0, detail: 1 }));
      return 0; })()`);
      await a.settle();
      expect(await a.ui(`${L}.openPanels().includes(${JSON.stringify(hidden)})`)).toBe(true);
    });

    it("a press on a close button released elsewhere leaves nothing armed for a later tap", async () => {
      const a = await start();
      expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
      await a.settle();
      // the shown tab of the stacked group, and the hidden one beside it
      const [shown, other] = (await a.ui(`(() => {
      const g = document.querySelector('[data-dock] .dv-tab:not(.dv-active-tab) .k-tab').closest('.dv-groupview');
      return [g.querySelector('.dv-tab.dv-active-tab .k-tab').dataset.panel,
        g.querySelector('.dv-tab:not(.dv-active-tab) .k-tab').dataset.panel]; })()`)) as string[];
      const tabOf = (id: string) =>
        `document.querySelector('[data-dock] .k-tab[data-panel="${id}"]').closest('.dv-tab')`;
      const centre = async (js: string) =>
        (await a.ui(`(() => { const r = ${js}.getBoundingClientRect();
        return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as [
          number,
          number,
        ];
      // a real mouse press on the shown tab's close button, dragged off it and released elsewhere
      const [cx, cy] = await centre(
        `${tabOf(shown as string)}.querySelector('.k-tab-close button')`,
      );
      a.input({ type: "mouseMove", x: cx, y: cy });
      // raw-click: a press on the close button that is dragged off it and released elsewhere
      a.input({ type: "mouseDown", x: cx, y: cy, button: "left", clickCount: 1 });
      for (let i = 1; i <= 6; i++) a.input({ type: "mouseMove", x: cx, y: cy + i * 40 });
      a.input({ type: "mouseUp", x: cx, y: cy + 240, button: "left", clickCount: 1 });
      await a.settle();
      expect(await a.ui(`${L}.openPanels().includes(${JSON.stringify(shown)})`)).toBe(true);
      // show the other tab, so the first one is hidden again
      await clickOn(a, { js: `${tabOf(other as string)}.querySelector('.k-tab-title')` });
      await a.waitFor(`!${tabOf(shown as string)}.classList.contains('dv-active-tab')`, {
        label: "the first tab is hidden",
      });
      a.input({ type: "mouseMove", x: 1, y: 1 });
      const closeOf = `getComputedStyle(${tabOf(shown as string)}.querySelector('.k-tab-close'))`;
      await a.waitFor(`${closeOf}.opacity === '0' && ${closeOf}.visibility === 'hidden'`, {
        label: "the hidden tab's close button has faded out",
      });
      // a later tap (the mouse's pointer id, as a pen that keeps its id would send) on its hidden
      // close spot: the press shows the tab, and the click lands on the revealed button
      await a.ui(`(() => { const b = ${tabOf(shown as string)}.querySelector('.k-tab-close button').getBoundingClientRect();
      window.__spot = [b.left + b.width / 2, b.top + b.height / 2];
      document.elementFromPoint(...window.__spot).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true,
        cancelable: true, composed: true, pointerType: 'touch', isPrimary: true, pointerId: 1, button: 0, buttons: 1,
        clientX: window.__spot[0], clientY: window.__spot[1] }));
      return 0; })()`);
      await a.waitFor(
        `${tabOf(shown as string)}.classList.contains('dv-active-tab') && getComputedStyle(${tabOf(shown as string)}.querySelector('.k-tab-close')).visibility === 'visible'`,
        { label: "the tap's press shows the tab and its close button" },
      );
      await a.ui(`(() => { const at = document.elementFromPoint(...window.__spot);
      const o = { bubbles: true, cancelable: true, composed: true, clientX: window.__spot[0], clientY: window.__spot[1] };
      at.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'touch', isPrimary: true, pointerId: 1, button: 0 }));
      at.dispatchEvent(new PointerEvent('click', { ...o, pointerType: 'touch', pointerId: 1, button: 0, detail: 1 }));
      return 0; })()`);
      await a.settle();
      expect(await a.ui(`${L}.openPanels().includes(${JSON.stringify(shown)})`)).toBe(true);
    });

    it("a lift on a close button with no click after it is forgotten at the next press elsewhere", async () => {
      const a = await start();
      expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
      await a.settle();
      const [shown, other] = (await a.ui(`(() => {
      const g = document.querySelector('[data-dock] .dv-tab:not(.dv-active-tab) .k-tab').closest('.dv-groupview');
      return [g.querySelector('.dv-tab.dv-active-tab .k-tab').dataset.panel,
        g.querySelector('.dv-tab:not(.dv-active-tab) .k-tab').dataset.panel]; })()`)) as string[];
      const tabOf = (id: string) =>
        `document.querySelector('[data-dock] .k-tab[data-panel="${id}"]').closest('.dv-tab')`;
      const SHOWN = tabOf(shown as string);
      // a touch press and lift on the shown tab's close button, and no click (a long press, say)
      await a.ui(`(() => { const b = ${SHOWN}.querySelector('.k-tab-close button'); const r = b.getBoundingClientRect();
      const t = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
        pointerType: 'touch', isPrimary: true, pointerId: 31, button: 0 };
      b.dispatchEvent(new PointerEvent('pointerdown', { ...t, buttons: 1 }));
      b.dispatchEvent(new PointerEvent('pointerup', { ...t, buttons: 0 }));
      return 0; })()`);
      expect(await a.ui(`${L}.openPanels().includes(${JSON.stringify(shown)})`)).toBe(true);
      // show the other tab with a mouse click, so the first is hidden
      await clickOn(a, { js: `${tabOf(other as string)}.querySelector('.k-tab-title')` });
      a.input({ type: "mouseMove", x: 1, y: 1 });
      const closeOf = `getComputedStyle(${SHOWN}.querySelector('.k-tab-close'))`;
      await a.waitFor(
        `!${SHOWN}.classList.contains('dv-active-tab') && ${closeOf}.opacity === '0' && ${closeOf}.visibility === 'hidden'`,
        { label: "the first tab is hidden, its close button faded out" },
      );
      // a later tap on its hidden close spot: the press shows the tab, the click lands on the button
      await a.ui(`(() => { const b = ${SHOWN}.querySelector('.k-tab-close button').getBoundingClientRect();
      window.__spot = [b.left + b.width / 2, b.top + b.height / 2];
      document.elementFromPoint(...window.__spot).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true,
        cancelable: true, composed: true, pointerType: 'touch', isPrimary: true, pointerId: 32, button: 0, buttons: 1,
        clientX: window.__spot[0], clientY: window.__spot[1] }));
      return 0; })()`);
      await a.waitFor(
        `${SHOWN}.classList.contains('dv-active-tab') && ${closeOf}.visibility === 'visible'`,
        { label: "the tap's press shows the tab and its close button" },
      );
      await a.ui(`(() => { const at = document.elementFromPoint(...window.__spot);
      const o = { bubbles: true, cancelable: true, composed: true, clientX: window.__spot[0], clientY: window.__spot[1] };
      at.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'touch', isPrimary: true, pointerId: 32, button: 0 }));
      at.dispatchEvent(new PointerEvent('click', { ...o, pointerType: 'touch', pointerId: 32, button: 0, detail: 1 }));
      return 0; })()`);
      await a.settle();
      expect(await a.ui(`${L}.openPanels().includes(${JSON.stringify(shown)})`)).toBe(true);
    });

    it("a touch tap on a visible close button closes its panel, whatever pointer id its click carries", async () => {
      const a = await start();
      const BUTTON = `document.querySelector('[data-dock] .k-tab[data-panel="preview"] .k-tab-close button')`;
      // the order a real tap sends: press, lift, the pointer leaves (no hover after a lift), click
      await a.ui(`(() => { const b = ${BUTTON}; const r = b.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      const t = { ...o, pointerType: 'touch', isPrimary: true, pointerId: 21, button: 0 };
      b.dispatchEvent(new PointerEvent('pointerdown', { ...t, buttons: 1 }));
      b.dispatchEvent(new PointerEvent('pointerup', { ...t, buttons: 0 }));
      b.dispatchEvent(new PointerEvent('pointerout', { ...t, buttons: 0 }));
      b.dispatchEvent(new PointerEvent('pointerleave', { ...t, bubbles: false, buttons: 0 }));
      b.dispatchEvent(new PointerEvent('click', { ...o, pointerType: 'touch', pointerId: 1, button: 0, detail: 1 }));
      return 0; })()`);
      await until(a, `!${L}.openPanels().includes("preview")`);
    });

    it("Delete on a group's last tab: focus goes to the nearest group's shown tab, never to the page", async () => {
      const a = await start();
      // the group nearest Preview's, measured centre to centre before the close
      const nearest = (await a.ui(`(() => {
      const c = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
      const own = document.querySelector('[data-dock] .k-tab[data-panel="preview"]').closest('.dv-groupview');
      const [x, y] = c(own);
      const others = [...document.querySelectorAll('[data-dock] .dv-groupview')].filter(g => g !== own)
        .map(g => { const [gx, gy] = c(g); return { g, d: Math.hypot(gx - x, gy - y) }; }).sort((p, q) => p.d - q.d);
      return others[0].g.querySelector('.dv-tab.dv-active-tab .k-tab').dataset.panel; })()`)) as string;
      const panels = (await a.ui(
        `[...document.querySelector('[data-dock] .k-tab[data-panel="preview"]').closest('.dv-groupview').querySelectorAll('.k-tab')].length`,
      )) as number;
      expect(panels).toBe(1);
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="preview"]').closest('.dv-tab').focus()`,
      );
      press(a, "Delete");
      await until(a, `!${L}.openPanels().includes("preview")`);
      await until(a, "!!document.activeElement?.closest('.dv-tab')");
      expect(
        await a.ui(`(() => { const t = document.activeElement;
        return [t.querySelector('.k-tab')?.dataset.panel, t.matches('.dv-tab.dv-active-tab')]; })()`),
      ).toEqual([nearest, true]);
    });

    it("double-click tab maximises, again restores", async () => {
      const a = await start();
      const before = (await a.ui(groupRect("preview"))) as Rect;
      await clickOn(a, tabSelector("preview"), { clickCount: 2 });
      await until(a, `${L}.isMaximized("preview")`);
      const max = (await a.ui(groupRect("preview"))) as Rect;
      expect(max.w).toBeGreaterThan(before.w);
      expect(await a.ui(groupRect("checks"))).toBeNull();
      await clickOn(a, tabSelector("preview"), { clickCount: 2 });
      await until(a, `!${L}.isMaximized("preview")`);
      expect(off(await settledRect(a, "preview"), before)).toBeLessThanOrEqual(1);
    });

    it("tab menu: Live Checks → Next to Preview lists each place once, narrowest first; a choice lands where planned (2 px)", async () => {
      const a = await start();
      // Live Checks alone in its column, so left of Preview is where it already is
      await a.ui(`${L}.closePanel("assets")`);
      await a.settle();
      await a.ui(
        "window.__hov = []; window.__kineticLayout.onDropHover((p, d) => window.__hov.push(d && d.k)); 0",
      );
      await rightClickTab(a, "checks");
      const first = await menuLabels(a);
      expect(first).toEqual(
        expect.arrayContaining([
          "Tab with Preview…",
          "Tab with Inspector…",
          "Tab with Timeline…",
          "Next to Preview…",
          "Next to Inspector…",
          "Next to Timeline…",
        ]),
      );
      expect(first).toEqual(expect.arrayContaining(["Maximize", "Close", "Close Others"]));
      await clickMenuItem(a, "Next to Preview…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label="Move Live Checks Next to Preview"]')`,
      );
      const second = await menuLabels(a);
      expect(second.slice(0, 2)).toEqual(["Under Preview", "Right of Preview"]);
      // Live Checks already is the column left of Preview (today's layout: a drag shows it as the
      // dashed keep), and the dock's top edge is no target (the tab strips sit on it)
      expect(second).not.toContain("Left of Preview");
      expect(second).not.toContain("Above Preview");
      expect(second).toContain("Down the Right Side");
      expect(new Set(second).size).toBe(second.length);
      // every listed place is one of the planner's
      const listed = (await a.ui(`${L}.targets("checks").map((t) => t.label)`)) as string[];
      for (const l of second) expect(listed).toContain(l);
      await shot(a, `task-11-tab-menu-${width}x${height}.png`);
      // the hover hook fires as the chooser's items take focus or the pointer
      const planned = (await a.ui(
        `${L}.previewDrop("checks", ${DROP("checks", "Under Preview")}).boxes`,
      )) as (Rect & { panels: string[] })[];
      await clickMenuItemWithMouse(a, "Under Preview");
      await until(a, "!document.querySelector('[role=menu]')");
      expect(((await a.ui("window.__hov")) as unknown[]).length).toBeGreaterThan(0);
      for (const b of planned) {
        const got = await settledRect(a, b.panels[0] as string);
        expect(off(got, b), b.panels.join("+")).toBeLessThanOrEqual(2);
      }

      // the widest: Inspector next to Preview, a full-height column on the left
      await rightClickTab(a, "inspector");
      await clickMenuItem(a, "Next to Preview…");
      await until(a, `!!document.querySelector('[role=menu][aria-label*="Next to Preview"]')`);
      expect(await menuLabels(a)).toContain("Down the Left Side");
      const span = (await a.ui(
        `${L}.previewDrop("inspector", ${DROP("inspector", "Down the Left Side")})?.moved`,
      )) as Rect | null;
      expect(span).not.toBeNull();
      await clickMenuItem(a, "Down the Left Side");
      const got = await settledRect(a, "inspector");
      expect(off(got, span as Rect)).toBeLessThanOrEqual(2);
      // the height the groups fill: the dock host's content box, inside the gutter at its edges
      const dockH = (await a.ui(
        "(() => { const e = document.querySelector('[data-dock]'); return e.getBoundingClientRect().height - 2 * parseFloat(getComputedStyle(e).paddingTop); })()",
      )) as number;
      expect(got.h).toBeGreaterThan(dockH - 4);
    });

    it("tab menu: Tab with Preview… lists the slots; focusing one draws the chip, choosing it puts the tab there", async () => {
      const a = await start();
      await rightClickTab(a, "checks");
      await clickMenuItem(a, "Tab with Preview…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label="Move Live Checks to a Tab with Preview"]')`,
      );
      expect(await menuLabels(a)).toEqual(["First Tab", "After Preview"]);
      await focusByKeys(a, "First Tab");
      await until(
        a,
        `document.querySelector('.k-drag-overlay .k-drag-chip')?.dataset.index === "0"`,
      );
      await chooseByKeys(a, "First Tab");
      await until(a, "!document.querySelector('[role=menu]')");
      await a.settle();
      expect(
        await a.ui(
          `[...document.querySelector('[data-dock] .k-tab[data-panel="preview"]').closest('.dv-tabs-container').querySelectorAll('.k-tab')].map((t) => t.dataset.panel)`,
        ),
      ).toEqual(["checks", "preview"]);
      await until(a, `(${SAID}) === "Live Checks is now a tab with Preview"`);
    });

    it("tab menu: In This Group… reorders the tabs; the new order is saved and comes back after a relaunch", async () => {
      const a = await start(tmpUserData());
      const pv = (await a.ui(GROUP_OF("preview"))) as string;
      expect(await a.ui(`${L}.applyDrop("inspector", ${LAST_TAB("inspector", pv)})`)).toBe(true);
      await a.settle();
      const ORDER = `[...document.querySelector('[data-dock] .k-tab[data-panel="preview"]').closest('.dv-tabs-container').querySelectorAll('.k-tab')].map((t) => t.dataset.panel)`;
      expect(await a.ui(ORDER)).toEqual(["preview", "inspector"]);
      // a panel alone in its group is not offered one
      await rightClickTab(a, "timeline");
      expect(await menuLabels(a)).not.toContain("In This Group…");
      press(a, "Escape");
      await until(a, "!document.querySelector('[role=menu]')");
      await rightClickTab(a, "inspector");
      expect((await menuLabels(a))[0]).toBe("In This Group…");
      await clickMenuItem(a, "In This Group…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label="Move Inspector in This Group"]')`,
      );
      expect(await menuLabels(a)).toEqual(["First Tab"]);
      await focusByKeys(a, "First Tab");
      await until(
        a,
        `document.querySelector('.k-drag-overlay .k-drag-chip')?.dataset.index === "0"`,
      );
      await until(a, ANIMATIONS_DONE); // the tabs moved over for the chip
      await a.ui(RECORD_STRIP("preview"));
      await chooseByKeys(a, "First Tab");
      await until(a, "!document.querySelector('[role=menu]')");
      await a.settle();
      await until(a, ANIMATIONS_DONE);
      // (the recorder needs no stop on failure: every test here quits its own app)
      const frames = (await a.ui(STRIP_FRAMES)) as string[];
      expect(await a.ui(ORDER)).toEqual(["inspector", "preview"]);
      // the tabs are drawn at their new places from the first frame: none slides back from the
      // room the preview made (no content shift); the recording reached the new order and ends on
      // the strip as it is now
      const now = (await a.ui(STRIP_NOW("preview"))) as string;
      expect(now.replace(/@-?\d+/g, "").split(" ")).toEqual(["inspector", "preview"]);
      expect(frames.at(-1)).toBe(now);
      expect(shiftedFrames(frames, now)).toEqual([]);
      await until(a, `(${SAID}) === "Inspector is now the first tab"`);
      // saved (the dock saves a moment after a layout change), then restored in that order
      await until(
        a,
        `window.kinetic.state.get().then((s) => { const find = (n) => n.type === "leaf" ?
        (n.data.views.includes("inspector") ? n.data.views : null) : n.data.map(find).find(Boolean);
        return !!s.layout && JSON.stringify(find(s.layout.grid.root)) === '["inspector","preview"]'; })`,
      );
      const b = await relaunch(a);
      expect(await b.ui(ORDER)).toEqual(["inspector", "preview"]);
    });

    it("the move chooser: focusing Under Preview draws its planned slot; choosing it lands within 2 px", async () => {
      const a = await start();
      await clickOn(a, tabSelector("checks"));
      await a.settle();
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="checks"]').closest('.dv-tab').focus()`,
      );
      press(a, "F10", ["shift"]);
      await until(a, `!!document.querySelector('[role=menu][aria-label="Live Checks Tab"]')`);
      await chooseByKeys(a, "Next to Preview…");
      await until(a, `!!document.querySelector('[role=menu][aria-label*="Next to Preview"]')`);
      const plan = (await a.ui(
        `${L}.previewDrop("checks", ${DROP("checks", "Under Preview")})`,
      )) as {
        moved: Rect;
        boxes: (Rect & { panels: string[] })[];
      };
      await focusByKeys(a, "Under Preview");
      const want = plan.moved;
      await until(
        a,
        `((s) => !!s && Math.abs(s.x - ${want.x}) < 0.01 && Math.abs(s.y - ${want.y}) < 0.01 && Math.abs(s.w - ${want.w}) < 0.01 && Math.abs(s.h - ${want.h}) < 0.01)(${SLOT})`,
      );
      expect(await a.ui("!!document.querySelector('.k-drag-overlay .k-drag-bar')")).toBe(true);
      expect(await a.ui("document.querySelectorAll('.k-drag-overlay .k-seam-band').length")).toBe(
        0,
      );
      await shot(a, `task-11-chooser-${width}x${height}.png`);
      await chooseByKeys(a, "Under Preview");
      await until(a, "!document.querySelector('[role=menu]')");
      for (const b of plan.boxes) {
        const got = await settledRect(a, b.panels[0] as string);
        expect(off(got, b), b.panels.join("+")).toBeLessThanOrEqual(2);
      }
    });

    it("the chooser's preview jumps between items: the bar is never drawn at a size between two items'", async () => {
      const a = await start();
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="timeline"]').closest('.dv-tab').focus()`,
      );
      press(a, "F10", ["shift"]);
      await until(a, `!!document.querySelector('[role=menu][aria-label="Timeline Tab"]')`);
      await chooseByKeys(a, "Next to Preview…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label="Move Timeline Next to Preview"]')`,
      );
      const BAR = `(() => { const b = document.querySelector('.k-drag-overlay .k-drag-bar');
      if (!b) return null; const r = b.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); })()`;
      await focusByKeys(a, "Under Preview");
      await until(a, `${BAR} !== null`);
      const from = (await a.ui(BAR)) as string;
      // every frame from the key press on: the bar's drawn size
      await a.ui(`(() => { window.__bars = []; const tick = () => { window.__bars.push(${BAR});
      if (window.__bars.length < 30) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return 0; })()`);
      press(a, "Down");
      await until(a, "window.__bars.length >= 30");
      const to = (await a.ui(BAR)) as string;
      expect(to).not.toBe(from); // "Left of Preview": a vertical bar
      const seen = new Set((await a.ui("window.__bars")) as string[]);
      for (const size of seen) expect([from, to], `bar drawn at ${size}`).toContain(size);
      expect(
        await a.ui(
          "document.querySelector('.k-drag-overlay').getAnimations({ subtree: true }).length",
        ),
      ).toBe(0);
    });

    it("while a panel is maximised, no move is offered: not in its tab menu, not as Move panel", async () => {
      const a = await start();
      await a.ui(`${L}.maximize("preview")`);
      await until(a, `${L}.isMaximized("preview")`);
      await rightClickTab(a, "preview");
      const items = await menuLabels(a);
      expect(items).toContain("Restore Size");
      expect(items.filter((l) => l.startsWith("Tab with") || l.startsWith("Next to"))).toEqual([]);
      press(a, "Escape");
      await until(a, "!document.querySelector('[role=menu]')");
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "move panel");
      await a.settle();
      expect(
        await a.ui(
          "[...document.querySelectorAll('[data-palette] [role=option]')].some((o) => o.textContent.includes('Move panel'))",
        ),
      ).toBe(false);
      press(a, "Escape");
      await until(a, "!document.querySelector('[data-palette]')");
      await a.ui(`${L}.openMoveChooser("preview")`);
      await a.settle();
      expect(await a.ui("!!document.querySelector('[role=menu]')")).toBe(false);
    });

    it("Ctrl+K Move panel moves the panel whose tab has the keyboard, not the active one", async () => {
      const a = await start();
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="inspector"]').closest('.dv-tab').focus()`,
      );
      expect(await a.ui(`${L}.openPanels().length`)).toBeGreaterThan(1);
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "move panel");
      await until(a, "document.querySelectorAll('[data-palette] [role=option]').length >= 1");
      press(a, "Enter");
      await until(a, `!!document.querySelector('[role=menu][aria-label="Move Inspector"]')`);
    });

    it("a disabled menu item takes focus and the arrows reach it; Enter on it does nothing", async () => {
      const a = await start();
      // Inspector is alone in its group, so there are no others to close
      await a.ui(
        `document.querySelector('[data-dock] .k-tab[data-panel="inspector"]').closest('.dv-tab').focus()`,
      );
      press(a, "F10", ["shift"]);
      await until(a, `!!document.querySelector('[role=menu][aria-label="Inspector Tab"]')`);
      const open = await a.ui(`${L}.openPanels().sort().join()`);
      await focusByKeys(a, "Close Others");
      expect(await a.ui("document.activeElement.getAttribute('aria-disabled')")).toBe("true");
      press(a, "Enter");
      press(a, "Space");
      await a.settle();
      expect(await a.ui("!!document.querySelector('[role=menu]')")).toBe(true);
      expect(await a.ui(`${L}.openPanels().sort().join()`)).toBe(open);
    });

    it("Close Others in a tab menu runs the command on that tab: its group's other tabs close, it stays", async () => {
      const a = await start();
      await a.ui(
        `void window.__kineticTest.registerPanel({ id: 't.other', title: 'Other', component: () => null, defaultPlacement: 'centre' })`,
      );
      // a centre panel opens as a tab beside Preview, and is the active one
      await a.ui(`${L}.showPanel("t.other")`);
      await until(a, `${L}.openPanels().includes("t.other")`);
      await a.settle();
      await rightClickTab(a, "preview");
      await clickMenuItem(a, "Close Others");
      await until(a, `!${L}.openPanels().includes("t.other")`);
      expect(await a.ui(`${L}.openPanels()`)).toContain("preview");
    });

    it("Ctrl+K Close Others keeps the active panel; the keyboard on a closed tab goes on to a control, not the page", async () => {
      const a = await start();
      await a.ui(
        `void window.__kineticTest.registerPanel({ id: 't.other', title: 'Other', component: () => null, defaultPlacement: 'centre' })`,
      );
      await a.ui(`${L}.showPanel("t.other")`);
      await until(a, `${L}.openPanels().includes("t.other")`);
      await a.settle();
      const tab = `document.querySelector('${tabSelector("preview")}').closest(".dv-tab")`;
      await a.ui(`(${tab}.focus(), 0)`);
      expect(await a.ui(`document.activeElement === ${tab}`)).toBe(true);
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "close others");
      await until(
        a,
        "!!document.querySelector('[data-palette] [role=option][aria-selected=true]')?.textContent.includes('Close Others')",
      );
      press(a, "Enter");
      await until(a, `!${L}.openPanels().includes("preview")`);
      expect(await a.ui(`${L}.openPanels()`)).toContain("t.other");
      await until(a, "!document.querySelector('[data-palette]')");
      await until(a, "document.activeElement !== document.body");
    });

    it("a long menu label ends in an ellipsis: the menu keeps its width and row height, the words stay its name", async () => {
      const a = await start();
      const long = "A panel with a really quite long title for testing the menu";
      await a.ui(
        `void window.__kineticTest.registerPanel({ id: 't.long', title: ${JSON.stringify(long)}, component: () => null, defaultPlacement: 'centre' })`,
      );
      await a.ui(`${L}.showPanel("t.long")`);
      await until(a, `${L}.openPanels().includes("t.long")`);
      await a.settle();
      await rightClickTab(a, "checks");
      expect(await menuLabels(a)).toContain(`Tab with Preview and ${long}…`);
      const item = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((b) => b.textContent.startsWith('Tab with Preview'))`;
      const got =
        (await a.ui(`(() => { const b = ${item}; const t = b.querySelector('.k-menu-label');
      const menu = b.closest('[role=menu]').getBoundingClientRect();
      const tokens = getComputedStyle(document.documentElement);
      return { text: b.textContent, h: b.getBoundingClientRect().height, control: parseFloat(tokens.getPropertyValue('--k-control-h')),
        menuW: menu.width, maxW: parseFloat(tokens.getPropertyValue('--k-menu-max-w')), cut: t.scrollWidth > t.clientWidth }; })()`)) as {
          text: string;
          h: number;
          control: number;
          menuW: number;
          maxW: number;
          cut: boolean;
        };
      expect(got.text).toBe(`Tab with Preview and ${long}…`);
      expect(got.cut).toBe(true);
      expect(got.h).toBe(got.control);
      expect(got.menuW).toBeLessThanOrEqual(got.maxW);
      // the hover text gives the cut words (only when cut)
      const [x, y] = (await a.ui(`(() => { const r = ${item}.getBoundingClientRect();
      return [Math.round(r.left + 20), Math.round(r.top + r.height / 2)]; })()`)) as [
        number,
        number,
      ];
      a.input({ type: "mouseMove", x, y });
      await until(
        a,
        `${item}.getAttribute('title') === ${JSON.stringify(`Tab with Preview and ${long}…`)}`,
      );
      expect(
        await a.ui(
          "[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((b) => b.firstChild.textContent === 'Close').hasAttribute('title')",
        ),
      ).toBe(false);
    });

    it("two panels with one title: each has its own entries", async () => {
      const a = await start();
      for (const id of ["t.n1", "t.n2"])
        await a.ui(
          `void window.__kineticTest.registerPanel({ id: '${id}', title: 'Notes', component: () => null, defaultPlacement: 'right' })`,
        );
      await a.ui(`${L}.showPanel("t.n1")`);
      await a.ui(`${L}.showPanel("t.n2")`);
      await until(a, `${L}.openPanels().includes("t.n2")`);
      await a.settle();
      expect(await a.ui(GROUP_OF("t.n1"))).not.toBe(await a.ui(GROUP_OF("t.n2")));
      await rightClickTab(a, "preview");
      const items = await menuLabels(a);
      expect(items.filter((l) => l === "Tab with Notes…")).toHaveLength(2);
      expect(items.filter((l) => l === "Next to Notes…")).toHaveLength(2);
    });

    it("Ctrl+K Move panel, keyboard only: Timeline under Preview and Inspector; focus on its tab; the result is said", async () => {
      const a = await start();
      await a.ui(`${L}.showPanel("timeline")`);
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "move panel");
      await until(a, "document.querySelectorAll('[data-palette] [role=option]').length >= 1");
      press(a, "Enter");
      await until(a, `!!document.querySelector('[role=menu][aria-label="Move Timeline"]')`);
      await chooseByKeys(a, "Next to Preview…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label="Move Timeline Next to Preview"]')`,
      );
      const planned = (await a.ui(
        `${L}.previewDrop("timeline", ${DROP("timeline", "Under Preview and Inspector")}).boxes`,
      )) as (Rect & { panels: string[] })[];
      await chooseByKeys(a, "Under Preview and Inspector");
      const FOCUSED =
        "document.activeElement?.closest('.dv-tab')?.querySelector('.k-tab')?.dataset.panel";
      await until(a, `${FOCUSED} === 'timeline'`);
      for (const b of planned) {
        const got = await settledRect(a, b.panels[0] as string);
        expect(off(got, b), b.panels.join("+")).toBeLessThanOrEqual(2);
      }
      await until(a, `(${SAID}) === "Timeline now sits under Preview and Inspector"`);
    });

    it("a split chosen after another group's shown tab changed keeps the tab shown now (#91)", async () => {
      const a = await start();
      const pv = (await a.ui(GROUP_OF("preview"))) as string;
      expect(await a.ui(`${L}.applyDrop("inspector", ${LAST_TAB("inspector", pv)})`)).toBe(true);
      await a.settle();
      /** The tab group `pv` shows, from the serialized layout. */
      const SHOWN = `(() => { const find = (n) => n.type === "leaf" ? (n.data.id === ${JSON.stringify(pv)}
      ? n.data.activeView : null) : n.data.map(find).find(Boolean); return find(${L}.serialize().grid.root); })()`;
      expect(await a.ui(SHOWN)).toBe("inspector");
      const full = (await a.ui(groupRect("timeline"))) as Rect;
      await a.ui(`${L}.openMoveChooser("timeline")`);
      await until(a, `!!document.querySelector('[role=menu][aria-label="Move Timeline"]')`);
      await chooseByKeys(a, "Next to Live Checks and Assets…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label="Move Timeline Next to Live Checks and Assets"]')`,
      );
      const [choice] = await menuLabels(a);
      // only the shown tab changes: not a layout change, so the chooser stays open
      await a.ui(`${L}.showPanel("preview")`);
      await until(a, `(${SHOWN}) === "preview"`);
      expect(await a.ui("!!document.querySelector('[role=menu]')")).toBe(true);
      await clickMenuItemWithMouse(a, choice as string);
      await until(a, "!document.querySelector('[role=menu]')");
      await a.settle();
      // the split was made: the Timeline no longer runs the full width
      expect((await settledRect(a, "timeline")).w).toBeLessThan(full.w - 100);
      expect(await a.ui(SHOWN)).toBe("preview");
    });

    it("a layout change closes the move chooser: Ctrl+B at step two, then Enter moves nothing and Ctrl+B goes back", async () => {
      const a = await start();
      await a.ui(`${L}.showPanel("timeline")`);
      const GRID = `JSON.stringify(${L}.serialize().grid.root)`;
      const edit = (await a.ui(GRID)) as string;
      await a.ui(`${L}.openMoveChooser("timeline")`);
      await until(a, `!!document.querySelector('[role=menu][aria-label="Move Timeline"]')`);
      await chooseByKeys(a, "Next to Preview…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label="Move Timeline Next to Preview"]')`,
      );
      await focusByKeys(a, "Under Preview and Inspector");
      press(a, "B", ["control"]);
      await until(a, "!document.querySelector('[role=menu]')");
      await a.settle();
      const focus = (await a.ui(GRID)) as string;
      expect(focus).not.toBe(edit);
      press(a, "Enter");
      await a.settle();
      expect(await a.ui(GRID)).toBe(focus);
      press(a, "B", ["control"]);
      await until(a, `${GRID} === ${JSON.stringify(edit)}`);
    });

    it("a user preset saved before the rename (panel id 'problems') loads with Live Checks", async () => {
      const a = await start();
      await a.ui(`(() => {
      const old = JSON.parse(JSON.stringify(${L}.serialize()).replaceAll('"checks"', '"problems"'));
      ${L}.setUserPresets([{ name: "Old", layout: old }]);
      return 0; })()`);
      expect(await a.ui(`${L}.applyPreset("Old")`)).toBe(true);
      expect(await a.ui(`${L}.openPanels()`)).toContain("checks");
      expect(await a.ui(`${L}.openPanels()`)).not.toContain("problems");
    });

    it("Ctrl+K 'Move panel' opens the chooser for the active panel", async () => {
      const a = await start();
      await a.ui(`${L}.showPanel("timeline")`);
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "move panel");
      await until(a, "document.querySelectorAll('[data-palette] [role=option]').length >= 1");
      press(a, "Enter");
      await until(a, `!!document.querySelector('[role=menu][aria-label="Move Timeline"]')`);
      expect(await menuLabels(a)).toEqual(
        expect.arrayContaining([
          "Next to Preview…",
          "Next to Live Checks and Assets…",
          "Next to Inspector…",
        ]),
      );
      expect(await menuLabels(a)).toEqual(
        expect.arrayContaining(["Tab with Live Checks and Assets…"]),
      );
      await clickMenuItem(a, "Tab with Live Checks and Assets…");
      await until(
        a,
        `!!document.querySelector('[role=menu][aria-label*="a Tab with Live Checks"]')`,
      );
      expect(await menuLabels(a)).toEqual(["First Tab", "After Live Checks", "After Assets"]);
    });

    it("closing the last tab of a group leaves no empty group in the dock", async () => {
      const a = await start();
      const ids = (await a.ui(
        `[...document.querySelector('.k-tab[data-panel="checks"]').closest('.dv-groupview').querySelectorAll('.k-tab')].map((t) => t.dataset.panel)`,
      )) as string[];
      expect(ids).toContain("checks");
      for (const id of ids) await a.ui(`${L}.closePanel(${JSON.stringify(id)})`);
      await a.settle(); // the closes have rendered
      expect(
        await a.ui(
          "[...document.querySelectorAll('.dv-groupview')].filter((g) => !g.querySelector('.k-tab')).length",
        ),
      ).toBe(0);
    });

    it("after Move panel… from the keyboard, focus is on the moved panel's tab", async () => {
      const a = await start();
      await a.ui(`${L}.showPanel("checks")`);
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "move panel");
      await until(a, "document.querySelectorAll('[data-palette] [role=option]').length >= 1");
      press(a, "Enter");
      await until(a, `!!document.querySelector('[role=menu][aria-label="Move Live Checks"]')`);
      await chooseByKeys(a, "Next to Preview…");
      await until(a, `!!document.querySelector('[role=menu][aria-label*="Next to Preview"]')`);
      await chooseByKeys(a, "Right of Preview");
      const FOCUSED =
        "document.activeElement?.closest('.dv-tab')?.querySelector('.k-tab')?.dataset.panel";
      await until(a, `${FOCUSED} === 'checks'`);
      // the tab cell itself, as Tab puts it there (its keys and its ring live on the cell)
      expect(await a.ui("document.activeElement?.classList.contains('dv-tab')")).toBe(true);
      expect(
        await a.ui(
          `(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, parseFloat(s.outlineOffset) < 0]; })()`,
        ),
      ).toEqual(["solid", true]);
      // the tab owns the keyboard now: Space acts on it (Dockview re-shows it), it does not play
      press(a, " ");
      await a.settle();
      expect(await a.ui(PLAYING)).toBe(false);
      expect(await a.ui(`${FOCUSED}`)).toBe("checks");
    });

    it("after a move picked from the tab menu with the mouse, no tab takes the keyboard: Space plays, Delete closes nothing", async () => {
      const a = await start();
      await a.ui(`${L}.showPanel("checks")`);
      await a.ui("document.activeElement?.blur()");
      await rightClickTab(a, "checks");
      await clickMenuItemWithMouse(a, "Next to Preview…");
      await until(a, `!!document.querySelector('[role=menu][aria-label*="Next to Preview"]')`);
      await clickMenuItemWithMouse(a, "Right of Preview");
      await until(a, "!document.querySelector('[role=menu]')");
      await a.settle();
      // its group is the active one; the keyboard is in no tab
      expect(
        await a.ui(
          `!!document.querySelector('.dv-groupview.dv-active-group .dv-tab.dv-active-tab .k-tab[data-panel="checks"]')`,
        ),
      ).toBe(true);
      expect(await a.ui("!!document.activeElement?.closest('.dv-tab')")).toBe(false);
      const open = await a.ui(`${L}.openPanels().sort().join()`);
      press(a, "Delete");
      press(a, "Backspace");
      await a.settle();
      expect(await a.ui(`${L}.openPanels().sort().join()`)).toBe(open);
      press(a, " ");
      await until(a, PLAYING);
      press(a, " ");
      await until(a, `!${PLAYING}`);
    });

    it("a panel registered at run time appears in the Window menu, opens, and closes when unregistered", async () => {
      const a = await start();
      await a.ui(
        "void (window.__off = window.__kineticTest.registerPanel({id:'t.late', title:'Late', component: () => null, defaultPlacement:'right'}))",
      );
      expect(await barLabels(a, "Window")).toContain("Show Late");
      await closeMenu(a);
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "show late");
      await until(a, "document.querySelectorAll('[data-palette] [role=option]').length >= 1");
      press(a, "Enter");
      const TAB = `!!document.querySelector('.k-tab[data-panel="t.late"]')`;
      await until(a, TAB);
      expect(await a.ui(TAB)).toBe(true);
      await a.ui("window.__off()");
      await until(a, `!(${TAB})`);
      expect(await a.ui(TAB)).toBe(false);
    });

    it("panel stylesheets still apply (Problems layout from checks.css)", async () => {
      const a = await start();
      // the empty Live Checks panel has no .k-checks element, so probe the rule with one
      expect(
        await a.ui(
          `(() => { const e = document.createElement("div"); e.className = "k-checks";
           document.body.append(e); const d = getComputedStyle(e).display; e.remove(); return d; })()`,
        ),
      ).toBe("flex");
    });

    it("Compact is suggested once when the window is narrower than 1400 px; 'Don't Ask Again' persists", async (ctx) => {
      const a = await start(tmpUserData());
      await needsFullSize(a, [width, height], ctx);
      const SUGGESTION = `[...document.querySelectorAll('.k-toast')].filter(t => t.textContent.includes("Use Compact"))`;
      // The suggestion is decided as the saved layout is restored (Dock.tsx suggestCompactOnce),
      // which start() has waited for; settle() lets a toast it raised render.
      if (width >= 1400) {
        await a.settle();
        expect(await a.ui(`${SUGGESTION}.length`)).toBe(0);
        return;
      }
      await until(a, `${SUGGESTION}.length === 1`);
      await a.resize(1100, 700); // still narrow: no second suggestion
      await until(a, "innerWidth <= 1100");
      await a.settle(); // the page's resize handling has run and rendered
      expect(await a.ui(`${SUGGESTION}.length`)).toBe(1);
      await a.ui(
        `[...${SUGGESTION}[0].querySelectorAll('button')].find(b => b.textContent === "Don't Ask Again").click()`,
      );
      await until(a, "window.kinetic.state.get().then(s => s.dismissedCompactHint === true)");
      expect(await a.ui(`${SUGGESTION}.length`)).toBe(0);
      const b = await relaunch(a);
      await b.settle();
      expect(await b.ui(`${SUGGESTION}.length`)).toBe(0);
    });

    it("Save current layout as preset 'Mine' → it appears in the Layout menu and restores after relaunch", async () => {
      const a = await start(tmpUserData());
      await a.ui(`${L}.closePanel("inspector")`);
      await chooseMenuItem(a, "Layout", "Save Layout Preset…");
      await until(a, "document.activeElement?.tagName === 'INPUT'");
      typeText(a, "Mine");
      press(a, "Enter");
      await until(a, "!document.querySelector('dialog[open]')");
      await until(
        a,
        `window.kinetic.settings.all().then(s => s.user["kinetic.layout.presets"] ?? []).then(p => p.some(x => x.name === 'Mine'))`,
      );
      expect(await barLabels(a, "Layout")).toContain("“Mine” Layout");
      await closeMenu(a);

      const NAME = "document.querySelector('[data-save-preset] input')";
      await a.ui(
        `document.addEventListener("focusin", () => { window.nameAtFocus ??= ${NAME}?.value; })`,
      );
      await chooseMenuItem(a, "Layout", "Save Layout Preset…");
      await until(a, `${NAME} && document.activeElement === ${NAME} && ${NAME}.value === ""`);
      // empty from the dialog's first focus on: emptied later, it drops the letters typed first
      expect(await a.ui("window.nameAtFocus")).toBe("");

      // E24: the same name again turns Save into Replace and shows the hint, in place: the button
      // keeps its width and the hint its line, so nothing in the dialog moves
      const SAVE = "document.querySelector('[data-save-button]')";
      const NOTE = "document.querySelector('[data-save-preset] .k-field-error--line')";
      const look = () =>
        a.ui(
          `(() => { const b = ${SAVE}.getBoundingClientRect(), n = ${NOTE}.getBoundingClientRect(); return { text: ${SAVE}.innerText.trim(), hint: ${NOTE}.textContent, w: b.width, x: b.x, nh: n.height, ny: n.y }; })()`,
        ) as Promise<{ text: string; hint: string; w: number; x: number; nh: number; ny: number }>;
      typeText(a, "Min");
      await until(a, `${NAME}.value === "Min"`);
      // measured once the dialog has stopped moving: its opening motion shifts every box a little
      await until(
        a,
        "document.querySelector('dialog[open]').getAnimations({ subtree: true }).length === 0",
      );
      const fresh = await look();
      expect(fresh.text).toBe("Save");
      expect(fresh.hint).toBe("");
      typeText(a, "e");
      await until(a, `${SAVE}.innerText.trim() === "Replace"`);
      const same = await look();
      expect(same.hint).toBe("Replaces the saved “Mine” layout.");
      expect(same.w).toBe(fresh.w);
      expect(same.x).toBe(fresh.x);
      expect(same.nh).toBe(fresh.nh);
      expect(same.ny).toBe(fresh.ny);
      expect(await a.ui(`${SAVE}.textContent.includes("Save")`)).toBe(true); // held, not shown
      press(a, "Enter");
      await until(a, "!document.querySelector('dialog[open]')");
      await until(a, `window.__kineticTest.toasts().includes("Layout “Mine” replaced")`);

      const b = await relaunch(a);
      await b.ui(`${L}.reset()`);
      expect(await b.ui(OPEN)).toEqual(["assets", "checks", "inspector", "preview", "timeline"]);
      await chooseMenuItem(b, "Layout", "“Mine” Layout");
      await until(b, `!${L}.openPanels().includes("inspector")`);
      expect(await b.ui(OPEN)).toEqual(["assets", "checks", "preview", "timeline"]);
      expect(await presets(b)).toHaveLength(1);
    });

    it("double-click a divider evens both sides (within 2 px)", async (ctx) => {
      const a = await start();
      await needsFullSize(a, [width, height], ctx);
      const pr = (await a.ui(groupRect("checks"))) as Rect;
      const pv = (await a.ui(groupRect("preview"))) as Rect;
      expect(Math.abs(pr.w - pv.w)).toBeGreaterThan(20);
      const insBefore = (await a.ui(groupRect("inspector"))) as Rect;
      const x = Math.round(pr.x + pr.w);
      const y = Math.round(pr.y + pr.h / 2);
      expect(await a.ui(`!!document.elementFromPoint(${x}, ${y})?.closest('.dv-sash')`)).toBe(true);
      dblclick(a, x, y);
      await until(
        a,
        `(() => { const a = ${groupRect("checks")}, b = ${groupRect("preview")}; return Math.abs(a.w - b.w) <= 2; })()`,
      );
      // the other areas keep their sizes
      const ins = (await a.ui(groupRect("inspector"))) as Rect;
      expect(Math.abs(ins.w - insBefore.w)).toBeLessThanOrEqual(1);
      const tl = (await a.ui(groupRect("timeline"))) as Rect;
      expect(tl.w).toBeGreaterThan(width - 40);
    });

    for (const which of ["first", "middle"] as const) {
      it(`double-click the ${which} divider of three columns evens its two neighbours only`, async () => {
        const a = await start();
        // columns at 15 % / 25 % / 60 % (the review's 200 / 300 / 500 case): uneven enough that a
        // divider confusing its neighbours would show
        await a.ui(`(() => { const j = ${L}.serialize(); const row = j.grid.root.data[0];
        const w = j.grid.width; [0.15, 0.25, 0.6].forEach((f, i) => { row.data[i].size = w * f; });
        ${L}.restoreOrDefault(j); })()`);
        const ids = ["checks", "preview", "inspector"];
        const before = (await Promise.all(ids.map((id) => a.ui(groupRect(id))))) as Rect[];
        const [l, r, other] = which === "first" ? [0, 1, 2] : [1, 2, 0];
        const left = before[l] as Rect;
        dblclick(a, Math.round(left.x + left.w), Math.round(left.y + left.h / 2));
        await until(
          a,
          `(() => { const a = ${groupRect(ids[l] as string)}, b = ${groupRect(ids[r] as string)}; return Math.abs(a.w - b.w) <= 2; })()`,
        );
        await a.settle();
        const after = (await a.ui(groupRect(ids[other] as string))) as Rect;
        expect(Math.abs(after.w - (before[other] as Rect).w)).toBeLessThanOrEqual(1);
      });
    }

    it("divider hit area is at least 8 px wide", async () => {
      const a = await start();
      const sizes = (await a.ui(
        `[...document.querySelectorAll('[data-dock] .dv-sash')].map(s => {
         const r = s.getBoundingClientRect();
         const across = s.closest('.dv-split-view-container').classList.contains('dv-horizontal') ? r.width : r.height;
         return across; })`,
      )) as number[];
      expect(sizes.length).toBeGreaterThanOrEqual(3);
      for (const s of sizes) expect(s).toBeGreaterThanOrEqual(8);
      // and it is centred on the gutter: 3 px either side of the middle of the Live Checks |
      // Preview gutter hits it
      const pr = (await a.ui(groupRect("checks"))) as Rect;
      const gap = (await a.ui(
        "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k-dock-gap'))",
      )) as number;
      const x = pr.x + pr.w + gap / 2;
      const y = Math.round(pr.y + pr.h / 2);
      for (const dx of [-3, 3]) {
        expect(
          await a.ui(`!!document.elementFromPoint(${x + dx}, ${y})?.closest('.dv-sash')`),
        ).toBe(true);
      }
    });
    /** Registers a panel with a 240 px minimum width (test hook) and shows it at its default
      place, a column on the right. */
    async function showWide(a: AppHarness) {
      await a.ui(
        "void window.__kineticTest.registerPanel({ id: 't.min', title: 'Wide', component: () => null, defaultPlacement: 'right', minSize: { width: 240 } })",
      );
      await a.ui(`${L}.showPanel("t.min")`);
      await until(a, `!!${groupRect("t.min")}`);
      await a.settle();
    }
    /** The drawn width a divider stops at for a 240 px minimum. With the gap share in the stamp it
      stops at exactly 240, which getBoundingClientRect (1/64 px steps) can read as 239.98; a plain
      stamp without the share stops at 237.33 and still fails. Never loosen this after a flake. */
    const AT_LEAST_240 = 240 - 1 / 32;
    /** Drags the divider on the right edge (or the left, `edge`) of panel `id`'s group to `toX`
      with real mouse input, then returns the group's drawn width. Waits for a slide first. */
    async function dragDivider(a: AppHarness, id: string, edge: "left" | "right", toX: number) {
      const r = await settledRect(a, id);
      const x = Math.round(edge === "left" ? r.x : r.x + r.w);
      const y = Math.round(r.y + r.h / 2);
      expect(await a.ui(`!!document.elementFromPoint(${x}, ${y})?.closest('.dv-sash')`)).toBe(true);
      await a.drag([x, y], [toX, y], { steps: 12 });
      return ((await a.ui(groupRect(id))) as Rect).w;
    }

    it("a divider stops at a panel's minimum width, as added and after a reload", async () => {
      const a = await start();
      await showWide(a);
      // added without a load: the group's minimum follows the panel's at once
      expect(await dragDivider(a, "t.min", "left", width - 10)).toBeGreaterThanOrEqual(
        AT_LEAST_240,
      );
      // every load stamps the registry's minimum (the stamp includes the gap share, so the
      // drawn box stops at the minimum itself)
      await a.ui(`${L}.restoreOrDefault(${L}.serialize())`);
      await a.settle();
      const stamps = (await a.ui(
        `Object.values(${L}.serialize().panels).map(p => [p.id, p.minimumWidth, p.minimumHeight])`,
      )) as [string, number, number][];
      expect(stamps.length).toBe(6); // the Edit layout's five and Wide
      for (const [, w, h] of stamps) expect([typeof w, typeof h]).toEqual(["number", "number"]);
      expect(stamps.find(([id]) => id === "t.min")?.[1]).toBeGreaterThanOrEqual(240);
      expect(await dragDivider(a, "t.min", "left", width - 10)).toBeGreaterThanOrEqual(
        AT_LEAST_240,
      );
    });

    it("after a tab drop, the group stops at its largest tab's minimum, whichever tab is active", async () => {
      const a = await start();
      await showWide(a);
      await a.ui(`${L}.restoreOrDefault(${L}.serialize())`);
      await a.settle();
      const group = (await a.ui(GROUP_OF("checks"))) as string;
      expect(await a.ui(`${L}.applyDrop("t.min", ${LAST_TAB("t.min", group)})`)).toBe(true);
      await a.settle();
      expect(await a.ui(GROUP_OF("t.min"))).toBe(group);
      // Dockview reads only the active tab's minimum: with Live Checks active (60 px) only the
      // group constraint set after the drop holds the 240
      await a.ui(`${L}.showPanel("checks")`);
      await a.settle();
      expect(await dragDivider(a, "checks", "right", 10)).toBeGreaterThanOrEqual(AT_LEAST_240);
    });

    it("a split lands where its preview drew it, with a narrow panel added by Show panel", async () => {
      const a = await start();
      // added without a load, so its own entry carries no minimum; narrower than Dockview's
      // 100 px default, which a preview loading unstamped JSON would apply
      await a.ui(
        "void window.__kineticTest.registerPanel({ id: 't.thin', title: 'Thin', component: () => null, defaultPlacement: 'right' })",
      );
      await a.ui(`${L}.showPanel("t.thin")`);
      await until(a, `!!${groupRect("t.thin")}`);
      await a.settle();
      expect(await dragDivider(a, "t.thin", "left", width - 70)).toBeLessThan(100);
      const drop = DROP("checks", "Under Preview");
      const planned = (await a.ui(`${L}.previewDrop("checks", ${drop}).boxes`)) as (Rect & {
        panels: string[];
      })[];
      expect(await a.ui(`${L}.applyDrop("checks", ${drop})`)).toBe(true);
      for (const b of planned) {
        const got = await settledRect(a, b.panels[0] as string);
        expect(off(got, b), b.panels.join("+")).toBeLessThanOrEqual(1);
      }
    });

    const CRASH = `document.querySelector('[data-panel-error="test.crash"]')`;
    const TRY_AGAIN = `${CRASH}?.querySelector('button')`;
    async function showCrashy(a: AppHarness, crashes: boolean) {
      await a.ui(
        `window.__crash = ${crashes}; void window.__kineticTest.api.registerPanel({ id: 'test.crash', title: 'Crashy', defaultPlacement: 'right', component: () => { if (window.__crash) throw new Error('boom\\nat somewhere'); return null; } })`,
      );
      press(a, "K", ["control"]);
      await until(a, "!!document.querySelector('[data-palette]')");
      typeText(a, "show crashy");
      await until(a, "document.querySelectorAll('[data-palette] [role=option]').length >= 1");
      press(a, "Enter");
    }

    const groupOfCrashy = `document.querySelector('.k-tab[data-panel="test.crash"]')?.closest('.dv-groupview')`;
    it("a panel that throws shows a contained error with Try again; the dock and other panels keep working", async () => {
      const a = await start();
      await showCrashy(a, true);
      await until(a, `!!${CRASH}`);
      expect(await a.ui(`${CRASH}.textContent`)).toContain("Crashy stopped working");
      expect(await a.ui(`${CRASH}.textContent`)).toContain("boom");
      expect(await a.ui(`${CRASH}.textContent`)).not.toContain("somewhere");
      // The alert is the message only, never the button.
      expect(await a.ui(`${CRASH}.getAttribute('role')`)).toBeNull();
      expect(await a.ui(`${CRASH}.querySelector('[role=alert]')?.textContent`)).toContain("boom");
      expect(await a.ui(`!!${CRASH}.querySelector('[role=alert] button')`)).toBe(false);
      expect(await a.ui("!!document.querySelector('[data-panel-body=checks]')")).toBe(true);
      // the error fits inside its own group
      const fits = await a.ui(`(() => { const e = ${CRASH}.getBoundingClientRect();
      const g = ${CRASH}.closest('.dv-groupview').getBoundingClientRect();
      return e.left >= g.left - 1 && e.right <= g.right + 1 && e.bottom <= g.bottom + 1; })()`);
      expect(fits).toBe(true);
      await a.ui("window.__crash = false");
      await a.ui(`${TRY_AGAIN}.focus(); ${TRY_AGAIN}.click(); 0`);
      await until(a, `!${CRASH}`);
      expect(await a.ui(`!!${CRASH}`)).toBe(false);
      // The focused button is gone: the keyboard lands in the panel, not on the page.
      await until(
        a,
        `document.activeElement !== document.body && !!${groupOfCrashy}?.contains(document.activeElement)`,
      );
    });

    it("a panel that still throws after Try again shows the error state again; the other panels stay", async () => {
      const a = await start();
      await showCrashy(a, true);
      await until(a, `!!${CRASH}`);
      const before = [await a.ui(groupRect("test.crash")), await a.ui(groupRect("checks"))];
      await a.ui(`${TRY_AGAIN}.focus(); ${TRY_AGAIN}.click(); 0`);
      // A retry that fails again says so, and the keyboard is on the new Try again.
      await until(a, `${CRASH}?.textContent.includes("Crashy still isn't working")`);
      await until(a, `document.activeElement === ${TRY_AGAIN}`);
      expect(await a.ui("!!document.querySelector('[data-panel-body=checks]')")).toBe(true);
      // no content shift: retrying moves nothing
      const after = [await a.ui(groupRect("test.crash")), await a.ui(groupRect("checks"))];
      expect(off(after[0] as Rect, before[0] as Rect)).toBeLessThanOrEqual(1);
      expect(off(after[1] as Rect, before[1] as Rect)).toBeLessThanOrEqual(1);
    });

    it("Try again is reachable by keyboard (Tab lands on it, Enter retries)", async () => {
      const a = await start();
      await showCrashy(a, true);
      await until(a, `!!${CRASH}`);
      await a.ui("window.__crash = false");
      for (let i = 0; i < 40 && !(await a.ui(`document.activeElement === ${TRY_AGAIN}`)); i++) {
        press(a, "Tab");
        await a.settle();
      }
      expect(await a.ui(`document.activeElement === ${TRY_AGAIN}`)).toBe(true);
      // a native button activates on the keypress that follows keyDown (press sends it)
      press(a, "Enter");
      await until(a, `!${CRASH}`);
    });

    describe("showing a panel puts the keyboard in it, only when the user asked", () => {
      const CHECKS_HOST =
        "document.querySelector('[data-panel-body=checks]')?.closest('.k-panel-host')";
      /** Waits n frames in the page. */
      const frames = (a: AppHarness, n: number) =>
        a.ui(
          `new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(0) : requestAnimationFrame(f)); requestAnimationFrame(f); })`,
        );
      /** A panel that draws nothing for its first few frames, like a slow one. */
      const SLOW = `window.__kineticTest.api.registerPanel({ id: 'test.slow', title: 'Slow', defaultPlacement: 'right',
      component: () => { const { h, useSyncExternalStore } = window.__kineticTest.kit;
        const ready = useSyncExternalStore((l) => { let k = 6; const f = () => (--k <= 0 ? (window.__slowReady = true, l()) : requestAnimationFrame(f)); requestAnimationFrame(f); return () => {}; }, () => !!window.__slowReady);
        return ready ? h('div', null, 'slow') : null; } })`;

      it("from the palette, Show Live Checks with Live Checks already open", async () => {
        const a = await start();
        await until(a, `!!${CHECKS_HOST}`);
        press(a, "K", ["control"]);
        await until(a, "!!document.querySelector('[data-palette]')");
        typeText(a, "show live checks");
        await until(
          a,
          "document.querySelector('[data-palette] [role=option]')?.textContent.includes('Live Checks')",
        );
        press(a, "Enter");
        await until(a, "!document.querySelector('dialog[open]')");
        await frames(a, 10);
        expect(await a.ui(`${CHECKS_HOST}.contains(document.activeElement)`)).toBe(true);
      });

      it("leaves the focus where the user moved it before the panel drew; a later show wins", async () => {
        const a = await start();
        await a.ui(`(${SLOW}, 0)`);
        await a.ui(`(() => { const b = document.createElement('button'); b.id = 'elsewhere'; b.textContent = 'x';
        document.querySelector('[data-status]').append(b);
        ${L}.showPanel('test.slow'); requestAnimationFrame(() => b.focus()); return 0; })()`);
        await until(a, "!!window.__slowReady");
        await frames(a, 10);
        expect(await a.ui("document.activeElement?.id")).toBe("elsewhere");
        // two quick shows: the second one gets the keyboard, never the first
        await a.ui(
          `(() => { window.__slowReady = false; ${L}.closePanel('test.slow'); document.body.focus(); return 0; })()`,
        );
        await a.ui("document.activeElement.blur(), 0");
        await a.ui(`(${L}.showPanel('test.slow'), ${L}.showPanel('checks'), 0)`);
        await until(a, "!!window.__slowReady");
        await frames(a, 10);
        expect(await a.ui(`${CHECKS_HOST}.contains(document.activeElement)`)).toBe(true);
      });

      it("an extension's window.show.* leaves a focused text field alone", async () => {
        const a = await start();
        await a.ui(`(() => { ${L}.closePanel('checks'); const i = document.createElement('input'); i.id = 'field';
        document.querySelector('[data-status]').append(i); i.focus(); return 0; })()`);
        expect(await a.ui("document.activeElement?.id")).toBe("field");
        await a.ui("window.__kineticTest.api.runCommand('window.show.checks').then(() => 0)");
        await until(a, `!!${CHECKS_HOST}`);
        await frames(a, 10);
        expect(await a.ui("document.activeElement?.id")).toBe("field");
      });
    });
    describe("isPanelOnScreen", () => {
      const onScreen = (id: string) => `${L}.isPanelOnScreen(${JSON.stringify(id)})`;

      it("is true for the shown panels of the default layout", async () => {
        const a = await start();
        await a.whenSettled();
        for (const id of ["preview", "checks", "inspector", "timeline"])
          expect(await a.ui(onScreen(id)), id).toBe(true);
      });

      it("is false for a closed panel and for an unknown id", async () => {
        const a = await start();
        await a.ui(`${L}.closePanel("preview")`);
        await until(a, `!${L}.openPanels().includes("preview")`);
        expect(await a.ui(onScreen("preview"))).toBe(false);
        expect(await a.ui(onScreen("no-such-panel"))).toBe(false);
      });

      it("is false for a background tab, true again once its tab is shown", async () => {
        const a = await start();
        expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true); // checks, assets + inspector stacked
        await a.whenSettled();
        expect(await a.ui(onScreen("checks"))).toBe(true);
        expect(await a.ui(onScreen("inspector"))).toBe(false);
        await a.ui(`${L}.showPanel("inspector")`);
        await until(a, onScreen("inspector"));
        expect(await a.ui(onScreen("checks"))).toBe(false);
      });

      it("is false for panels in a group hidden behind a maximized one, true for the maximized one", async () => {
        const a = await start();
        await a.ui(`${L}.maximize("preview")`);
        await until(a, `${L}.isMaximized("preview")`);
        expect(await a.ui(onScreen("preview"))).toBe(true);
        for (const id of ["checks", "inspector", "timeline"])
          expect(await a.ui(onScreen(id)), id).toBe(false);
        await a.ui(`${L}.restore()`);
        await until(a, `!${L}.hasMaximized()`);
        await until(a, onScreen("checks"));
      });

      it("is false for a panel hidden by focus mode, true again after leaving it", async () => {
        const a = await start();
        await a.ui(`${L}.toggleFocus()`);
        await until(a, `${L}.inFocusMode()`);
        expect(await a.ui(onScreen("preview"))).toBe(true);
        expect(await a.ui(onScreen("timeline"))).toBe(false);
        await a.ui(`${L}.toggleFocus()`);
        await until(a, `!${L}.inFocusMode()`);
        await until(a, onScreen("timeline"));
      });

      it("in Preview fullscreen, matches what the page really shows of the Preview", async () => {
        const a = await start();
        await a.ui("window.__kineticTest.api.runCommand('view.previewFullscreen'), 0");
        await until(a, "!!document.querySelector('[data-panel-away=preview]')");
        await a.whenSettled();
        // the Preview's body is lifted out of the dock to cover the window: it is displayed
        const shown = (await a.ui(
          `(() => { const b = document.querySelector('body > .k-preview--full');
           if (!b) return false;
           const r = b.getBoundingClientRect();
           return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== "hidden"; })()`,
        )) as boolean;
        expect(shown).toBe(true);
        expect(await a.ui(onScreen("preview"))).toBe(shown);
        // the other panels sit under the covering Preview
        for (const id of ["checks", "inspector", "timeline"])
          expect(await a.ui(onScreen(id)), id).toBe(false);
        await a.ui("window.__kineticTest.api.runCommand('view.exitPreviewFullscreen'), 0");
        await until(a, "!document.querySelector('[data-panel-away=preview]')");
      });

      it("a covering Preview is on screen from a background tab; leaving fullscreen restores the dock's answers", async () => {
        const a = await start();
        expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
        await a.whenSettled();
        await a.ui(`${L}.showPanel("checks")`);
        // Inspector is the background tab here
        expect(await a.ui(onScreen("inspector"))).toBe(false);
        await a.ui(`${L}.setCovering("inspector")`);
        expect(await a.ui(onScreen("inspector"))).toBe(true);
        for (const id of ["checks", "preview", "timeline"])
          expect(await a.ui(onScreen(id)), id).toBe(false);
        await a.ui(`${L}.setCovering(null)`);
        expect(await a.ui(onScreen("inspector"))).toBe(false);
        expect(await a.ui(onScreen("checks"))).toBe(true);
        expect(await a.ui(onScreen("preview"))).toBe(true);
      });

      it("closing the covering Preview in fullscreen gives the other panels back their dock answers", async () => {
        const a = await start();
        await a.ui("window.__kineticTest.api.runCommand('view.previewFullscreen'), 0");
        await until(a, `${onScreen("checks")} === false`);
        await a.ui(`${L}.closePanel("preview")`);
        await until(a, `!${L}.openPanels().includes("preview")`);
        expect(await a.ui(onScreen("checks"))).toBe(true);
        expect(await a.ui(onScreen("preview"))).toBe(false);
      });

      it("onScreenChange fires when a tab is shown, a group maximized, and stops after unsubscribing", async () => {
        const a = await start();
        expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
        await a.whenSettled();
        await a.ui(
          `window.__n = 0; window.__off = ${L}.onScreenChange(() => { window.__n++; }); 0`,
        );
        await a.ui(`${L}.showPanel("inspector")`);
        await until(a, "window.__n >= 1");
        const n1 = (await a.ui("window.__n")) as number;
        await a.ui(`${L}.maximize("preview")`);
        await until(a, `window.__n > ${n1}`);
        await a.ui("window.__off(); window.__n = 0; 0");
        await a.ui(`${L}.restore()`);
        await until(a, `!${L}.hasMaximized()`);
        await a.whenSettled();
        expect(await a.ui("window.__n")).toBe(0);
      });

      it("onScreenChange fires on close, on preset apply and on setCovering", async () => {
        const a = await start();
        await a.whenSettled();
        await a.ui(
          `window.__n = 0; window.__off = ${L}.onScreenChange(() => { window.__n++; }); 0`,
        );
        await a.ui(`${L}.closePanel("checks")`);
        await until(a, "window.__n >= 1");
        await a.ui("window.__n = 0; 0");
        expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
        await until(a, "window.__n >= 1");
        await a.whenSettled();
        await a.ui("window.__n = 0; 0");
        await a.ui(`${L}.setCovering("preview")`);
        expect(await a.ui("window.__n")).toBe(1);
        await a.ui(`${L}.setCovering(null)`);
        expect(await a.ui("window.__n")).toBe(2);
        await a.ui("window.__off(); 0");
      });

      it("a Preview in a background tab shows its body in fullscreen and counts as on screen", async () => {
        const a = await start();
        expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
        await a.whenSettled();
        const group = (await a.ui(GROUP_OF("checks"))) as string;
        expect(await a.ui(`${L}.applyDrop("preview", ${LAST_TAB("preview", group)})`)).toBe(true);
        await a.settle();
        await a.ui(`${L}.showPanel("checks")`);
        await until(a, `${onScreen("preview")} === false`);
        await a.ui("window.__kineticTest.api.runCommand('view.previewFullscreen'), 0");
        // its dock tab is off the page (the stand-in with it); the lifted body is what shows
        await until(a, "!!document.querySelector('body > .k-preview--full')");
        await a.whenSettled();
        const shown = (await a.ui(
          `(() => { const b = document.querySelector('body > .k-preview--full');
           if (!b) return false;
           const r = b.getBoundingClientRect();
           return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== "hidden"; })()`,
        )) as boolean;
        expect(shown).toBe(true);
        expect(await a.ui(onScreen("preview"))).toBe(true);
        await a.ui("window.__kineticTest.api.runCommand('view.exitPreviewFullscreen'), 0");
        await until(a, "!document.querySelector('body > .k-preview--full')");
        expect(await a.ui(onScreen("preview"))).toBe(false);
      });
    });
  });
};

/**
 * Dockview's own stylesheet moves things with fixed times our --k motion tokens don't reach
 * (the split view's slide, the sash's hover, the drop targets' 300 ms and 70 ms). layout.css puts
 * each on a token, so reduced motion stops them. Every Dockview rule that moves something gets a
 * probe built from its selector inside the dock, so a Dockview update that adds one is caught
 * here; the rules that need a pointer state (the sash's :hover/:active) are checked on a real
 * sash under the pointer.
 */
export const defineDockviewMotionTests = (): void => {
  describe("Dockview's own motion", () => {
    /** Builds a probe per Dockview motion rule and reads its computed durations. */
    const PROBE = `(() => {
    const dock = document.querySelector('.k-dockview');
    const root = document.createElement('div');
    root.hidden = true;
    root.dataset.motionProbe = '';
    dock.append(root);
    const rules = [];
    const walk = (list) => { for (const r of list) {
      if (r.cssRules && !(r instanceof CSSStyleRule)) walk(r.cssRules);
      else if (r instanceof CSSStyleRule && /\\.dv-/.test(r.selectorText) && !/\\.k-/.test(r.selectorText)) {
        const s = r.style;
        const moves = (s.transitionProperty && s.transitionProperty !== 'none') || s.transition.includes('var(')
          || s.transitionDuration || (s.animationName && s.animationName !== 'none') || s.animationDuration
          || (s.transition && s.transition !== 'none') || (s.animation && s.animation !== 'none');
        if (moves) rules.push(r.selectorText);
      } } };
    for (const sh of document.styleSheets) walk(sh.cssRules);
    const out = { probed: [], pointer: [], unmatched: [] };
    for (const sel of rules.flatMap((t) => t.split(','))) {
      const s = sel.trim();
      if (/:(hover|active)/.test(s)) { out.pointer.push(s); continue; }
      const parts = s.replace(/:not\\([^)]*\\)/g, '').replace(/::?[a-z-]+/g, '').split(/\\s*>\\s*|\\s+/).filter(Boolean);
      let at = root;
      for (const p of parts) {
        const el = document.createElement('div');
        el.className = p.split('.').filter(Boolean).join(' ');
        at.append(el);
        at = el;
      }
      if (!at.matches(s)) { out.unmatched.push(s); continue; }
      const cs = getComputedStyle(at);
      out.probed.push({ sel: s, t: cs.transitionDuration, a: cs.animationDuration });
    }
    root.remove();
    return out;
  })()`;
    const secs = (v: string) =>
      v.split(",").map((d) => Number.parseFloat(d) * (d.trim().endsWith("ms") ? 0.001 : 1));
    type Probed = {
      probed: { sel: string; t: string; a: string }[];
      pointer: string[];
      unmatched: string[];
    };

    it("every transition and animation of Dockview's own stylesheet is instant under reduced motion", async () => {
      const a = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
      apps.push(a);
      await until(a, READY);
      // without reduced motion they move: the probes reach real rules
      const moving = (await a.ui(PROBE)) as Probed;
      expect(moving.unmatched, "probe can't build this selector; extend PROBE").toEqual([]);
      expect(moving.probed.length).toBeGreaterThan(8);
      expect(moving.probed.filter((p) => secs(p.t).some((s) => s > 0)).length).toBeGreaterThan(8);

      await a.reducedMotion(true);
      const still = (await a.ui(PROBE)) as Probed;
      expect(still.unmatched, "probe can't build this selector; extend PROBE").toEqual([]);
      const running = still.probed.filter(
        (p) => secs(p.t).some((s) => s > 0) || secs(p.a).some((s) => s > 0),
      );
      expect(running, JSON.stringify(running)).toEqual([]);

      // the pointer-state rules are the sash's: hover a real one
      expect(still.pointer.length).toBeGreaterThan(0);
      for (const s of still.pointer) expect(s).toMatch(/\.dv-sash/);
      const SASH = `(() => { const s = [...document.querySelectorAll('.k-dockview .dv-sash:not(.disabled)')]
      .find((e) => e.getBoundingClientRect().width > 0); s.dataset.probe = ''; const r = s.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`;
      const [x, y] = (await a.ui(SASH)) as [number, number];
      a.input({ type: "mouseMove", x, y });
      await until(a, "!!document.querySelector('[data-probe]')?.matches(':hover')");
      const t = (await a.ui(
        "getComputedStyle(document.querySelector('[data-probe]')).transitionDuration",
      )) as string;
      expect(
        secs(t).every((s) => s === 0),
        t,
      ).toBe(true);
    });
  });
};

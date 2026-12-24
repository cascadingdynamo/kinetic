// The dock's tabs: closing, reopening and maximising panels with the mouse, keyboard and touch.
import { describe, expect, it } from "vitest";
import { type AppHarness, clickOn, press, typeText } from "./app-harness.js";
import {
  barLabels,
  clickMenuItem,
  focusByKeys,
  groupRect,
  L,
  launchDock,
  menuLabels,
  OPEN,
  off,
  type Rect,
  rightClickTab,
  SIZES,
  settledRect,
  tabSelector,
} from "./layout-app.js";
import { chooseMenuItem } from "./menu-bar.js";

const until = (a: AppHarness, js: string) => a.waitFor(js);

describe.each(SIZES)("layout at %ix%i", (width, height) => {
  const { start } = launchDock(width, height);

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
    const [cx, cy] = await centre(`${tabOf(shown as string)}.querySelector('.k-tab-close button')`);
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
});

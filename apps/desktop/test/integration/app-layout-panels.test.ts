// The panels in the dock: added at run time, failing, taking the keyboard, on screen or not.
import { describe, expect, it } from "vitest";
import { type AppHarness, press, typeText } from "./app-harness.js";
import {
  barLabels,
  GROUP_OF,
  groupRect,
  L,
  LAST_TAB,
  launchDock,
  off,
  type Rect,
  SIZES,
} from "./layout-app.js";
import { closeMenu } from "./menu-bar.js";

const until = (a: AppHarness, js: string) => a.waitFor(js);

describe.each(SIZES)("layout at %ix%i", (width, height) => {
  const { start } = launchDock(width, height);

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
      await a.ui(`window.__n = 0; window.__off = ${L}.onScreenChange(() => { window.__n++; }); 0`);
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
      await a.ui(`window.__n = 0; window.__off = ${L}.onScreenChange(() => { window.__n++; }); 0`);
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

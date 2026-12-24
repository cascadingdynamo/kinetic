// Moving panels without dragging: the tab menu and the Move panel chooser.
import { describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  press,
  RECORD_STRIP,
  STRIP_FRAMES,
  STRIP_NOW,
  shiftedFrames,
  typeText,
} from "./app-harness.js";
import {
  chooseByKeys,
  clickMenuItem,
  clickMenuItemWithMouse,
  DROP,
  focusByKeys,
  GROUP_OF,
  groupRect,
  L,
  LAST_TAB,
  launchDock,
  menuLabels,
  off,
  PLAYING,
  type Rect,
  rightClickTab,
  SAID,
  SIZES,
  SLOT,
  settledRect,
  shot,
  tabSelector,
  tmpUserData,
} from "./layout-app.js";

const until = (a: AppHarness, js: string) => a.waitFor(js);

describe.each(SIZES)("layout at %ix%i", (width, height) => {
  const { start, relaunch } = launchDock(width, height);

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
    await until(a, `document.querySelector('.k-drag-overlay .k-drag-chip')?.dataset.index === "0"`);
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
    await until(a, `document.querySelector('.k-drag-overlay .k-drag-chip')?.dataset.index === "0"`);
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
    const plan = (await a.ui(`${L}.previewDrop("checks", ${DROP("checks", "Under Preview")})`)) as {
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
    expect(await a.ui("document.querySelectorAll('.k-drag-overlay .k-seam-band').length")).toBe(0);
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
    const got = (await a.ui(`(() => { const b = ${item}; const t = b.querySelector('.k-menu-label');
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
    await until(a, `!!document.querySelector('[role=menu][aria-label*="a Tab with Live Checks"]')`);
    expect(await menuLabels(a)).toEqual(["First Tab", "After Live Checks", "After Assets"]);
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
});
